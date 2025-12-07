/**
 * Universal Source Importer
 *
 * Imports sources from various formats into nextsource_candidate_sources
 * Every source gets a UUID and goes through the validation pipeline
 *
 * Usage:
 *   node scripts/import-sources.js                    # Import all JSON files from data/
 *   node scripts/import-sources.js data/ca-sources.json   # Import specific file
 *   node scripts/import-sources.js --url https://example.gov/bids "Example Agency"
 *
 * Supported formats:
 *   - JSON files (with sources array)
 *   - CSV files (domain, name columns)
 *   - Single URL via command line
 */

const fs = require('fs');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

// Direct connection to Supabase (not through tradeline-prefixed db.js)
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

const TABLE = 'nextsource_candidate_sources';

/**
 * Extract domain from URL
 */
function extractDomain(url) {
  try {
    const parsed = new URL(url.startsWith('http') ? url : `https://${url}`);
    return parsed.hostname.replace(/^www\./, '');
  } catch {
    // If URL parsing fails, clean it up manually
    return url
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .split('/')[0]
      .split('?')[0];
  }
}

/**
 * Extract root domain from a domain
 * e.g., ebuy.gsa.gov -> gsa.gov, sam.gsa.gov -> gsa.gov
 */
function extractRootDomain(domain) {
  const parts = domain.split('.');

  // Handle special TLDs like .gov.uk, .co.uk, .com.au
  const specialTLDs = ['gov.uk', 'co.uk', 'com.au', 'org.uk', 'net.au'];
  for (const tld of specialTLDs) {
    if (domain.endsWith(`.${tld}`)) {
      // Return last 3 parts: example.gov.uk
      return parts.slice(-3).join('.');
    }
  }

  // Standard case: return last 2 parts (domain.tld)
  // ebuy.gsa.gov -> gsa.gov
  // cityofvallejo.gov -> cityofvallejo.gov
  if (parts.length >= 2) {
    return parts.slice(-2).join('.');
  }

  return domain;
}

/**
 * Generate snake_case name from display name
 */
function generateName(displayName) {
  return displayName
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, '_')
    .substring(0, 50);
}

/**
 * Determine platform guess from source data
 */
function guessPlatform(source) {
  if (source.platform_guess) return source.platform_guess;
  if (source.type) {
    const typeMap = {
      'county': 'County',
      'city': 'City',
      'school_district': 'School District',
      'transit': 'Special District',
      'water_district': 'Special District',
      'utility': 'Special District',
      'special_district': 'Special District',
      'court': 'State',
      'doe_lab': 'Federal',
      'dod_lab': 'Federal',
      'nasa_center': 'Federal',
      'federal_portal': 'Federal',
      'national_coop': 'Federal',
      'grants_portal': 'Federal'
    };
    return typeMap[source.type] || 'Unknown';
  }
  return 'Unknown';
}

/**
 * Parse JSON source file
 */
function parseJsonFile(filePath) {
  const content = fs.readFileSync(filePath, 'utf8');
  const data = JSON.parse(content);

  const sources = data.sources || data;
  if (!Array.isArray(sources)) {
    console.error(`Invalid JSON format in ${filePath} - expected sources array`);
    return [];
  }

  return sources.map(s => {
    const domain = extractDomain(s.url);
    return {
      domain,
      root_domain: extractRootDomain(domain),
      name: generateName(s.name || s.display_name || domain),
      display_name: s.name || s.display_name || domain,
      platform_guess: guessPlatform(s),
      initial_url: s.url,
      status: 'new',
      auth_required: false
    };
  });
}

/**
 * Parse CSV source file
 */
function parseCsvFile(filePath) {
  const content = fs.readFileSync(filePath, 'utf8');
  const lines = content.split('\n').filter(l => l.trim());

  if (lines.length < 2) return [];

  const headers = lines[0].toLowerCase().split(',').map(h => h.trim());
  const urlIndex = headers.findIndex(h => h.includes('url') || h.includes('domain') || h.includes('link'));
  const nameIndex = headers.findIndex(h => h.includes('name') || h.includes('agency') || h.includes('entity'));

  if (urlIndex === -1) {
    console.error(`No URL column found in ${filePath}`);
    return [];
  }

  return lines.slice(1).map(line => {
    const cols = line.split(',').map(c => c.trim().replace(/^["']|["']$/g, ''));
    const url = cols[urlIndex];
    const domain = extractDomain(url);
    const name = nameIndex !== -1 ? cols[nameIndex] : domain;

    return {
      domain,
      root_domain: extractRootDomain(domain),
      name: generateName(name),
      display_name: name,
      platform_guess: 'Unknown',
      initial_url: url,
      status: 'new',
      auth_required: false
    };
  }).filter(s => s.domain);
}

/**
 * Import sources to database
 *
 * Imports ALL sources - if domain exists, adds a number (City of X 2, 3, 4...)
 * Validator will determine if they're duplicates or different paths
 */
async function importSources(sources) {
  if (sources.length === 0) {
    console.log('No sources to import.');
    return { inserted: 0 };
  }

  console.log(`Importing ${sources.length} sources...`);

  let inserted = 0;
  let errors = 0;

  for (const source of sources) {
    let attempt = 0;
    let success = false;
    let currentSource = { ...source };

    while (!success && attempt < 100) {
      const { data, error } = await supabase
        .from(TABLE)
        .insert(currentSource)
        .select('id, domain');

      if (error) {
        if (error.message.includes('duplicate key')) {
          // Domain exists - try with a number suffix
          attempt++;
          const baseDomain = source.domain;
          const baseName = source.display_name;

          currentSource = {
            ...source,
            domain: `${baseDomain}_${attempt}`,
            name: `${source.name}_${attempt}`,
            display_name: `${baseName} (${attempt + 1})`,
            status: 'pending_duplicate'  // Flag for validator to review
          };
        } else {
          console.error(`  Error importing ${source.domain}:`, error.message);
          errors++;
          break;
        }
      } else {
        inserted++;
        success = true;
        if (attempt > 0) {
          console.log(`  ${source.display_name} -> added as "${currentSource.display_name}"`);
        }
      }
    }
  }

  console.log(`  Imported: ${inserted}, Errors: ${errors}`);
  return { inserted, errors };
}

/**
 * Import all JSON files from data directory
 */
async function importAllDataFiles() {
  const dataDir = path.join(__dirname, '../data');

  if (!fs.existsSync(dataDir)) {
    console.error('Data directory not found:', dataDir);
    return;
  }

  const files = fs.readdirSync(dataDir).filter(f =>
    f.endsWith('.json') || f.endsWith('.csv')
  );

  if (files.length === 0) {
    console.log('No JSON or CSV files found in data/');
    return;
  }

  console.log(`Found ${files.length} data files to import:\n`);

  let totalInserted = 0;
  let totalSkipped = 0;

  for (const file of files) {
    const filePath = path.join(dataDir, file);
    console.log(`\n--- ${file} ---`);

    let sources;
    if (file.endsWith('.json')) {
      sources = parseJsonFile(filePath);
    } else if (file.endsWith('.csv')) {
      sources = parseCsvFile(filePath);
    }

    console.log(`  Parsed ${sources.length} sources`);

    const result = await importSources(sources);
    totalInserted += result.inserted || 0;
    totalSkipped += result.skipped || 0;
  }

  console.log(`\n========================================`);
  console.log(`TOTAL: ${totalInserted} imported, ${totalSkipped} duplicates skipped`);
  console.log(`========================================`);
}

/**
 * Import single URL from command line
 */
async function importSingleUrl(url, displayName) {
  const domain = extractDomain(url);
  const source = {
    domain,
    root_domain: extractRootDomain(domain),
    name: generateName(displayName || domain),
    display_name: displayName || domain,
    platform_guess: 'Unknown',
    initial_url: url,
    status: 'new',
    auth_required: false
  };

  console.log(`Importing: ${source.display_name} (${source.domain})`);
  const result = await importSources([source]);

  if (result.inserted > 0) {
    console.log(`Successfully imported!`);
  }
}

/**
 * Import specific file
 */
async function importFile(filePath) {
  if (!fs.existsSync(filePath)) {
    console.error('File not found:', filePath);
    return;
  }

  console.log(`Importing from: ${filePath}\n`);

  let sources;
  if (filePath.endsWith('.json')) {
    sources = parseJsonFile(filePath);
  } else if (filePath.endsWith('.csv')) {
    sources = parseCsvFile(filePath);
  } else {
    console.error('Unsupported file format. Use .json or .csv');
    return;
  }

  console.log(`Parsed ${sources.length} sources\n`);
  await importSources(sources);
}

// ===========================================
// MAIN
// ===========================================
async function main() {
  const args = process.argv.slice(2);

  console.log('===========================================');
  console.log('  NextBid Source Importer');
  console.log('===========================================\n');

  if (args.length === 0) {
    // Import all files from data/
    await importAllDataFiles();
  } else if (args[0] === '--url' && args[1]) {
    // Import single URL
    await importSingleUrl(args[1], args[2]);
  } else if (args[0] && fs.existsSync(args[0])) {
    // Import specific file
    await importFile(args[0]);
  } else {
    console.log('Usage:');
    console.log('  node import-sources.js                     Import all files from data/');
    console.log('  node import-sources.js <file.json>         Import specific JSON file');
    console.log('  node import-sources.js <file.csv>          Import specific CSV file');
    console.log('  node import-sources.js --url <url> [name]  Import single URL');
  }
}

main().then(() => {
  console.log('\nDone!');
  process.exit(0);
}).catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
