/**
 * Extractor Module - Phase 4
 *
 * Uses learned patterns to extract actual opportunity data from a listing page.
 * This is the "harvest" phase - we have the selectors, now get the data.
 *
 * Responsibilities:
 * 1. Navigate to the listing page
 * 2. Extract all visible opportunities using list patterns
 * 3. Optionally visit detail pages for additional fields
 * 4. Normalize and validate extracted data
 * 5. Return structured opportunity objects
 */

const { Logger } = require('../shared/logger');
const { newPage, takeSnapshot, delay, closeBrowser } = require('../shared/browser');
const path = require('path');

const logger = new Logger('Extractor');

const SNAPSHOT_DIR = process.env.SNAPSHOT_DIR || path.join(__dirname, '..', 'snapshots');

// Required fields for a valid opportunity
const REQUIRED_FIELDS = ['title'];  // Minimum - at least need a title

// Preferred fields (not required but valuable)
const PREFERRED_FIELDS = ['solicitation_number', 'due_date', 'agency', 'detail_link'];

// Maximum opportunities to extract in one pass (cost control)
const MAX_OPPORTUNITIES = parseInt(process.env.MAX_EXTRACT_OPPORTUNITIES) || 25;

// Maximum detail pages to visit (cost control)
const MAX_DETAIL_VISITS = parseInt(process.env.MAX_DETAIL_VISITS) || 5;

/**
 * Extract opportunities from a listing page using learned patterns
 *
 * @param {string} listingUrl - URL of the listing page
 * @param {object} listPattern - Learned list pattern from patternLearner
 * @param {object} options - Extraction options
 * @param {object} options.budgetTracker - BudgetTracker instance
 * @param {boolean} options.visitDetails - Whether to visit detail pages (default: false)
 * @param {object} options.detailPattern - Pattern for detail pages (if visiting)
 * @returns {object} - Extraction result with opportunities array
 */
async function extractOpportunities(listingUrl, listPattern, options = {}) {
  const {
    budgetTracker = null,
    visitDetails = false,
    detailPattern = null
  } = options;

  logger.info('Starting extraction', {
    listingUrl,
    hasListPattern: !!listPattern,
    visitDetails,
    hasBudgetTracker: !!budgetTracker
  });

  // Validate we have what we need
  if (!listPattern || !listPattern.item_selector) {
    logger.error('Invalid list pattern - missing item_selector');
    return {
      success: false,
      error: 'Invalid list pattern',
      opportunities: [],
      count: 0
    };
  }

  let page = null;

  try {
    // Check budget before starting
    if (budgetTracker) {
      const pageCheck = budgetTracker.canPerform('page');
      if (!pageCheck.allowed) {
        return {
          success: false,
          error: 'Budget exhausted',
          budgetReason: pageCheck.reason,
          opportunities: [],
          count: 0
        };
      }
    }

    page = await newPage();

    // Navigate to listing page
    logger.info('Navigating to listing page', { url: listingUrl });
    await page.goto(listingUrl, { waitUntil: 'networkidle2', timeout: 30000 });
    await delay(2000);

    // Record page visit
    if (budgetTracker) {
      budgetTracker.record('page', { url: listingUrl, pageType: 'listing_extraction' });
    }

    // Extract list items using patterns
    const rawItems = await extractListItems(page, listPattern);

    logger.info('Raw items extracted', { count: rawItems.length });

    if (rawItems.length === 0) {
      return {
        success: false,
        error: 'No items extracted - pattern may be incorrect',
        opportunities: [],
        count: 0,
        listingUrl,
        patternUsed: listPattern
      };
    }

    // Limit to max opportunities
    const itemsToProcess = rawItems.slice(0, MAX_OPPORTUNITIES);

    // Normalize and validate items
    let opportunities = itemsToProcess.map((item, index) => normalizeOpportunity(item, index, listingUrl));

    // Filter out invalid opportunities (must have at least title)
    opportunities = opportunities.filter(opp => opp.isValid);

    logger.info('Valid opportunities after normalization', {
      total: itemsToProcess.length,
      valid: opportunities.length
    });

    // Optionally visit detail pages for more data
    if (visitDetails && detailPattern && opportunities.length > 0) {
      opportunities = await enrichWithDetails(page, opportunities, detailPattern, budgetTracker);
    }

    // Calculate extraction quality score
    const qualityScore = calculateQualityScore(opportunities);

    // Apply tradeline filtering if configured
    const tradeline = options.tradeline || process.env.TRADELINE || null;
    let tradelineResults = null;

    if (tradeline && opportunities.length > 0) {
      const { filterOpportunities } = require('../shared/tradelineFilter');
      tradelineResults = filterOpportunities(
        opportunities.map(o => o.data),
        tradeline,
        10  // Low threshold - we want to see what's potentially relevant
      );
      logger.info('Tradeline filtering applied', {
        tradeline,
        relevant: tradelineResults.relevant.length,
        highRelevance: tradelineResults.highRelevance.length
      });
    }

    // Take snapshot of successful extraction
    let snapshot = null;
    if (opportunities.length > 0) {
      const canSnapshot = !budgetTracker || budgetTracker.canPerform('snapshot').allowed;
      if (canSnapshot) {
        snapshot = await takeSnapshot(page, SNAPSHOT_DIR);
        if (budgetTracker) {
          budgetTracker.record('snapshot');
        }
      }
    }

    return {
      success: opportunities.length > 0,
      opportunities: opportunities.map(o => o.data),  // Strip internal flags
      count: opportunities.length,
      totalFound: rawItems.length,
      listingUrl,
      qualityScore,
      fieldsCovered: getFieldsCovered(opportunities),
      tradeline: tradelineResults ? {
        name: tradeline,
        relevantCount: tradelineResults.relevant.length,
        highRelevanceCount: tradelineResults.highRelevance.length,
        relevantOpportunities: tradelineResults.relevant
      } : null,
      snapshot,
      extractedAt: new Date().toISOString()
    };

  } catch (error) {
    logger.error('Extraction failed', { error: error.message });
    return {
      success: false,
      error: error.message,
      opportunities: [],
      count: 0,
      listingUrl
    };

  } finally {
    if (page) {
      await page.close();
    }
  }
}

/**
 * Extract list items from page using learned pattern
 */
async function extractListItems(page, listPattern) {
  try {
    const items = await page.evaluate((pattern) => {
      const results = [];

      // Find container (or use body)
      const container = pattern.list_container_selector
        ? document.querySelector(pattern.list_container_selector)
        : document.body;

      if (!container) {
        return results;
      }

      // Find all items
      const elements = container.querySelectorAll(pattern.item_selector);

      for (const el of elements) {
        const item = {};

        // Extract each field using learned selectors
        for (const [fieldName, config] of Object.entries(pattern.fields || {})) {
          try {
            const fieldEl = config.selector
              ? el.querySelector(config.selector)
              : el;

            if (fieldEl) {
              if (config.attribute === 'href') {
                item[fieldName] = fieldEl.href || fieldEl.getAttribute('href');
              } else if (config.attribute === 'innerText' || !config.attribute) {
                item[fieldName] = fieldEl.innerText?.trim();
              } else {
                item[fieldName] = fieldEl.getAttribute(config.attribute);
              }
            }
          } catch (e) {
            // Field extraction failed, continue
          }
        }

        // Only include items with at least some data
        if (Object.keys(item).length > 0) {
          results.push(item);
        }
      }

      return results;
    }, listPattern);

    return items;

  } catch (error) {
    logger.error('Failed to extract list items', { error: error.message });
    return [];
  }
}

/**
 * Normalize an extracted item into a standard opportunity format
 */
function normalizeOpportunity(rawItem, index, sourceUrl) {
  const data = {
    // Core fields
    title: cleanText(rawItem.title) || null,
    solicitation_number: cleanText(rawItem.solicitation_number || rawItem.bid_number || rawItem.rfp_number) || null,
    due_date: parseDate(rawItem.due_date || rawItem.closing_date || rawItem.deadline),
    agency: cleanText(rawItem.agency || rawItem.department || rawItem.organization) || null,
    description: cleanText(rawItem.description || rawItem.summary) || null,

    // Links
    detail_link: normalizeUrl(rawItem.detail_link || rawItem.link || rawItem.href, sourceUrl),

    // Category/classification
    category: cleanText(rawItem.category || rawItem.type) || null,
    status: cleanText(rawItem.status) || null,

    // Metadata
    _sourceUrl: sourceUrl,
    _extractionIndex: index,
    _rawData: rawItem
  };

  // Determine if this is a valid opportunity
  const isValid = !!data.title && data.title.length > 3;

  return {
    data,
    isValid,
    fieldsPresent: Object.keys(data).filter(k => !k.startsWith('_') && data[k] !== null)
  };
}

/**
 * Clean text - remove extra whitespace, normalize
 */
function cleanText(text) {
  if (!text || typeof text !== 'string') return null;
  return text
    .replace(/\s+/g, ' ')
    .replace(/[\r\n\t]/g, ' ')
    .trim()
    .substring(0, 500);  // Limit length
}

/**
 * Parse a date string into ISO format
 */
function parseDate(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return null;

  // Clean the string
  const cleaned = dateStr.trim();

  // Try direct parsing
  const parsed = new Date(cleaned);
  if (!isNaN(parsed.getTime())) {
    return parsed.toISOString();
  }

  // Try common formats
  // MM/DD/YYYY
  const mdyMatch = cleaned.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (mdyMatch) {
    const [, month, day, year] = mdyMatch;
    const date = new Date(year, month - 1, day);
    if (!isNaN(date.getTime())) {
      return date.toISOString();
    }
  }

  // YYYY-MM-DD
  const isoMatch = cleaned.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    const date = new Date(cleaned);
    if (!isNaN(date.getTime())) {
      return date.toISOString();
    }
  }

  // Return original string if we can't parse (for manual review)
  return cleaned;
}

/**
 * Normalize a URL - make it absolute if relative
 */
function normalizeUrl(url, baseUrl) {
  if (!url) return null;

  try {
    // If already absolute, return as-is
    if (url.startsWith('http://') || url.startsWith('https://')) {
      return url;
    }

    // Make relative URL absolute
    const base = new URL(baseUrl);
    return new URL(url, base).href;

  } catch (error) {
    return url;  // Return as-is if we can't parse
  }
}

/**
 * Enrich opportunities by visiting detail pages
 */
async function enrichWithDetails(page, opportunities, detailPattern, budgetTracker) {
  const enriched = [];
  let detailsVisited = 0;

  for (const opp of opportunities) {
    // Check if we should visit this detail page
    if (detailsVisited >= MAX_DETAIL_VISITS) {
      enriched.push(opp);
      continue;
    }

    if (!opp.data.detail_link) {
      enriched.push(opp);
      continue;
    }

    // Check budget
    if (budgetTracker) {
      const pageCheck = budgetTracker.canPerform('page');
      if (!pageCheck.allowed) {
        logger.warn('Budget exhausted during detail enrichment');
        enriched.push(opp);
        continue;
      }
    }

    try {
      logger.debug('Visiting detail page', { url: opp.data.detail_link });

      await page.goto(opp.data.detail_link, { waitUntil: 'networkidle2', timeout: 20000 });
      await delay(1500);

      if (budgetTracker) {
        budgetTracker.record('page', { url: opp.data.detail_link, pageType: 'detail' });
      }

      // Extract detail fields
      const detailData = await extractDetailFields(page, detailPattern);

      // Merge detail data into opportunity (detail data takes precedence for empty fields)
      const mergedData = { ...opp.data };
      for (const [key, value] of Object.entries(detailData)) {
        if (value && (!mergedData[key] || mergedData[key] === null)) {
          mergedData[key] = value;
        }
      }

      enriched.push({
        ...opp,
        data: mergedData,
        detailVisited: true
      });

      detailsVisited++;

    } catch (error) {
      logger.warn('Failed to visit detail page', { url: opp.data.detail_link, error: error.message });
      enriched.push(opp);
    }
  }

  logger.info('Detail enrichment complete', { visited: detailsVisited, total: opportunities.length });
  return enriched;
}

/**
 * Extract fields from a detail page
 */
async function extractDetailFields(page, detailPattern) {
  try {
    if (!detailPattern || !detailPattern.fields) {
      // No pattern - try to extract based on common field names
      return await page.evaluate(() => {
        const text = document.body.innerText;
        const result = {};

        // Look for common patterns in text
        const descMatch = text.match(/(?:description|summary|overview)[:\s]*([^\n]{20,500})/i);
        if (descMatch) result.description = descMatch[1].trim();

        const dueDateMatch = text.match(/(?:due date|closing date|deadline)[:\s]*([^\n]{5,50})/i);
        if (dueDateMatch) result.due_date = dueDateMatch[1].trim();

        const agencyMatch = text.match(/(?:agency|department|organization)[:\s]*([^\n]{5,100})/i);
        if (agencyMatch) result.agency = agencyMatch[1].trim();

        return result;
      });
    }

    // Use provided pattern
    return await page.evaluate((pattern) => {
      const result = {};

      for (const [fieldName, config] of Object.entries(pattern.fields || {})) {
        try {
          const el = document.querySelector(config.selector);
          if (el) {
            result[fieldName] = el.innerText?.trim();
          }
        } catch (e) {
          // Field not found
        }
      }

      return result;
    }, detailPattern);

  } catch (error) {
    logger.warn('Failed to extract detail fields', { error: error.message });
    return {};
  }
}

/**
 * Calculate quality score for extraction (0-100)
 */
function calculateQualityScore(opportunities) {
  if (opportunities.length === 0) return 0;

  let totalScore = 0;

  for (const opp of opportunities) {
    let itemScore = 0;

    // Required field present = base score
    if (opp.data.title) itemScore += 30;

    // Preferred fields
    if (opp.data.solicitation_number) itemScore += 20;
    if (opp.data.due_date) itemScore += 20;
    if (opp.data.agency) itemScore += 15;
    if (opp.data.detail_link) itemScore += 10;
    if (opp.data.description) itemScore += 5;

    totalScore += Math.min(itemScore, 100);
  }

  return Math.round(totalScore / opportunities.length);
}

/**
 * Get list of fields that were successfully extracted
 */
function getFieldsCovered(opportunities) {
  const fieldCounts = {};

  for (const opp of opportunities) {
    for (const field of opp.fieldsPresent || []) {
      fieldCounts[field] = (fieldCounts[field] || 0) + 1;
    }
  }

  // Return fields that were present in at least 50% of opportunities
  const threshold = opportunities.length * 0.5;
  return Object.entries(fieldCounts)
    .filter(([field, count]) => count >= threshold)
    .map(([field]) => field);
}

// CLI support for testing
if (require.main === module) {
  const testUrl = process.argv[2];
  const testPattern = process.argv[3];

  if (!testUrl) {
    console.log('Usage: node extractor.js <listing_url> [pattern_json]');
    console.log('Example: node extractor.js https://example.gov/bids \'{"item_selector": "tr", "fields": {...}}\'');
    process.exit(1);
  }

  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

  const pattern = testPattern ? JSON.parse(testPattern) : {
    item_selector: 'table tbody tr',
    fields: {
      title: { selector: 'td:nth-child(1)', attribute: 'innerText' },
      detail_link: { selector: 'a', attribute: 'href' }
    }
  };

  extractOpportunities(testUrl, pattern)
    .then(result => {
      console.log('\n=== Extraction Result ===');
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.success ? 0 : 1);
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
  extractOpportunities,
  extractListItems,
  normalizeOpportunity,
  calculateQualityScore,
  REQUIRED_FIELDS,
  PREFERRED_FIELDS
};
