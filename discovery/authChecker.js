/**
 * Authentication Checker Module
 *
 * Detects if a procurement portal requires authentication:
 * - Login forms
 * - Paywalls
 * - Registration requirements
 * - API keys
 *
 * Also handles:
 * - Detecting free vs paid tiers
 * - Finding registration pages
 * - Identifying subscription requirements
 */

const { Logger } = require('../shared/logger');
const { newPage, delay } = require('../shared/browser');

const logger = new Logger('AuthChecker');

/**
 * Authentication indicators to look for in page content
 */
const AUTH_INDICATORS = {
  login_required: [
    'log in to view',
    'login required',
    'sign in to continue',
    'please log in',
    'member login',
    'vendor login',
    'supplier login',
    'create an account',
    'register to view',
    'registration required',
    'must be registered',
    'access denied',
    'unauthorized',
    '401',
    '403'
  ],
  paywall: [
    'subscription required',
    'premium access',
    'upgrade to view',
    'paid membership',
    'pricing',
    'subscribe now',
    'purchase access',
    'buy now',
    'credit card',
    'payment required',
    'annual fee',
    'membership fee'
  ],
  free_registration: [
    'free registration',
    'register for free',
    'create free account',
    'no cost to register',
    'free vendor registration',
    'free supplier registration'
  ]
};

/**
 * Login form selectors to detect
 */
const LOGIN_FORM_SELECTORS = [
  'form[action*="login"]',
  'form[action*="signin"]',
  'form[action*="auth"]',
  'form#login',
  'form#loginForm',
  'form.login-form',
  'input[type="password"]',
  '#username',
  '#email',
  '#password',
  'input[name="username"]',
  'input[name="email"]',
  'input[name="password"]'
];

/**
 * Check a URL for authentication requirements
 *
 * @param {object} page - Puppeteer page object (already navigated)
 * @param {string} pageText - Page text content
 * @returns {object} - Authentication status and details
 */
async function checkAuthentication(page, pageText) {
  logger.info('Checking authentication requirements');

  const result = {
    requires_auth: false,
    auth_type: 'none', // none, login, paywall, registration
    free_registration: false,
    login_url: null,
    registration_url: null,
    indicators_found: [],
    confidence: 0
  };

  const pageTextLower = pageText.toLowerCase();
  const pageUrl = page.url();

  // Check for login/registration indicators in text
  for (const indicator of AUTH_INDICATORS.login_required) {
    if (pageTextLower.includes(indicator.toLowerCase())) {
      result.indicators_found.push({ type: 'login_required', text: indicator });
      result.requires_auth = true;
      result.auth_type = 'login';
    }
  }

  // Check for paywall indicators
  for (const indicator of AUTH_INDICATORS.paywall) {
    if (pageTextLower.includes(indicator.toLowerCase())) {
      result.indicators_found.push({ type: 'paywall', text: indicator });
      result.requires_auth = true;
      result.auth_type = 'paywall';
    }
  }

  // Check for free registration
  for (const indicator of AUTH_INDICATORS.free_registration) {
    if (pageTextLower.includes(indicator.toLowerCase())) {
      result.indicators_found.push({ type: 'free_registration', text: indicator });
      result.free_registration = true;
    }
  }

  // Check for login form elements
  const hasLoginForm = await page.evaluate((selectors) => {
    for (const selector of selectors) {
      if (document.querySelector(selector)) {
        return true;
      }
    }
    return false;
  }, LOGIN_FORM_SELECTORS);

  if (hasLoginForm) {
    result.indicators_found.push({ type: 'login_form', text: 'Login form detected' });
    result.requires_auth = true;
    if (result.auth_type === 'none') {
      result.auth_type = 'login';
    }
  }

  // Try to find login/registration URLs
  const authUrls = await page.evaluate(() => {
    const links = Array.from(document.querySelectorAll('a'));
    const loginLink = links.find(a =>
      a.href && (
        a.href.includes('login') ||
        a.href.includes('signin') ||
        a.innerText?.toLowerCase().includes('log in') ||
        a.innerText?.toLowerCase().includes('sign in')
      )
    );
    const registerLink = links.find(a =>
      a.href && (
        a.href.includes('register') ||
        a.href.includes('signup') ||
        a.innerText?.toLowerCase().includes('register') ||
        a.innerText?.toLowerCase().includes('sign up') ||
        a.innerText?.toLowerCase().includes('create account')
      )
    );

    return {
      login: loginLink?.href || null,
      register: registerLink?.href || null
    };
  });

  result.login_url = authUrls.login;
  result.registration_url = authUrls.register;

  // Calculate confidence
  if (result.indicators_found.length >= 3) {
    result.confidence = 0.9;
  } else if (result.indicators_found.length >= 2) {
    result.confidence = 0.7;
  } else if (result.indicators_found.length >= 1) {
    result.confidence = 0.5;
  }

  // Check if we're ON a login page vs. a page that LINKS to login
  const isLoginPage = pageUrl.includes('login') || pageUrl.includes('signin') || hasLoginForm;

  if (isLoginPage && !result.requires_auth) {
    result.requires_auth = true;
    result.auth_type = 'login';
    result.confidence = 0.8;
  }

  logger.info('Auth check complete', {
    requires_auth: result.requires_auth,
    auth_type: result.auth_type,
    free_registration: result.free_registration,
    indicators: result.indicators_found.length
  });

  return result;
}

/**
 * Check if we can access bid content without auth
 *
 * Navigates through the site trying to reach actual bid listings
 */
async function canAccessBidsWithoutAuth(page, startUrl) {
  logger.info('Checking if bids accessible without auth', { url: startUrl });

  // Common paths to try for bid listings
  const bidPaths = [
    '/bids',
    '/opportunities',
    '/procurement',
    '/solicitations',
    '/rfp',
    '/rfq',
    '/bidding',
    '/vendor/opportunities',
    '/open-bids',
    '/current-bids',
    '/active-solicitations'
  ];

  try {
    const baseUrl = new URL(startUrl).origin;

    for (const path of bidPaths) {
      const testUrl = baseUrl + path;

      try {
        const response = await page.goto(testUrl, {
          waitUntil: 'domcontentloaded',
          timeout: 15000
        });

        if (!response || response.status() >= 400) {
          continue;
        }

        await delay(2000);

        const pageText = await page.evaluate(() => document.body.innerText || '');
        const authCheck = await checkAuthentication(page, pageText);

        // If we found a page that doesn't require auth and has bid-like content
        if (!authCheck.requires_auth) {
          const hasBidContent = pageText.toLowerCase().includes('rfp') ||
                               pageText.toLowerCase().includes('bid') ||
                               pageText.toLowerCase().includes('solicitation') ||
                               pageText.toLowerCase().includes('opportunity');

          if (hasBidContent) {
            logger.info('Found accessible bids page', { url: testUrl });
            return {
              accessible: true,
              url: testUrl,
              auth_check: authCheck
            };
          }
        }
      } catch (navError) {
        // Path doesn't exist, continue
      }
    }

    return { accessible: false, url: null, auth_check: null };

  } catch (error) {
    logger.error('Error checking bid accessibility', { error: error.message });
    return { accessible: false, url: null, error: error.message };
  }
}

/**
 * Determine the best auth strategy for a source
 */
function determineAuthStrategy(authCheck, accessCheck) {
  if (!authCheck.requires_auth && accessCheck?.accessible) {
    return {
      strategy: 'open_access',
      recommendation: 'No authentication needed - can scrape directly',
      action: 'proceed_to_pattern_learning'
    };
  }

  if (authCheck.free_registration) {
    return {
      strategy: 'free_registration',
      recommendation: 'Free registration available - can create vendor account',
      action: 'queue_for_registration',
      registration_url: authCheck.registration_url
    };
  }

  if (authCheck.auth_type === 'login' && authCheck.login_url) {
    return {
      strategy: 'credentials_required',
      recommendation: 'Login required - need credentials from user',
      action: 'request_credentials',
      login_url: authCheck.login_url
    };
  }

  if (authCheck.auth_type === 'paywall') {
    return {
      strategy: 'paid_access',
      recommendation: 'Paid subscription required - may not be viable',
      action: 'mark_as_paid_only'
    };
  }

  return {
    strategy: 'unknown',
    recommendation: 'Could not determine auth requirements',
    action: 'manual_review'
  };
}

module.exports = {
  checkAuthentication,
  canAccessBidsWithoutAuth,
  determineAuthStrategy,
  AUTH_INDICATORS,
  LOGIN_FORM_SELECTORS
};
