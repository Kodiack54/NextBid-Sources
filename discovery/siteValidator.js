/**
 * Site Validator - Stage 1
 *
 * PURPOSE: Validate that a source is reachable and is who they claim to be.
 *
 * What it does:
 * 1. Load the URL - is it reachable?
 * 2. Check for broken page (404, "page not found", etc.)
 * 3. If broken AND has a path → try root domain
 * 4. Verify identity - is this actually "City of X" / "Sacramento City USD"?
 *
 * Results:
 * - validated: Site is reachable and identity matches
 * - unreachable: Cannot connect to site
 * - broken_page: Page loads but shows error (soft 404)
 * - identity_mismatch: Site doesn't match expected entity
 *
 * What it does NOT do (that's Navigation's job):
 * - No procurement keyword detection
 * - No login wall detection
 * - No platform detection
 * - No listing structure detection
 */

const { Logger } = require('../shared/logger');
const { newPage, closeBrowser } = require('../shared/browser');
const path = require('path');

const logger = new Logger('SiteValidator');

// Broken page indicators (soft 404)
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
  'the page you requested'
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

/**
 * Random delay between min and max milliseconds
 */
function randomDelay(min, max) {
  const ms = min + Math.random() * (max - min);
  return new Promise(resolve => setTimeout(resolve, ms));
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
 * Load a page with human-like behavior
 *
 * @param {object} page - Puppeteer page
 * @param {string} url - URL to load
 * @param {number} timeout - Timeout in ms
 * @returns {object} - Load result
 */
async function loadPage(page, url, timeout = 30000) {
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

    // Navigate and wait for network idle
    const response = await page.goto(url, {
      waitUntil: 'networkidle2',
      timeout
    });

    result.loadTime = Date.now() - startTime;
    result.finalUrl = page.url();

    if (response) {
      result.statusCode = response.status();
      result.success = result.statusCode >= 200 && result.statusCode < 400;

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

          if (hasContent && !title.toLowerCase().includes('denied') && !title.toLowerCase().includes('blocked')) {
            logger.info('Page has content despite 403, treating as success');
            result.statusCode = 200;
            result.success = true;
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

  // Broken if we have indicators AND page is sparse
  // (avoids false positives on pages that mention "404" in other contexts)
  const isBroken = matches.length > 0 && (isSparse || matches.length >= 2);

  if (isBroken) {
    logger.info('Broken page detected', { matches, wordCount });
  }

  return {
    isBroken,
    matches,
    wordCount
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

    // Get meta description, og:title, h1, etc.
    const metaInfo = await page.evaluate(() => {
      const description = document.querySelector('meta[name="description"]')?.content || '';
      const ogTitle = document.querySelector('meta[property="og:title"]')?.content || '';
      const h1 = document.querySelector('h1')?.innerText || '';
      const siteName = document.querySelector('meta[property="og:site_name"]')?.content || '';
      return { description, ogTitle, h1, siteName };
    });

    logger.debug('Meta info found', metaInfo);

    // Get the current URL and domain
    const currentUrl = page.url();
    const domain = new URL(currentUrl).hostname;

    // Check if this is a government domain (more trusted)
    const isGovDomain = /\.(gov|mil|us|state\.[a-z]{2}\.us|[a-z]{2}\.us)$/i.test(domain);

    // Combine all text to search
    const searchText = [
      title,
      metaInfo.description,
      metaInfo.ogTitle,
      metaInfo.h1,
      metaInfo.siteName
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

    // Also check for acronyms (e.g., SCUSD for Sacramento City USD)
    const acronym = coreNameParts.map(p => p[0]).join('');
    if (acronym.length >= 3 && searchText.includes(acronym)) {
      coreMatchCount += 2;
      matchedParts.push(acronym);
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

/**
 * Main validation function
 *
 * @param {string} url - URL to validate
 * @param {object} options - Validation options
 * @returns {object} - Validation result
 */
async function validateSite(url, options = {}) {
  const {
    timeout = 30000,
    expectedName = null
  } = options;

  logger.info('=== Starting Validation ===', { url, expectedName });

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

  try {
    page = await newPage();

    // Step 1: Load the page
    logger.info('Step 1: Loading URL...');
    const loadResult = await loadPage(page, url, timeout);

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

    // Step 2: Check for broken page (soft 404 - page loaded but shows error content)
    logger.info('Step 2: Checking for broken page...');
    const pageText = await page.evaluate(() => document.body.innerText || '');
    const brokenCheck = detectBrokenPage(pageText);

    if (brokenCheck.isBroken) {
      logger.info('Page appears broken (soft 404), checking for fallback...');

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
  }
}

// CLI support for testing
if (require.main === module) {
  const testUrl = process.argv[2];
  const expectedName = process.argv[3];

  if (!testUrl) {
    console.log('Usage: node siteValidator.js <url> [expectedName]');
    console.log('Example: node siteValidator.js https://www.scusd.edu "Sacramento City USD"');
    process.exit(1);
  }

  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

  validateSite(testUrl, { expectedName })
    .then(result => {
      console.log('\n=== Validation Result ===');
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.status === 'validated' ? 0 : 1);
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
  validateSite,
  loadPage,
  detectBrokenPage,
  detectRedirectPage,
  verifyIdentity,
  extractRootUrl,
  hasPath,
  BROKEN_PAGE_INDICATORS,
  REDIRECT_PAGE_INDICATORS
};
