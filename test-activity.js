const { appendActivityLog } = require('./shared/activityLog');
const { from } = require('./shared/nbs-db');

(async () => {
  // Get a source ID
  const { data } = await from('nextsource_candidate_sources')
    .select('id, display_name')
    .eq('display_name', 'Sacramento City USD')
    .limit(1);

  if (!data || data.length === 0) {
    console.log('No source found');
    return;
  }

  const sourceId = data[0].id;
  console.log('Testing with source:', data[0].display_name, sourceId);

  // Try to append
  await appendActivityLog(sourceId, 'test_event', 'test-worker', { test: true });

  // Check if it worked
  const { data: after } = await from('nextsource_candidate_sources')
    .select('activity_log')
    .eq('id', sourceId)
    .single();

  console.log('Activity log after:', JSON.stringify(after.activity_log, null, 2));
  process.exit(0);
})();
