const { createClient } = require('@supabase/supabase-js');
require('dotenv').config();

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

async function deploy() {
  // Fetch all sources and find one ending with 8831bc58
  const { data: sources, error: findError } = await supabase
    .from('nextsource_candidate_sources')
    .select('id, domain, display_name');

  if (findError) {
    console.error('Find error:', findError);
    return;
  }

  const source = sources.find(s => s.id.endsWith('8831bc58'));

  if (!source) {
    console.log('No source found ending with 8831bc58');
    return;
  }

  console.log('Found source:', source);

  // Set to deployed
  const { data, error } = await supabase
    .from('nextsource_candidate_sources')
    .update({
      status: 'deployed',
      updated_at: new Date().toISOString()
    })
    .eq('id', source.id)
    .select('id, domain, display_name, status');

  if (error) console.error('Error:', error);
  else console.log('Deployed:', data);
}
deploy();
