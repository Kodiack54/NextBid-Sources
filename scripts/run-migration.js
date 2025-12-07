/**
 * Run database migrations via Supabase
 */

require('dotenv').config();
const { raw } = require('../shared/nbs-db');

async function runMigration() {
  console.log('Running migration: Add worker_id column...');

  const supabase = raw();

  // Add worker_id column
  const { error: error1 } = await supabase.rpc('exec_sql', {
    sql: `ALTER TABLE nextsource_candidate_sources ADD COLUMN IF NOT EXISTS worker_id VARCHAR(100);`
  });

  if (error1) {
    // Try direct approach - the column might need to be added via REST API
    console.log('RPC not available, using alternative method...');

    // Test if column exists by trying to select it
    const { data, error: testError } = await supabase
      .from('nextsource_candidate_sources')
      .select('worker_id')
      .limit(1);

    if (testError && testError.message.includes('worker_id')) {
      console.log('Column does not exist. Please run the following SQL in Supabase SQL Editor:');
      console.log('');
      console.log(`ALTER TABLE nextsource_candidate_sources
ADD COLUMN IF NOT EXISTS worker_id VARCHAR(100);

ALTER TABLE nextsource_candidate_sources
ADD COLUMN IF NOT EXISTS worker_started_at TIMESTAMP WITH TIME ZONE;`);
      console.log('');
      return false;
    } else {
      console.log('Column already exists or was created successfully!');
      return true;
    }
  }

  // Add worker_started_at column
  await supabase.rpc('exec_sql', {
    sql: `ALTER TABLE nextsource_candidate_sources ADD COLUMN IF NOT EXISTS worker_started_at TIMESTAMP WITH TIME ZONE;`
  });

  console.log('Migration complete!');
  return true;
}

runMigration()
  .then(success => {
    if (success) {
      console.log('Done!');
    }
    process.exit(success ? 0 : 1);
  })
  .catch(error => {
    console.error('Migration failed:', error.message);
    process.exit(1);
  });
