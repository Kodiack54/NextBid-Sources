/**
 * Validation Stage (Stage 1)
 *
 * Purpose: Validate that a source is reachable and is who they claim to be.
 *
 * What it does (NO AI):
 * 1. Load the URL - is it reachable?
 * 2. Check for broken page (404, "page not found", etc.)
 * 3. If broken AND has a path → try root domain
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
const { validateSite } = require('../discovery/siteValidator');
const { appendActivityLog } = require('../shared/activityLog');
const { closeBrowser } = require('../shared/browser');
const { createClient } = require('@supabase/supabase-js');
const { from } = require('../shared/db');

const logger = new Logger('Stage:Validation');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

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

    // Run validation
    const result = await validateSite(url, {
      expectedName: source.display_name || source.name
    });

    // Build update data based on result
    const updateData = {
      updated_at: new Date().toISOString(),
      worker_id: null  // Release worker claim
    };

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

        if (finalDomain !== originalDomain && !originalDomain.includes(finalDomain) && !finalDomain.includes(originalDomain)) {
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
    } else {
      updateData.status = 'error';
      updateData.error_message = result.error || 'Unknown validation error';
    }

    // Store validation details in review_notes
    updateData.review_notes = JSON.stringify({
      validated_at: result.validatedAt,
      original_url: result.originalUrl,
      final_url: result.url,
      fallback_used: result.fallbackUsed,
      broken_path: result.brokenPath,
      identity_verification: result.identityVerification,
      reachable: result.reachable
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

module.exports = { run };
