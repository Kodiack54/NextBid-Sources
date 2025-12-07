const { from } = require('../shared/nbs-db');

async function check() {
  // Check candidate_sources (the table)
  const { data: sources, error: e1 } = await from('candidate_sources').select('id, domain, status').limit(10);
  console.log('=== candidate_sources (table) ===');
  console.log('Count check...');
  const { count: sourceCount } = await from('candidate_sources').select('*', { count: 'exact', head: true });
  console.log('Total in candidate_sources:', sourceCount);
  if (sources) {
    console.log('Sample:', sources.slice(0, 3).map(s => `${s.domain} (${s.status})`));
  }
  if (e1) console.log('Error:', e1.message);

  console.log('');

  // Check review_queue (the view)
  const { data: queue, error: e2 } = await from('review_queue').select('id, domain, status').limit(10);
  console.log('=== review_queue (view) ===');
  const { count: queueCount } = await from('review_queue').select('*', { count: 'exact', head: true });
  console.log('Total in review_queue:', queueCount);
  if (queue) {
    console.log('Sample:', queue.slice(0, 3).map(s => `${s.domain} (${s.status})`));
  }
  if (e2) console.log('Error:', e2.message);

  process.exit(0);
}

check();
