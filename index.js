#!/usr/bin/env node
/**
 * NextBid Sources - Main Orchestrator
 *
 * AI-driven source finder and authenticator for procurement portals.
 *
 * Pipeline:
 * 1. Load sources from seed files or database
 * 2. For each source:
 *    a. Explore URL, take snapshot
 *    b. Check authentication requirements
 *    c. Navigate to bid listing pages
 *    d. Search using NAICS/PSC codes or keywords
 *    e. Learn page patterns
 *    f. Hunt for sample leads
 *    g. Queue for human approval if viable
 *
 * Usage:
 *   node index.js                    # Process all pending sources
 *   node index.js --url <url>        # Process single URL
 *   node index.js --state CA         # Process sources by state
 *   node index.js --file <file>      # Process sources from file
 *   node index.js --status           # Show pipeline status
 */

require('dotenv').config();
const path = require('path');
const { Logger } = require('./shared/logger');
const { closeBrowser, delay } = require('./shared/browser');
const { from } = require('./shared/db');

// Discovery modules
const { exploreUrl } = require('./discovery/explorer');
const { learnPatterns } = require('./discovery/patternLearner');
const { huntLeads } = require('./discovery/leadHunter');
const { loadFromJson, loadSeedsByState, markSeedProcessed } = require('./discovery/seedLoader');
const { checkAuthentication, canAccessBidsWithoutAuth, determineAuthStrategy } = require('./discovery/authChecker');
const { searchPortal, getCodesForTradeline } = require('./discovery/codeSearcher');
const { newPage } = require('./shared/browser');

const logger = new Logger('Orchestrator');

// Configuration
const CONFIG = {
  tradeline: process.env.TRADELINE || 'security',
  maxSourcesPerRun: parseInt(process.env.MAX_SOURCES_PER_RUN) || 10,
  delayBetweenSources: parseInt(process.env.DELAY_BETWEEN_SOURCES) || 5000,
  skipAlreadyProcessed: process.env.SKIP_PROCESSED !== 'false'
};

/**
 * Process a single source URL through the full pipeline
 */
async function processSource(source) {
  const url = source.url || source.portal_url;
  const name = source.name || source.entity_name || new URL(url).hostname;

  logger.info('Processing source', { name, url });

  const result = {
    name,
    url,
    status: 'pending',
    phases: {},
    auth: null,
    errors: []
  };

  let page = null;

  try {
    // Phase 1: Initial Exploration
    logger.info('Phase 1: Exploring URL');
    result.phases.exploration = await exploreUrl(url, 'seed_file', {
      source_name: name,
      source_type: source.type,
      region: source.region
    });

    if (result.phases.exploration.status === 'error') {
      result.status = 'exploration_failed';
      result.errors.push(result.phases.exploration.error);
      return result;
    }

    // Phase 2: Check Authentication
    logger.info('Phase 2: Checking authentication');
    page = await newPage();
    await page.goto(url, { waitUntil: 'networkidle2', timeout: 30000 });
    await delay(2000);

    const pageText = await page.evaluate(() => document.body.innerText || '');
    const authCheck = await checkAuthentication(page, pageText);

    // If auth required, try to find accessible bids page
    let accessCheck = null;
    if (authCheck.requires_auth) {
      accessCheck = await canAccessBidsWithoutAuth(page, url);
    }

    result.auth = {
      check: authCheck,
      access: accessCheck,
      strategy: determineAuthStrategy(authCheck, accessCheck)
    };

    result.phases.auth = result.auth;

    // Determine if we can proceed
    if (authCheck.requires_auth && !accessCheck?.accessible) {
      if (authCheck.auth_type === 'paywall') {
        result.status = 'paid_access_required';
        logger.info('Source requires paid access', { name });
        await page.close();
        return result;
      }

      if (authCheck.auth_type === 'login' && !authCheck.free_registration) {
        result.status = 'credentials_required';
        logger.info('Source requires login credentials', { name });
        await page.close();
        return result;
      }

      // Free registration available - note it but continue if we can
      if (authCheck.free_registration) {
        result.status = 'free_registration_available';
        logger.info('Free registration available', { name, url: authCheck.registration_url });
      }
    }

    // Phase 3: Navigate to bid listings and search
    logger.info('Phase 3: Finding bid listings');

    // If we found an accessible page, use that
    const listingUrl = accessCheck?.url || url;
    if (listingUrl !== url) {
      await page.goto(listingUrl, { waitUntil: 'networkidle2', timeout: 30000 });
      await delay(2000);
    }

    // Try searching with codes
    const searchResult = await searchPortal(page, CONFIG.tradeline);
    result.phases.search = searchResult;

    if (searchResult.resultsFound > 0) {
      logger.info('Search found results', { count: searchResult.resultsFound, method: searchResult.searchMethod });
    }

    await page.close();
    page = null;

    // Phase 4: Pattern Learning
    if (result.phases.exploration.explorationId) {
      logger.info('Phase 4: Learning patterns');

      try {
        const patterns = await learnPatterns(
          result.phases.exploration.explorationId,
          result.phases.exploration
        );
        result.phases.patterns = patterns;

        // Phase 5: Lead Hunting (if patterns learned)
        if (patterns.status === 'patterns_learned' && patterns.candidateSourceId) {
          logger.info('Phase 5: Hunting for leads');

          // Get the candidate source record
          const { data: candidate } = await from('nextsource_candidate_sources')
            .select('*')
            .eq('id', patterns.candidateSourceId)
            .single();

          if (candidate) {
            const huntResult = await huntLeads(candidate, CONFIG.tradeline);
            result.phases.hunt = huntResult;
          }
        }
      } catch (patternError) {
        logger.warn('Pattern learning failed', { error: patternError.message });
        result.errors.push({ phase: 'patterns', error: patternError.message });
      }
    }

    // Determine final status
    if (result.phases.hunt?.status === 'ready_for_review') {
      result.status = 'ready_for_review';
    } else if (result.phases.patterns?.status === 'patterns_learned') {
      result.status = 'patterns_learned';
    } else if (result.phases.exploration.status === 'ready_for_pattern_learning') {
      result.status = 'needs_pattern_learning';
    } else if (result.auth?.strategy?.strategy === 'free_registration') {
      result.status = 'free_registration_available';
    } else if (result.phases.search?.resultsFound > 0) {
      result.status = 'has_relevant_content';
    } else {
      result.status = 'processed';
    }

    logger.info('Source processing complete', { name, status: result.status });

    return result;

  } catch (error) {
    logger.error('Source processing failed', { name, error: error.message });
    result.status = 'error';
    result.errors.push(error.message);
    return result;

  } finally {
    if (page) {
      await page.close();
    }
  }
}

/**
 * Process multiple sources from a seed file or state
 */
async function processSources(sources) {
  logger.info('Starting batch processing', { count: sources.length });

  const results = {
    total: sources.length,
    processed: 0,
    ready_for_review: 0,
    patterns_learned: 0,
    auth_required: 0,
    errors: 0,
    details: []
  };

  const sourcesToProcess = sources.slice(0, CONFIG.maxSourcesPerRun);

  for (const source of sourcesToProcess) {
    try {
      const result = await processSource(source);
      results.details.push(result);

      // Update counters
      results.processed++;
      if (result.status === 'ready_for_review') results.ready_for_review++;
      if (result.status === 'patterns_learned') results.patterns_learned++;
      if (result.status === 'credentials_required' || result.status === 'paid_access_required') results.auth_required++;
      if (result.status === 'error') results.errors++;

      // Mark seed as processed if we have an ID
      if (source.id) {
        await markSeedProcessed(source.id, result.status, {
          auth: result.auth?.strategy?.strategy,
          phases_completed: Object.keys(result.phases)
        });
      }

      // Delay between sources
      await delay(CONFIG.delayBetweenSources);

    } catch (error) {
      logger.error('Failed to process source', { name: source.name, error: error.message });
      results.errors++;
      results.details.push({
        name: source.name,
        url: source.url,
        status: 'error',
        errors: [error.message]
      });
    }
  }

  return results;
}

/**
 * Show pipeline status
 */
async function showStatus() {
  try {
    const { data: stats } = await from('nextsource_dashboard_stats').select('*').single();

    if (stats) {
      console.log('\n=== NextBid Sources Pipeline Status ===\n');
      console.log(`Seeds pending:        ${stats.seeds_pending || 0}`);
      console.log(`Seeds found:          ${stats.seeds_found || 0}`);
      console.log(`Explorations ready:   ${stats.explorations_ready || 0}`);
      console.log(`Candidates learning:  ${stats.candidates_learning || 0}`);
      console.log(`Ready for review:     ${stats.candidates_review || 0}`);
      console.log(`Approved:             ${stats.candidates_approved || 0}`);
      console.log(`Promoted:             ${stats.sources_promoted || 0}`);
      console.log(`Relevant opps found:  ${stats.relevant_opps_found || 0}`);
      console.log('');
    } else {
      console.log('No status data available - run migrations first');
    }
  } catch (error) {
    if (error.code === '42P01') {
      console.log('Tables not created yet. Run migrations first:');
      console.log('  psql $DATABASE_URL -f migrations/001_create_tables.sql');
    } else {
      console.error('Error getting status:', error.message);
    }
  }
}

/**
 * CLI entry point
 */
async function main() {
  const args = process.argv.slice(2);

  try {
    // Parse command line arguments
    if (args.includes('--status')) {
      await showStatus();
      return;
    }

    if (args.includes('--help') || args.includes('-h')) {
      console.log(`
NextBid Sources - AI-driven source finder and authenticator

Usage:
  node index.js                     Process all pending sources
  node index.js --url <url>         Process single URL
  node index.js --state <state>     Process sources by state (e.g., CA)
  node index.js --file <file>       Process sources from JSON file
  node index.js --status            Show pipeline status
  node index.js --help              Show this help

Environment variables:
  TRADELINE               Tradeline to check relevance (default: security)
  MAX_SOURCES_PER_RUN     Max sources to process per run (default: 10)
  DELAY_BETWEEN_SOURCES   Delay in ms between sources (default: 5000)
  ANTHROPIC_API_KEY       Claude API key for AI analysis
  SUPABASE_URL            Supabase database URL
  SUPABASE_KEY            Supabase API key
`);
      return;
    }

    let sources = [];

    // Single URL mode
    const urlIndex = args.indexOf('--url');
    if (urlIndex !== -1 && args[urlIndex + 1]) {
      const url = args[urlIndex + 1];
      logger.info('Processing single URL', { url });

      const result = await processSource({ url, name: new URL(url).hostname });

      console.log('\n=== Processing Result ===');
      console.log(JSON.stringify(result, null, 2));
      return;
    }

    // State mode
    const stateIndex = args.indexOf('--state');
    if (stateIndex !== -1 && args[stateIndex + 1]) {
      const state = args[stateIndex + 1].toUpperCase();
      logger.info('Loading sources for state', { state });
      sources = await loadSeedsByState(state);
    }

    // File mode
    const fileIndex = args.indexOf('--file');
    if (fileIndex !== -1 && args[fileIndex + 1]) {
      const filename = args[fileIndex + 1];
      logger.info('Loading sources from file', { filename });
      sources = loadFromJson(filename);
    }

    // Default: load CA sources
    if (sources.length === 0) {
      const defaultFile = path.join(__dirname, 'data', 'ca-sources.json');
      logger.info('Loading default CA sources', { file: defaultFile });
      sources = loadFromJson('ca-sources.json');
    }

    if (sources.length === 0) {
      logger.warn('No sources found to process');
      console.log('No sources found. Use --file or --url to specify sources.');
      return;
    }

    // Filter to sources with URLs
    sources = sources.filter(s => s.url || s.portal_url);
    logger.info('Sources loaded', { count: sources.length });

    // Process sources
    const results = await processSources(sources);

    // Print summary
    console.log('\n=== Processing Summary ===');
    console.log(`Total processed:      ${results.processed}/${results.total}`);
    console.log(`Ready for review:     ${results.ready_for_review}`);
    console.log(`Patterns learned:     ${results.patterns_learned}`);
    console.log(`Auth required:        ${results.auth_required}`);
    console.log(`Errors:               ${results.errors}`);

    if (results.ready_for_review > 0) {
      console.log('\nSources ready for review:');
      results.details
        .filter(d => d.status === 'ready_for_review')
        .forEach(d => console.log(`  - ${d.name}: ${d.url}`));
    }

  } catch (error) {
    logger.error('Fatal error', { error: error.message });
    console.error('Error:', error.message);
    process.exit(1);

  } finally {
    await closeBrowser();
  }
}

// Run if called directly
if (require.main === module) {
  main();
}

module.exports = {
  processSource,
  processSources,
  showStatus,
  CONFIG
};
