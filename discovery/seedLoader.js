/**
 * Seed Loader Module
 *
 * Loads lists of entities to search for procurement portals.
 * Supports multiple formats and sources:
 * - JSON files (CA cities, counties, agencies)
 * - CSV files
 * - Database tables
 * - Manual entry
 *
 * Entities can be:
 * - Cities ("City of Los Angeles")
 * - Counties ("County of San Diego")
 * - School districts
 * - Transit agencies
 * - Water districts
 * - Special districts
 * - State agencies
 * - Federal agencies (for other states)
 */

const fs = require('fs');
const path = require('path');
const { Logger } = require('../shared/logger');
const { from } = require('../shared/db');

const logger = new Logger('SeedLoader');

const DATA_DIR = path.join(__dirname, '..', 'data');

/**
 * Entity types and their search patterns
 */
const ENTITY_TYPES = {
  city: {
    searchPatterns: [
      '{name} procurement portal',
      '{name} bids',
      '{name} rfp',
      'City of {name} purchasing',
      '{name} city government bids'
    ],
    urlPatterns: [
      'bids.{slug}.gov',
      '{slug}.gov/bids',
      '{slug}.gov/procurement',
      'purchasing.{slug}.gov'
    ]
  },
  county: {
    searchPatterns: [
      '{name} County procurement',
      '{name} County bids',
      '{name} County purchasing department',
      '{name} County rfp'
    ],
    urlPatterns: [
      '{slug}county.gov/bids',
      '{slug}county.gov/procurement',
      'bids.{slug}county.gov'
    ]
  },
  school_district: {
    searchPatterns: [
      '{name} School District bids',
      '{name} Unified School District procurement',
      '{name} USD rfp'
    ],
    urlPatterns: []
  },
  transit: {
    searchPatterns: [
      '{name} transit bids',
      '{name} transportation authority procurement',
      '{name} metro rfp'
    ],
    urlPatterns: []
  },
  water_district: {
    searchPatterns: [
      '{name} Water District bids',
      '{name} water agency procurement'
    ],
    urlPatterns: []
  },
  special_district: {
    searchPatterns: [
      '{name} bids',
      '{name} procurement',
      '{name} rfp'
    ],
    urlPatterns: []
  },
  state_agency: {
    searchPatterns: [
      '{name} bids',
      '{name} procurement',
      '{name} rfp',
      '{name} contracts'
    ],
    urlPatterns: []
  }
};

/**
 * Load seeds from JSON file
 */
function loadFromJson(filename) {
  const filepath = path.join(DATA_DIR, filename);

  if (!fs.existsSync(filepath)) {
    logger.warn('JSON file not found', { filepath });
    return [];
  }

  try {
    const data = JSON.parse(fs.readFileSync(filepath, 'utf8'));

    // Handle different formats
    if (Array.isArray(data)) {
      return data;
    }

    if (data.entities) {
      return data.entities;
    }

    if (data.seeds) {
      return data.seeds;
    }

    return [];
  } catch (error) {
    logger.error('Failed to load JSON', { filepath, error: error.message });
    return [];
  }
}

/**
 * Load seeds from CSV file
 */
function loadFromCsv(filename) {
  const filepath = path.join(DATA_DIR, filename);

  if (!fs.existsSync(filepath)) {
    logger.warn('CSV file not found', { filepath });
    return [];
  }

  try {
    const content = fs.readFileSync(filepath, 'utf8');
    const lines = content.split('\n').filter(l => l.trim());

    if (lines.length < 2) return [];

    // Parse header
    const headers = lines[0].split(',').map(h => h.trim().toLowerCase());

    // Parse rows
    return lines.slice(1).map(line => {
      const values = line.split(',').map(v => v.trim());
      const entity = {};

      headers.forEach((header, i) => {
        entity[header] = values[i] || '';
      });

      return entity;
    });
  } catch (error) {
    logger.error('Failed to load CSV', { filepath, error: error.message });
    return [];
  }
}

/**
 * Load seeds from database table
 */
async function loadFromDatabase(tableName = 'nbs_seed_entities') {
  try {
    const { data, error } = await from(tableName)
      .select('*')
      .eq('status', 'pending')
      .order('priority', { ascending: false })
      .limit(100);

    if (error) {
      if (error.code === '42P01') {
        logger.info('Seed table does not exist yet');
        return [];
      }
      throw error;
    }

    return data || [];
  } catch (error) {
    logger.error('Failed to load from database', { error: error.message });
    return [];
  }
}

/**
 * Load all seeds by state
 */
async function loadSeedsByState(state = 'CA') {
  const seeds = [];

  // Try to load from state-specific files
  const stateFiles = [
    `${state.toLowerCase()}-cities.json`,
    `${state.toLowerCase()}-counties.json`,
    `${state.toLowerCase()}-agencies.json`,
    `${state.toLowerCase()}-districts.json`,
    `${state.toLowerCase()}-entities.json`
  ];

  for (const file of stateFiles) {
    const entities = loadFromJson(file);
    seeds.push(...entities.map(e => ({ ...e, state })));
  }

  // Also try generic files
  const genericFiles = [
    'cities.json',
    'counties.json',
    'agencies.json'
  ];

  for (const file of genericFiles) {
    const entities = loadFromJson(file);
    // Filter by state if entities have state field
    seeds.push(...entities.filter(e => !e.state || e.state === state));
  }

  // Load from database
  const dbSeeds = await loadFromDatabase();
  seeds.push(...dbSeeds.filter(e => !e.state || e.state === state));

  logger.info('Seeds loaded', { state, count: seeds.length });

  return seeds;
}

/**
 * Load all seeds (all states)
 */
async function loadAllSeeds() {
  const seeds = [];

  // Load all JSON files in data directory
  if (fs.existsSync(DATA_DIR)) {
    const files = fs.readdirSync(DATA_DIR);

    for (const file of files) {
      if (file.endsWith('.json')) {
        const entities = loadFromJson(file);
        seeds.push(...entities);
      } else if (file.endsWith('.csv')) {
        const entities = loadFromCsv(file);
        seeds.push(...entities);
      }
    }
  }

  // Load from database
  const dbSeeds = await loadFromDatabase();
  seeds.push(...dbSeeds);

  logger.info('All seeds loaded', { count: seeds.length });

  return seeds;
}

/**
 * Generate search queries for an entity
 */
function generateSearchQueries(entity) {
  const entityType = entity.type || 'city';
  const patterns = ENTITY_TYPES[entityType]?.searchPatterns || ENTITY_TYPES.city.searchPatterns;

  const name = entity.name || entity.entity_name || entity.city || entity.county;
  const state = entity.state || 'CA';

  return patterns.map(pattern => {
    return pattern
      .replace('{name}', name)
      .replace('{state}', state);
  });
}

/**
 * Generate potential URLs to try directly
 */
function generatePotentialUrls(entity) {
  const entityType = entity.type || 'city';
  const patterns = ENTITY_TYPES[entityType]?.urlPatterns || [];

  const name = entity.name || entity.entity_name || entity.city || entity.county;
  const slug = name.toLowerCase().replace(/\s+/g, '').replace(/[^a-z]/g, '');

  return patterns.map(pattern => {
    return 'https://' + pattern
      .replace('{name}', name)
      .replace('{slug}', slug);
  });
}

/**
 * Mark seed as processed
 */
async function markSeedProcessed(entityId, status, result = null) {
  try {
    await from('nextsource_seed_entities')
      .update({
        status,
        processed_at: new Date().toISOString(),
        result: result
      })
      .eq('id', entityId);
  } catch (error) {
    logger.error('Failed to mark seed processed', { error: error.message });
  }
}

/**
 * Add new seeds to the database
 */
async function addSeeds(entities) {
  try {
    const records = entities.map(entity => ({
      name: entity.name || entity.entity_name,
      type: entity.type || 'city',
      state: entity.state || 'CA',
      metadata: entity,
      status: 'pending',
      priority: entity.priority || 0,
      created_at: new Date().toISOString()
    }));

    const { data, error } = await from('nextsource_seed_entities')
      .upsert(records, { onConflict: 'name,state' })
      .select();

    if (error) throw error;

    logger.info('Seeds added', { count: data?.length || 0 });
    return data;
  } catch (error) {
    logger.error('Failed to add seeds', { error: error.message });
    return null;
  }
}

/**
 * Import seeds from a file
 */
async function importSeeds(filename) {
  let entities = [];

  if (filename.endsWith('.json')) {
    entities = loadFromJson(filename);
  } else if (filename.endsWith('.csv')) {
    entities = loadFromCsv(filename);
  }

  if (entities.length === 0) {
    logger.warn('No entities found in file', { filename });
    return { imported: 0 };
  }

  const result = await addSeeds(entities);

  return {
    imported: result?.length || 0,
    total: entities.length
  };
}

module.exports = {
  loadFromJson,
  loadFromCsv,
  loadFromDatabase,
  loadSeedsByState,
  loadAllSeeds,
  generateSearchQueries,
  generatePotentialUrls,
  markSeedProcessed,
  addSeeds,
  importSeeds,
  ENTITY_TYPES
};
