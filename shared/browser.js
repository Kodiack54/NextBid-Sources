/**
 * Browser Manager
 *
 * Shared Puppeteer browser instance with stealth configuration
 * Supports headless mode toggle for "watch" functionality
 */

const puppeteer = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
const { Logger } = require('./logger');

puppeteer.use(StealthPlugin());

const logger = new Logger('Browser');

let browserInstance = null;
let currentHeadlessMode = false; // Default to visible browser for accuracy

/**
 * Set headless mode for next browser launch
 * @param {boolean} headless - true for invisible, false for visible window
 */
function setHeadless(headless) {
  const wasHeadless = currentHeadlessMode;
  currentHeadlessMode = headless;
  logger.info('Headless mode changed', { headless, wasHeadless });

  // If mode changed and browser exists, close it so next getBrowser() uses new mode
  if (wasHeadless !== headless && browserInstance && browserInstance.isConnected()) {
    logger.info('Closing browser to apply new headless mode');
    browserInstance.close().catch(() => {});
    browserInstance = null;
  }
}

/**
 * Get current headless mode
 */
function isHeadless() {
  return currentHeadlessMode;
}

/**
 * Get or create browser instance
 */
async function getBrowser() {
  if (browserInstance && browserInstance.isConnected()) {
    return browserInstance;
  }

  logger.info('Launching new browser instance', { headless: currentHeadlessMode });

  // Use installed Chrome for better bot detection avoidance
  const chromePath = process.platform === 'win32'
    ? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
    : '/usr/bin/google-chrome';

  browserInstance = await puppeteer.launch({
    headless: currentHeadlessMode,  // Controlled by setHeadless()
    executablePath: chromePath,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-accelerated-2d-canvas',
      '--window-size=1920,1080',
      // Additional stealth args
      '--disable-blink-features=AutomationControlled',
      '--disable-features=IsolateOrigins,site-per-process',
      '--disable-infobars',
      '--enable-features=NetworkService,NetworkServiceInProcess'
    ],
    defaultViewport: null,  // Use window size instead of fixed viewport
    ignoreDefaultArgs: ['--enable-automation']
  });

  browserInstance.on('disconnected', () => {
    logger.info('Browser disconnected');
    browserInstance = null;
  });

  return browserInstance;
}

/**
 * Create a new page with standard configuration
 */
async function newPage() {
  const browser = await getBrowser();
  const page = await browser.newPage();

  // Set realistic user agent
  await page.setUserAgent(
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
  );

  // Set extra headers
  await page.setExtraHTTPHeaders({
    'Accept-Language': 'en-US,en;q=0.9',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8'
  });

  // Enhanced anti-detection: Override navigator.webdriver and fake Chrome runtime
  // This helps bypass Cloudflare Turnstile and similar bot detection
  await page.evaluateOnNewDocument(() => {
    // Hide webdriver
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });

    // Fake Chrome runtime
    window.chrome = { runtime: {} };

    // Override permissions
    const originalQuery = window.navigator.permissions.query;
    window.navigator.permissions.query = (parameters) => (
      parameters.name === 'notifications' ?
        Promise.resolve({ state: Notification.permission }) :
        originalQuery(parameters)
    );
  });

  // Load full page (no resource blocking) for accurate analysis
  // Need to see everything: login forms, procurement keywords, links, etc.

  return page;
}

/**
 * Take a full page snapshot (text + screenshot)
 */
async function takeSnapshot(page, outputDir) {
  const fs = require('fs');
  const path = require('path');

  const timestamp = Date.now();
  const url = page.url();
  const domain = new URL(url).hostname.replace(/\./g, '_');

  // Ensure output directory exists
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  // Get page text
  const pageText = await page.evaluate(() => document.body.innerText);

  // Get page HTML
  const pageHtml = await page.content();

  // Take screenshot
  const screenshotPath = path.join(outputDir, `${domain}_${timestamp}.png`);
  await page.screenshot({ path: screenshotPath, fullPage: true });

  // Save text
  const textPath = path.join(outputDir, `${domain}_${timestamp}.txt`);
  fs.writeFileSync(textPath, pageText);

  // Save HTML
  const htmlPath = path.join(outputDir, `${domain}_${timestamp}.html`);
  fs.writeFileSync(htmlPath, pageHtml);

  logger.info('Snapshot taken', { domain, timestamp });

  return {
    url,
    domain,
    timestamp,
    screenshotPath,
    textPath,
    htmlPath,
    pageText,
    pageHtml
  };
}

/**
 * Close browser instance
 */
async function closeBrowser() {
  if (browserInstance) {
    await browserInstance.close();
    browserInstance = null;
    logger.info('Browser closed');
  }
}

/**
 * Human-like delay
 */
function delay(ms) {
  const variance = ms * 0.3; // 30% variance
  const actualDelay = ms + (Math.random() * variance * 2 - variance);
  return new Promise(resolve => setTimeout(resolve, actualDelay));
}

module.exports = {
  getBrowser,
  newPage,
  takeSnapshot,
  closeBrowser,
  delay,
  setHeadless,
  isHeadless
};
