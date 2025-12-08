const { createClient } = require('@supabase/supabase-js');
require('dotenv').config();

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

async function check() {
  // Get all sources
  const { data: sources, error } = await supabase
    .from('nextsource_candidate_sources')
    .select('status, listing_url, domain');

  if (error) {
    console.log('Error:', error.message);
    return;
  }

  // Count by status
  const byStatus = {};
  for (const s of (sources || [])) {
    byStatus[s.status] = (byStatus[s.status] || 0) + 1;
  }
  console.log('Sources by status:', byStatus);

  // Check for any sources that have live platform URLs
  const livePatterns = ['caleprocure', 'planetbid', 'sam.gov', 'publicpurchase'];
  const liveSources = sources.filter(s => {
    if (!s.listing_url) return false;
    return livePatterns.some(p => s.listing_url.toLowerCase().includes(p));
  });
  console.log('\nSources with LIVE platform URLs:', liveSources.length);
  if (liveSources.length > 0) {
    liveSources.forEach(s => console.log(' -', s.status, '|', s.listing_url));
  }

  // Check for in_testing sources
  const testing = sources.filter(s => s.status === 'in_testing');
  console.log('\nSources in_testing:', testing.length);

  // Show navigated sources
  const navigated = sources.filter(s => s.status === 'navigated');
  console.log('\nNavigated sources:', navigated.length);
  navigated.slice(0, 5).forEach(s => console.log(' -', s.domain, '|', s.listing_url));
}

check();
