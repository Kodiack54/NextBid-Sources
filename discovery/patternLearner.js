/**
 * Pattern Learner Module - Phase 2
 *
 * "How do I use this site?" - Takes an explored domain and tries to:
 * 1. Find the listing page (all bids)
 * 2. Identify repeating DOM patterns
 * 3. Build selectors that work across multiple items
 * 4. Create a draft source config
 */

const { Logger } = require('../shared/logger');
const { newPage, takeSnapshot, delay } = require('../shared/browser');
const { analyzeListPattern, analyzePageStructure } = require('../shared/aiClient');
const { from } = require('../shared/db');
const path = require('path');

const logger = new Logger('PatternLearner');

const SNAPSHOT_DIR = process.env.SNAPSHOT_DIR || path.join(__dirname, '..', 'snapshots');

/**
 * Common navigation patterns to find listing pages
 */
const LISTING_PAGE_PATTERNS = [
  // URL patterns to try
  '/bids',
  '/opportunities',
  '/procurement',
  '/rfp',
  '/solicitations',
  '/tenders',
  '/bid-opportunities',
  '/open-bids',
  '/current-bids',
  '/active-bids',
  '/vendors/bids',
  '/purchasing/bids'
];

/**
 * Link text patterns that might lead to listing pages
 */
const LISTING_LINK_PATTERNS = [
  /view\s*all\s*(bids|opportunities|solicitations)/i,
  /browse\s*(bids|opportunities)/i,
  /current\s*(bids|opportunities|rfp)/i,
  /open\s*(bids|opportunities)/i,
  /active\s*(bids|solicitations)/i,
  /bid\s*list/i,
  /opportunities?\s*list/i,
  /back\s*to\s*(list|search|results)/i,
  /all\s*(bids|opportunities)/i,
  /procurement\s*(opportunities|list)/i
];

/**
 * Learn patterns for a candidate source
 *
 * @param {string} explorationId - ID of the exploration record
 * @param {object} exploration - The exploration record with initial analysis
 */
async function learnPatterns(explorationId, exploration) {
  logger.info('Starting pattern learning', {
    domain: exploration.domain,
    initialPageType: exploration.page_type
  });

  let page = null;

  try {
    page = await newPage();

    // Step 1: Find the listing page
    const listingPageUrl = await findListingPage(page, exploration);

    if (!listingPageUrl) {
      logger.warn('Could not find listing page', { domain: exploration.domain });
      await updateExplorationStatus(explorationId, 'no_listing_found');
      return { status: 'no_listing_found' };
    }

    logger.info('Found listing page', { url: listingPageUrl });

    // Step 2: Navigate to listing page and analyze
    await page.goto(listingPageUrl, { waitUntil: 'networkidle2', timeout: 30000 });
    await delay(3000);

    // Take snapshot of listing page
    const listSnapshot = await takeSnapshot(page, SNAPSHOT_DIR);

    // Step 3: AI analyzes the list pattern
    const listPattern = await analyzeListPattern(listSnapshot.pageHtml, listingPageUrl);

    if (!listPattern || listPattern.item_count_found < 3) {
      logger.warn('Could not identify list pattern', { domain: exploration.domain });
      await updateExplorationStatus(explorationId, 'pattern_unclear');
      return { status: 'pattern_unclear', listingPageUrl };
    }

    logger.info('List pattern identified', {
      itemSelector: listPattern.item_selector,
      itemCount: listPattern.item_count_found,
      confidence: listPattern.confidence
    });

    // Step 4: Validate the pattern by extracting items
    const extractedItems = await validateListPattern(page, listPattern);

    if (extractedItems.length < 2) {
      logger.warn('Pattern validation failed - too few items extracted');
      await updateExplorationStatus(explorationId, 'pattern_validation_failed');
      return { status: 'pattern_validation_failed', listPattern };
    }

    logger.info('Pattern validated', { itemsExtracted: extractedItems.length });

    // Step 5: Visit a detail page and analyze its structure
    const detailPattern = await learnDetailPattern(page, extractedItems[0]);

    // Step 6: Save learned patterns
    const candidateSource = await saveCandidateSource(exploration, {
      listingPageUrl,
      listPattern,
      detailPattern,
      sampleItems: extractedItems.slice(0, 5),
      listSnapshot
    });

    logger.info('Pattern learning complete', {
      domain: exploration.domain,
      candidateSourceId: candidateSource?.id
    });

    return {
      status: 'patterns_learned',
      listingPageUrl,
      listPattern,
      detailPattern,
      sampleItems: extractedItems,
      candidateSourceId: candidateSource?.id
    };

  } catch (error) {
    logger.error('Pattern learning failed', {
      domain: exploration.domain,
      error: error.message
    });

    await updateExplorationStatus(explorationId, 'pattern_learning_error', error.message);
    return { status: 'error', error: error.message };

  } finally {
    if (page) {
      await page.close();
    }
  }
}

/**
 * Find the listing page URL
 */
async function findListingPage(page, exploration) {
  const baseUrl = new URL(exploration.initial_url);
  const domain = `${baseUrl.protocol}//${baseUrl.hostname}`;

  // If we already have navigation clues from AI analysis, try those first
  if (exploration.navigation_clues?.list_page_url) {
    const clueUrl = exploration.navigation_clues.list_page_url;
    if (await tryUrl(page, clueUrl.startsWith('http') ? clueUrl : domain + clueUrl)) {
      return page.url();
    }
  }

  // If the initial page is already a list, use it
  if (exploration.page_type === 'bid_list') {
    if (await tryUrl(page, exploration.initial_url)) {
      return page.url();
    }
  }

  // Try common URL patterns
  for (const pattern of LISTING_PAGE_PATTERNS) {
    const testUrl = domain + pattern;
    logger.debug('Trying URL pattern', { url: testUrl });

    if (await tryUrl(page, testUrl)) {
      // Verify it's actually a listing page
      const isListing = await checkIfListingPage(page);
      if (isListing) {
        return page.url();
      }
    }
  }

  // Try finding links on the initial page
  await page.goto(exploration.initial_url, { waitUntil: 'networkidle2', timeout: 30000 });
  await delay(2000);

  const listingLink = await findListingLink(page);
  if (listingLink) {
    if (await tryUrl(page, listingLink)) {
      return page.url();
    }
  }

  return null;
}

/**
 * Try navigating to a URL, return true if successful
 */
async function tryUrl(page, url) {
  try {
    const response = await page.goto(url, {
      waitUntil: 'networkidle2',
      timeout: 15000
    });

    return response && response.status() < 400;
  } catch (error) {
    return false;
  }
}

/**
 * Check if the current page looks like a listing page
 */
async function checkIfListingPage(page) {
  try {
    // Look for multiple similar elements (table rows, cards, list items)
    const counts = await page.evaluate(() => {
      return {
        tableRows: document.querySelectorAll('table tbody tr').length,
        cards: document.querySelectorAll('[class*="card"], [class*="item"], [class*="bid"]').length,
        listItems: document.querySelectorAll('ul li, ol li').length,
        links: document.querySelectorAll('a[href*="bid"], a[href*="opportunity"], a[href*="rfp"]').length
      };
    });

    // If we find multiple repeating elements, it's likely a listing
    return counts.tableRows >= 5 ||
           counts.cards >= 5 ||
           counts.links >= 5;
  } catch (error) {
    return false;
  }
}

/**
 * Find a link that might lead to listing page
 */
async function findListingLink(page) {
  try {
    const links = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('a')).map(a => ({
        href: a.href,
        text: a.innerText.trim()
      }));
    });

    for (const link of links) {
      for (const pattern of LISTING_LINK_PATTERNS) {
        if (pattern.test(link.text)) {
          return link.href;
        }
      }
    }

    return null;
  } catch (error) {
    return null;
  }
}

/**
 * Validate the list pattern by extracting items
 */
async function validateListPattern(page, listPattern) {
  try {
    const items = await page.evaluate((pattern) => {
      const container = document.querySelector(pattern.list_container_selector) || document.body;
      const elements = container.querySelectorAll(pattern.item_selector);

      return Array.from(elements).slice(0, 10).map(el => {
        const item = {};

        // Extract each field
        for (const [fieldName, config] of Object.entries(pattern.fields || {})) {
          try {
            const fieldEl = el.querySelector(config.selector);
            if (fieldEl) {
              item[fieldName] = config.attribute === 'href' ?
                fieldEl.href :
                fieldEl.innerText?.trim();
            }
          } catch (e) {
            // Field not found
          }
        }

        return item;
      }).filter(item => Object.keys(item).length > 0);
    }, listPattern);

    return items;
  } catch (error) {
    logger.error('Failed to validate pattern', { error: error.message });
    return [];
  }
}

/**
 * Learn the detail page pattern
 */
async function learnDetailPattern(page, sampleItem) {
  if (!sampleItem.detail_link) {
    logger.warn('No detail link in sample item');
    return null;
  }

  try {
    await page.goto(sampleItem.detail_link, { waitUntil: 'networkidle2', timeout: 30000 });
    await delay(2000);

    const pageText = await page.evaluate(() => document.body.innerText);
    const detailAnalysis = await analyzePageStructure(pageText, sampleItem.detail_link);

    return {
      url_pattern: sampleItem.detail_link,
      fields: detailAnalysis?.fields_found,
      page_type: detailAnalysis?.page_type
    };
  } catch (error) {
    logger.error('Failed to learn detail pattern', { error: error.message });
    return null;
  }
}

/**
 * Save candidate source to database
 */
async function saveCandidateSource(exploration, patterns) {
  try {
    const record = {
      domain: exploration.domain,
      exploration_id: exploration.id,
      name: generateSourceName(exploration.domain),
      display_name: generateDisplayName(exploration.domain),
      platform_guess: exploration.platform_guess,

      // URLs
      listing_url: patterns.listingPageUrl,
      initial_url: exploration.initial_url,

      // Learned patterns
      list_pattern: patterns.listPattern,
      detail_pattern: patterns.detailPattern,
      sample_items: patterns.sampleItems,

      // Status
      status: 'patterns_learned',
      tradeline_relevance: exploration.tradeline_relevance,

      // Metadata
      discovered_via: exploration.discovered_via,
      created_at: new Date().toISOString()
    };

    const { data, error } = await from('nextsource_candidate_sources').insert(record).select();

    if (error) {
      if (error.code === '42P01') {
        logger.warn('nextsource_candidate_sources table does not exist');
        return null;
      }
      throw error;
    }

    // Update exploration to link to candidate source
    await from('nextsource_explorations')
      .update({
        status: 'promoted_to_candidate',
        candidate_source_id: data[0].id
      })
      .eq('id', exploration.id);

    return data[0];
  } catch (error) {
    logger.error('Failed to save candidate source', { error: error.message });
    return null;
  }
}

/**
 * Update exploration status
 */
async function updateExplorationStatus(explorationId, status, errorMessage = null) {
  try {
    await from('nextsource_explorations')
      .update({
        status,
        error_message: errorMessage,
        updated_at: new Date().toISOString()
      })
      .eq('id', explorationId);
  } catch (error) {
    logger.error('Failed to update exploration status', { error: error.message });
  }
}

/**
 * Generate a source ID from domain
 */
function generateSourceName(domain) {
  return domain
    .replace(/^(www\.)?/, '')
    .replace(/\.(gov|org|com|net)$/, '')
    .replace(/\./g, '_')
    .replace(/-/g, '_')
    .toLowerCase();
}

/**
 * Generate a display name from domain
 */
function generateDisplayName(domain) {
  const name = domain
    .replace(/^(www\.)?/, '')
    .replace(/\.(gov|org|com|net)$/, '')
    .replace(/bids?\./i, '')
    .replace(/procurement\./i, '');

  // Title case
  return name
    .split(/[.\-_]/)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

module.exports = {
  learnPatterns
};
