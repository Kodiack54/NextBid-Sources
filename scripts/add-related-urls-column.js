const { createClient } = require('@supabase/supabase-js');
require('dotenv').config();

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

async function addColumn() {
  // Try to add the column using raw SQL via rpc or just test if it exists
  // Since Supabase JS doesn't support raw ALTER TABLE, we'll test by selecting
  const { data, error } = await supabase
    .from('nextsource_candidate_sources')
    .select('related_urls')
    .limit(1);

  if (error && error.message.includes('related_urls')) {
    console.log('Column does not exist. Please run this SQL in Supabase dashboard:');
    console.log('ALTER TABLE nextsource_candidate_sources ADD COLUMN IF NOT EXISTS related_urls jsonb DEFAULT \'[]\'::jsonb;');
  } else if (error) {
    console.error('Error:', error);
  } else {
    console.log('Column related_urls already exists!');
  }
}
addColumn();
