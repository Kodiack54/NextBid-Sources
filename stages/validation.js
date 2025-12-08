/**
 * Validation Stage (Stage 1)
 *
 * Purpose: Validate that a source is reachable and is who they claim to be.
 *
 * What it does (NO AI):
 * 1. Load the URL - is it reachable?
 * 2. Check for broken page (404, "page not found", etc.)
 * 3. If broken AND has a path -> try root domain
 * 4. Verify identity - is this actually "City of X" / "Sacramento City USD"?
 *
 * Input: Source with status 'queued'
 * Output: Source with status 'validated' (success) or failure status
 *
 * Failure statuses:
 * - unreachable: Can't connect to site
 * - broken_page: Soft 404 (page loads but shows error)
 * - identity_mismatch: Site doesn't match expected entity
 */

const { Logger } = require('../shared/logger');
const { newPage, closeBrowser, setHeadless, isHeadless } = require('../shared/browser');
const { appendActivityLog } = require('../shared/activityLog');
const { createClient } = require('@supabase/supabase-js');
const { from } = require('../shared/db');

const logger = new Logger('Stage:Validation');

// ============================================================================
// CONSTANTS
// ============================================================================

// Known procurement platforms - detect from URL to flag source
const PLATFORM_PATTERNS = [
  { pattern: /planetbids?\.com/i, name: 'PlanetBids' },
  { pattern: /sam\.gov/i, name: 'SAM.gov' },
  { pattern: /publicpurchase\.com/i, name: 'PublicPurchase' },
  { pattern: /bonfire(hub)?\.com/i, name: 'Bonfire' },
  { pattern: /opengov\.com/i, name: 'OpenGov' },
  { pattern: /bidnet(direct)?\.com/i, name: 'BidNet' },
  { pattern: /ionwave\.net/i, name: 'IonWave' },
  { pattern: /bidexpress\.com/i, name: 'BidExpress' },
  { pattern: /periscope/i, name: 'Periscope' },
  { pattern: /jaggaer/i, name: 'Jaggaer' },
  { pattern: /bidsync\.com/i, name: 'BidSync' },
  { pattern: /demandstar\.com/i, name: 'DemandStar' },
  { pattern: /caleprocure\.ca\.gov/i, name: 'CaleProcure' }
];

// Broken page indicators (soft 404 and soft 403)
const BROKEN_PAGE_INDICATORS = [
  '404',
  'page not found',
  'not found',
  'page doesn\'t exist',
  'page does not exist',
  'no longer available',
  'has been removed',
  'has been deleted',
  'error 404',
  'we couldn\'t find',
  'this page isn\'t available',
  'sorry, we can\'t find',
  'the page you requested',
  // Soft 403 indicators
  '403',
  'forbidden',
  'access denied',
  'access forbidden',
  'error 403',
  '403 - forbidden',
  'you don\'t have permission',
  'permission denied'
];

// Strong indicators that should ALWAYS trigger broken page detection
// These are unambiguous error indicators, even on pages with lots of boilerplate
const STRONG_BROKEN_INDICATORS = [
  '403 - forbidden',
  '404 - not found',
  'error 403',
  'error 404',
  'access denied',
  'access forbidden',
  'permission denied',
  '403 forbidden'
];

// Redirect page indicators - pages that haven't completed their JS redirect yet
const REDIRECT_PAGE_INDICATORS = [
  'redirecting',
  'please wait',
  'you will be redirected',
  'taking you to',
  'link has been updated',
  'old url',
  'new url',
  'moved to',
  'click here to continue',
  'if you are not redirected'
];

// Cloudflare/bot protection indicators
const CLOUDFLARE_INDICATORS = [
  'attention required',
  'cloudflare',
  'checking your browser',
  'just a moment',
  'ddos protection',
  'please wait while we verify',
  'ray id',
  'security check'
];

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Detect platform from URL
 */
function detectPlatform(url) {
  if (!url) return null;
  for (const { pattern, name } of PLATFORM_PATTERNS) {
    if (pattern.test(url)) {
      return name;
    }
  }
  return null;
}

/**
 * Random delay between min and max milliseconds
 */
function randomDelay(min, max) {
  const ms = min + Math.random() * (max - min);
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Extract root URL from a full URL
 * e.g., https://www.scusd.edu/purchasing-department -> https://www.scusd.edu
 */
function extractRootUrl(url) {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

/**
 * Check if URL has a path (beyond just /)
 */
function hasPath(url) {
  try {
    const parsed = new URL(url);
    return parsed.pathname && parsed.pathname !== '/' && parsed.pathname !== '';
  } catch {
    return false;
  }
}

// ============================================================================
// PAGE DETECTION FUNCTIONS
// ============================================================================

/**
 * Check if page is showing Cloudflare challenge
 */
async function isCloudflareChallenge(page) {
  try {
    const title = await page.title();
    const titleLower = title.toLowerCase();

    // Check title for Cloudflare indicators
    for (const indicator of CLOUDFLARE_INDICATORS) {
      if (titleLower.includes(indicator)) {
        return true;
      }
    }

    // Check body text
    const bodyText = await page.evaluate(() => {
      return (document.body?.innerText || '').substring(0, 2000).toLowerCase();
    });

    for (const indicator of CLOUDFLARE_INDICATORS) {
      if (bodyText.includes(indicator)) {
        return true;
      }
    }

    return false;
  } catch (e) {
    return false;
  }
}

/**
 * Wait for Cloudflare challenge to complete (up to 15 seconds)
 */
async function waitForCloudflare(page, maxWaitMs = 15000) {
  const startTime = Date.now();
  let wasCloudflare = await isCloudflareChallenge(page);

  if (!wasCloudflare) {
    return false; // Not a Cloudflare page
  }

  logger.info('Cloudflare challenge detected, waiting for it to complete...');

  while (Date.now() - startTime < maxWaitMs) {
    await randomDelay(1000, 2000);

    const stillCloudflare = await isCloudflareChallenge(page);
    if (!stillCloudflare) {
      logger.info('Cloudflare challenge completed');
      // Give extra time for page to fully load after challenge
      await randomDelay(2000, 3000);
      return true; // Challenge was present and completed
    }
  }

  logger.warn('Cloudflare challenge did not complete in time');
  return false; // Challenge didn't complete
}

/**
 * Scroll down the page slowly like a human
 */
async function humanScroll(page) {
  logger.debug('Scrolling page slowly...');

  const scrollHeight = await page.evaluate(() => document.body.scrollHeight);
  const viewportHeight = await page.evaluate(() => window.innerHeight);

  let currentPosition = 0;
  const scrollStep = viewportHeight * 0.3; // Scroll 30% of viewport at a time

  while (currentPosition < scrollHeight) {
    currentPosition += scrollStep;
    await page.evaluate((pos) => window.scrollTo(0, pos), currentPosition);
    await randomDelay(300, 600); // Small pause between scrolls
  }

  // Scroll back to top
  await page.evaluate(() => window.scrollTo(0, 0));
  await randomDelay(500, 1000);
}

/**
 * Check if page content indicates a broken/error page
 *
 * @param {string} pageText - Page text content
 * @returns {object} - Detection result
 */
function detectBrokenPage(pageText) {
  const textLower = pageText.toLowerCase();
  const matches = [];

  for (const indicator of BROKEN_PAGE_INDICATORS) {
    if (textLower.includes(indicator.toLowerCase())) {
      matches.push(indicator);
    }
  }

  // Also check if page is very sparse (likely error page)
  const wordCount = pageText.split(/\s+/).length;
  const isSparse = wordCount < 100;

  // Check for strong indicators that should ALWAYS trigger broken detection
  const hasStrongIndicator = STRONG_BROKEN_INDICATORS.some(ind => textLower.includes(ind));

  // Broken if:
  // 1. Has a strong indicator (like "403 - Forbidden"), OR
  // 2. Has indicators AND page is sparse, OR
  // 3. Has 2+ indicators
  const isBroken = hasStrongIndicator || (matches.length > 0 && (isSparse || matches.length >= 2));

  if (isBroken) {
    logger.info('Broken page detected', { matches, wordCount, hasStrongIndicator });
  }

  return {
    isBroken,
    matches,
    wordCount,
    hasStrongIndicator
  };
}

/**
 * Detect if page is showing a redirect notice (not yet redirected)
 * and find the redirect target URL if present
 *
 * @param {object} page - Puppeteer page
 * @returns {object} - Detection result with redirect URL if found
 */
async function detectRedirectPage(page) {
  try {
    const title = await page.title();
    const titleLower = title.toLowerCase();

    // Check title for redirect indicators
    const titleIsRedirect = REDIRECT_PAGE_INDICATORS.some(ind => titleLower.includes(ind));

    if (!titleIsRedirect) {
      return { isRedirect: false };
    }

    logger.info('Detected redirect page', { title });

    // Look for redirect URL in the page
    const redirectInfo = await page.evaluate(() => {
      const pageText = document.body.innerText.toLowerCase();
      const links = Array.from(document.querySelectorAll('a[href]'));

      // Find links that look like the redirect target
      // Look for links with text like "new portal", "click here", "new URL"
      const redirectKeywords = ['new', 'portal', 'click here', 'continue', 'proceed'];

      for (const link of links) {
        const linkText = link.innerText.toLowerCase();
        const href = link.href;

        // Skip empty or javascript links
        if (!href || href.startsWith('javascript:') || href === '#') continue;

        // Check if link text suggests it's the redirect target
        if (redirectKeywords.some(kw => linkText.includes(kw))) {
          return { found: true, url: href, linkText: link.innerText.trim() };
        }
      }

      // Also check for meta refresh or JS redirect in page source
      const metaRefresh = document.querySelector('meta[http-equiv="refresh"]');
      if (metaRefresh) {
        const content = metaRefresh.getAttribute('content') || '';
        const urlMatch = content.match(/url=(.+)/i);
        if (urlMatch) {
          return { found: true, url: urlMatch[1].trim(), linkText: 'meta refresh' };
        }
      }

      return { found: false };
    });

    if (redirectInfo.found) {
      logger.info('Found redirect target URL', { url: redirectInfo.url, linkText: redirectInfo.linkText });
      return {
        isRedirect: true,
        targetUrl: redirectInfo.url,
        linkText: redirectInfo.linkText
      };
    }

    // No explicit link found, but page title suggests redirect
    // Wait a bit for JS redirect to complete
    logger.info('Waiting for JS redirect to complete...');
    const originalUrl = page.url();

    await new Promise(resolve => setTimeout(resolve, 6000)); // Wait 6 seconds

    const newUrl = page.url();
    if (newUrl !== originalUrl) {
      logger.info('JS redirect completed', { from: originalUrl, to: newUrl });
      return {
        isRedirect: true,
        targetUrl: newUrl,
        autoRedirected: true
      };
    }

    return { isRedirect: true, targetUrl: null };

  } catch (error) {
    logger.error('Redirect detection failed', { error: error.message });
    return { isRedirect: false };
  }
}

// ============================================================================
// PAGE LOADING
// ============================================================================

/**
 * Load a page with human-like behavior
 *
 * @param {object} page - Puppeteer page
 * @param {string} url - URL to load
 * @param {number} timeout - Timeout in ms
 * @returns {object} - Load result
 */
async function loadPage(page, url, timeout = 30000, cloudflareWaitMs = 15000) {
  const result = {
    success: false,
    statusCode: null,
    finalUrl: url,
    error: null,
    loadTime: 0
  };

  const startTime = Date.now();

  try {
    // Random delay before loading (human doesn't click instantly)
    logger.debug('Waiting before loading page...', { url });
    await randomDelay(2000, 4000);

    logger.info('Loading page...', { url });

    // Navigate and wait for complete network silence (networkidle0)
    // This helps with Cloudflare Turnstile which needs time to auto-pass
    const response = await page.goto(url, {
      waitUntil: 'networkidle0',
      timeout
    });

    result.loadTime = Date.now() - startTime;
    result.finalUrl = page.url();

    // Extra wait for SPA/React sites that load content dynamically after network idle
    // Sites like OpenGov with thousands of categories need more time to render
    await randomDelay(3000, 5000);

    if (response) {
      result.statusCode = response.status();
      result.success = result.statusCode >= 200 && result.statusCode < 400;

      // Check for Cloudflare challenge and wait for it to complete
      const cloudflareCompleted = await waitForCloudflare(page, cloudflareWaitMs);
      if (cloudflareCompleted) {
        // Re-check the page after Cloudflare completed
        result.finalUrl = page.url();
        result.statusCode = 200;
        result.success = true;
      }

      // Check if still on Cloudflare challenge page ("Just a moment...")
      // If so, try opening a new tab - the cookie may now be set
      const pageTitle = await page.title().catch(() => '');
      if (pageTitle.toLowerCase().includes('just a moment') || pageTitle.toLowerCase().includes('checking your browser')) {
        logger.info('Cloudflare challenge detected, trying new tab trick...');

        // Wait a bit for the challenge to set cookies (shorter wait)
        await randomDelay(2000, 4000);

        // Get the browser instance so we can create a new page (new tab)
        // The Cloudflare cookie is set at the browser context level
        const browser = page.browser();

        // Create a new page (this is like opening a new tab)
        logger.info('Opening new tab in same browser context...');
        const newTab = await browser.newPage();

        // Set the same user agent and headers on the new page
        await newTab.setUserAgent(
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        );
        await newTab.setExtraHTTPHeaders({
          'Accept-Language': 'en-US,en;q=0.9',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8'
        });

        // Navigate in the new tab - it will have the Cloudflare cookies
        logger.info('Navigating to URL in new tab...', { url });
        await newTab.goto(url, { waitUntil: 'networkidle0', timeout: 15000 });

        const newTabTitle = await newTab.title().catch(() => '');
        logger.info('New tab title', { title: newTabTitle });

        if (!newTabTitle.toLowerCase().includes('just a moment') && !newTabTitle.toLowerCase().includes('checking your browser')) {
          // Success! Cloudflare passed in new tab
          logger.info('Cloudflare bypassed via new tab!');
          result.finalUrl = newTab.url();
          result.statusCode = 200;
          result.success = true;
          result.newPage = newTab;  // Return the new page so caller can use it

          // Close the old page that's stuck on Cloudflare
          await page.close().catch(() => {});
        } else {
          // New tab also stuck, close it
          await newTab.close().catch(() => {});
        }
      }

      // Handle bot protection challenges (Cloudflare, etc.)
      // Some sites return 403 initially but pass after JS challenge completes
      if (result.statusCode === 403) {
        logger.info('Got 403, waiting for bot protection challenge to complete...');
        await randomDelay(5000, 8000);

        // Check if page navigated after challenge
        const newUrl = page.url();
        if (newUrl !== url) {
          logger.info('Page redirected after challenge', { newUrl });

          // Wait for the new page content to fully load
          try {
            await page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 10000 });
          } catch (navError) {
            // Navigation might have already completed, that's fine
            logger.debug('Navigation wait completed or skipped');
          }

          // Give extra time for DOM to update
          await randomDelay(2000, 3000);

          result.finalUrl = page.url();
          result.statusCode = 200;
          result.success = true;
        } else {
          // Try to get actual content - some 403 pages still have readable content
          const title = await page.title().catch(() => '');
          const hasContent = await page.evaluate(() => {
            const text = document.body?.innerText || '';
            return text.length > 500;  // Real pages have more content
          }).catch(() => false);

          // Check it's not still a Cloudflare/bot protection page
          const stillBlocked = title.toLowerCase().includes('denied') ||
                               title.toLowerCase().includes('blocked') ||
                               title.toLowerCase().includes('cloudflare') ||
                               title.toLowerCase().includes('attention required');

          if (hasContent && !stillBlocked) {
            logger.info('Page has content despite 403, treating as success');
            result.statusCode = 200;
            result.success = true;
          } else if (stillBlocked) {
            logger.info('Page still showing Cloudflare/bot protection challenge');
            result.cloudflareBlocked = true;
          }
        }
      }
    } else {
      result.success = true;
      result.statusCode = 200;
    }

    if (result.success) {
      // Wait for JavaScript to fully render
      logger.debug('Waiting for JS to render...');
      await randomDelay(2000, 3000);

      // Scroll down to trigger lazy-loaded content
      await humanScroll(page);

      // Pause like a human reading the page
      logger.debug('Reading page content...');
      await randomDelay(3000, 5000);
    }

    logger.info('Page loaded', {
      url,
      statusCode: result.statusCode,
      loadTime: result.loadTime
    });

  } catch (error) {
    result.loadTime = Date.now() - startTime;
    result.error = error.message;

    if (error.message.includes('net::ERR_NAME_NOT_RESOLVED')) {
      result.error = 'dns_error';
    } else if (error.message.includes('net::ERR_CONNECTION_REFUSED')) {
      result.error = 'connection_refused';
    } else if (error.message.includes('net::ERR_CONNECTION_TIMED_OUT') || error.message.includes('Timeout')) {
      result.error = 'timeout';
    } else if (error.message.includes('net::ERR_SSL')) {
      result.error = 'ssl_error';
    }

    logger.warn('Page load failed', { url, error: result.error });
  }

  return result;
}

// ============================================================================
// IDENTITY VERIFICATION
// ============================================================================

/**
 * Detect entity type from name and page content
 *
 * @param {string} name - Entity name
 * @param {string} pageText - Combined page text (title, meta, h1)
 * @returns {string} - Entity type: School, City, County, State, Federal, Special, or Local
 */
function detectEntityType(name, pageText) {
  const combined = `${name} ${pageText}`.toLowerCase();

  // School indicators (check first - most specific)
  const schoolPatterns = [
    /\b(school|usd|unified|district|k-12|elementary|middle|high school|college|university)\b/,
    /\b(education|students|campus|academic)\b/
  ];
  if (schoolPatterns.some(p => p.test(combined))) {
    return 'School';
  }

  // County indicators
  if (/\bcounty\b/.test(combined) && !/\bcity\b/.test(combined)) {
    return 'County';
  }

  // City indicators
  if (/\b(city of|city hall|municipal|municipality)\b/.test(combined)) {
    return 'City';
  }

  // State indicators
  if (/\b(state of|state government|commonwealth)\b/.test(combined)) {
    return 'State';
  }

  // Federal indicators
  if (/\b(federal|u\.?s\.? government|national)\b/.test(combined)) {
    return 'Federal';
  }

  // Special district indicators
  if (/\b(authority|commission|district|agency|board|utility|water|transit|port|airport)\b/.test(combined)) {
    return 'Special';
  }

  // Default to Local if nothing else matches
  return 'Local';
}

/**
 * Verify that the page belongs to the expected entity
 *
 * @param {object} page - Puppeteer page
 * @param {string} expectedName - Expected entity name (e.g., "Sacramento City USD")
 * @returns {object} - Verification result with entity type
 */
async function verifyIdentity(page, expectedName) {
  if (!expectedName) {
    logger.debug('No expected name provided, skipping identity check');
    return { verified: true, confidence: 0, reason: 'No expected name provided' };
  }

  logger.info('Verifying identity...', { expectedName });

  try {
    // Get page title
    const title = await page.title();
    logger.debug('Page title', { title });

    // Get meta description, og:title, h1, and first 2000 chars of body text
    const metaInfo = await page.evaluate(() => {
      const description = document.querySelector('meta[name="description"]')?.content || '';
      const ogTitle = document.querySelector('meta[property="og:title"]')?.content || '';
      const h1 = document.querySelector('h1')?.innerText || '';
      const siteName = document.querySelector('meta[property="og:site_name"]')?.content || '';
      // Also get first 2000 chars of body text for identity matching
      const bodyText = (document.body?.innerText || '').substring(0, 2000);
      return { description, ogTitle, h1, siteName, bodyText };
    });

    logger.debug('Meta info found', metaInfo);

    // Get the current URL and domain
    const currentUrl = page.url();
    const domain = new URL(currentUrl).hostname;

    // Check if this is a government domain (more trusted)
    const isGovDomain = /\.(gov|mil|us|state\.[a-z]{2}\.us|[a-z]{2}\.us)$/i.test(domain);

    // Combine all text to search (including body text for org names in content)
    const searchText = [
      title,
      metaInfo.description,
      metaInfo.ogTitle,
      metaInfo.h1,
      metaInfo.siteName,
      metaInfo.bodyText
    ].join(' ').toLowerCase();

    // Extract core name (before parentheses) and description (inside parentheses)
    const parenMatch = expectedName.match(/^([^(]+)(?:\(([^)]+)\))?/);
    const coreName = parenMatch ? parenMatch[1].trim() : expectedName;
    const description = parenMatch && parenMatch[2] ? parenMatch[2].trim() : '';

    logger.debug('Parsing expected name', { coreName, description });

    // Normalize core name for matching
    const normalizedCore = coreName.toLowerCase()
      .replace(/unified school district/gi, 'usd')
      .replace(/school district/gi, 'sd')
      .replace(/county of/gi, '')
      .replace(/city of/gi, '');

    const coreNameParts = normalizedCore
      .split(/\s+/)
      .filter(p => p.length > 2); // Skip short words like "of", "the"

    // Handle common utility abbreviations (SDG&E, PG&E, etc.)
    // Check if name looks like an abbreviation (short with & or all caps)
    const utilityAbbrevMatch = coreName.match(/^([A-Z]{2,4})&([A-Z])$/i);
    let expandedUtilityName = null;
    if (utilityAbbrevMatch) {
      // Common utility expansions - search for partial matches
      const abbrev = coreName.toUpperCase();
      const utilityExpansions = {
        'SDG&E': ['san diego gas', 'san diego gas & electric', 'san diego gas and electric'],
        'PG&E': ['pacific gas', 'pacific gas & electric', 'pacific gas and electric'],
        'SCE': ['southern california edison'],
        'DWP': ['department of water and power', 'water and power'],
        'SWP': ['state water project']
      };
      expandedUtilityName = utilityExpansions[abbrev];
      logger.debug('Detected utility abbreviation', { abbrev, expansions: expandedUtilityName });
    }

    logger.debug('Looking for core name parts', { coreNameParts });

    // Count how many core name parts match
    let coreMatchCount = 0;
    const matchedParts = [];
    for (const part of coreNameParts) {
      if (searchText.includes(part)) {
        coreMatchCount++;
        matchedParts.push(part);
      }
    }

    // Check expanded utility name if abbreviation was detected
    if (expandedUtilityName && coreMatchCount === 0) {
      for (const expansion of expandedUtilityName) {
        if (searchText.includes(expansion)) {
          coreMatchCount = coreNameParts.length; // Full match
          matchedParts.push(expansion);
          logger.debug('Utility expansion matched', { expansion });
          break;
        }
      }
    }

    // Also check for acronyms (e.g., SCUSD for Sacramento City USD)
    const acronym = coreNameParts.map(p => p[0]).join('');
    if (acronym.length >= 3 && searchText.includes(acronym)) {
      coreMatchCount += 2;
      matchedParts.push(acronym);
    }

    // Check for parenthetical acronym (e.g., PPPL from "Princeton Plasma Physics Laboratory (PPPL)")
    if (description && description.length >= 2) {
      const acronymLower = description.toLowerCase();
      if (searchText.includes(acronymLower)) {
        coreMatchCount += 2;
        matchedParts.push(description);
        logger.debug('Parenthetical acronym matched', { acronym: description });
      }
    }

    // Core name match ratio - this is the primary check
    const coreMatchRatio = coreNameParts.length > 0 ? coreMatchCount / coreNameParts.length : 0;

    // Verified if ANY of these conditions are met:
    // 1. At least one significant core name part (4+ chars) is found
    // 2. At least 50% of core name parts match
    // 3. The entire core name (as a phrase) is found in the page
    // 4. It's a government domain (trusted - they don't share domains)
    const hasSignificantMatch = matchedParts.some(p => p.length >= 4);
    const coreNamePhrase = normalizedCore.replace(/\s+/g, ' ').trim();
    const coreNameFound = searchText.includes(coreNamePhrase);
    const verified = hasSignificantMatch || coreMatchRatio >= 0.5 || coreNameFound || isGovDomain;

    if (isGovDomain && !hasSignificantMatch && coreMatchRatio < 0.5) {
      logger.info('Government domain - auto-verified', { domain });
    }

    // Detect entity type from name and page content
    const entityType = detectEntityType(expectedName, searchText);
    logger.info('Entity type detected', { entityType, from: expectedName });

    const result = {
      verified,
      confidence: coreMatchRatio,
      matchedParts,
      entityType,
      title,
      searchedIn: { title, ...metaInfo },
      reason: verified
        ? `Found: ${matchedParts.join(', ')} in page content`
        : `Expected "${coreName}" but found "${title}"`
    };

    if (verified) {
      logger.info('Identity VERIFIED', { matchedParts, confidence: coreMatchRatio, entityType });
    } else {
      logger.warn('Identity MISMATCH', { expected: coreName, found: title, matchRatio: coreMatchRatio });
    }

    return result;

  } catch (error) {
    logger.error('Identity check failed', { error: error.message });
    return {
      verified: false,
      confidence: 0,
      reason: `Identity check failed: ${error.message}`
    };
  }
}

// ============================================================================
// MAIN VALIDATION FUNCTION
// ============================================================================

/**
 * Validate a site - check reachability, broken pages, and identity
 *
 * @param {string} url - URL to validate
 * @param {object} options - Validation options
 * @returns {object} - Validation result
 */
async function validateSite(url, options = {}) {
  const {
    timeout = 30000,
    expectedName = null,
    isRework = false  // If true, use visible Chrome and longer waits for Cloudflare
  } = options;

  logger.info('=== Starting Validation ===', { url, expectedName, isRework });

  const result = {
    url,
    originalUrl: url,
    status: 'unknown',
    reachable: false,
    fallbackUsed: false,
    brokenPath: null,
    identityVerification: null,
    validatedAt: new Date().toISOString()
  };

  let page = null;
  let originalHeadlessMode = null;

  try {
    // For rework jobs, use visible Chrome to help pass bot protection
    if (isRework) {
      originalHeadlessMode = isHeadless();
      logger.info('Rework mode: switching to visible Chrome');
      setHeadless(false);
    }

    page = await newPage();

    // Step 1: Load the page
    logger.info('Step 1: Loading URL...');
    // Use longer Cloudflare wait for rework (30 sec instead of 15)
    const cloudflareWaitMs = isRework ? 30000 : 15000;
    const loadResult = await loadPage(page, url, timeout, cloudflareWaitMs);

    // If Cloudflare bypass created a new page, use that instead
    if (loadResult.newPage) {
      logger.info('Switching to new page after Cloudflare bypass');
      page = loadResult.newPage;
    }

    // Check if blocked by Cloudflare/bot protection
    if (loadResult.cloudflareBlocked) {
      result.status = 'captcha_blocked';
      result.error = 'Blocked by Cloudflare/bot protection - challenge did not complete';
      logger.info('Validation result: CAPTCHA_BLOCKED (Cloudflare)');
      return result;
    }

    // Check if we got a hard 404 or access denied (403)
    const isHard404 = loadResult.statusCode === 404;
    const isAccessDenied = loadResult.statusCode === 403 || loadResult.statusCode === 401;
    const needsFallback = isHard404 || isAccessDenied;

    if (!loadResult.success && !needsFallback) {
      // Page didn't load at all (connection error, DNS error, etc.)
      result.status = 'unreachable';
      result.error = loadResult.error;
      logger.info('Validation result: UNREACHABLE', { error: loadResult.error });
      return result;
    }

    // For 404 or 403, try root domain fallback if URL has a path
    if (needsFallback && hasPath(url)) {
      logger.info(isAccessDenied ? 'Got 403/401 (blocked), trying root domain fallback...' : 'Got 404, trying root domain fallback...');
      const rootUrl = extractRootUrl(url);

      if (rootUrl && rootUrl !== url) {
        logger.info('Trying root domain...', { rootUrl });

        // Wait before trying root (human-like)
        await randomDelay(3000, 5000);

        const rootLoadResult = await loadPage(page, rootUrl, timeout);

        if (rootLoadResult.success) {
          // Root works! Verify identity
          logger.info('Root domain loaded successfully');
          result.reachable = true;
          result.fallbackUsed = true;
          result.brokenPath = url;
          result.url = rootLoadResult.finalUrl;

          // Continue to identity check with root page
        } else {
          // Root also failed - check if it's access denied (403/401)
          const rootAccessDenied = rootLoadResult.statusCode === 403 || rootLoadResult.statusCode === 401;
          if (isAccessDenied || rootAccessDenied) {
            // Site is blocking us entirely
            result.status = 'auth_required';
            result.error = 'Site blocked access (403) - may have bot protection';
            logger.info('Validation result: AUTH_REQUIRED (site blocking access)');
          } else {
            result.status = 'unreachable';
            result.error = `Original URL ${isHard404 ? 'returned 404' : 'failed'}, root domain ${rootLoadResult.error || 'unreachable'}`;
            logger.info('Validation result: UNREACHABLE (root also failed)');
          }
          return result;
        }
      } else {
        // No root to fallback to
        result.status = isAccessDenied ? 'auth_required' : 'broken_page';
        result.error = isAccessDenied ? 'Access denied (403/401)' : 'Page returned 404';
        logger.info(`Validation result: ${result.status.toUpperCase()} (no fallback possible)`);
        return result;
      }
    } else if (needsFallback) {
      // 404 or 403 but no path to fallback from
      result.status = isAccessDenied ? 'auth_required' : 'broken_page';
      result.error = isAccessDenied ? 'Access denied (403/401)' : 'Page returned 404';
      logger.info(`Validation result: ${result.status.toUpperCase()}`);
      return result;
    }

    // Only set URL from original load if we didn't use fallback
    if (!result.fallbackUsed) {
      result.reachable = true;
      result.url = loadResult.finalUrl;
    }

    // Step 1.5: Check for redirect page (page showing "Redirecting..." popup)
    logger.info('Step 1.5: Checking for redirect page...');
    const redirectCheck = await detectRedirectPage(page);

    if (redirectCheck.isRedirect && redirectCheck.targetUrl) {
      logger.info('Following redirect to new URL...', { targetUrl: redirectCheck.targetUrl });

      // Navigate to the redirect target
      await randomDelay(1000, 2000);
      const redirectLoadResult = await loadPage(page, redirectCheck.targetUrl, timeout);

      if (redirectLoadResult.success) {
        result.url = redirectLoadResult.finalUrl;
        result.redirectFollowed = true;
        result.originalRedirectUrl = url;
        logger.info('Redirect followed successfully', { finalUrl: result.url });
      } else {
        logger.warn('Failed to load redirect target', { error: redirectLoadResult.error });
        // Continue with original page - might still work
      }
    } else if (redirectCheck.isRedirect && !redirectCheck.targetUrl) {
      // Redirect page detected but no target found
      logger.warn('Redirect page detected but no target URL found');
    }

    // Step 2: Check for broken page (soft 404/403 - page loaded but shows error content)
    logger.info('Step 2: Checking for broken page...');
    const pageText = await page.evaluate(() => document.body.innerText || '');
    const brokenCheck = detectBrokenPage(pageText);

    if (brokenCheck.isBroken) {
      logger.info('Page appears broken (soft 404/403), checking for fallback...');

      // Try root domain if this URL has a path
      if (hasPath(url)) {
        const rootUrl = extractRootUrl(url);

        if (rootUrl && rootUrl !== url) {
          logger.info('Trying root domain fallback...', { rootUrl });

          // Wait before trying root (human-like)
          await randomDelay(3000, 5000);

          const rootLoadResult = await loadPage(page, rootUrl, timeout);

          if (rootLoadResult.success) {
            // Check if root is also broken
            const rootPageText = await page.evaluate(() => document.body.innerText || '');
            const rootBrokenCheck = detectBrokenPage(rootPageText);

            if (!rootBrokenCheck.isBroken) {
              // Root works! Now verify identity
              logger.info('Root domain loaded successfully');
              result.fallbackUsed = true;
              result.brokenPath = url;
              result.url = rootUrl;

              // Continue to identity check with root page
            } else {
              // Root is also broken
              result.status = 'broken_page';
              result.error = 'Both original URL and root domain show error pages';
              logger.info('Validation result: BROKEN_PAGE (root also broken)');
              return result;
            }
          } else {
            // Root didn't load
            result.status = 'unreachable';
            result.error = 'Original URL broken, root domain unreachable';
            logger.info('Validation result: UNREACHABLE (root failed)');
            return result;
          }
        } else {
          // No root to fall back to
          result.status = 'broken_page';
          result.error = brokenCheck.matches.join(', ');
          logger.info('Validation result: BROKEN_PAGE');
          return result;
        }
      } else {
        // URL has no path, can't fallback
        result.status = 'broken_page';
        result.error = brokenCheck.matches.join(', ');
        logger.info('Validation result: BROKEN_PAGE');
        return result;
      }
    }

    // Step 2.5: Check if redirected to login page (bot detection or auth required)
    let currentUrl = page.url().toLowerCase();
    let pageTitle = (await page.title()).toLowerCase();

    // If we see a login page, wait a bit - some sites (like OpenGov) have SSO flows
    // that redirect through login and eventually land on the public page
    if (currentUrl.includes('/login') || currentUrl.includes('/signin') || currentUrl.includes('/sign-in') ||
        (pageTitle === 'login' || pageTitle === 'sign in' || pageTitle === 'log in')) {

      logger.info('Detected login page, waiting to see if SSO redirects...', { currentUrl });

      // Wait up to 10 seconds for potential SSO redirect
      for (let i = 0; i < 5; i++) {
        await new Promise(r => setTimeout(r, 2000));
        currentUrl = page.url().toLowerCase();
        pageTitle = (await page.title()).toLowerCase();

        // Check if we've left the login page
        if (!currentUrl.includes('/login') && !currentUrl.includes('/signin') && !currentUrl.includes('/sign-in') &&
            pageTitle !== 'login' && pageTitle !== 'sign in' && pageTitle !== 'log in') {
          logger.info('SSO redirect completed, now on content page', { currentUrl });
          break;
        }
      }

      // Re-check after waiting
      if (currentUrl.includes('/login') || currentUrl.includes('/signin') || currentUrl.includes('/sign-in') ||
          (pageTitle === 'login' || pageTitle === 'sign in' || pageTitle === 'log in')) {
        // Still on login page after waiting - this really does require auth
        const knownPlatform = PLATFORM_PATTERNS.find(p => p.pattern.test(result.url));
        if (knownPlatform) {
          logger.info('Known platform stuck on login page after waiting', {
            platform: knownPlatform.name,
            finalUrl: currentUrl
          });
          result.status = 'auth_required';
          result.error = `Stuck on login page (${knownPlatform.name} portal) - requires authentication`;
          result.requiresVisibleBrowser = true;
          return result;
        } else {
          result.status = 'auth_required';
          result.error = 'Stuck on login page - site requires authentication';
          logger.info('Validation result: AUTH_REQUIRED (login redirect)');
          return result;
        }
      }
    }

    // Step 3: Verify identity
    logger.info('Step 3: Verifying identity...');
    const identityResult = await verifyIdentity(page, expectedName);
    result.identityVerification = identityResult;

    if (!identityResult.verified && expectedName) {
      result.status = 'identity_mismatch';
      result.error = identityResult.reason;
      logger.info('Validation result: IDENTITY_MISMATCH', { reason: identityResult.reason });
      return result;
    }

    // Success!
    result.status = 'validated';
    logger.info('=== Validation result: VALIDATED ===', {
      url: result.url,
      fallbackUsed: result.fallbackUsed,
      identityMatch: identityResult.matchedParts
    });
    return result;

  } catch (error) {
    logger.error('Validation error', { error: error.message });
    result.status = 'error';
    result.error = error.message;
    return result;

  } finally {
    if (page) {
      await page.close();
    }
    // Restore original headless mode if we changed it for rework
    if (originalHeadlessMode !== null) {
      logger.info('Restoring headless mode after rework');
      setHeadless(originalHeadlessMode);
    }
  }
}

// ============================================================================
// DATABASE FUNCTIONS
// ============================================================================

/**
 * Update source status in database
 */
async function updateStatus(sourceId, status, extraFields = {}) {
  const update = {
    status,
    updated_at: new Date().toISOString(),
    ...extraFields
  };

  // Remove undefined values
  Object.keys(update).forEach(key => {
    if (update[key] === undefined) {
      delete update[key];
    }
  });

  const { error } = await supabase
    .from('nextsource_candidate_sources')
    .update(update)
    .eq('id', sourceId);

  if (error) {
    logger.error('Failed to update source status', { sourceId, status, error: error.message });
    throw error;
  }

  logger.debug('Source status updated', { sourceId, status });
}

// ============================================================================
// MAIN RUN FUNCTION (called by worker)
// ============================================================================

/**
 * Run validation stage for a source
 *
 * @param {object} source - The source to validate (from database)
 * @param {string} workerId - The worker running this stage
 * @returns {object} - Result with success/failure and updated status
 */
async function run(source, workerId) {
  const startTime = Date.now();

  logger.info('Starting validation stage', {
    sourceId: source.id,
    domain: source.domain,
    workerId
  });

  try {
    // Log that validation is starting
    await appendActivityLog(source.id, 'validation_started', workerId, {
      domain: source.domain,
      url: source.initial_url || `https://${source.domain}`
    });

    // Update status to 'validating' (15%)
    await updateStatus(source.id, 'validating', { worker_id: workerId });

    // Build the URL to validate
    const url = source.initial_url || `https://${source.domain}`;

    // Sites that ALWAYS need visible browser (aggressive bot detection)
    const ALWAYS_VISIBLE_SITES = [
      /opengov\.com/i,
      /bonfire/i
    ];
    const needsVisibleBrowser = ALWAYS_VISIBLE_SITES.some(pattern => pattern.test(url));

    // Check if this is a rework (was previously captcha_blocked, login redirect, or similar)
    // If so, use visible Chrome and longer waits to try to get past bot protection
    const errorMsg = source.error_message?.toLowerCase() || '';
    const isRework = needsVisibleBrowser ||
                     errorMsg.includes('cloudflare') ||
                     errorMsg.includes('captcha') ||
                     errorMsg.includes('bot protection') ||
                     errorMsg.includes('forbidden') ||
                     errorMsg.includes('403') ||
                     errorMsg.includes('blocked') ||
                     errorMsg.includes('login') ||
                     errorMsg.includes('visible browser');

    if (isRework) {
      logger.info('Using visible Chrome', {
        sourceId: source.id,
        reason: needsVisibleBrowser ? 'Site requires visible browser' : 'Rework from previous error',
        previousError: source.error_message
      });
    }

    // Run validation
    const result = await validateSite(url, {
      expectedName: source.display_name || source.name,
      isRework  // Pass rework flag to enable visible Chrome
    });

    // Build update data based on result
    const updateData = {
      updated_at: new Date().toISOString(),
      worker_id: null  // Release worker claim
    };

    // Detect procurement platform from URL (Bonfire, PlanetBids, etc.)
    const detectedPlatform = detectPlatform(url) || detectPlatform(result.url);
    if (detectedPlatform) {
      logger.info('Procurement platform detected', { platform: detectedPlatform, url: result.url });
    }

    // Map validation result to database status
    if (result.status === 'validated') {
      updateData.status = 'validated';
      updateData.error_message = null;  // Clear any previous error

      // Set entity type from identity verification (School, City, County, etc.)
      if (result.identityVerification?.entityType) {
        updateData.platform_guess = result.identityVerification.entityType;
        logger.info('Entity type set', { entityType: result.identityVerification.entityType });
      }

      if (result.fallbackUsed && result.brokenPath) {
        // Original URL was 404, root validated - root becomes the active listing URL
        updateData.listing_url = result.url;
        updateData.domain = new URL(result.url).hostname.replace(/^www\./, '');

        // Append broken path to related_urls array
        const existingRelated = source.related_urls || [];
        existingRelated.push({
          url: result.brokenPath,
          type: 'broken',
          status: 'invalid',
          reason: '404 - Page not found',
          discovered_at: new Date().toISOString()
        });
        updateData.related_urls = existingRelated;

        logger.info('Root validated as listing URL, broken path added to related_urls', {
          listingUrl: result.url,
          brokenPath: result.brokenPath
        });
      } else {
        // Original URL works - use it as the listing URL
        updateData.listing_url = result.url;

        // Check if the final URL is on a different domain (redirect happened)
        const originalDomain = source.domain;
        const finalDomain = new URL(result.url).hostname.replace(/^www\./, '');

        // Don't update domain for multi-tenant platforms (domain contains path like planetbids.com/portal/123)
        const isMultiTenantDomain = originalDomain.includes('/');

        if (!isMultiTenantDomain && finalDomain !== originalDomain && !originalDomain.includes(finalDomain) && !finalDomain.includes(originalDomain)) {
          // Domain changed (e.g., co.santa-cruz.ca.us -> santacruzcountyca.gov)
          updateData.domain = finalDomain;
          logger.info('Domain updated due to redirect', {
            originalDomain,
            finalDomain,
            listingUrl: result.url
          });
        } else {
          logger.info('Original URL valid, set as listing URL', {
            listingUrl: result.url
          });
        }
      }
    } else if (result.status === 'unreachable') {
      updateData.status = 'unreachable';
      updateData.error_message = result.error || 'Site not reachable';
    } else if (result.status === 'broken_page') {
      updateData.status = 'broken_page';
      updateData.error_message = result.error || 'Page shows error (soft 404)';
    } else if (result.status === 'identity_mismatch') {
      updateData.status = 'identity_mismatch';
      updateData.error_message = result.error || 'Site does not match expected entity';
    } else if (result.status === 'captcha_blocked') {
      updateData.status = 'captcha_blocked';
      updateData.error_message = result.error || 'Blocked by Cloudflare/bot protection';
    } else if (result.status === 'auth_required') {
      updateData.status = 'auth_required';
      updateData.error_message = result.error || 'Authentication or access required';
    } else {
      updateData.status = 'error';
      updateData.error_message = result.error || 'Unknown validation error';
    }

    // Store validation details in review_notes
    // Flag sources that need visible browser for bot protection bypass
    const flagVisibleBrowser = result.status === 'captcha_blocked' ||
                                result.status === 'auth_required' ||
                                needsVisibleBrowser ||
                                (result.error && (result.error.toLowerCase().includes('forbidden') ||
                                                  result.error.toLowerCase().includes('403') ||
                                                  result.error.toLowerCase().includes('login')));

    updateData.review_notes = JSON.stringify({
      validated_at: result.validatedAt,
      original_url: result.originalUrl,
      final_url: result.url,
      fallback_used: result.fallbackUsed,
      broken_path: result.brokenPath,
      identity_verification: result.identityVerification,
      reachable: result.reachable,
      requires_visible_browser: flagVisibleBrowser || undefined,
      // Store platform in navigation object so dashboard CSS can find it
      navigation: detectedPlatform ? { platform: detectedPlatform } : undefined
    });

    // Check for duplicate listing_url before saving
    if (updateData.listing_url) {
      const { data: existingSource } = await from('nextsource_candidate_sources')
        .select('id, display_name, domain, related_urls')
        .eq('listing_url', updateData.listing_url)
        .neq('id', source.id)
        .single();

      if (existingSource) {
        // URL already exists - auto-merge this source into the existing one
        logger.info('Duplicate listing_url detected, auto-merging', {
          sourceId: source.id,
          existingSourceId: existingSource.id,
          listingUrl: updateData.listing_url
        });

        // Add this source's info to existing source's related_urls
        const existingRelated = existingSource.related_urls || [];
        existingRelated.push({
          domain: source.domain,
          initial_url: source.initial_url,
          merged_from_id: source.id,
          merged_at: new Date().toISOString(),
          reason: 'duplicate_listing_url'
        });

        await from('nextsource_candidate_sources')
          .update({
            related_urls: existingRelated,
            updated_at: new Date().toISOString()
          })
          .eq('id', existingSource.id);

        // Mark this source as merged
        await updateStatus(source.id, 'merged', {
          error_message: `Auto-merged: Same listing URL as ${existingSource.display_name || existingSource.domain}`,
          worker_id: null
        });

        await closeBrowser();

        return {
          success: true,
          status: 'merged',
          mergedInto: existingSource.id,
          duration_ms: Date.now() - startTime
        };
      }
    }

    // Update the source
    await updateStatus(source.id, updateData.status, updateData);

    // Log completion
    const duration = Date.now() - startTime;
    await appendActivityLog(source.id, 'validation_completed', workerId, {
      status: updateData.status,
      duration_ms: duration,
      fallback_used: result.fallbackUsed,
      identity_verified: result.identityVerification?.verified
    });

    // Release worker
    await appendActivityLog(source.id, 'released', workerId, {
      final_status: updateData.status
    });

    logger.info('Validation complete', {
      sourceId: source.id,
      status: updateData.status,
      duration_ms: duration
    });

    // Close browser to free resources
    await closeBrowser();

    return {
      success: updateData.status === 'validated',
      status: updateData.status,
      duration_ms: duration,
      fallbackUsed: result.fallbackUsed,
      validatedUrl: result.url
    };

  } catch (error) {
    logger.error('Validation failed with error', {
      sourceId: source.id,
      error: error.message
    });

    // Update to error status
    await updateStatus(source.id, 'error', {
      error_message: error.message,
      worker_id: null
    });

    await appendActivityLog(source.id, 'validation_completed', workerId, {
      status: 'error',
      error: error.message
    });

    // Close browser
    try {
      await closeBrowser();
    } catch (e) {
      // ignore
    }

    return {
      success: false,
      status: 'error',
      error: error.message
    };
  }
}

module.exports = { run };
