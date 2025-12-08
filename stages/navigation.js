/**
 * Navigation Stage (Stage 2)
 *
 * Purpose: Find the path from homepage to the bid/opportunity listing page.
 *
 * What it does:
 * 1. Start from the validated listing_url (or domain root)
 * 2. Scan page for procurement-related links
 * 3. Store discovered pages as related_urls with labels
 * 4. Click through navigation (limit ~10 pages per session)
 * 5. Detect listing pages or external procurement portals
 * 6. Update active URL when found
 *
 * Input: Source with status 'queued_navigation'
 * Output: Source with status 'navigated' (success) or failure status
 *
 * Failure statuses:
 * - no_portal_review: Could not find a bid portal (needs human review)
 * - auth_required: Site requires login to access listings
 * - captcha_blocked: Site has captcha we can't bypass
 */

const { Logger } = require('../shared/logger');
const { appendActivityLog } = require('../shared/activityLog');
const { newPage, delay, closeBrowser } = require('../shared/browser');
const { createClient } = require('@supabase/supabase-js');
const fs = require('fs');
const path = require('path');

const logger = new Logger('Stage:Navigation');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

// Path to platforms config
const PLATFORMS_CONFIG_PATH = path.join(__dirname, '..', 'config', 'platforms.json');

/**
 * Load platforms config from JSON file
 */
function loadPlatformsConfig() {
  try {
    const configData = fs.readFileSync(PLATFORMS_CONFIG_PATH, 'utf8');
    return JSON.parse(configData);
  } catch (error) {
    logger.warn('Could not load platforms config, using defaults', { error: error.message });
    return { platforms: [] };
  }
}

/**
 * Get live platforms from config
 */
function getLivePlatforms() {
  const config = loadPlatformsConfig();
  return config.platforms
    .filter(p => p.live)
    .map(p => ({ pattern: new RegExp(p.pattern, 'i'), name: p.name }));
}

// Max pages to visit per session (avoid detection)
const MAX_PAGES_PER_SESSION = parseInt(process.env.MAX_PAGES_PER_SESSION) || 20;

// Max total pages across all sessions before giving up
const MAX_TOTAL_PAGES = parseInt(process.env.MAX_TOTAL_PAGES) || 60; // 3 sessions of 20

// Keywords that suggest procurement/bid pages (PRIORITY ORDER)
const PROCUREMENT_KEYWORDS = [
  // Primary (high score) - Most likely to lead to bids
  'bids', 'rfp', 'rfq', 'rfi', 'solicitations', 'procurement',
  'opportunities', 'tenders', 'contracts', 'purchasing',

  // Secondary (medium score)
  'vendors', 'suppliers', 'business', 'bidding', 'quotes',
  'proposals', 'acquisitions', 'sourcing',

  // Tertiary (low score)
  'finance', 'administrative', 'services', 'departments'
];

// Keywords that indicate we're on the wrong path
const NEGATIVE_KEYWORDS = [
  'login', 'sign in', 'register', 'account', 'password',
  'cart', 'checkout', 'payment', 'donate',
  'news', 'press', 'blog', 'events', 'calendar',
  'contact', 'careers', 'jobs'
];

// Links to absolutely avoid clicking
const DANGEROUS_PATTERNS = [
  /logout/i,
  /sign.?out/i,
  /delete/i,
  /remove/i,
  /cancel/i,
  /unsubscribe/i,
  /admin/i,
  /settings/i,
  /preferences/i,
  /\.pdf$/i,
  /\.doc[x]?$/i,
  /\.xls[x]?$/i,
  /mailto:/i,
  /tel:/i,
  /javascript:void/i,
  // Social media & sharing
  /facebook\.com/i,
  /twitter\.com/i,
  /linkedin\.com/i,
  /instagram\.com/i,
  /youtube\.com/i,
  /addtoany\.com/i,
  /sharethis\.com/i,
  /share.*button/i,
  // External domains we should not follow
  /google\.com/i,
  /bing\.com/i,
  /yahoo\.com/i
];

// LIVE platforms - loaded from config, skip to testing
// Use getLivePlatforms() function to get current live platforms

// Known procurement platforms - still need full discovery process
const PROCUREMENT_PLATFORMS = [
  { pattern: /bidnet(direct)?\.com/i, name: 'BidNet' },
  { pattern: /opengov\.com/i, name: 'OpenGov' },
  { pattern: /bonfire(hub)?\.com/i, name: 'Bonfire' },
  { pattern: /ionwave\.net/i, name: 'IonWave' },
  { pattern: /bidexpress\.com/i, name: 'BidExpress' },
  { pattern: /periscope/i, name: 'Periscope' },
  { pattern: /negometrix/i, name: 'Negometrix' },
  { pattern: /jaggaer/i, name: 'Jaggaer' },
  { pattern: /perfect\.com/i, name: 'Perfect Commerce' },
  { pattern: /bidsync\.com/i, name: 'BidSync' },
  { pattern: /demandstar\.com/i, name: 'DemandStar' },
  { pattern: /bidamount\.com/i, name: 'BidAmount' },
  { pattern: /mitn\.info/i, name: 'MITN' },
  { pattern: /merx\.com/i, name: 'MERX' },
  { pattern: /ebidexchange\.com/i, name: 'eBidExchange' }
];

// Patterns that suggest we found a listing page
const LISTING_INDICATORS = [
  'results', 'showing', 'found', 'items', 'records',
  'page 1', 'next', 'previous', 'sort by',
  'filter', 'search results', 'bid number', 'solicitation number',
  'due date', 'closing date', 'deadline', 'open bids', 'current bids'
];

// Portal redirect indicators - text suggesting bids moved elsewhere
const PORTAL_REDIRECT_INDICATORS = [
  'solicitations will be posted',
  'bids are now posted',
  'moved to',
  'please visit',
  'new procurement portal',
  'click here to view',
  'view our bids at',
  'procurement system',
  'e-procurement'
];

// Text patterns indicating they use an external platform for bids
// These match phrases like "Check out SAM.gov" or "Visit SAM.gov for opportunities"
const EXTERNAL_PLATFORM_PHRASES = [
  { pattern: /check\s+out\s+sam\.gov/i, platform: 'SAM.gov' },
  { pattern: /visit\s+sam\.gov/i, platform: 'SAM.gov' },
  { pattern: /posted\s+(on|at|to)\s+sam\.gov/i, platform: 'SAM.gov' },
  { pattern: /opportunities\s+(on|at)\s+sam\.gov/i, platform: 'SAM.gov' },
  { pattern: /sam\.gov\s+for\s+(current\s+)?opportunities/i, platform: 'SAM.gov' },
  { pattern: /bids?\s+(are\s+)?(on|at|posted\s+to)\s+sam\.gov/i, platform: 'SAM.gov' },
  { pattern: /check\s+out\s+planetbids?/i, platform: 'PlanetBids' },
  { pattern: /visit\s+planetbids?/i, platform: 'PlanetBids' },
  { pattern: /posted\s+(on|at|to)\s+planetbids?/i, platform: 'PlanetBids' },
  { pattern: /check\s+out\s+bidnet/i, platform: 'BidNet' },
  { pattern: /visit\s+bidnet/i, platform: 'BidNet' },
  { pattern: /posted\s+(on|at|to)\s+bidnet/i, platform: 'BidNet' }
];

// Keywords that indicate auction/surplus (NextBidder) vs opportunities (NextBid)
const AUCTION_KEYWORDS = [
  'auction', 'auctions', 'surplus', 'liquidation', 'sell to',
  'selling', 'for sale', 'sales', 'dispose', 'disposal',
  'used equipment', 'excess property', 'government sales',
  'fleet sales', 'vehicle auction', 'property sale'
];

// Known auction platforms - these go to NextBidder
const AUCTION_PLATFORMS = [
  { pattern: /govplanet\.com/i, name: 'GovPlanet' },
  { pattern: /gsaauctions\.gov/i, name: 'GSA Auctions' },
  { pattern: /publicsurplus\.com/i, name: 'PublicSurplus' },
  { pattern: /govdeals\.com/i, name: 'GovDeals' },
  { pattern: /propertyroom\.com/i, name: 'PropertyRoom' },
  { pattern: /auctionsinternational\.com/i, name: 'Auctions International' },
  { pattern: /municibid\.com/i, name: 'Municibid' },
  { pattern: /ironplanet\.com/i, name: 'IronPlanet' },
  { pattern: /bidspotter\.com/i, name: 'BidSpotter' }
];

/**
 * Wait for page to fully load, then scroll to reveal lazy-loaded content
 * @param {Page} page - Puppeteer page
 */
async function waitAndScroll(page) {
  try {
    // Wait for DOM content to be fully loaded
    await page.waitForFunction(() => document.readyState === 'complete', { timeout: 10000 });

    // Get page height
    const pageHeight = await page.evaluate(() => document.body.scrollHeight);
    const viewportHeight = await page.evaluate(() => window.innerHeight);

    // Scroll down in steps to trigger lazy loading
    let scrollPosition = 0;
    const scrollStep = viewportHeight * 0.8; // 80% of viewport

    while (scrollPosition < pageHeight) {
      scrollPosition += scrollStep;
      await page.evaluate((pos) => window.scrollTo(0, pos), scrollPosition);
      await delay(300); // Brief pause between scrolls
    }

    // Scroll back to top
    await page.evaluate(() => window.scrollTo(0, 0));
    await delay(500);

    // Wait for any lazy-loaded images/content
    await page.waitForFunction(() => {
      const images = document.querySelectorAll('img');
      return Array.from(images).every(img => img.complete || !img.src);
    }, { timeout: 5000 }).catch(() => {}); // Don't fail if images timeout

  } catch (error) {
    // Don't fail navigation if scroll fails
    logger.debug('Scroll helper failed (non-critical)', { error: error.message });
  }
}

/**
 * Check if a URL/text matches dangerous patterns
 */
function isDangerous(url, text) {
  const combined = `${url} ${text}`.toLowerCase();
  return DANGEROUS_PATTERNS.some(pattern => pattern.test(combined));
}

/**
 * Check if URL is a known procurement platform
 */
function checkProcurementPlatform(url) {
  for (const platform of PROCUREMENT_PLATFORMS) {
    if (platform.pattern.test(url)) {
      return platform.name;
    }
  }
  return null;
}

/**
 * Check if URL is a known auction platform (NextBidder)
 */
function checkAuctionPlatform(url) {
  for (const platform of AUCTION_PLATFORMS) {
    if (platform.pattern.test(url)) {
      return platform.name;
    }
  }
  return null;
}

/**
 * Check if URL is a LIVE platform (already on NextBid servers - skip to testing)
 */
function checkLivePlatform(url) {
  const livePlatforms = getLivePlatforms();
  for (const platform of livePlatforms) {
    if (platform.pattern.test(url)) {
      return platform.name;
    }
  }
  return null;
}

/**
 * Check if link text/URL suggests auction/surplus (NextBidder)
 */
function isAuctionLink(url, text) {
  const combined = `${url} ${text}`.toLowerCase();
  return AUCTION_KEYWORDS.some(kw => combined.includes(kw)) || checkAuctionPlatform(url);
}

/**
 * Label a discovered URL based on its content/path
 */
function labelUrl(url, linkText) {
  const combined = `${url} ${linkText}`.toLowerCase();

  // Check for auction platform (NextBidder)
  const auctionPlatform = checkAuctionPlatform(url);
  if (auctionPlatform) return { type: 'auction_portal', platform: auctionPlatform, product: 'NextBidder' };

  // Check for auction/surplus keywords (NextBidder)
  if (isAuctionLink(url, linkText)) {
    return { type: 'auction_page', product: 'NextBidder' };
  }

  // Check for procurement platform (NextBid)
  const platform = checkProcurementPlatform(url);
  if (platform) return { type: 'procurement_portal', platform, product: 'NextBid' };

  // Check for bid-related (NextBid)
  if (/bids?|rfp|rfq|solicitation|procurement|tender/i.test(combined)) {
    return { type: 'bids_page', product: 'NextBid' };
  }

  // Check for vendor/supplier pages
  if (/vendor|supplier|register/i.test(combined)) {
    return { type: 'vendor_page' };
  }

  // Check for department pages
  if (/department|division|office/i.test(combined)) {
    return { type: 'department_page' };
  }

  // Check for about pages
  if (/about|who.we.are|mission/i.test(combined)) {
    return { type: 'about_page' };
  }

  // Check for contact pages
  if (/contact|reach.us|email/i.test(combined)) {
    return { type: 'contact_page' };
  }

  return { type: 'related' };
}

/**
 * Create a new source for NextBidder when auction links are found
 * This is a secondary discovery - the main navigation continues looking for procurement
 */
async function createNextBidderSource(parentSource, auctionUrl, label) {
  try {
    // Check if this auction URL already has a source
    const { data: existing } = await supabase
      .from('nextsource_candidate_sources')
      .select('id')
      .or(`domain.eq.${new URL(auctionUrl).hostname},listing_url.eq.${auctionUrl}`)
      .single();

    if (existing) {
      logger.info('NextBidder source already exists', { url: auctionUrl, existingId: existing.id });
      return null;
    }

    // Create new source for NextBidder
    const newSource = {
      domain: new URL(auctionUrl).hostname,
      listing_url: auctionUrl,
      status: 'new',
      product: 'NextBidder',
      source_type: parentSource.source_type,
      entity_name: parentSource.entity_name,
      state: parentSource.state,
      county: parentSource.county,
      review_notes: JSON.stringify({
        discovered_from: {
          parent_source_id: parentSource.id,
          parent_domain: parentSource.domain,
          discovered_at: new Date().toISOString(),
          label: label
        }
      }),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };

    const { data, error } = await supabase
      .from('nextsource_candidate_sources')
      .insert(newSource)
      .select()
      .single();

    if (error) {
      logger.error('Failed to create NextBidder source', { error: error.message, url: auctionUrl });
      return null;
    }

    logger.info('Created new NextBidder source', {
      newSourceId: data.id,
      parentSourceId: parentSource.id,
      auctionUrl,
      platform: label.platform
    });

    return data;
  } catch (err) {
    logger.error('Error creating NextBidder source', { error: err.message, url: auctionUrl });
    return null;
  }
}

/**
 * Run navigation stage for a source
 */
async function run(source, workerId) {
  const startTime = Date.now();

  logger.info('Starting navigation stage', {
    sourceId: source.id,
    domain: source.domain,
    listingUrl: source.listing_url,
    workerId
  });

  let page = null;
  const visitedUrls = new Set();
  const discoveredUrls = []; // URLs we find and label
  let pagesVisited = 0;

  try {
    // Log that navigation is starting
    await appendActivityLog(source.id, 'navigation_started', workerId, {
      domain: source.domain,
      startUrl: source.listing_url || `https://${source.domain}`
    });

    // Update status to 'navigating'
    await updateStatus(source.id, 'navigating', { worker_id: workerId });

    // Get existing related_urls from previous sessions
    const existingRelatedUrls = parseRelatedUrls(source.related_urls);
    existingRelatedUrls.forEach(u => visitedUrls.add(u.url));

    // Count previously visited pages (for total pages limit across sessions)
    const previouslyVisitedCount = existingRelatedUrls.filter(u => u.visited === true).length;

    // Build the URL to start navigation from
    const startUrl = source.listing_url || `https://${source.domain}`;

    // Check IMMEDIATELY if this is a LIVE platform - skip all navigation
    const earlyLivePlatform = checkLivePlatform(startUrl);
    if (earlyLivePlatform) {
      logger.info('LIVE platform detected at start - skipping navigation, going to testing', {
        platform: earlyLivePlatform,
        url: startUrl,
        sourceId: source.id
      });

      // Update source to in_testing and set platform
      await updateStatus(source.id, 'in_testing', {
        listing_url: startUrl,
        platform_guess: earlyLivePlatform,
        worker_id: null
      });

      await appendActivityLog(source.id, 'navigation', workerId, {
        status: 'passed',
        platform: earlyLivePlatform,
        skippedToTesting: true,
        message: `LIVE platform ${earlyLivePlatform} - skipped to testing`
      });

      const duration = Date.now() - startTime;
      logger.info('Navigation complete', {
        sourceId: source.id,
        status: 'in_testing',
        duration_ms: duration
      });

      return { success: true, status: 'in_testing', platform: earlyLivePlatform };
    }

    page = await newPage();

    // Navigate to start URL
    await page.goto(startUrl, { waitUntil: 'networkidle2', timeout: 30000 });
    await waitAndScroll(page); // Scroll to load lazy content
    await delay(1000);

    // Only count as new page if not previously visited
    if (!visitedUrls.has(startUrl)) {
      visitedUrls.add(startUrl);
      pagesVisited++;
    }

    let foundListingUrl = null;
    let foundPlatform = null;

    // Track potential listing URLs found during mapping
    let potentialListings = []; // { url, platform, confidence, type }

    // Main navigation loop - MAP THE ENTIRE SITE
    // Don't stop when we find a listing - keep exploring to find ALL important pages
    while (pagesVisited < MAX_PAGES_PER_SESSION) {
      const currentUrl = page.url();

      logger.info('Scanning page', {
        url: currentUrl,
        pagesVisited,
        maxPages: MAX_PAGES_PER_SESSION
      });

      // Check if current page is a known procurement platform
      const platform = checkProcurementPlatform(currentUrl);
      if (platform) {
        logger.info('Found procurement platform!', { platform, url: currentUrl });
        potentialListings.push({
          url: currentUrl,
          platform,
          confidence: 100,
          type: 'procurement_portal'
        });
        // Don't break - go back to explore more of the original site
      }

      // Check if current page is a known auction platform
      const auctionPlatform = checkAuctionPlatform(currentUrl);
      if (auctionPlatform) {
        logger.info('Found auction platform!', { platform: auctionPlatform, url: currentUrl });
        potentialListings.push({
          url: currentUrl,
          platform: auctionPlatform,
          confidence: 100,
          type: 'auction_portal',
          product: 'NextBidder'
        });
      }

      // Find all links on the page
      const links = await findLinks(page);

      // Collect ALL platform links (both procurement AND auction) - don't follow yet
      for (const link of links) {
        const procPlatform = checkProcurementPlatform(link.href);
        if (procPlatform && !potentialListings.find(p => p.url === link.href)) {
          logger.info('Found link to procurement platform', {
            platform: procPlatform,
            linkText: link.text,
            href: link.href
          });
          potentialListings.push({
            url: link.href,
            platform: procPlatform,
            confidence: 95,
            type: 'procurement_portal',
            linkText: link.text
          });
        }

        const aucPlatform = checkAuctionPlatform(link.href);
        if (aucPlatform && !potentialListings.find(p => p.url === link.href)) {
          logger.info('Found link to auction platform', {
            platform: aucPlatform,
            linkText: link.text,
            href: link.href
          });
          potentialListings.push({
            url: link.href,
            platform: aucPlatform,
            confidence: 95,
            type: 'auction_portal',
            product: 'NextBidder',
            linkText: link.text
          });
        }
      }

      // Check for portal redirect text (e.g., "bids moved to...")
      const redirectCheck = await checkForPortalRedirect(page);
      if (redirectCheck.found && redirectCheck.link) {
        logger.info('Found portal redirect', { text: redirectCheck.text, link: redirectCheck.link });
        if (!potentialListings.find(p => p.url === redirectCheck.link)) {
          potentialListings.push({
            url: redirectCheck.link,
            confidence: 90,
            type: 'redirect_portal',
            redirectText: redirectCheck.text
          });
        }
      }

      // Check for text mentioning external platform (e.g., "Check out SAM.gov for opportunities")
      const externalPlatformCheck = await checkForExternalPlatformMention(page);
      if (externalPlatformCheck.found) {
        logger.info('Found external platform mention in text', {
          platform: externalPlatformCheck.platform,
          matchedText: externalPlatformCheck.matchedText
        });
        // Add to potential listings with external_platform type
        if (!potentialListings.find(p => p.platform === externalPlatformCheck.platform && p.type === 'external_platform')) {
          potentialListings.push({
            url: currentUrl, // The page where we found this
            platform: externalPlatformCheck.platform,
            confidence: 85,
            type: 'external_platform',
            matchedText: externalPlatformCheck.matchedText
          });
        }
      }

      // Check if current page looks like a listing page
      const listingCheck = await checkIfListingPage(page);
      if (listingCheck.isListing && listingCheck.confidence >= 50) {
        // Check if it's an auction page or procurement page
        const auctionKeywords = AUCTION_KEYWORDS; // Copy for closure
        const pageText = await page.evaluate(() => document.body.innerText.toLowerCase());
        const isAuctionPage = auctionKeywords.some(kw => pageText.includes(kw));

        if (!potentialListings.find(p => p.url === currentUrl)) {
          potentialListings.push({
            url: currentUrl,
            confidence: listingCheck.confidence,
            type: isAuctionPage ? 'auction_listing' : 'procurement_listing',
            product: isAuctionPage ? 'NextBidder' : 'NextBid'
          });
          logger.info('Found potential listing page', {
            url: currentUrl,
            confidence: listingCheck.confidence,
            isAuction: isAuctionPage
          });
        }
      }

      // Score and filter links
      const candidates = [];
      const sourceDomain = source.domain.replace(/^www\./, '');

      for (const link of links) {
        if (visitedUrls.has(link.href)) continue;
        if (isDangerous(link.href, link.text)) continue;

        // Check if link is on same domain or a procurement/auction platform
        let linkDomain = '';
        try {
          linkDomain = new URL(link.href).hostname.replace(/^www\./, '');
        } catch (e) { continue; }

        const isProcurementPlatform = checkProcurementPlatform(link.href);
        const isAuctionPlatform = checkAuctionPlatform(link.href);
        const isSameDomain = linkDomain === sourceDomain || linkDomain.endsWith('.' + sourceDomain);

        // Only follow links on same domain OR platform links (just log platform links, don't follow)
        const shouldFollow = isSameDomain;

        const score = scoreLink(link.text, link.href);
        if (score > 0 && shouldFollow) {
          candidates.push({ ...link, score });
        }

        // Store discovered URL with label
        const label = labelUrl(link.href, link.text);
        discoveredUrls.push({
          url: link.href,
          text: link.text,
          ...label,
          found_on: currentUrl,
          found_at: new Date().toISOString()
        });
      }

      // Sort by score, pick best
      candidates.sort((a, b) => b.score - a.score);

      if (candidates.length === 0) {
        logger.info('No more candidates to explore');
        break;
      }

      const best = candidates[0];
      const isNewPage = !visitedUrls.has(best.href);
      logger.info('Following link', { text: best.text, href: best.href, score: best.score, isNewPage });

      visitedUrls.add(best.href);

      try {
        await page.goto(best.href, { waitUntil: 'networkidle2', timeout: 30000 });
        await waitAndScroll(page); // Scroll to load lazy content
        await delay(1000);
        // Only count as new page if not previously visited
        if (isNewPage) {
          pagesVisited++;
        }
      } catch (navError) {
        logger.warn('Navigation failed', { error: navError.message, url: best.href });
        continue;
      }
    }

    // After mapping, check all discovered URLs for platform links that may have been missed
    // This catches platform links found on pages we visited but didn't recognize during the visit
    for (const discovered of discoveredUrls) {
      const procPlatform = checkProcurementPlatform(discovered.url);
      if (procPlatform && !potentialListings.find(p => p.url === discovered.url)) {
        logger.info('Found platform link in discovered URLs', {
          platform: procPlatform,
          url: discovered.url,
          text: discovered.text,
          found_on: discovered.found_on
        });
        potentialListings.push({
          url: discovered.url,
          platform: procPlatform,
          confidence: 90, // High confidence for known platforms
          type: 'procurement_portal',
          linkText: discovered.text
        });
      }

      const aucPlatform = checkAuctionPlatform(discovered.url);
      if (aucPlatform && !potentialListings.find(p => p.url === discovered.url)) {
        logger.info('Found auction platform link in discovered URLs', {
          platform: aucPlatform,
          url: discovered.url,
          text: discovered.text,
          found_on: discovered.found_on
        });
        potentialListings.push({
          url: discovered.url,
          platform: aucPlatform,
          confidence: 90,
          type: 'auction_portal',
          product: 'NextBidder',
          linkText: discovered.text
        });
      }
    }

    // After mapping, select the best procurement listing
    logger.info('Site mapping complete', {
      pagesVisited,
      potentialListingsFound: potentialListings.length,
      listings: potentialListings.map(p => ({ url: p.url, type: p.type, confidence: p.confidence }))
    });

    // Sort by confidence and pick best PROCUREMENT listing
    const procurementListings = potentialListings.filter(p =>
      p.type === 'procurement_portal' || p.type === 'procurement_listing' || p.type === 'redirect_portal' || p.type === 'external_platform'
    );
    procurementListings.sort((a, b) => b.confidence - a.confidence);

    // Track if this is an external platform (uses SAM.gov, etc.)
    let isExternalPlatform = false;

    if (procurementListings.length > 0) {
      const best = procurementListings[0];
      foundListingUrl = best.url;
      foundPlatform = best.platform || null;
      isExternalPlatform = best.type === 'external_platform';
      logger.info('Selected best procurement listing', {
        url: foundListingUrl,
        platform: foundPlatform,
        confidence: best.confidence,
        isExternalPlatform
      });
    }

    // Collect auction listings for NextBidder
    const auctionListings = potentialListings.filter(p =>
      p.type === 'auction_portal' || p.type === 'auction_listing' || p.product === 'NextBidder'
    );

    // Build update data
    const updateData = {
      updated_at: new Date().toISOString(),
      worker_id: null
    };

    // Merge discovered URLs with existing
    const allRelatedUrls = [...existingRelatedUrls, ...discoveredUrls];
    // Dedupe by URL
    const uniqueUrls = [];
    const seenUrls = new Set();
    for (const u of allRelatedUrls) {
      if (!seenUrls.has(u.url)) {
        seenUrls.add(u.url);
        uniqueUrls.push(u);
      }
    }

    // Add visited pages to related_urls (mark as visited)
    for (const visitedUrl of visitedUrls) {
      if (!seenUrls.has(visitedUrl)) {
        seenUrls.add(visitedUrl);
        uniqueUrls.push({
          url: visitedUrl,
          type: 'visited_page',
          visited: true,
          found_at: new Date().toISOString()
        });
      } else {
        // Mark existing entry as visited
        const existing = uniqueUrls.find(u => u.url === visitedUrl);
        if (existing) existing.visited = true;
      }
    }

    // Also add potential listings to related_urls
    for (const listing of potentialListings) {
      if (!seenUrls.has(listing.url)) {
        seenUrls.add(listing.url);
        uniqueUrls.push({
          url: listing.url,
          type: listing.type,
          platform: listing.platform,
          product: listing.product,
          confidence: listing.confidence,
          found_at: new Date().toISOString()
        });
      }
    }

    updateData.related_urls = JSON.stringify(uniqueUrls);

    // Check for auction/surplus URLs and create NextBidder sources
    // Combine from both discovered URLs and potential listings
    const allAuctionUrls = [
      ...uniqueUrls.filter(u => u.product === 'NextBidder'),
      ...auctionListings
    ];
    // Dedupe
    const uniqueAuctionUrls = [];
    const seenAuctionUrls = new Set();
    for (const u of allAuctionUrls) {
      if (!seenAuctionUrls.has(u.url)) {
        seenAuctionUrls.add(u.url);
        uniqueAuctionUrls.push(u);
      }
    }

    let createdNextBidderSources = 0;
    // TODO: Uncomment when 'product' column is added to database
    // for (const auctionUrl of uniqueAuctionUrls) {
    //   const created = await createNextBidderSource(source, auctionUrl.url, auctionUrl);
    //   if (created) createdNextBidderSources++;
    // }
    if (uniqueAuctionUrls.length > 0) {
      logger.info('Found NextBidder URLs (source creation disabled - add product column first)', {
        sourceId: source.id,
        count: uniqueAuctionUrls.length,
        urls: uniqueAuctionUrls.map(u => u.url)
      });
    }

    if (foundListingUrl) {
      // Found the listing page!
      updateData.error_message = null;

      // Check if this is an external platform mention (e.g., "Check out SAM.gov")
      // In this case, the listing_url stays as the source page, not the external platform
      if (isExternalPlatform) {
        // Don't change listing_url - keep it pointing to their procurement info page
        // Check if the external platform is a LIVE one (already on NextBid servers)
        const livePlatforms = getLivePlatforms();
        const isLiveExternalPlatform = livePlatforms.some(p =>
          p.name.toLowerCase() === foundPlatform?.toLowerCase()
        );

        if (isLiveExternalPlatform) {
          // External platform is LIVE - skip to testing
          updateData.status = 'in_testing';
          logger.info('External LIVE platform detected - skipping to testing', {
            sourceId: source.id,
            platform: foundPlatform,
            infoPage: foundListingUrl
          });
        } else {
          // External platform not yet live
          updateData.status = 'navigated';
          logger.info('External platform detected - source uses external platform for bids', {
            sourceId: source.id,
            platform: foundPlatform,
            infoPage: foundListingUrl
          });
        }
      } else {
        updateData.listing_url = foundListingUrl;

        // Check if this is a LIVE platform (already working on NextBid servers)
        const livePlatform = checkLivePlatform(foundListingUrl);

        if (livePlatform) {
          // LIVE platform - skip straight to testing (extractor already exists)
          updateData.status = 'in_testing';
          // TODO: updateData.platform = livePlatform; // Add when platform column exists
          logger.info('LIVE platform detected - skipping to testing', {
            sourceId: source.id,
            platform: livePlatform,
            listingUrl: foundListingUrl
          });
        } else {
          // All other sources (including known but not-yet-live platforms) need learning stage
          updateData.status = 'navigated';
          if (foundPlatform) {
            // TODO: updateData.platform = foundPlatform; // Add when platform column exists
            logger.info('Known platform detected - needs discovery', {
              sourceId: source.id,
              platform: foundPlatform,
              listingUrl: foundListingUrl
            });
          }
        }
      }
      // TODO: Uncomment when 'product' column is added to database
      // updateData.product = 'NextBid'; // Mark as NextBid (procurement opportunities)

      // Store navigation result in review_notes
      const existingNotes = parseReviewNotes(source.review_notes);
      existingNotes.navigation = {
        navigated_at: new Date().toISOString(),
        start_url: startUrl,
        listing_url: foundListingUrl,
        platform: foundPlatform,
        external_platform: isExternalPlatform,
        live_platform: isExternalPlatform ? null : checkLivePlatform(foundListingUrl),
        pages_visited: pagesVisited,
        urls_discovered: discoveredUrls.length,
        nextbidder_sources_created: createdNextBidderSources,
        skipped_to_testing: !isExternalPlatform && !!checkLivePlatform(foundListingUrl)
      };
      updateData.review_notes = JSON.stringify(existingNotes);

      logger.info('Navigation successful', {
        sourceId: source.id,
        listingUrl: foundListingUrl,
        platform: foundPlatform,
        isExternalPlatform,
        nextStatus: updateData.status
      });

    } else if (pagesVisited >= MAX_PAGES_PER_SESSION) {
      // Hit session limit - check if we've exceeded total pages limit
      const totalPagesVisited = previouslyVisitedCount + pagesVisited;

      if (totalPagesVisited >= MAX_TOTAL_PAGES) {
        // Exceeded total pages limit - flag for human review
        updateData.status = 'no_portal_review';
        updateData.error_message = `NO PORTAL - Searched ${totalPagesVisited} total pages across ${Math.ceil(totalPagesVisited / MAX_PAGES_PER_SESSION)} sessions, no bid/RFP page found`;

        // Save navigation stats in review_notes
        const existingNotes = parseReviewNotes(source.review_notes);
        existingNotes.navigation = {
          navigated_at: new Date().toISOString(),
          pages_visited: pagesVisited,
          total_pages_visited: totalPagesVisited,
          urls_discovered: discoveredUrls.length,
          sessions_used: Math.ceil(totalPagesVisited / MAX_PAGES_PER_SESSION),
          no_portal_found: true,
          exceeded_total_limit: true
        };
        updateData.review_notes = JSON.stringify(existingNotes);

        logger.info('Total pages limit exceeded - flagged for review', {
          sourceId: source.id,
          pagesVisited,
          totalPagesVisited,
          urlsDiscovered: discoveredUrls.length
        });
      } else {
        // Still have sessions left - re-queue for another session
        updateData.status = 'queued_navigation';
        updateData.error_message = `Session ${Math.ceil(totalPagesVisited / MAX_PAGES_PER_SESSION)} complete (${totalPagesVisited}/${MAX_TOTAL_PAGES} pages). Will continue next session.`;

        logger.info('Session limit reached, will continue', {
          sourceId: source.id,
          pagesVisited,
          totalPagesVisited,
          sessionsRemaining: Math.ceil((MAX_TOTAL_PAGES - totalPagesVisited) / MAX_PAGES_PER_SESSION),
          urlsDiscovered: discoveredUrls.length
        });
      }

    } else {
      // Exhausted all options - flag for human review
      updateData.status = 'no_portal_review';
      updateData.error_message = `NO PORTAL - Searched ${pagesVisited} pages, found ${discoveredUrls.length} URLs, no bid/RFP page`;

      // Save navigation stats in review_notes for the modal
      const existingNotes = parseReviewNotes(source.review_notes);
      existingNotes.navigation = {
        navigated_at: new Date().toISOString(),
        pages_visited: pagesVisited,
        urls_discovered: discoveredUrls.length,
        no_portal_found: true
      };
      updateData.review_notes = JSON.stringify(existingNotes);

      logger.info('No portal found - flagged for review', {
        sourceId: source.id,
        pagesVisited,
        urlsDiscovered: discoveredUrls.length
      });
    }

    // Update the source
    await updateStatus(source.id, updateData.status, updateData);

    // Log completion
    const duration = Date.now() - startTime;
    await appendActivityLog(source.id, 'navigation_completed', workerId, {
      status: updateData.status,
      duration_ms: duration,
      pages_visited: pagesVisited,
      urls_discovered: discoveredUrls.length,
      listing_found: !!foundListingUrl
    });

    await appendActivityLog(source.id, 'released', workerId, {
      final_status: updateData.status
    });

    logger.info('Navigation complete', {
      sourceId: source.id,
      status: updateData.status,
      duration_ms: duration
    });

    return {
      success: updateData.status === 'navigated',
      status: updateData.status,
      duration_ms: duration,
      listingUrl: foundListingUrl,
      pagesVisited,
      urlsDiscovered: discoveredUrls.length
    };

  } catch (error) {
    logger.error('Navigation failed with error', {
      sourceId: source.id,
      error: error.message
    });

    await updateStatus(source.id, 'error', {
      error_message: error.message,
      worker_id: null
    });

    await appendActivityLog(source.id, 'navigation_completed', workerId, {
      status: 'error',
      error: error.message
    });

    return {
      success: false,
      status: 'error',
      error: error.message
    };

  } finally {
    if (page) {
      try { await page.close(); } catch (e) {}
    }
    try { await closeBrowser(); } catch (e) {}
  }
}

/**
 * Find all links on the page
 */
async function findLinks(page) {
  try {
    return await page.evaluate(() => {
      const results = [];
      const links = document.querySelectorAll('a[href]');

      for (const link of links) {
        const href = link.href;
        const text = link.innerText?.trim() || '';

        if (!href || !text || text.length > 100) continue;
        if (href.startsWith('javascript:')) continue;
        if (href.startsWith('mailto:')) continue;
        if (href.startsWith('tel:')) continue;
        if (href.includes('#') && href.split('#')[0] === window.location.href.split('#')[0]) continue;

        results.push({ href, text: text.substring(0, 80) });
      }

      return results;
    });
  } catch (error) {
    logger.error('Failed to find links', { error: error.message });
    return [];
  }
}

/**
 * Score a link based on procurement keywords
 */
function scoreLink(text, href) {
  const combined = `${text} ${href}`.toLowerCase();
  let score = 0;

  // Primary keywords (high score)
  const primary = PROCUREMENT_KEYWORDS.slice(0, 10);
  for (const kw of primary) {
    if (combined.includes(kw)) score += 30;
  }

  // Secondary keywords (medium score)
  const secondary = PROCUREMENT_KEYWORDS.slice(10, 18);
  for (const kw of secondary) {
    if (combined.includes(kw)) score += 15;
  }

  // Tertiary keywords (low score)
  const tertiary = PROCUREMENT_KEYWORDS.slice(18);
  for (const kw of tertiary) {
    if (combined.includes(kw)) score += 5;
  }

  // Auction/surplus keywords (also score for NextBidder discovery)
  for (const kw of AUCTION_KEYWORDS) {
    if (combined.includes(kw)) score += 25;
  }

  // Negative keywords (reduce score)
  for (const kw of NEGATIVE_KEYWORDS) {
    if (combined.includes(kw)) score -= 20;
  }

  // Penalize file downloads/media (PDFs, docs, etc)
  if (/\.(pdf|doc|docx|xls|xlsx|ppt|pptx|zip|rar)$/i.test(href)) {
    score -= 50;
  }
  if (/getmedia|download|attachment/i.test(href)) {
    score -= 30;
  }

  // Boost main navigation type links (short paths, not deep)
  const pathParts = href.replace(/^https?:\/\/[^\/]+/, '').split('/').filter(p => p);
  if (pathParts.length <= 2) {
    score += 10; // Shallow links are likely main nav
  }

  return score;
}

/**
 * Check if current page is a listing page
 */
async function checkIfListingPage(page) {
  try {
    const analysis = await page.evaluate((indicators) => {
      const text = document.body.innerText.toLowerCase();

      let indicatorScore = 0;
      for (const indicator of indicators) {
        if (text.includes(indicator)) indicatorScore++;
      }

      // Check for repeating elements (table rows, cards)
      const tables = document.querySelectorAll('table tbody tr');
      const cards = document.querySelectorAll('[class*="card"], [class*="item"], [class*="result"]');

      let itemCount = 0;
      if (tables.length > 3) itemCount = tables.length;
      else if (cards.length > 3) itemCount = cards.length;

      // Check for bid-specific terms
      const hasBidTerms =
        text.includes('bid number') ||
        text.includes('solicitation') ||
        text.includes('due date') ||
        text.includes('closing date') ||
        text.includes('rfp') ||
        text.includes('rfq');

      return { indicatorScore, itemCount, hasBidTerms };
    }, LISTING_INDICATORS);

    let confidence = 0;
    if (analysis.indicatorScore > 0) confidence += analysis.indicatorScore * 10;
    if (analysis.itemCount > 3) confidence += 20;
    if (analysis.itemCount > 10) confidence += 20;
    if (analysis.hasBidTerms) confidence += 25;

    confidence = Math.min(confidence, 100);

    return { isListing: confidence >= 50, confidence };

  } catch (error) {
    return { isListing: false, confidence: 0 };
  }
}

/**
 * Check if page text mentions using an external platform for bids
 * Returns the platform name if found, null otherwise
 */
async function checkForExternalPlatformMention(page) {
  try {
    const pageText = await page.evaluate(() => document.body.innerText);

    for (const { pattern, platform } of EXTERNAL_PLATFORM_PHRASES) {
      if (pattern.test(pageText)) {
        return { found: true, platform, matchedText: pageText.match(pattern)?.[0] };
      }
    }
    return { found: false };
  } catch (error) {
    return { found: false };
  }
}

/**
 * Check for portal redirect text
 */
async function checkForPortalRedirect(page) {
  try {
    return await page.evaluate((indicators) => {
      const text = document.body.innerText.toLowerCase();

      for (const indicator of indicators) {
        if (text.includes(indicator)) {
          // Try to find a nearby link
          const links = document.querySelectorAll('a[href]');
          for (const link of links) {
            const href = link.href;
            if (href.includes('planetbid') ||
                href.includes('opengov') ||
                href.includes('bonfire') ||
                href.includes('bidnet') ||
                href.includes('ionwave') ||
                href.includes('publicpurchase')) {
              return { found: true, text: indicator, link: href };
            }
          }
          return { found: true, text: indicator, link: null };
        }
      }
      return { found: false };
    }, PORTAL_REDIRECT_INDICATORS);
  } catch (error) {
    return { found: false };
  }
}

/**
 * Parse related_urls JSON safely
 */
function parseRelatedUrls(relatedUrls) {
  if (!relatedUrls) return [];
  try {
    return JSON.parse(relatedUrls);
  } catch (e) {
    return [];
  }
}

/**
 * Parse review_notes JSON safely
 */
function parseReviewNotes(reviewNotes) {
  if (!reviewNotes) return {};
  try {
    return JSON.parse(reviewNotes);
  } catch (e) {
    return {};
  }
}

/**
 * Update source status in database
 */
async function updateStatus(sourceId, status, extraFields = {}) {
  const update = {
    status,
    updated_at: new Date().toISOString(),
    ...extraFields
  };

  Object.keys(update).forEach(key => {
    if (update[key] === undefined) delete update[key];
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

module.exports = { run };
