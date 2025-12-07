require('dotenv').config();
const navigation = require('./stages/navigation');
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

(async () => {
  // Get the source
  const { data: source, error } = await supabase
    .from('nextsource_candidate_sources')
    .select('*')
    .eq('status', 'queued_navigation')
    .single();

  if (error || !source) {
    console.error('No source found:', error?.message);
    return;
  }

  console.log('Running navigation on:', source.domain);
  console.log('Starting URL:', source.listing_url);
  console.log('---');

  const result = await navigation.run(source, 'test-worker-1');

  console.log('---');
  console.log('Result:', JSON.stringify(result, null, 2));

  // Check if any NextBidder sources were created
  const { data: newSources } = await supabase
    .from('nextsource_candidate_sources')
    .select('id, domain, listing_url, product')
    .eq('product', 'NextBidder')
    .order('created_at', { ascending: false })
    .limit(5);

  if (newSources && newSources.length > 0) {
    console.log('---');
    console.log('NextBidder sources created:', JSON.stringify(newSources, null, 2));
  }

  process.exit(0);
})();
