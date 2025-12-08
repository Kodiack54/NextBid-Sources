/**
 * Reset sources in queued_navigation that haven't started work yet
 * (those with related_urls count <= 5) back to validated status
 *
 * Sources with related_urls count > 5 have already started collecting URLs
 */
const { createClient } = require('@supabase/supabase-js');
require('dotenv').config();

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

async function resetPendingNav() {
  // Find sources in queued_navigation
  const { data: sources, error } = await supabase
    .from('nextsource_candidate_sources')
    .select('id, domain, display_name, status, related_urls')
    .eq('status', 'queued_navigation');

  if (error) {
    console.log('Error:', error.message);
    return;
  }

  console.log('Found', sources.length, 'sources in queued_navigation status');

  // Filter: sources with related_urls count > 5 have already started
  // Reset those with <= 5 related_urls (not started yet)
  const toReset = sources.filter(s => {
    const urls = s.related_urls || [];
    return urls.length <= 5;
  });
  const alreadyStarted = sources.filter(s => {
    const urls = s.related_urls || [];
    return urls.length > 5;
  });

  console.log('  - With >5 related_urls (already started):', alreadyStarted.length);
  alreadyStarted.forEach(s => {
    const urls = s.related_urls || [];
    console.log('    -', s.domain || s.display_name, `(${urls.length} urls)`);
  });
  console.log('  - With <=5 related_urls (pending):', toReset.length);

  if (toReset.length === 0) {
    console.log('Nothing to reset');
    return;
  }

  console.log('\nResetting', toReset.length, 'sources back to validated...');

  const ids = toReset.map(s => s.id);
  const { error: updateError } = await supabase
    .from('nextsource_candidate_sources')
    .update({
      status: 'validated',
      updated_at: new Date().toISOString()
    })
    .in('id', ids);

  if (updateError) {
    console.log('Update error:', updateError.message);
    return;
  }

  console.log('SUCCESS - Reset', toReset.length, 'sources to validated status');
  toReset.forEach(s => console.log('  -', s.domain || s.display_name));
}

resetPendingNav();
