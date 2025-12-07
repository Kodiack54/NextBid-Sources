/**
 * Code Searcher Module
 *
 * Handles searching procurement portals using:
 * - NAICS codes (North American Industry Classification System)
 * - PSC codes (Product Service Codes)
 * - Keywords
 * - Category filters
 *
 * This module navigates to search pages and performs targeted searches
 * to find relevant opportunities.
 */

const { Logger } = require('../shared/logger');
const { delay } = require('../shared/browser');

const logger = new Logger('CodeSearcher');

/**
 * NAICS codes relevant to our tradelines
 */
const NAICS_CODES = {
  security: [
    { code: '561621', description: 'Security Systems Services (except Locksmiths)' },
    { code: '561612', description: 'Security Guards and Patrol Services' },
    { code: '334290', description: 'Other Communications Equipment Manufacturing' },
    { code: '238210', description: 'Electrical Contractors and Other Wiring Installation' },
    { code: '541330', description: 'Engineering Services' }
  ],
  lowvoltage: [
    { code: '238210', description: 'Electrical Contractors and Other Wiring Installation' },
    { code: '517311', description: 'Wired Telecommunications Carriers' },
    { code: '541512', description: 'Computer Systems Design Services' },
    { code: '238990', description: 'All Other Specialty Trade Contractors' }
  ],
  electrical: [
    { code: '238210', description: 'Electrical Contractors and Other Wiring Installation' },
    { code: '335311', description: 'Power, Distribution, and Specialty Transformer Manufacturing' },
    { code: '335999', description: 'All Other Miscellaneous Electrical Equipment' }
  ]
};

/**
 * PSC codes relevant to our tradelines
 */
const PSC_CODES = {
  security: [
    { code: 'J061', description: 'Maintenance of Alarm, Signal, and Security Detection Systems' },
    { code: '6350', description: 'Miscellaneous Alarm, Signal, and Security Detection Systems' },
    { code: 'G010', description: 'Security Guard and Security Patrol Services' },
    { code: '5850', description: 'Communication Security Equipment' }
  ],
  lowvoltage: [
    { code: '5895', description: 'Miscellaneous Communication Equipment' },
    { code: '5820', description: 'Radio and Television Communication Equipment' },
    { code: 'D301', description: 'IT and Telecom - Data Network Services' },
    { code: '6145', description: 'Wire and Cable, Electrical' }
  ],
  electrical: [
    { code: 'Y1JZ', description: 'Construction of Misc. Buildings - Electrical' },
    { code: '6110', description: 'Electrical Control Equipment' },
    { code: '6120', description: 'Electrical Transmission and Distribution Equipment' }
  ]
};

/**
 * Common search field selectors across different portal platforms
 */
const SEARCH_SELECTORS = {
  // Search input fields
  searchInput: [
    'input[name="search"]',
    'input[name="q"]',
    'input[name="keyword"]',
    'input[name="keywords"]',
    'input[name="searchText"]',
    'input#search',
    'input#keyword',
    'input.search-input',
    'input[placeholder*="search"]',
    'input[placeholder*="Search"]',
    'input[type="search"]'
  ],
  // NAICS code fields
  naicsInput: [
    'input[name="naics"]',
    'input[name="naicsCode"]',
    'input#naics',
    'select[name="naics"]',
    'input[placeholder*="NAICS"]'
  ],
  // PSC code fields
  pscInput: [
    'input[name="psc"]',
    'input[name="pscCode"]',
    'input#psc',
    'select[name="psc"]',
    'input[placeholder*="PSC"]'
  ],
  // Category/Classification dropdowns
  categorySelect: [
    'select[name="category"]',
    'select[name="classification"]',
    'select#category',
    'select.category-select'
  ],
  // Submit buttons
  submitButton: [
    'button[type="submit"]',
    'input[type="submit"]',
    'button.search-button',
    'button#search',
    'button:contains("Search")',
    'input[value="Search"]'
  ]
};

/**
 * Search a portal using various methods
 *
 * @param {object} page - Puppeteer page object
 * @param {string} tradeline - Tradeline to search for
 * @param {object} searchConfig - Portal's search configuration
 */
async function searchPortal(page, tradeline, searchConfig = {}) {
  logger.info('Starting portal search', { tradeline });

  const results = {
    searchMethod: null,
    query: null,
    resultsFound: 0,
    opportunities: [],
    errors: []
  };

  try {
    // Try different search methods in order of preference
    const searchMethods = [
      { name: 'naics', fn: () => searchByNAICS(page, tradeline) },
      { name: 'psc', fn: () => searchByPSC(page, tradeline) },
      { name: 'keyword', fn: () => searchByKeywords(page, tradeline) },
      { name: 'category', fn: () => searchByCategory(page, tradeline) }
    ];

    for (const method of searchMethods) {
      try {
        const searchResult = await method.fn();

        if (searchResult.success && searchResult.resultsFound > 0) {
          results.searchMethod = method.name;
          results.query = searchResult.query;
          results.resultsFound = searchResult.resultsFound;
          results.opportunities = searchResult.opportunities || [];
          logger.info('Search successful', { method: method.name, results: searchResult.resultsFound });
          break;
        }
      } catch (methodError) {
        results.errors.push({ method: method.name, error: methodError.message });
        logger.warn('Search method failed', { method: method.name, error: methodError.message });
      }
    }

    return results;

  } catch (error) {
    logger.error('Portal search failed', { error: error.message });
    results.errors.push({ method: 'all', error: error.message });
    return results;
  }
}

/**
 * Search by NAICS codes
 */
async function searchByNAICS(page, tradeline) {
  const codes = NAICS_CODES[tradeline] || NAICS_CODES.security;

  // Find NAICS input field
  const naicsSelector = await findSelector(page, SEARCH_SELECTORS.naicsInput);

  if (!naicsSelector) {
    // Try finding in general search
    const searchSelector = await findSelector(page, SEARCH_SELECTORS.searchInput);
    if (searchSelector) {
      // Search using NAICS code as keyword
      return await performKeywordSearch(page, searchSelector, codes[0].code);
    }
    throw new Error('No NAICS or search field found');
  }

  // Enter first NAICS code
  await page.type(naicsSelector, codes[0].code, { delay: 50 });
  await delay(500);

  // Submit search
  const submitSelector = await findSelector(page, SEARCH_SELECTORS.submitButton);
  if (submitSelector) {
    await page.click(submitSelector);
  } else {
    await page.keyboard.press('Enter');
  }

  await delay(3000);

  // Count results
  const resultsCount = await countSearchResults(page);

  return {
    success: true,
    query: `NAICS: ${codes[0].code}`,
    resultsFound: resultsCount
  };
}

/**
 * Search by PSC codes
 */
async function searchByPSC(page, tradeline) {
  const codes = PSC_CODES[tradeline] || PSC_CODES.security;

  // Find PSC input field
  const pscSelector = await findSelector(page, SEARCH_SELECTORS.pscInput);

  if (!pscSelector) {
    // Try finding in general search
    const searchSelector = await findSelector(page, SEARCH_SELECTORS.searchInput);
    if (searchSelector) {
      return await performKeywordSearch(page, searchSelector, codes[0].code);
    }
    throw new Error('No PSC or search field found');
  }

  await page.type(pscSelector, codes[0].code, { delay: 50 });
  await delay(500);

  const submitSelector = await findSelector(page, SEARCH_SELECTORS.submitButton);
  if (submitSelector) {
    await page.click(submitSelector);
  } else {
    await page.keyboard.press('Enter');
  }

  await delay(3000);

  const resultsCount = await countSearchResults(page);

  return {
    success: true,
    query: `PSC: ${codes[0].code}`,
    resultsFound: resultsCount
  };
}

/**
 * Search by keywords
 */
async function searchByKeywords(page, tradeline) {
  const keywords = {
    security: ['security system', 'access control', 'surveillance', 'fire alarm'],
    lowvoltage: ['cabling', 'fiber optic', 'data network', 'telecommunications'],
    electrical: ['electrical contractor', 'wiring', 'electrical installation']
  };

  const tradelineKeywords = keywords[tradeline] || keywords.security;

  const searchSelector = await findSelector(page, SEARCH_SELECTORS.searchInput);

  if (!searchSelector) {
    throw new Error('No search field found');
  }

  // Try first keyword
  return await performKeywordSearch(page, searchSelector, tradelineKeywords[0]);
}

/**
 * Search by category selection
 */
async function searchByCategory(page, tradeline) {
  const categorySelector = await findSelector(page, SEARCH_SELECTORS.categorySelect);

  if (!categorySelector) {
    throw new Error('No category selector found');
  }

  // Get available options
  const options = await page.evaluate((selector) => {
    const select = document.querySelector(selector);
    if (!select) return [];
    return Array.from(select.options).map(o => ({
      value: o.value,
      text: o.text.toLowerCase()
    }));
  }, categorySelector);

  // Find relevant category
  const relevantTerms = {
    security: ['security', 'safety', 'alarm', 'surveillance', 'protection'],
    lowvoltage: ['telecommunications', 'it ', 'technology', 'communications', 'network'],
    electrical: ['electrical', 'construction', 'facilities', 'maintenance']
  };

  const terms = relevantTerms[tradeline] || relevantTerms.security;
  const matchingOption = options.find(o =>
    terms.some(term => o.text.includes(term))
  );

  if (!matchingOption) {
    throw new Error('No matching category found');
  }

  await page.select(categorySelector, matchingOption.value);
  await delay(500);

  const submitSelector = await findSelector(page, SEARCH_SELECTORS.submitButton);
  if (submitSelector) {
    await page.click(submitSelector);
  }

  await delay(3000);

  const resultsCount = await countSearchResults(page);

  return {
    success: true,
    query: `Category: ${matchingOption.text}`,
    resultsFound: resultsCount
  };
}

/**
 * Helper: Perform keyword search
 */
async function performKeywordSearch(page, searchSelector, keyword) {
  // Clear existing text
  await page.click(searchSelector, { clickCount: 3 });
  await page.type(searchSelector, keyword, { delay: 50 });
  await delay(500);

  const submitSelector = await findSelector(page, SEARCH_SELECTORS.submitButton);
  if (submitSelector) {
    await page.click(submitSelector);
  } else {
    await page.keyboard.press('Enter');
  }

  await delay(3000);

  const resultsCount = await countSearchResults(page);

  return {
    success: true,
    query: keyword,
    resultsFound: resultsCount
  };
}

/**
 * Helper: Find first matching selector
 */
async function findSelector(page, selectors) {
  for (const selector of selectors) {
    try {
      const element = await page.$(selector);
      if (element) {
        return selector;
      }
    } catch (e) {
      // Selector not found, continue
    }
  }
  return null;
}

/**
 * Helper: Count search results on page
 */
async function countSearchResults(page) {
  // Try various result count patterns
  const count = await page.evaluate(() => {
    // Look for result count text
    const countPatterns = [
      /(\d+)\s*results?/i,
      /(\d+)\s*opportunities?/i,
      /(\d+)\s*bids?/i,
      /(\d+)\s*solicitations?/i,
      /showing\s*(\d+)/i,
      /found\s*(\d+)/i
    ];

    const bodyText = document.body.innerText;
    for (const pattern of countPatterns) {
      const match = bodyText.match(pattern);
      if (match && match[1]) {
        return parseInt(match[1], 10);
      }
    }

    // Count table rows or list items as fallback
    const rows = document.querySelectorAll('table tbody tr, .bid-item, .opportunity-item, .search-result');
    return rows.length;
  });

  return count || 0;
}

/**
 * Get all relevant codes for a tradeline
 */
function getCodesForTradeline(tradeline) {
  return {
    naics: NAICS_CODES[tradeline] || NAICS_CODES.security,
    psc: PSC_CODES[tradeline] || PSC_CODES.security
  };
}

module.exports = {
  searchPortal,
  searchByNAICS,
  searchByPSC,
  searchByKeywords,
  searchByCategory,
  getCodesForTradeline,
  NAICS_CODES,
  PSC_CODES,
  SEARCH_SELECTORS
};
