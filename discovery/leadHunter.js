/**
 * Lead Hunter Module - Phase 3
 *
 * "Can I actually find real opportunities?" - Takes a candidate source
 * with learned patterns and:
 * 1. Crawls the listing page(s)
 * 2. Extracts all opportunities
 * 3. Checks against tradeline keywords
 * 4. Validates data quality
 * 5. Decides if source is worth promoting
 */

const { Logger } = require('../shared/logger');
const { newPage, delay, closeBrowser } = require('../shared/browser');
const { checkTradelineRelevance, getTradelineKeywords } = require('../shared/aiClient');
const { from } = require('../shared/db');

const logger = new Logger('LeadHunter');

/**
 * Promotion thresholds - a source must meet these to be promotable
 */
const PROMOTION_THRESHOLDS = {
  minOpportunities: parseInt(process.env.MIN_OPS_FOR_PROMOTION) || 5,
  maxErrorRate: parseFloat(process.env.MAX_ERROR_RATE_PERCENT) || 20,
  minFieldsRequired: ['title', 'due_date'], // Must have at least these
  minRelevantMatches: 1 // At least 1 keyword match to be relevant
};

/**
 * Hunt for leads on a candidate source
 *
 * @param {object} candidateSource - The candidate source record with patterns
 * @param {string} tradeline - Tradeline to check relevance against
 */
async function huntLeads(candidateSource, tradeline = 'security') {
  logger.info('Starting lead hunt', {
    domain: candidateSource.domain,
    listingUrl: candidateSource.listing_url
  });

  let page = null;
  const results = {
    opportunities: [],
    errors: [],
    stats: {
      pagesScraped: 0,
      opportunitiesFound: 0,
      relevantOpportunities: 0,
      validOpportunities: 0,
      errorCount: 0
    }
  };

  try {
    page = await newPage();

    // Navigate to listing page
    await page.goto(candidateSource.listing_url, {
      waitUntil: 'networkidle2',
      timeout: 30000
    });
    await delay(3000);

    results.stats.pagesScraped++;

    // Extract opportunities using learned patterns
    const listPattern = candidateSource.list_pattern;
    const rawOpportunities = await extractOpportunities(page, listPattern);

    logger.info('Raw opportunities extracted', { count: rawOpportunities.length });
    results.stats.opportunitiesFound = rawOpportunities.length;

    // Process each opportunity
    for (const rawOpp of rawOpportunities) {
      try {
        // Validate required fields
        const validation = validateOpportunity(rawOpp);
        if (!validation.valid) {
          results.errors.push({
            opportunity: rawOpp,
            error: validation.errors.join(', ')
          });
          results.stats.errorCount++;
          continue;
        }

        results.stats.validOpportunities++;

        // Get detail page content if we have a link
        let detailText = '';
        if (rawOpp.detail_link && candidateSource.detail_pattern) {
          try {
            await page.goto(rawOpp.detail_link, { waitUntil: 'networkidle2', timeout: 20000 });
            await delay(2000);
            detailText = await page.evaluate(() => document.body.innerText);
            results.stats.pagesScraped++;
          } catch (detailError) {
            logger.warn('Failed to fetch detail page', { url: rawOpp.detail_link });
          }
        }

        // Combine text for relevance check
        const fullText = `${rawOpp.title || ''} ${rawOpp.description || ''} ${detailText}`;

        // Check tradeline relevance
        const relevance = await checkTradelineRelevance(fullText, tradeline);

        const opportunity = {
          ...rawOpp,
          source_domain: candidateSource.domain,
          candidate_source_id: candidateSource.id,
          tradeline_matches: relevance.matches,
          is_relevant: relevance.isRelevant,
          scraped_at: new Date().toISOString()
        };

        if (relevance.isRelevant) {
          results.stats.relevantOpportunities++;
        }

        results.opportunities.push(opportunity);

        // Don't hammer the server
        await delay(2000);

      } catch (oppError) {
        logger.error('Error processing opportunity', { error: oppError.message });
        results.errors.push({
          opportunity: rawOpp,
          error: oppError.message
        });
        results.stats.errorCount++;
      }
    }

    // Check if we should paginate
    if (listPattern.pagination?.has_pagination) {
      const additionalOpps = await crawlPagination(page, listPattern, candidateSource, tradeline, results);
      results.opportunities.push(...additionalOpps);
    }

    // Calculate metrics
    const metrics = calculateMetrics(results);
    logger.info('Hunt complete', metrics);

    // Determine if source is promotable
    const promotionDecision = evaluateForPromotion(metrics, results);

    // Update candidate source with results
    await updateCandidateSource(candidateSource.id, {
      hunt_results: results.stats,
      hunt_metrics: metrics,
      promotion_decision: promotionDecision,
      status: promotionDecision.promotable ? 'ready_for_review' : 'insufficient_leads',
      last_hunt_at: new Date().toISOString()
    });

    // Save discovered opportunities
    if (results.opportunities.length > 0) {
      await saveHuntedOpportunities(candidateSource.id, results.opportunities);
    }

    return {
      status: promotionDecision.promotable ? 'ready_for_review' : 'insufficient_leads',
      metrics,
      promotionDecision,
      opportunities: results.opportunities,
      errors: results.errors
    };

  } catch (error) {
    logger.error('Lead hunt failed', {
      domain: candidateSource.domain,
      error: error.message
    });

    await updateCandidateSource(candidateSource.id, {
      status: 'hunt_failed',
      error_message: error.message
    });

    return { status: 'error', error: error.message };

  } finally {
    if (page) {
      await page.close();
    }
  }
}

/**
 * Extract opportunities from page using learned pattern
 */
async function extractOpportunities(page, listPattern) {
  return await page.evaluate((pattern) => {
    const container = document.querySelector(pattern.list_container_selector) || document.body;
    const items = container.querySelectorAll(pattern.item_selector);

    return Array.from(items).map(item => {
      const opp = {};

      for (const [fieldName, config] of Object.entries(pattern.fields || {})) {
        try {
          const el = item.querySelector(config.selector);
          if (el) {
            if (config.attribute === 'href') {
              opp[fieldName] = el.href;
            } else if (config.attribute === 'innerText') {
              opp[fieldName] = el.innerText?.trim();
            } else {
              opp[fieldName] = el.getAttribute(config.attribute) || el.innerText?.trim();
            }
          }
        } catch (e) {
          // Field extraction failed
        }
      }

      return opp;
    }).filter(opp => Object.keys(opp).length > 0);
  }, listPattern);
}

/**
 * Validate that an opportunity has required fields
 */
function validateOpportunity(opp) {
  const errors = [];

  for (const field of PROMOTION_THRESHOLDS.minFieldsRequired) {
    if (!opp[field] || opp[field].trim() === '') {
      errors.push(`Missing ${field}`);
    }
  }

  // Check for obviously bad data
  if (opp.title && opp.title.length < 5) {
    errors.push('Title too short');
  }

  if (opp.due_date && !isValidDate(opp.due_date)) {
    errors.push('Invalid due date format');
  }

  return {
    valid: errors.length === 0,
    errors
  };
}

/**
 * Check if a string looks like a valid date
 */
function isValidDate(dateStr) {
  if (!dateStr) return false;

  // Common patterns
  const patterns = [
    /\d{1,2}\/\d{1,2}\/\d{2,4}/,  // MM/DD/YYYY
    /\d{4}-\d{2}-\d{2}/,          // YYYY-MM-DD
    /\w+\s+\d{1,2},?\s+\d{4}/,    // Month DD, YYYY
    /\d{1,2}\s+\w+\s+\d{4}/       // DD Month YYYY
  ];

  return patterns.some(p => p.test(dateStr));
}

/**
 * Crawl additional pages if pagination exists
 */
async function crawlPagination(page, listPattern, candidateSource, tradeline, results) {
  const additionalOpps = [];
  const maxPages = 5; // Limit pagination for safety

  for (let pageNum = 2; pageNum <= maxPages; pageNum++) {
    try {
      // Try to click next button
      const nextSelector = listPattern.pagination.next_selector;
      const hasNext = await page.$(nextSelector);

      if (!hasNext) break;

      await page.click(nextSelector);
      await delay(3000);
      results.stats.pagesScraped++;

      const pageOpps = await extractOpportunities(page, listPattern);
      if (pageOpps.length === 0) break;

      // Process these opportunities (simplified - just extract, don't fetch details)
      for (const rawOpp of pageOpps) {
        const validation = validateOpportunity(rawOpp);
        if (!validation.valid) continue;

        const fullText = `${rawOpp.title || ''} ${rawOpp.description || ''}`;
        const relevance = await checkTradelineRelevance(fullText, tradeline);

        additionalOpps.push({
          ...rawOpp,
          source_domain: candidateSource.domain,
          candidate_source_id: candidateSource.id,
          tradeline_matches: relevance.matches,
          is_relevant: relevance.isRelevant,
          scraped_at: new Date().toISOString()
        });

        if (relevance.isRelevant) {
          results.stats.relevantOpportunities++;
        }
        results.stats.validOpportunities++;
      }

      results.stats.opportunitiesFound += pageOpps.length;

    } catch (error) {
      logger.warn('Pagination failed', { pageNum, error: error.message });
      break;
    }
  }

  return additionalOpps;
}

/**
 * Calculate metrics from hunt results
 */
function calculateMetrics(results) {
  const errorRate = results.stats.opportunitiesFound > 0
    ? (results.stats.errorCount / results.stats.opportunitiesFound) * 100
    : 0;

  const relevanceRate = results.stats.validOpportunities > 0
    ? (results.stats.relevantOpportunities / results.stats.validOpportunities) * 100
    : 0;

  return {
    totalOpportunities: results.stats.opportunitiesFound,
    validOpportunities: results.stats.validOpportunities,
    relevantOpportunities: results.stats.relevantOpportunities,
    errorCount: results.stats.errorCount,
    errorRate: Math.round(errorRate * 100) / 100,
    relevanceRate: Math.round(relevanceRate * 100) / 100,
    pagesScraped: results.stats.pagesScraped
  };
}

/**
 * Evaluate if source meets promotion thresholds
 */
function evaluateForPromotion(metrics, results) {
  const reasons = [];
  let promotable = true;

  // Check minimum opportunities
  if (metrics.validOpportunities < PROMOTION_THRESHOLDS.minOpportunities) {
    promotable = false;
    reasons.push(`Only ${metrics.validOpportunities} valid opportunities (need ${PROMOTION_THRESHOLDS.minOpportunities})`);
  }

  // Check error rate
  if (metrics.errorRate > PROMOTION_THRESHOLDS.maxErrorRate) {
    promotable = false;
    reasons.push(`Error rate ${metrics.errorRate}% exceeds ${PROMOTION_THRESHOLDS.maxErrorRate}%`);
  }

  // Check relevance
  if (metrics.relevantOpportunities < PROMOTION_THRESHOLDS.minRelevantMatches) {
    promotable = false;
    reasons.push(`Only ${metrics.relevantOpportunities} relevant to tradeline (need ${PROMOTION_THRESHOLDS.minRelevantMatches})`);
  }

  return {
    promotable,
    reasons,
    recommendation: promotable
      ? 'Source is ready for human review and approval'
      : `Source does not meet thresholds: ${reasons.join('; ')}`
  };
}

/**
 * Update candidate source record
 */
async function updateCandidateSource(id, updates) {
  try {
    await from('nextsource_candidate_sources')
      .update({
        ...updates,
        updated_at: new Date().toISOString()
      })
      .eq('id', id);
  } catch (error) {
    logger.error('Failed to update candidate source', { error: error.message });
  }
}

/**
 * Save hunted opportunities for review
 */
async function saveHuntedOpportunities(candidateSourceId, opportunities) {
  try {
    const records = opportunities.map(opp => ({
      candidate_source_id: candidateSourceId,
      title: opp.title,
      solicitation_number: opp.solicitation_number,
      due_date: opp.due_date,
      detail_url: opp.detail_link,
      raw_data: opp,
      tradeline_matches: opp.tradeline_matches,
      is_relevant: opp.is_relevant,
      scraped_at: opp.scraped_at
    }));

    await from('nextsource_hunted_opportunities').insert(records);
    logger.info('Saved hunted opportunities', { count: records.length });
  } catch (error) {
    if (error.code !== '42P01') { // Ignore if table doesn't exist
      logger.error('Failed to save hunted opportunities', { error: error.message });
    }
  }
}

/**
 * Run hunt for all candidate sources that are ready
 */
async function runHuntCycle(tradeline = 'security') {
  logger.info('Starting hunt cycle', { tradeline });

  try {
    // Get candidate sources ready for hunting
    const { data: candidates, error } = await from('nextsource_candidate_sources')
      .select('*')
      .eq('status', 'patterns_learned')
      .order('created_at', { ascending: true })
      .limit(5); // Process 5 at a time

    if (error) {
      if (error.code === '42P01') {
        logger.warn('Tables not yet created');
        return { status: 'no_tables' };
      }
      throw error;
    }

    if (!candidates || candidates.length === 0) {
      logger.info('No candidates ready for hunting');
      return { status: 'no_candidates' };
    }

    const results = [];

    for (const candidate of candidates) {
      logger.info('Hunting candidate', { domain: candidate.domain });

      const result = await huntLeads(candidate, tradeline);
      results.push({
        domain: candidate.domain,
        ...result
      });

      // Delay between sources
      await delay(5000);
    }

    return { status: 'complete', results };

  } catch (error) {
    logger.error('Hunt cycle failed', { error: error.message });
    return { status: 'error', error: error.message };
  } finally {
    await closeBrowser();
  }
}

module.exports = {
  huntLeads,
  runHuntCycle,
  PROMOTION_THRESHOLDS
};
