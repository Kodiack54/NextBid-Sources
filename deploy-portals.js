/**
 * Move the 4 portal sources themselves to deployed status
 * These are the main portal domains, not entities using those portals
 */
const { createClient } = require('@supabase/supabase-js');
require('dotenv').config();

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

// The 4 main portal domains that should be deployed
const PORTAL_DOMAINS = [
  'caleprocure.ca.gov',
  'planetbids.com',
  'sam.gov',
  'publicpurchase.com'
];

async function deployPortals() {
  // Get all sources
  const { data: sources, error } = await supabase
    .from('nextsource_candidate_sources')
    .select('id, status, listing_url, domain, review_notes');

  if (error) {
    console.log('Error fetching sources:', error.message);
    return;
  }

  // Find the 4 portal sources by domain
  const toUpdate = [];
  for (const s of sources) {
    const domain = (s.domain || '').toLowerCase().replace(/^www\./, '');
    if (PORTAL_DOMAINS.includes(domain)) {
      toUpdate.push(s);
    }
  }

  console.log(`Found ${toUpdate.length} portal sources to deploy:\n`);

  for (const source of toUpdate) {
    console.log(`Deploying: ${source.domain}`);
    console.log(`  Current status: ${source.status} -> deployed`);
    console.log(`  URL: ${source.listing_url || 'N/A'}`);

    // Parse existing review_notes
    let reviewNotes = {};
    try {
      if (source.review_notes) {
        reviewNotes = JSON.parse(source.review_notes);
      }
    } catch (e) {}

    // Add deployment info to review_notes
    reviewNotes.deployed_info = {
      deployed_at: new Date().toISOString(),
      reason: 'Portal source - already live on NextBid servers',
      from_status: source.status
    };

    const { error: updateError } = await supabase
      .from('nextsource_candidate_sources')
      .update({
        status: 'deployed',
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

deployPortals();
