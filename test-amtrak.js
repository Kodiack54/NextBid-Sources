require('dotenv').config();
const validation = require('./stages/validation');
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

(async () => {
  // Get Amtrak source
  const { data: source, error } = await supabase
    .from('nextsource_candidate_sources')
    .select('*')
    .eq('domain', 'procurement.amtrak.com')
    .single();

  if (error || !source) {
    console.error('No source found:', error?.message);
    return;
  }

  console.log('Running validation on:', source.domain);
  console.log('Starting URL:', source.initial_url);
  console.log('---');

  const result = await validation.run(source, 'test-worker-amtrak');

  console.log('---');
  console.log('Result:', JSON.stringify(result, null, 2));

  process.exit(0);
})();
