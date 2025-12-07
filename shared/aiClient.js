/**
 * AI Client - Claude API Wrapper
 *
 * Handles all AI interactions for:
 * - Page structure analysis
 * - Field extraction
 * - Pattern recognition
 * - Source config generation
 */

require('dotenv').config();
const Anthropic = require('@anthropic-ai/sdk');
const { Logger } = require('./logger');

const logger = new Logger('AIClient');

const client = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY
});

// Default model for analysis tasks
const DEFAULT_MODEL = 'claude-sonnet-4-20250514';

// Pricing per 1M tokens (as of 2025) - Claude Sonnet
const PRICING = {
  'claude-sonnet-4-20250514': { input: 3.00, output: 15.00 },  // $3/1M input, $15/1M output
  'claude-3-5-sonnet-20241022': { input: 3.00, output: 15.00 },
  'claude-3-haiku-20240307': { input: 0.25, output: 1.25 }
};

// Track cumulative costs for this session
let sessionCosts = {
  totalCost: 0,
  callCount: 0,
  inputTokens: 0,
  outputTokens: 0,
  callHistory: []
};

/**
 * Calculate cost from token usage
 */
function calculateCost(model, inputTokens, outputTokens) {
  const pricing = PRICING[model] || PRICING['claude-sonnet-4-20250514'];
  const inputCost = (inputTokens / 1000000) * pricing.input;
  const outputCost = (outputTokens / 1000000) * pricing.output;
  return inputCost + outputCost;
}

/**
 * Log and track API call cost
 */
function trackCost(purpose, model, usage) {
  const cost = calculateCost(model, usage.input_tokens, usage.output_tokens);

  sessionCosts.totalCost += cost;
  sessionCosts.callCount += 1;
  sessionCosts.inputTokens += usage.input_tokens;
  sessionCosts.outputTokens += usage.output_tokens;
  sessionCosts.callHistory.push({
    purpose,
    model,
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cost,
    timestamp: new Date().toISOString()
  });

  logger.info('AI call cost', {
    purpose,
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cost: `$${cost.toFixed(6)}`,
    sessionTotal: `$${sessionCosts.totalCost.toFixed(6)}`,
    callCount: sessionCosts.callCount
  });

  return cost;
}

/**
 * Get current session cost summary
 */
function getSessionCosts() {
  return { ...sessionCosts };
}

/**
 * Reset session costs (e.g., when starting a new source)
 */
function resetSessionCosts() {
  sessionCosts = {
    totalCost: 0,
    callCount: 0,
    inputTokens: 0,
    outputTokens: 0,
    callHistory: []
  };
}

/**
 * Analyze a page snapshot to extract field locations
 */
async function analyzePageStructure(pageText, pageUrl) {
  logger.info('Analyzing page structure', { url: pageUrl });

  const prompt = `You are analyzing a government procurement portal page to understand its structure.

URL: ${pageUrl}

Page Content:
${pageText.substring(0, 15000)}

Analyze this page and identify:

1. **Page Type**: Is this a:
   - bid_detail (single opportunity page)
   - bid_list (list of multiple opportunities)
   - search_page (search interface)
   - login_page
   - other

2. **Key Fields Found** (if bid_detail or bid_list):
   - title: Where is the opportunity title?
   - solicitation_number: Where is the bid/RFP number?
   - due_date: Where is the deadline?
   - agency: Who is the issuing agency?
   - description: Where is the description?
   - category/keywords: Any category, NAICS, NIGP, or keyword fields?

3. **Navigation Clues**:
   - Links to "all bids", "bid list", "opportunities", "procurement"
   - Breadcrumbs that might lead to listing page
   - Search functionality

4. **Platform Signatures**:
   - Does this look like a known platform? (PlanetBids, OpenGov, Bonfire, BidNet, CivicPlus, custom)
   - Any telltale signs in the HTML/text?

Respond in JSON format:
{
  "page_type": "bid_detail|bid_list|search_page|login_page|other",
  "platform_guess": "planetbids|opengov|bonfire|bidnet|civicplus|custom|unknown",
  "confidence": 0.0-1.0,
  "fields_found": {
    "title": { "found": true/false, "sample": "example text", "selector_hint": "possible CSS selector" },
    "solicitation_number": { ... },
    "due_date": { ... },
    "agency": { ... },
    "description": { ... },
    "categories": { ... }
  },
  "navigation": {
    "list_page_url": "URL if found",
    "breadcrumb_pattern": "description",
    "has_search": true/false
  },
  "notes": "Any other observations"
}`;

  try {
    const response = await client.messages.create({
      model: DEFAULT_MODEL,
      max_tokens: 2000,
      messages: [{ role: 'user', content: prompt }]
    });

    // Track cost
    if (response.usage) {
      trackCost('analyzePageStructure', DEFAULT_MODEL, response.usage);
    }

    const content = response.content[0].text;

    // Extract JSON from response
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      return JSON.parse(jsonMatch[0]);
    }

    logger.warn('Could not parse AI response as JSON');
    return null;
  } catch (error) {
    logger.error('AI analysis failed', { error: error.message });
    throw error;
  }
}

/**
 * Analyze a list page to find repeating patterns
 */
async function analyzeListPattern(pageHtml, pageUrl) {
  logger.info('Analyzing list pattern', { url: pageUrl });

  const prompt = `You are analyzing a government procurement portal LIST page to identify repeating bid/opportunity patterns.

URL: ${pageUrl}

Page HTML (truncated):
${pageHtml.substring(0, 20000)}

Find the repeating pattern for bid listings. Look for:

1. **Container Element**: What wraps all the listings? (table, div.results, ul.bids, etc.)

2. **Repeating Item**: What element repeats for each bid? (tr, div.bid-card, li.opportunity, etc.)

3. **Within Each Item**, identify selectors for:
   - Link to detail page
   - Title text
   - Solicitation/bid number
   - Due date
   - Agency name (if shown)
   - Status (open/closed)

4. **Pagination**: Is there pagination? Next button selector?

Respond in JSON format:
{
  "list_container_selector": "table#results, div.bid-list, etc.",
  "item_selector": "tr, div.bid-item, etc.",
  "item_count_found": 10,
  "fields": {
    "detail_link": { "selector": "a.title-link", "attribute": "href" },
    "title": { "selector": ".title, td:nth-child(1)", "attribute": "innerText" },
    "solicitation_number": { "selector": ".bid-number", "attribute": "innerText" },
    "due_date": { "selector": ".due-date, td:nth-child(3)", "attribute": "innerText" },
    "agency": { "selector": ".agency", "attribute": "innerText" },
    "status": { "selector": ".status", "attribute": "innerText" }
  },
  "pagination": {
    "has_pagination": true/false,
    "next_selector": "a.next, button.next-page"
  },
  "confidence": 0.0-1.0,
  "notes": "Any issues or observations"
}`;

  try {
    const response = await client.messages.create({
      model: DEFAULT_MODEL,
      max_tokens: 2000,
      messages: [{ role: 'user', content: prompt }]
    });

    // Track cost
    if (response.usage) {
      trackCost('analyzeListPattern', DEFAULT_MODEL, response.usage);
    }

    const content = response.content[0].text;
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      return JSON.parse(jsonMatch[0]);
    }

    return null;
  } catch (error) {
    logger.error('List pattern analysis failed', { error: error.message });
    throw error;
  }
}

/**
 * Generate a source config from learned patterns
 */
async function generateSourceConfig(domain, listPattern, detailPattern, sampleOpportunities) {
  logger.info('Generating source config', { domain });

  const prompt = `Generate a NextBid source configuration file based on these learned patterns.

Domain: ${domain}

List Page Pattern:
${JSON.stringify(listPattern, null, 2)}

Detail Page Pattern:
${JSON.stringify(detailPattern, null, 2)}

Sample Opportunities Found:
${JSON.stringify(sampleOpportunities.slice(0, 3), null, 2)}

Generate a complete source config in this format:
{
  "id": "snake_case_source_id",
  "name": "Human Readable Name",
  "displayName": "Display Name for UI",
  "domain": "domain.gov",
  "jurisdiction": "local|state|federal",
  "platform": "custom|planetbids|opengov|etc",
  "enabled": false,
  "discovered_by": "nextbid-sources",
  "discovery_date": "ISO date",

  "urls": {
    "base": "https://domain.gov",
    "list": "https://domain.gov/bids",
    "search": "https://domain.gov/search (if applicable)"
  },

  "selectors": {
    "list": {
      "container": "selector",
      "item": "selector",
      "fields": { ... }
    },
    "detail": {
      "fields": { ... }
    }
  },

  "auth": {
    "required": true/false,
    "type": "none|login|api_key"
  },

  "schedule": {
    "discovery_interval_hours": 6,
    "detail_scrape_interval_minutes": 30
  },

  "statuses": {
    "new": "sourceid_new",
    "details_scraped": "sourceid_details_scraped"
  },

  "notes": "Any special handling notes"
}`;

  try {
    const response = await client.messages.create({
      model: DEFAULT_MODEL,
      max_tokens: 3000,
      messages: [{ role: 'user', content: prompt }]
    });

    // Track cost
    if (response.usage) {
      trackCost('generateSourceConfig', DEFAULT_MODEL, response.usage);
    }

    const content = response.content[0].text;
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      return JSON.parse(jsonMatch[0]);
    }

    return null;
  } catch (error) {
    logger.error('Config generation failed', { error: error.message });
    throw error;
  }
}

/**
 * Classify a site for validation phase
 * Quick classification to determine site type before full discovery
 *
 * @param {string} pageText - Page text content (first 5000 chars recommended)
 * @param {string} pageUrl - The page URL
 * @returns {object} - Classification result
 */
async function classifySite(pageText, pageUrl) {
  logger.info('Classifying site', { url: pageUrl });

  const prompt = `Analyze this web page and classify what type of site it is.

URL: ${pageUrl}

Page content (first 5000 characters):
${pageText.substring(0, 5000)}

Classify this page as ONE of the following types:
- login_wall: Login/authentication form visible, requires sign-in to access content
- agency_homepage: General government agency homepage, no direct procurement content
- procurement_page: Has procurement/purchasing department info but not a bid listing
- aggregator: Multi-agency procurement platform (like PlanetBids, BidSync, OpenGov)
- listing_page: Shows a list of current bids, RFPs, or solicitations
- search_page: Search interface for finding procurement opportunities
- info_page: Contact/about page with no actual bid information
- unknown: Cannot determine the page type

Consider:
1. Does the page require login to see content? (login_wall)
2. Is this a known procurement platform serving multiple agencies? (aggregator)
3. Can you see actual bid titles, numbers, or due dates? (listing_page)
4. Is there a search form for finding opportunities? (search_page)
5. Does it talk about procurement but show no actual bids? (procurement_page)
6. Is it just general agency info? (agency_homepage)

Respond ONLY with valid JSON:
{
  "classification": "one of the types above",
  "confidence": 0.0 to 1.0,
  "notes": "Brief 1-2 sentence explanation of why you chose this classification",
  "detected_platform": "planetbids|bidsync|opengov|bonfire|ionwave|publicpurchase|bidexpress|demandstar|civicplus|null",
  "has_public_bids": true or false
}`;

  try {
    const response = await client.messages.create({
      model: DEFAULT_MODEL,
      max_tokens: 500,
      messages: [{ role: 'user', content: prompt }]
    });

    // Track cost
    if (response.usage) {
      trackCost('classifySite', DEFAULT_MODEL, response.usage);
    }

    const content = response.content[0].text;
    const jsonMatch = content.match(/\{[\s\S]*\}/);

    if (jsonMatch) {
      const result = JSON.parse(jsonMatch[0]);
      logger.info('Site classified', {
        url: pageUrl,
        classification: result.classification,
        confidence: result.confidence
      });
      return result;
    }

    logger.warn('Could not parse classification response as JSON');
    return null;

  } catch (error) {
    logger.error('Site classification failed', { error: error.message });
    throw error;
  }
}

/**
 * Check if page content matches tradeline keywords
 */
async function checkTradelineRelevance(pageText, tradeline) {
  // Load keywords from tradeline config
  const keywords = getTradelineKeywords(tradeline);

  const matches = [];
  const pageTextLower = pageText.toLowerCase();

  for (const keyword of keywords) {
    if (pageTextLower.includes(keyword.toLowerCase())) {
      matches.push(keyword);
    }
  }

  return {
    tradeline,
    matches,
    matchCount: matches.length,
    isRelevant: matches.length >= 1
  };
}

/**
 * Get tradeline keywords (simplified - will integrate with NextBid's tradeline-config)
 */
function getTradelineKeywords(tradeline) {
  const keywords = {
    security: [
      'access control', 'cctv', 'security system', 'fire alarm', 'surveillance',
      'intrusion detection', 'video surveillance', 'security camera', 'alarm system',
      'card reader', 'door access', 'security monitoring', 'burglar alarm',
      'security installation', 'security service', 'guard service', 'security patrol'
    ],
    lowvoltage: [
      'low voltage', 'data cabling', 'network cabling', 'fiber optic',
      'structured cabling', 'cat6', 'cat5', 'telecommunications', 'av system',
      'audio visual', 'intercom', 'paging system', 'sound system'
    ],
    electrical: [
      'electrical', 'electrician', 'wiring', 'panel', 'transformer',
      'lighting', 'generator', 'switchgear', 'conduit'
    ]
  };

  return keywords[tradeline] || keywords.security;
}

module.exports = {
  analyzePageStructure,
  analyzeListPattern,
  generateSourceConfig,
  classifySite,
  checkTradelineRelevance,
  getTradelineKeywords,
  // Cost tracking
  getSessionCosts,
  resetSessionCosts,
  calculateCost
};
