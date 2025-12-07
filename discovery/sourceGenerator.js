/**
 * Source File Generator - Module 5
 *
 * Generates a production-ready NextBid source configuration from learned patterns.
 * This is the final output of the discovery process - a config file that can be
 * imported into nextbid-dev to start scraping opportunities.
 *
 * The generated config includes:
 * - Source metadata (name, domain, jurisdiction)
 * - URLs (base, listing, search)
 * - Selectors (list patterns, detail patterns)
 * - Auth requirements
 * - Schedule recommendations
 * - Status mappings
 */

const { Logger } = require('../shared/logger');
const { from } = require('../shared/nbs-db');
const path = require('path');
const fs = require('fs');

const logger = new Logger('SourceGenerator');

// Output directory for generated source files
const OUTPUT_DIR = process.env.SOURCE_OUTPUT_DIR || path.join(__dirname, '..', 'generated-sources');

/**
 * Generate a complete source configuration from discovery data
 *
 * @param {object} discoveryData - Combined data from all phases
 * @param {object} discoveryData.exploration - Phase 1 exploration results
 * @param {object} discoveryData.navigation - Phase 2 navigation results
 * @param {object} discoveryData.patterns - Phase 3 learned patterns
 * @param {object} discoveryData.extraction - Phase 4 extraction results
 * @returns {object} - Generated source configuration
 */
function generateSourceConfig(discoveryData) {
  const { exploration, navigation, patterns, extraction } = discoveryData;

  if (!exploration || !patterns) {
    logger.error('Missing required discovery data');
    return null;
  }

  // Extract domain info
  const domain = exploration.domain || extractDomain(exploration.initial_url || navigation?.startUrl);
  const baseUrl = `https://${domain}`;

  // Generate source identifiers
  const sourceId = generateSourceId(domain);
  const displayName = generateDisplayName(domain, exploration);

  // Determine jurisdiction type
  const jurisdiction = inferJurisdiction(domain, exploration);

  // Build the source config
  const config = {
    // Metadata
    id: sourceId,
    name: displayName,
    displayName: displayName,
    domain: domain,
    jurisdiction: jurisdiction,
    platform: exploration.platform_guess || 'custom',
    enabled: false,  // Start disabled - needs human review
    discovered_by: 'nextbid-sources',
    discovery_date: new Date().toISOString(),

    // URLs
    urls: {
      base: baseUrl,
      list: navigation?.listingUrl || exploration.initial_url,
      search: exploration.analysis?.navigation?.search_url || null,
      detail_pattern: patterns.detailPattern?.url_pattern || null
    },

    // Navigation path (how to reach listing from homepage)
    navigation: {
      path: navigation?.path || [],
      depth: navigation?.depth || 0,
      requires_clicks: (navigation?.depth || 0) > 0
    },

    // Selectors for extraction
    selectors: {
      list: {
        container: patterns.list_container_selector || null,
        item: patterns.item_selector,
        fields: buildFieldSelectors(patterns.fields),
        pagination: patterns.pagination || null
      },
      detail: patterns.detailPattern ? {
        fields: buildFieldSelectors(patterns.detailPattern.fields)
      } : null
    },

    // Authentication
    auth: {
      required: exploration.analysis?.requires_auth || false,
      type: exploration.analysis?.auth_type || 'none',
      has_public_access: !exploration.analysis?.requires_auth
    },

    // Recommended schedule
    schedule: {
      discovery_interval_hours: 6,
      detail_scrape_interval_minutes: 30,
      recommended_frequency: inferFrequency(extraction)
    },

    // Status mappings for NextBid integration
    statuses: {
      new: `${sourceId}_new`,
      details_scraped: `${sourceId}_details_scraped`,
      complete: `${sourceId}_complete`
    },

    // Extraction metadata
    extraction: {
      quality_score: extraction?.qualityScore || 0,
      fields_covered: extraction?.fieldsCovered || [],
      sample_count: extraction?.count || 0,
      last_extracted: extraction?.extractedAt || null
    },

    // Discovery context
    discovery: {
      tradeline_relevance: exploration.tradeline_relevance || null,
      discovered_via: exploration.discovered_via || 'manual',
      exploration_id: exploration.id || null,
      confidence: calculateConfidence(discoveryData)
    },

    // Notes for human review
    notes: generateNotes(discoveryData)
  };

  return config;
}

/**
 * Build field selectors in NextBid format
 */
function buildFieldSelectors(fields) {
  if (!fields) return {};

  const result = {};

  for (const [fieldName, config] of Object.entries(fields)) {
    result[fieldName] = {
      selector: config.selector,
      attribute: config.attribute || 'innerText',
      required: isRequiredField(fieldName)
    };
  }

  return result;
}

/**
 * Check if a field is required
 */
function isRequiredField(fieldName) {
  const required = ['title', 'detail_link'];
  return required.includes(fieldName);
}

/**
 * Extract domain from URL
 */
function extractDomain(url) {
  try {
    return new URL(url).hostname;
  } catch (e) {
    return url;
  }
}

/**
 * Generate a source ID from domain
 */
function generateSourceId(domain) {
  return domain
    .replace(/^(www\.)?/, '')
    .replace(/\.(gov|org|com|net|edu)$/, '')
    .replace(/\./g, '_')
    .replace(/-/g, '_')
    .toLowerCase()
    .substring(0, 50);
}

/**
 * Generate a display name from domain and exploration data
 */
function generateDisplayName(domain, exploration) {
  // Try to get agency name from exploration
  if (exploration.analysis?.agency_name) {
    return exploration.analysis.agency_name;
  }

  // Clean up domain to make readable name
  let name = domain
    .replace(/^(www\.)?/, '')
    .replace(/\.(gov|org|com|net|edu)$/, '')
    .replace(/bids?\./i, '')
    .replace(/procurement\./i, '')
    .replace(/purchasing\./i, '');

  // Title case
  return name
    .split(/[.\-_]/)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

/**
 * Infer jurisdiction type from domain
 */
function inferJurisdiction(domain, exploration) {
  const domainLower = domain.toLowerCase();

  // Federal indicators
  if (domainLower.endsWith('.gov') && (
    domainLower.includes('federal') ||
    domainLower.includes('usa') ||
    domainLower.includes('sam.gov')
  )) {
    return 'federal';
  }

  // State indicators
  const statePatterns = [
    /^[a-z]{2}\.gov$/,  // ca.gov, tx.gov
    /state\./,
    /\.state\./
  ];
  if (statePatterns.some(p => p.test(domainLower))) {
    return 'state';
  }

  // County indicators
  if (domainLower.includes('county') || domainLower.includes('co.')) {
    return 'county';
  }

  // City indicators
  if (domainLower.includes('city') || domainLower.includes('cityof')) {
    return 'city';
  }

  // School district
  if (domainLower.includes('school') || domainLower.includes('k12') || domainLower.includes('edu')) {
    return 'school_district';
  }

  // Special district
  if (domainLower.includes('district') || domainLower.includes('authority')) {
    return 'special_district';
  }

  // Default to local
  return 'local';
}

/**
 * Infer recommended scraping frequency based on extraction results
 */
function inferFrequency(extraction) {
  if (!extraction) return 'daily';

  const count = extraction.count || 0;

  if (count > 50) return 'every_4_hours';
  if (count > 20) return 'every_6_hours';
  if (count > 5) return 'every_12_hours';
  return 'daily';
}

/**
 * Calculate overall confidence score for the generated config
 */
function calculateConfidence(discoveryData) {
  const { exploration, navigation, patterns, extraction } = discoveryData;

  let confidence = 0;
  let factors = 0;

  // Exploration confidence
  if (exploration?.analysis?.confidence) {
    confidence += exploration.analysis.confidence * 20;
    factors++;
  }

  // Navigation success
  if (navigation?.success) {
    confidence += 20;
    factors++;
  }

  // Pattern confidence
  if (patterns?.confidence) {
    confidence += patterns.confidence * 30;
    factors++;
  }

  // Extraction success
  if (extraction?.success && extraction.count > 0) {
    confidence += 15;
    if (extraction.count > 5) confidence += 5;
    if (extraction.qualityScore > 50) confidence += 10;
    factors++;
  }

  return factors > 0 ? Math.round(confidence / factors) : 0;
}

/**
 * Generate notes for human review
 */
function generateNotes(discoveryData) {
  const notes = [];
  const { exploration, navigation, patterns, extraction } = discoveryData;

  // Platform note
  if (exploration?.platform_guess && exploration.platform_guess !== 'custom') {
    notes.push(`Detected platform: ${exploration.platform_guess}`);
  }

  // Navigation note
  if (navigation?.depth > 2) {
    notes.push(`Deep navigation required (${navigation.depth} clicks to listing)`);
  }

  // Auth note
  if (exploration?.analysis?.requires_auth) {
    notes.push('Authentication required - needs manual credential setup');
  }

  // Extraction quality note
  if (extraction?.qualityScore < 50) {
    notes.push('Low extraction quality - may need selector refinement');
  }

  // Missing fields note
  const coveredFields = extraction?.fieldsCovered || [];
  const importantMissing = ['solicitation_number', 'due_date', 'agency']
    .filter(f => !coveredFields.includes(f));
  if (importantMissing.length > 0) {
    notes.push(`Missing important fields: ${importantMissing.join(', ')}`);
  }

  // Tradeline note
  if (exploration?.tradeline_relevance?.isRelevant) {
    notes.push(`Tradeline relevant: ${exploration.tradeline_relevance.matches?.slice(0, 3).join(', ')}`);
  }

  return notes.join('. ') || 'No special notes.';
}

/**
 * Save generated config to file and database
 */
async function saveGeneratedConfig(config) {
  // Ensure output directory exists
  if (!fs.existsSync(OUTPUT_DIR)) {
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  }

  // Save to JSON file
  const filename = `${config.id}.json`;
  const filepath = path.join(OUTPUT_DIR, filename);

  fs.writeFileSync(filepath, JSON.stringify(config, null, 2));
  logger.info('Source config saved to file', { filepath });

  // Save to database
  try {
    const dbRecord = {
      source_id: config.id,
      domain: config.domain,
      display_name: config.displayName,
      config_json: config,
      status: 'pending_review',
      confidence: config.discovery.confidence,
      quality_score: config.extraction.quality_score,
      created_at: new Date().toISOString()
    };

    const { data, error } = await from('generated_sources').upsert(dbRecord, {
      onConflict: 'source_id'
    }).select();

    if (error) {
      if (error.code !== '42P01') {  // Table doesn't exist
        logger.error('Failed to save to database', { error: error.message });
      }
    } else {
      logger.info('Source config saved to database', { id: data?.[0]?.id });
    }
  } catch (error) {
    logger.warn('Database save failed', { error: error.message });
  }

  return {
    filepath,
    config
  };
}

/**
 * Generate and save a complete source config
 * Main entry point for the module
 */
async function generateAndSaveSource(discoveryData) {
  logger.info('Generating source config', {
    domain: discoveryData.exploration?.domain
  });

  const config = generateSourceConfig(discoveryData);

  if (!config) {
    return {
      success: false,
      error: 'Failed to generate config'
    };
  }

  const result = await saveGeneratedConfig(config);

  return {
    success: true,
    sourceId: config.id,
    displayName: config.displayName,
    confidence: config.discovery.confidence,
    qualityScore: config.extraction.quality_score,
    filepath: result.filepath,
    config
  };
}

/**
 * Export source config for NextBid Dev integration
 * Creates a minimal config for import
 */
function exportForNextBid(config) {
  return {
    id: config.id,
    name: config.displayName,
    domain: config.domain,
    jurisdiction: config.jurisdiction,
    platform: config.platform,
    urls: config.urls,
    selectors: config.selectors,
    auth: config.auth,
    schedule: config.schedule,
    statuses: config.statuses,
    enabled: false
  };
}

// CLI support for testing
if (require.main === module) {
  const testDataFile = process.argv[2];

  if (!testDataFile) {
    console.log('Usage: node sourceGenerator.js <discovery_data.json>');
    console.log('Example: node sourceGenerator.js ./test-discovery.json');
    process.exit(1);
  }

  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

  const discoveryData = JSON.parse(fs.readFileSync(testDataFile, 'utf8'));

  generateAndSaveSource(discoveryData)
    .then(result => {
      console.log('\n=== Source Generation Result ===');
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.success ? 0 : 1);
    })
    .catch(error => {
      console.error('Error:', error);
      process.exit(1);
    });
}

module.exports = {
  generateSourceConfig,
  generateAndSaveSource,
  saveGeneratedConfig,
  exportForNextBid,
  generateSourceId,
  generateDisplayName,
  inferJurisdiction,
  OUTPUT_DIR
};
