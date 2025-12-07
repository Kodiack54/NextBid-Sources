/**
 * Explorer Module - Phase 1
 *
 * "New portal spotted" - Takes a URL, explores it, takes snapshot,
 * tries to understand the structure.
 *
 * This is the entry point when:
 * 1. Public Purchase finds a secondary_url
 * 2. Web search finds a new procurement portal
 * 3. Manual URL submission
 */

const { Logger } = require('../shared/logger');
const { newPage, takeSnapshot, closeBrowser, delay } = require('../shared/browser');
const { analyzePageStructure, checkTradelineRelevance } = require('../shared/aiClient');
const { from } = require('../shared/db');
const path = require('path');

const logger = new Logger('Explorer');

const SNAPSHOT_DIR = process.env.SNAPSHOT_DIR || path.join(__dirname, '..', 'snapshots');

/**
 * Explore a new URL - the main entry point
 *
 * @param {string} url - The URL to explore
 * @param {string} source - Where this URL came from (public_purchase, web_search, manual)
 * @param {object} context - Additional context (e.g., original opportunity that linked here)
 */
async function exploreUrl(url, source = 'unknown', context = {}) {
  logger.info('Starting exploration', { url, source });

  let page = null;

  try {
    // Check if we've already explored this domain recently
    const domain = new URL(url).hostname;
    const existing = await checkExistingExploration(domain);

    if (existing) {
      logger.info('Domain already explored recently', { domain, exploredAt: existing.explored_at });
      return { status: 'already_explored', existing };
    }

    // Create new page and navigate
    page = await newPage();

    logger.info('Navigating to URL', { url });
    await page.goto(url, {
      waitUntil: 'networkidle2',
      timeout: 30000
    });

    // Wait for any dynamic content
    await delay(3000);

    // Take snapshot
    const snapshot = await takeSnapshot(page, SNAPSHOT_DIR);
    logger.info('Snapshot captured', { domain: snapshot.domain });

    // AI Analysis - understand page structure
    logger.info('Running AI analysis on page structure');
    const structureAnalysis = await analyzePageStructure(snapshot.pageText, url);

    if (!structureAnalysis) {
      logger.warn('AI analysis returned no results');
      await saveExploration(domain, url, source, context, snapshot, null, 'analysis_failed');
      return { status: 'analysis_failed', snapshot };
    }

    logger.info('Page analysis complete', {
      pageType: structureAnalysis.page_type,
      platform: structureAnalysis.platform_guess,
      confidence: structureAnalysis.confidence
    });

    // Check tradeline relevance
    const tradeline = process.env.TRADELINE || 'security';
    const relevance = await checkTradelineRelevance(snapshot.pageText, tradeline);

    logger.info('Tradeline relevance check', {
      tradeline,
      matchCount: relevance.matchCount,
      isRelevant: relevance.isRelevant,
      matches: relevance.matches.slice(0, 5)
    });

    // Determine next steps based on analysis
    const nextStatus = determineNextStatus(structureAnalysis, relevance);

    // Save exploration results
    const explorationRecord = await saveExploration(
      domain,
      url,
      source,
      context,
      snapshot,
      {
        structure: structureAnalysis,
        relevance
      },
      nextStatus
    );

    logger.info('Exploration complete', { domain, status: nextStatus });

    return {
      status: nextStatus,
      domain,
      analysis: structureAnalysis,
      relevance,
      explorationId: explorationRecord?.id,
      snapshot
    };

  } catch (error) {
    logger.error('Exploration failed', { url, error: error.message });

    // Try to save partial results
    try {
      const domain = new URL(url).hostname;
      await saveExploration(domain, url, source, context, null, null, 'error', error.message);
    } catch (saveError) {
      logger.error('Failed to save error state', { error: saveError.message });
    }

    return { status: 'error', error: error.message };

  } finally {
    if (page) {
      await page.close();
    }
  }
}

/**
 * Determine next status based on analysis results
 */
function determineNextStatus(analysis, relevance) {
  // If we can't identify basic fields, needs manual review
  const hasBasicFields = analysis.fields_found?.title?.found ||
                         analysis.fields_found?.solicitation_number?.found;

  if (!hasBasicFields) {
    return 'needs_manual';
  }

  // If it's a detail page and we have navigation clues, ready for pattern learning
  if (analysis.page_type === 'bid_detail' && analysis.navigation?.list_page_url) {
    return 'ready_for_pattern_learning';
  }

  // If it's already a list page, even better
  if (analysis.page_type === 'bid_list') {
    return 'ready_for_pattern_learning';
  }

  // If relevant to tradeline, worth investigating more
  if (relevance.isRelevant) {
    return 'needs_navigation_discovery';
  }

  // Low relevance, low priority
  return 'low_priority';
}

/**
 * Check if we've already explored this domain
 */
async function checkExistingExploration(domain) {
  try {
    const { data, error } = await from('nextsource_explorations')
      .select('*')
      .eq('domain', domain)
      .order('explored_at', { ascending: false })
      .limit(1);

    if (error) {
      // Table might not exist yet
      if (error.code === '42P01') return null;
      throw error;
    }

    if (data && data.length > 0) {
      const exploration = data[0];
      const hoursSince = (Date.now() - new Date(exploration.explored_at).getTime()) / (1000 * 60 * 60);

      // Re-explore if it's been more than 7 days
      if (hoursSince > 168) {
        return null;
      }

      return exploration;
    }

    return null;
  } catch (error) {
    logger.warn('Could not check existing exploration', { error: error.message });
    return null;
  }
}

/**
 * Save exploration results to database
 */
async function saveExploration(domain, url, source, context, snapshot, analysis, status, errorMessage = null) {
  try {
    const record = {
      domain,
      initial_url: url,
      discovered_via: source,
      discovery_context: context,
      snapshot_paths: snapshot ? {
        screenshot: snapshot.screenshotPath,
        text: snapshot.textPath,
        html: snapshot.htmlPath
      } : null,
      page_type: analysis?.structure?.page_type || null,
      platform_guess: analysis?.structure?.platform_guess || null,
      platform_confidence: analysis?.structure?.confidence || null,
      fields_found: analysis?.structure?.fields_found || null,
      navigation_clues: analysis?.structure?.navigation || null,
      tradeline_relevance: analysis?.relevance || null,
      status,
      error_message: errorMessage,
      explored_at: new Date().toISOString()
    };

    const { data, error } = await from('nextsource_explorations').insert(record).select();

    if (error) {
      // Table might not exist yet - log and continue
      if (error.code === '42P01') {
        logger.warn('nextsource_explorations table does not exist yet - run migrations');
        return null;
      }
      throw error;
    }

    return data?.[0];
  } catch (error) {
    logger.error('Failed to save exploration', { error: error.message });
    return null;
  }
}

/**
 * Process secondary URLs from Public Purchase discovery
 *
 * Called by NextBid when it finds secondary_sources in an opportunity
 */
async function processSecondaryUrl(secondaryUrl, originalOpportunity) {
  logger.info('Processing secondary URL from discovery', {
    url: secondaryUrl,
    originalSolicitation: originalOpportunity?.solicitation_number
  });

  return await exploreUrl(secondaryUrl, 'public_purchase', {
    original_solicitation: originalOpportunity?.solicitation_number,
    original_title: originalOpportunity?.opportunity_title,
    original_agency: originalOpportunity?.agency
  });
}

/**
 * Explore a URL from web search seeding
 */
async function processSearchResult(url, searchQuery, entityName) {
  logger.info('Processing URL from web search', {
    url,
    query: searchQuery,
    entity: entityName
  });

  return await exploreUrl(url, 'web_search', {
    search_query: searchQuery,
    entity_name: entityName
  });
}

// CLI support for testing
if (require.main === module) {
  const testUrl = process.argv[2];

  if (!testUrl) {
    console.log('Usage: node explorer.js <url>');
    console.log('Example: node explorer.js https://bids.cityofxyz.gov/opportunities/1234');
    process.exit(1);
  }

  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

  exploreUrl(testUrl, 'manual', { test: true })
    .then(result => {
      console.log('\n=== Exploration Result ===');
      console.log(JSON.stringify(result, null, 2));
      process.exit(0);
    })
    .catch(error => {
      console.error('Error:', error);
      process.exit(1);
    })
    .finally(() => {
      closeBrowser();
    });
}

module.exports = {
  exploreUrl,
  processSecondaryUrl,
  processSearchResult
};
