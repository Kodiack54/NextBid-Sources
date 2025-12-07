/**
 * Web Searcher Module
 *
 * Proactively searches for procurement portals for seed entities.
 * Uses web search to find portal URLs, then passes to Explorer.
 *
 * This is the "proactive" arm of source discovery (vs reactive from PP links)
 */

const { Logger } = require('../shared/logger');
const { newPage, delay, closeBrowser } = require('../shared/browser');
const { from } = require('../shared/db');
const { loadSeedsByState, generateSearchQueries, generatePotentialUrls, markSeedProcessed } = require('./seedLoader');
const { exploreUrl } = require('./explorer');

const logger = new Logger('WebSearcher');

/**
 * Search engines to try (in order of preference)
 */
const SEARCH_ENGINES = {
  duckduckgo: {
    url: 'https://duckduckgo.com/',
    inputSelector: 'input[name="q"]',
    submitSelector: 'button[type="submit"]',
    resultSelector: 'article[data-testid="result"]',
    linkSelector: 'a[data-testid="result-title-a"]',
    waitFor: 'article'
  },
  google: {
    url: 'https://www.google.com/',
    inputSelector: 'input[name="q"]',
    submitSelector: 'input[name="btnK"]',
    resultSelector: 'div.g',
    linkSelector: 'a',
    waitFor: 'div.g'
  }
};

/**
 * Domains to skip (aggregators, not actual procurement portals)
 */
const SKIP_DOMAINS = [
  'publicpurchase.com',
  'bidnet.com',
  'bidnetdirect.com',
  'govwin.com',
  'sam.gov', // We have SAM.gov already
  'grants.gov',
  'usaspending.gov',
  'fpds.gov',
  'wikipedia.org',
  'linkedin.com',
  'facebook.com',
  'twitter.com',
  'youtube.com',
  'yelp.com'
];

/**
 * Domains that indicate a real procurement portal
 */
const PORTAL_INDICATORS = [
  '.gov',
  '.org',
  'procurement',
  'purchasing',
  'bids',
  'rfp',
  'vendor',
  'supplier',
  'planetbids',
  'opengov',
  'bonfire',
  'ionwave',
  'periscope'
];

/**
 * Search for a seed entity's procurement portal
 *
 * @param {object} seed - Seed entity to search for
 * @returns {object} - Search results
 */
async function searchForPortal(seed) {
  logger.info('Searching for portal', { name: seed.name, type: seed.type });

  let page = null;
  const results = {
    seed,
    queries: [],
    urls_found: [],
    best_match: null,
    status: 'not_found'
  };

  try {
    page = await newPage();

    // First, try direct URL patterns
    const directUrls = generatePotentialUrls(seed);
    for (const url of directUrls) {
      logger.debug('Trying direct URL', { url });
      const isValid = await tryDirectUrl(page, url);
      if (isValid) {
        results.urls_found.push({ url, source: 'direct_pattern', confidence: 0.9 });
      }
    }

    // If no direct hits, do web search
    if (results.urls_found.length === 0) {
      const queries = generateSearchQueries(seed);
      results.queries = queries;

      for (const query of queries.slice(0, 3)) { // Try up to 3 queries
        logger.info('Running search query', { query });

        const searchResults = await runWebSearch(page, query);
        results.urls_found.push(...searchResults);

        if (searchResults.length > 0) {
          break; // Found something, stop searching
        }

        await delay(3000); // Don't hammer search engine
      }
    }

    // Filter and rank results
    const rankedResults = rankResults(results.urls_found, seed);

    if (rankedResults.length > 0) {
      results.best_match = rankedResults[0];
      results.status = 'found';
      results.urls_found = rankedResults;

      logger.info('Portal found', {
        name: seed.name,
        url: results.best_match.url,
        confidence: results.best_match.confidence
      });
    } else {
      results.status = 'not_found';
      logger.info('No portal found', { name: seed.name });
    }

    // Save search results to database
    await saveSearchResults(seed, results);

    return results;

  } catch (error) {
    logger.error('Search failed', { name: seed.name, error: error.message });
    results.status = 'error';
    results.error = error.message;
    return results;

  } finally {
    if (page) {
      await page.close();
    }
  }
}

/**
 * Try a direct URL to see if it's a valid procurement portal
 */
async function tryDirectUrl(page, url) {
  try {
    const response = await page.goto(url, {
      waitUntil: 'domcontentloaded',
      timeout: 10000
    });

    if (!response || response.status() >= 400) {
      return false;
    }

    // Check if page content looks like procurement
    const pageText = await page.evaluate(() => document.body.innerText.toLowerCase());

    const procurementTerms = ['bid', 'rfp', 'rfq', 'procurement', 'solicitation', 'opportunity', 'vendor'];
    const matchCount = procurementTerms.filter(term => pageText.includes(term)).length;

    return matchCount >= 2;

  } catch (error) {
    return false;
  }
}

/**
 * Run a web search and extract results
 */
async function runWebSearch(page, query) {
  const results = [];
  const engine = SEARCH_ENGINES.duckduckgo;

  try {
    await page.goto(engine.url, { waitUntil: 'networkidle2', timeout: 30000 });
    await delay(1000);

    // Enter search query
    await page.type(engine.inputSelector, query, { delay: 50 });
    await delay(500);

    // Submit search
    await page.keyboard.press('Enter');
    await delay(3000);

    // Wait for results
    try {
      await page.waitForSelector(engine.resultSelector, { timeout: 10000 });
    } catch (e) {
      logger.warn('No search results found');
      return results;
    }

    // Extract result links
    const links = await page.evaluate((config) => {
      const results = [];
      const elements = document.querySelectorAll(config.resultSelector);

      elements.forEach(el => {
        const linkEl = el.querySelector(config.linkSelector);
        if (linkEl) {
          results.push({
            url: linkEl.href,
            title: linkEl.innerText?.trim(),
            snippet: el.innerText?.substring(0, 200)
          });
        }
      });

      return results;
    }, engine);

    // Filter results
    for (const link of links.slice(0, 10)) {
      if (isValidPortalUrl(link.url)) {
        results.push({
          url: link.url,
          title: link.title,
          snippet: link.snippet,
          source: 'web_search',
          confidence: calculateConfidence(link)
        });
      }
    }

  } catch (error) {
    logger.error('Web search failed', { error: error.message });
  }

  return results;
}

/**
 * Check if URL looks like a valid procurement portal
 */
function isValidPortalUrl(url) {
  if (!url) return false;

  const urlLower = url.toLowerCase();

  // Skip known aggregators
  for (const skip of SKIP_DOMAINS) {
    if (urlLower.includes(skip)) return false;
  }

  // Must have at least one portal indicator
  return PORTAL_INDICATORS.some(indicator => urlLower.includes(indicator));
}

/**
 * Calculate confidence score for a search result
 */
function calculateConfidence(result) {
  let score = 0.5; // Base score

  const urlLower = result.url.toLowerCase();
  const titleLower = (result.title || '').toLowerCase();
  const snippetLower = (result.snippet || '').toLowerCase();
  const combined = urlLower + ' ' + titleLower + ' ' + snippetLower;

  // Boost for .gov domain
  if (urlLower.includes('.gov')) score += 0.2;

  // Boost for procurement terms in URL
  if (urlLower.includes('bids') || urlLower.includes('procurement') || urlLower.includes('purchasing')) {
    score += 0.15;
  }

  // Boost for procurement terms in title/snippet
  const procurementTerms = ['bid', 'rfp', 'procurement', 'solicitation', 'vendor registration'];
  const matches = procurementTerms.filter(term => combined.includes(term)).length;
  score += matches * 0.05;

  // Known platforms get a boost
  if (urlLower.includes('planetbids') || urlLower.includes('opengov') || urlLower.includes('bonfire')) {
    score += 0.1;
  }

  return Math.min(score, 1.0);
}

/**
 * Rank and deduplicate results
 */
function rankResults(results, seed) {
  // Deduplicate by domain
  const byDomain = new Map();

  for (const result of results) {
    try {
      const domain = new URL(result.url).hostname;

      if (!byDomain.has(domain) || byDomain.get(domain).confidence < result.confidence) {
        byDomain.set(domain, result);
      }
    } catch (e) {
      // Invalid URL, skip
    }
  }

  // Convert to array and sort by confidence
  return Array.from(byDomain.values())
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 5); // Top 5 results
}

/**
 * Save search results to database
 */
async function saveSearchResults(seed, results) {
  try {
    // Update seed status
    if (seed.id) {
      await markSeedProcessed(seed.id, results.status, {
        urls_found: results.urls_found.length,
        best_match: results.best_match?.url
      });
    }

    // Cache search results
    for (const query of results.queries) {
      await from('nextsource_web_search_results').upsert({
        query,
        seed_entity_id: seed.id,
        results: results.urls_found,
        result_count: results.urls_found.length,
        searched_at: new Date().toISOString()
      }, { onConflict: 'query' });
    }

  } catch (error) {
    if (error.code !== '42P01') { // Ignore if tables don't exist
      logger.error('Failed to save search results', { error: error.message });
    }
  }
}

/**
 * Search and explore - full pipeline for a seed
 */
async function searchAndExplore(seed, tradeline = 'security') {
  logger.info('Starting search and explore', { name: seed.name });

  // Step 1: Search for portal
  const searchResult = await searchForPortal(seed);

  if (searchResult.status !== 'found' || !searchResult.best_match) {
    return {
      seed,
      status: 'no_portal_found',
      searchResult
    };
  }

  // Step 2: Explore the found portal
  const exploration = await exploreUrl(
    searchResult.best_match.url,
    'web_search',
    {
      seed_name: seed.name,
      seed_type: seed.type,
      seed_state: seed.state,
      search_confidence: searchResult.best_match.confidence
    }
  );

  return {
    seed,
    status: exploration.status,
    searchResult,
    exploration
  };
}

/**
 * Run search cycle for all pending seeds in a state
 */
async function runSearchCycle(state = 'CA', limit = 10) {
  logger.info('Starting search cycle', { state, limit });

  const seeds = await loadSeedsByState(state);
  const pendingSeeds = seeds.filter(s => !s.status || s.status === 'pending').slice(0, limit);

  if (pendingSeeds.length === 0) {
    logger.info('No pending seeds to process');
    return { status: 'no_seeds', processed: 0 };
  }

  const results = [];

  for (const seed of pendingSeeds) {
    try {
      const result = await searchAndExplore(seed);
      results.push(result);

      // Don't hammer servers
      await delay(5000);

    } catch (error) {
      logger.error('Failed to process seed', { name: seed.name, error: error.message });
      results.push({ seed, status: 'error', error: error.message });
    }
  }

  await closeBrowser();

  const summary = {
    processed: results.length,
    found: results.filter(r => r.status === 'ready_for_pattern_learning' || r.status === 'explored').length,
    not_found: results.filter(r => r.status === 'no_portal_found').length,
    errors: results.filter(r => r.status === 'error').length
  };

  logger.info('Search cycle complete', summary);

  return { status: 'complete', summary, results };
}

module.exports = {
  searchForPortal,
  searchAndExplore,
  runSearchCycle,
  SKIP_DOMAINS,
  PORTAL_INDICATORS
};
