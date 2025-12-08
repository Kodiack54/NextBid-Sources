/**
 * Clear worker_id from all sources so they're not assigned to any worker
 */
const { createClient } = require('@supabase/supabase-js');
require('dotenv').config();

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

async function clearWorkerAssignments() {
  // Find all sources with a worker_id assigned
  const { data: sources, error } = await supabase
    .from('nextsource_candidate_sources')
    .select('id, domain, display_name, status, worker_id')
    .not('worker_id', 'is', null);

  if (error) {
    console.log('Error:', error.message);
    return;
  }

  console.log('Found', sources.length, 'sources with worker assignments');

  if (sources.length === 0) {
    console.log('No sources have worker assignments');
    return;
  }

  sources.forEach(s => {
    console.log('  -', s.domain || s.display_name, `[${s.status}] assigned to ${s.worker_id}`);
  });

  console.log('\nClearing all worker assignments...');

  const ids = sources.map(s => s.id);
  const { error: updateError } = await supabase
    .from('nextsource_candidate_sources')
    .update({
      worker_id: null,
      updated_at: new Date().toISOString()
    })
    .in('id', ids);

  if (updateError) {
    console.log('Update error:', updateError.message);
    return;
  }

  console.log('SUCCESS - Cleared worker assignments from', sources.length, 'sources');
}

clearWorkerAssignments();
