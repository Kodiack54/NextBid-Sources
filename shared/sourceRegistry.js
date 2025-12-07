/**
 * Source Registry
 *
 * Auto-discovers all opportunity sources in /sources directory
 * Provides unified interface for running discovery and scraping across all sources
 */

const fs = require('fs');
const path = require('path');
const { Logger } = require('./logger');

const logger = new Logger('SourceRegistry');

class SourceRegistry {
  constructor() {
    this.sources = new Map();
    this.sourcesDir = path.join(__dirname, '../sources');
  }

  /**
   * Discover all sources by scanning the /sources directory
   */
  discoverSources() {
    logger.info('Discovering opportunity sources...');

    if (!fs.existsSync(this.sourcesDir)) {
      logger.warn('Sources directory not found');
      return;
    }

    const sourceFolders = fs.readdirSync(this.sourcesDir, { withFileTypes: true })
      .filter(dirent => dirent.isDirectory())
      .map(dirent => dirent.name);

    for (const folderName of sourceFolders) {
      const sourcePath = path.join(this.sourcesDir, folderName);
      const configPath = path.join(sourcePath, 'config.json');

      // Check if config exists
      if (!fs.existsSync(configPath)) {
        logger.warn(`Skipping ${folderName} - no config.json found`);
        continue;
      }

      try {
        const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));

        // Skip disabled sources
        if (config.enabled === false) {
          logger.info(`Skipping ${config.name} - disabled in config`);
          continue;
        }

        // Check for required files - use script names from config.json if available
        const scripts = config.scripts || {};

        // Build paths from config.json scripts section, or fall back to defaults
        const adapterPath = scripts.adapter
          ? path.join(sourcePath, scripts.adapter)
          : path.join(sourcePath, 'adapter.js');
        const discoveryPath = scripts.discovery
          ? path.join(sourcePath, scripts.discovery)
          : path.join(sourcePath, 'discovery.js');
        const detailScraperPath = scripts.detailScraper
          ? path.join(sourcePath, scripts.detailScraper)
          : path.join(sourcePath, 'detail-scraper.js');
        const aiScrubberPath = scripts.aiScrubber
          ? path.join(sourcePath, scripts.aiScrubber)
          : path.join(sourcePath, 'ai-scrubber.js');
        const sowExtractorPath = scripts.sowExtractor
          ? path.join(sourcePath, scripts.sowExtractor)
          : null;

        const hasAdapter = fs.existsSync(adapterPath);
        const hasDiscovery = fs.existsSync(discoveryPath);
        const hasDetailScraper = fs.existsSync(detailScraperPath);
        const hasAIScrubber = fs.existsSync(aiScrubberPath);
        const hasSowExtractor = sowExtractorPath && fs.existsSync(sowExtractorPath);

        // Register source
        this.sources.set(config.name, {
          name: config.name,
          displayName: config.displayName,
          description: config.description,
          jurisdiction: config.jurisdiction,
          codes: config.codes,
          enabled: config.enabled,
          folderName: folderName,
          paths: {
            folder: sourcePath,
            adapter: hasAdapter ? adapterPath : null,
            discovery: hasDiscovery ? discoveryPath : null,
            detailScraper: hasDetailScraper ? detailScraperPath : null,
            aiScrubber: hasAIScrubber ? aiScrubberPath : null,
            sowExtractor: hasSowExtractor ? sowExtractorPath : null
          },
          config: config
        });

        logger.info(`✓ Registered source: ${config.displayName}`);

      } catch (error) {
        logger.error(`Failed to load source ${folderName}`, { error: error.message });
      }
    }

    logger.info(`Discovered ${this.sources.size} enabled sources`);
  }

  /**
   * Get all registered sources
   */
  getAllSources() {
    if (this.sources.size === 0) {
      this.discoverSources();
    }
    return Array.from(this.sources.values());
  }

  /**
   * Get a specific source by name
   */
  getSource(name) {
    if (this.sources.size === 0) {
      this.discoverSources();
    }
    return this.sources.get(name);
  }

  /**
   * Get status values for a specific source
   * Returns the statuses object from config.json
   */
  getStatuses(sourceName) {
    const source = this.getSource(sourceName);
    if (!source || !source.config || !source.config.statuses) {
      logger.warn(`No statuses found for source: ${sourceName}`);
      return null;
    }
    return source.config.statuses;
  }

  /**
   * Get all "details_scraped" status values from ALL sources
   * Used by shared Stage 3 document scrubber
   */
  getAllDetailScrapedStatuses() {
    const sources = this.getAllSources();
    const statuses = [];

    for (const source of sources) {
      if (source.config && source.config.statuses && source.config.statuses.details_scraped) {
        statuses.push(source.config.statuses.details_scraped);
      }
    }

    return statuses;
  }

  /**
   * Get all "documents_scrubbed" status values from ALL sources
   * Used for querying completed opportunities
   */
  getAllDocumentsScrubbedStatuses() {
    const sources = this.getAllSources();
    const statuses = [];

    for (const source of sources) {
      if (source.config && source.config.statuses && source.config.statuses.documents_scrubbed) {
        statuses.push(source.config.statuses.documents_scrubbed);
      }
    }

    return statuses;
  }

  /**
   * Get extra buttons configuration for a source
   * Returns array of button definitions from config.json
   * Each button has: label, urlField, icon, description
   */
  getExtraButtons(sourceName) {
    const source = this.getSource(sourceName);
    if (!source || !source.config || !source.config.extraButtons) {
      return [];
    }
    return source.config.extraButtons;
  }

  /**
   * Get all extra buttons for all sources
   * Returns map of sourceName -> buttons array
   */
  getAllExtraButtons() {
    const sources = this.getAllSources();
    const buttonsMap = {};

    for (const source of sources) {
      if (source.config && source.config.extraButtons) {
        buttonsMap[source.name] = source.config.extraButtons;
      }
    }

    return buttonsMap;
  }

  /**
   * Run discovery for a specific source
   */
  async runDiscovery(sourceName) {
    const source = this.getSource(sourceName);

    if (!source) {
      throw new Error(`Source not found: ${sourceName}`);
    }

    if (!source.paths.discovery) {
      throw new Error(`No discovery script found for ${sourceName}`);
    }

    logger.info(`Running discovery for ${source.displayName}...`);

    try {
      // Clear require cache to ensure we always run the latest code
      delete require.cache[require.resolve(source.paths.discovery)];
      const discoveryModule = require(source.paths.discovery);

      // Look for common function names
      const cleanSourceName = source.name.replace(/[^a-zA-Z]/g, '');
      const runFunction = discoveryModule.runDiscovery ||
                         discoveryModule['discoverFrom' + cleanSourceName] ||
                         discoveryModule.discover ||
                         discoveryModule.run ||
                         discoveryModule.main;

      if (!runFunction || typeof runFunction !== 'function') {
        throw new Error(`No runnable function found in discovery script for ${sourceName}`);
      }

      await runFunction();
      logger.info(`✓ Discovery completed for ${source.displayName}`);

    } catch (error) {
      logger.error(`Discovery failed for ${sourceName}`, { error: error.message });
      throw error;
    }
  }

  /**
   * Run detail scraper for a specific source
   */
  async runDetailScraper(sourceName) {
    const source = this.getSource(sourceName);

    if (!source) {
      throw new Error(`Source not found: ${sourceName}`);
    }

    if (!source.paths.detailScraper) {
      throw new Error(`No detail scraper found for ${sourceName}`);
    }

    logger.info(`Running detail scraper for ${source.displayName}...`);

    try {
      // Clear require cache to ensure we always run the latest code
      delete require.cache[require.resolve(source.paths.detailScraper)];
      const scraperModule = require(source.paths.detailScraper);

      // Look for common function names
      const runFunction = scraperModule.runDetailScraper ||
                         scraperModule['run' + source.name.replace(/[^a-zA-Z]/g, '') + 'DetailScraper'] ||
                         scraperModule.run ||
                         scraperModule.main;

      if (!runFunction) {
        throw new Error(`No runnable function found in detail scraper for ${sourceName}`);
      }

      await runFunction();
      logger.info(`✓ Detail scraping completed for ${source.displayName}`);

    } catch (error) {
      logger.error(`Detail scraping failed for ${sourceName}`, { error: error.message });
      throw error;
    }
  }

  /**
   * Run discovery for all enabled sources
   */
  async runAllDiscovery() {
    const sources = this.getAllSources();
    logger.info(`Running discovery for ${sources.length} sources...`);

    const results = [];

    for (const source of sources) {
      if (source.paths.discovery) {
        try {
          await this.runDiscovery(source.name);
          results.push({ source: source.name, status: 'success' });
        } catch (error) {
          results.push({ source: source.name, status: 'failed', error: error.message });
        }
      } else {
        results.push({ source: source.name, status: 'skipped', reason: 'no discovery script' });
      }
    }

    return results;
  }

  /**
   * Run detail scrapers for all enabled sources
   */
  async runAllDetailScrapers() {
    const sources = this.getAllSources();
    logger.info(`Running detail scrapers for ${sources.length} sources...`);

    const results = [];

    for (const source of sources) {
      if (source.paths.detailScraper) {
        try {
          await this.runDetailScraper(source.name);
          results.push({ source: source.name, status: 'success' });
        } catch (error) {
          results.push({ source: source.name, status: 'failed', error: error.message });
        }
      } else {
        results.push({ source: source.name, status: 'skipped', reason: 'no detail scraper' });
      }
    }

    return results;
  }
}

// Export singleton instance
const registry = new SourceRegistry();
module.exports = { SourceRegistry, registry };
