/**
 * Canonical Opportunity ID Generator
 *
 * Generates deterministic UUIDv5 for opportunity deduplication across
 * all sources and tradelines. Same inputs always produce the same UUID.
 *
 * Usage:
 *   const { generateCanonicalId, upsertCanonicalOpportunity } = require('../shared/canonicalId');
 *
 *   const canonicalId = generateCanonicalId({
 *     solicitation_number: 'RFQ-2025-001',
 *     agency: 'Department of Defense',
 *     title: 'Security Guard Services'
 *   });
 */

const { v5: uuidv5 } = require('uuid');
const { createClient } = require('@supabase/supabase-js');

// NextBid namespace for UUIDv5 generation (fixed, never change)
const NEXTBID_NAMESPACE = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';

// Supabase client for canonical table operations
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

/**
 * Generate a deterministic canonical ID from opportunity fields
 *
 * @param {Object} opp - Opportunity object
 * @param {string} opp.solicitation_number - Solicitation/notice ID
 * @param {string} opp.agency - Agency name
 * @param {string} opp.title - Opportunity title
 * @returns {string} UUIDv5 canonical ID
 */
function generateCanonicalId(opp) {
  // Normalize inputs for consistent hashing
  const solicitation = (opp.solicitation_number || '').trim().toUpperCase();
  const agency = (opp.agency || '').trim().toLowerCase();
  const title = (opp.title || '').trim().toLowerCase().substring(0, 100);

  // Create canonical string for hashing
  const canonical = `${solicitation}|${agency}|${title}`;

  // Generate deterministic UUIDv5
  return uuidv5(canonical, NEXTBID_NAMESPACE);
}

/**
 * Upsert an opportunity into the canonical registry
 *
 * @param {Object} opp - Opportunity object with solicitation_number, agency, title
 * @param {string} source - Source identifier (e.g., 'sam-gov', 'calprocure')
 * @param {string} tradeline - Tradeline identifier (e.g., 'security', 'lowvoltage')
 * @param {string} sourceUrl - URL where this opportunity was found
 * @returns {Object} { canonicalId, isNew } - The ID and whether it was newly created
 */
async function upsertCanonicalOpportunity(opp, source, tradeline, sourceUrl = null) {
  const canonicalId = generateCanonicalId(opp);

  try {
    // Check if canonical record exists
    const { data: existing, error: selectError } = await supabase
      .from('nextbid_canonical_opportunities')
      .select('canonical_id, nextbid_id, discovered_by_sources, discovered_by_tradelines, source_urls')
      .eq('canonical_id', canonicalId)
      .single();

    if (selectError && selectError.code !== 'PGRST116') {
      // PGRST116 = no rows found (expected for new records)
      console.error('Error checking canonical opportunity:', selectError);
      return { canonicalId, isNew: false, error: selectError };
    }

    if (existing) {
      // Update existing record - add source/tradeline if not already present
      const updatedSources = existing.discovered_by_sources || [];
      const updatedTradelines = existing.discovered_by_tradelines || [];
      const updatedUrls = existing.source_urls || [];

      if (!updatedSources.includes(source)) {
        updatedSources.push(source);
      }
      if (!updatedTradelines.includes(tradeline)) {
        updatedTradelines.push(tradeline);
      }
      if (sourceUrl && !updatedUrls.some(u => u.url === sourceUrl)) {
        updatedUrls.push({ source, url: sourceUrl, added_at: new Date().toISOString() });
      }

      const { error: updateError } = await supabase
        .from('nextbid_canonical_opportunities')
        .update({
          discovered_by_sources: updatedSources,
          discovered_by_tradelines: updatedTradelines,
          source_urls: updatedUrls,
          last_seen_at: new Date().toISOString()
        })
        .eq('canonical_id', canonicalId);

      if (updateError) {
        console.error('Error updating canonical opportunity:', updateError);
        return { canonicalId, nextbidId: existing.nextbid_id, isNew: false, error: updateError };
      }

      return { canonicalId, nextbidId: existing.nextbid_id, isNew: false };
    }

    // Insert new canonical record (trigger will auto-generate nextbid_id)
    const { data: inserted, error: insertError } = await supabase
      .from('nextbid_canonical_opportunities')
      .insert({
        canonical_id: canonicalId,
        solicitation_number: (opp.solicitation_number || '').trim(),
        title: (opp.title || '').trim(),
        agency: (opp.agency || '').trim(),
        discovered_by_sources: [source],
        discovered_by_tradelines: [tradeline],
        source_urls: sourceUrl ? [{ source, url: sourceUrl, added_at: new Date().toISOString() }] : [],
        first_discovered_at: new Date().toISOString(),
        last_seen_at: new Date().toISOString()
      })
      .select('nextbid_id')
      .single();

    if (insertError) {
      console.error('Error inserting canonical opportunity:', insertError);
      return { canonicalId, nextbidId: null, isNew: true, error: insertError };
    }

    return { canonicalId, nextbidId: inserted?.nextbid_id, isNew: true };

  } catch (err) {
    console.error('Unexpected error in upsertCanonicalOpportunity:', err);
    return { canonicalId, isNew: false, error: err };
  }
}

/**
 * Mark a canonical opportunity as expired/inactive
 *
 * @param {string} canonicalId - The canonical ID to mark as expired
 */
async function markCanonicalExpired(canonicalId) {
  const { error } = await supabase
    .from('nextbid_canonical_opportunities')
    .update({
      is_active: false,
      expired_at: new Date().toISOString()
    })
    .eq('canonical_id', canonicalId);

  if (error) {
    console.error('Error marking canonical opportunity expired:', error);
  }

  return !error;
}

/**
 * Get canonical opportunity by ID
 *
 * @param {string} canonicalId - The canonical ID to look up
 * @returns {Object|null} The canonical opportunity record or null
 */
async function getCanonicalOpportunity(canonicalId) {
  const { data, error } = await supabase
    .from('nextbid_canonical_opportunities')
    .select('*')
    .eq('canonical_id', canonicalId)
    .single();

  if (error) {
    return null;
  }

  return data;
}

module.exports = {
  NEXTBID_NAMESPACE,
  generateCanonicalId,
  upsertCanonicalOpportunity,
  markCanonicalExpired,
  getCanonicalOpportunity
};
