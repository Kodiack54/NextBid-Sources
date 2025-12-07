/**
 * Source Configurations Loader
 *
 * Dynamically loads filter configs from each source's config.json
 * Used by the UI to render source-specific filters
 */

const fs = require('fs');
const path = require('path');

// Cache for loaded configs
let configCache = null;

/**
 * Load all source configs from sources folder
 */
function loadSourceConfigs() {
  if (configCache) return configCache;

  const sourcesDir = path.join(__dirname, '..', 'sources');
  const configs = {};

  try {
    const sourceFolders = fs.readdirSync(sourcesDir);

    for (const folder of sourceFolders) {
      const configPath = path.join(sourcesDir, folder, 'config.json');
      if (fs.existsSync(configPath)) {
        try {
          const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
          configs[config.name] = config;
        } catch (err) {
          console.warn(`Failed to load config for ${folder}:`, err.message);
        }
      }
    }
  } catch (err) {
    console.error('Failed to load source configs:', err.message);
  }

  configCache = configs;
  return configs;
}

/**
 * Get filters for a specific source
 */
function getSourceFilters(sourceName) {
  const configs = loadSourceConfigs();
  const config = configs[sourceName];
  return config?.filters || {};
}

/**
 * Get all sources with their display names
 */
function getAllSources() {
  const configs = loadSourceConfigs();
  return Object.values(configs).map(c => ({
    name: c.name,
    displayName: c.displayName,
    enabled: c.enabled
  }));
}

/**
 * Get filter options for UI rendering
 * Returns { sourceName: { filterName: { label, options } } }
 */
function getAllFiltersForUI() {
  const configs = loadSourceConfigs();
  const result = {};

  for (const [name, config] of Object.entries(configs)) {
    if (config.filters) {
      result[name] = config.filters;
    }
  }

  return result;
}

/**
 * Clear config cache (for when configs are updated)
 */
function clearCache() {
  configCache = null;
}

module.exports = {
  loadSourceConfigs,
  getSourceFilters,
  getAllSources,
  getAllFiltersForUI,
  clearCache
};
