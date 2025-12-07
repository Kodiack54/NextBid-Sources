/**
 * Validate Queued Sites - Phase 1 Only
 *
 * Runs validation on the 8 queued sites and saves results.
 * No auto-pulling, no Phase 2+, just validation.
 */

require('dotenv').config();
const { validateSite } = require('../discovery/siteValidator');
const { createClient } = require('@supabase/supabase-js');
const { closeBrowser } = require('../shared/browser');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

async function saveValidationResult(site, validation) {
  // Build validation summary
  const keywords = validation.heuristics?.procurement?.matches?.map(m => m.term) || [];
  const validationSummary = {
    classification: validation.classification,
    confidence: validation.confidence,
    keywords_found: keywords,
    is_login_page: validation.heuristics?.login?.isLoginPage || false,
    has_procurement: validation.heuristics?.procurement?.hasProcurement || false,
    has_listing: validation.heuristics?.listing?.hasListing || false,
    reachable: validation.reachability?.reachable || false,
    notes: validation.notes,
    validated_at: new Date().toISOString()
  };

  const updateData = {
    status: 'validated',
    platform_guess: validation.platform || validation.classification,
    review_notes: JSON.stringify(validationSummary),
    updated_at: new Date().toISOString()
  };

  // If unreachable or login wall, mark appropriately
  if (validation.classification === 'unreachable') {
    updateData.status = 'unreachable';
    updateData.error_message = validation.notes || 'Site not reachable';
  } else if (validation.classification === 'login_wall') {
    updateData.status = 'needs_auth';
    updateData.auth_required = true;
  }

  const { error } = await supabase
    .from('nextsource_candidate_sources')
    .update(updateData)
    .eq('id', site.id);

  if (error) {
    console.error(`  Failed to save: ${error.message}`);
  } else {
    console.log(`  Saved: status=${updateData.status}`);
  }
}

async function main() {
  console.log('=== Phase 1: Validate Queued Sites ===\n');

  // Get only queued sites
  const { data: queuedSites, error } = await supabase
    .from('nextsource_candidate_sources')
    .select('id, domain, status')
    .eq('status', 'queued');

  if (error) {
    console.error('Failed to get queued sites:', error.message);
    process.exit(1);
  }

  console.log(`Found ${queuedSites.length} queued sites:\n`);
  queuedSites.forEach((s, i) => console.log(`  ${i + 1}. ${s.domain}`));
  console.log('');

  // Validate each site
  for (let i = 0; i < queuedSites.length; i++) {
    const site = queuedSites[i];
    const url = site.domain.startsWith('http') ? site.domain : `https://${site.domain}`;

    console.log(`[${i + 1}/${queuedSites.length}] Validating: ${site.domain}`);

    try {
      const result = await validateSite(url, {
        useAI: true,
        timeout: 20000,
        takeScreenshot: false
      });

      console.log(`  Classification: ${result.classification} (${(result.confidence * 100).toFixed(0)}% confidence)`);
      console.log(`  Keywords: ${result.heuristics?.procurement?.matches?.map(m => m.term).join(', ') || 'none'}`);
      console.log(`  Login detected: ${result.heuristics?.login?.isLoginPage ? 'YES' : 'no'}`);
      console.log(`  Listing structure: ${result.heuristics?.listing?.hasListing ? 'YES' : 'no'}`);

      // Save to database
      await saveValidationResult(site, result);

    } catch (err) {
      console.error(`  Error: ${err.message}`);

      // Save error
      await supabase
        .from('nextsource_candidate_sources')
        .update({
          status: 'error',
          error_message: err.message,
          updated_at: new Date().toISOString()
        })
        .eq('id', site.id);
    }

    console.log('');

    // Small delay between sites
    await new Promise(r => setTimeout(r, 2000));
  }

  // Clean up
  await closeBrowser();

  // Show summary
  console.log('=== Validation Complete ===\n');

  const { data: results } = await supabase
    .from('nextsource_candidate_sources')
    .select('domain, status, platform_guess, review_notes')
    .in('id', queuedSites.map(s => s.id));

  console.log('Results:');
  results.forEach(r => {
    const notes = r.review_notes ? JSON.parse(r.review_notes) : {};
    console.log(`  ${r.domain}: ${r.status} (${notes.classification || 'unknown'})`);
  });
}

main().catch(console.error);
