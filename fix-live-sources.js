/**
 * One-time script to update existing sources with LIVE platform URLs to in_testing status
 */
const { createClient } = require('@supabase/supabase-js');
require('dotenv').config();

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

const LIVE_PLATFORMS = [
  { pattern: /caleprocure\.ca\.gov/i, name: 'CaleProcure' },
  { pattern: /planetbids?\.com/i, name: 'PlanetBids' },
  { pattern: /sam\.gov/i, name: 'SAM.gov' },
  { pattern: /publicpurchase\.com/i, name: 'PublicPurchase' }
];

function checkLivePlatform(url) {
  for (const platform of LIVE_PLATFORMS) {
    if (platform.pattern.test(url)) {
      return platform.name;
    }
  }
  return null;
}

async function fixSources() {
  // Get all sources
  const { data: sources, error } = await supabase
    .from('nextsource_candidate_sources')
    .select('id, status, listing_url, domain, review_notes');

  if (error) {
    console.log('Error fetching sources:', error.message);
    return;
  }

  // Find sources with LIVE platform URLs that aren't already in_testing or deployed
  const toUpdate = [];
  for (const s of sources) {
    if (!s.listing_url) continue;
    if (s.status === 'in_testing' || s.status === 'deployed') continue;

    const livePlatform = checkLivePlatform(s.listing_url);
    if (livePlatform) {
      toUpdate.push({ ...s, livePlatform });
    }
  }

  console.log(`Found ${toUpdate.length} sources with LIVE platform URLs to update\n`);

  for (const source of toUpdate) {
    console.log(`Updating: ${source.domain} | ${source.listing_url}`);
    console.log(`  Current status: ${source.status} -> in_testing`);
    console.log(`  Platform: ${source.livePlatform}`);

    // Parse existing review_notes
    let reviewNotes = {};
    try {
      if (source.review_notes) {
        reviewNotes = JSON.parse(source.review_notes);
      }
    } catch (e) {}

    // Add platform info to review_notes
    reviewNotes.live_platform = source.livePlatform;
    reviewNotes.auto_promoted = {
      from_status: source.status,
      promoted_at: new Date().toISOString(),
      reason: 'LIVE platform - extractor already exists on NextBid servers'
    };

    const { error: updateError } = await supabase
      .from('nextsource_candidate_sources')
      .update({
        status: 'in_testing',
        review_notes: JSON.stringify(reviewNotes),
        updated_at: new Date().toISOString()
      })
      .eq('id', source.id);

    if (updateError) {
      console.log(`  ERROR: ${updateError.message}`);
    } else {
      console.log(`  SUCCESS`);
    }
    console.log('');
  }

  console.log('Done!');
}

fixSources();
