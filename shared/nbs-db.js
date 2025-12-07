/**
 * NextBid Sources Database Helper
 *
 * All NextBid Sources tables use the 'nextsource_' prefix.
 * Use the exact table name when querying.
 *
 * Usage:
 *   const { from } = require('../shared/nbs-db');
 *   const { data } = await from('nextsource_candidate_sources').select('*');
 */

const { createClient } = require('@supabase/supabase-js');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env'), override: true });

// Validate required environment variables
if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) {
  console.error('Missing Supabase credentials in .env file');
  console.error('Please set SUPABASE_URL and SUPABASE_SERVICE_KEY');
  process.exit(1);
}

// Create Supabase client
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY,
  {
    auth: {
      persistSession: false,
      autoRefreshToken: false
    }
  }
);

/**
 * Query helper - pass the exact table name (e.g. 'nextsource_candidate_sources')
 */
function from(tableName) {
  return supabase.from(tableName);
}

/**
 * Direct access to supabase for raw queries
 */
function raw() {
  return supabase;
}

/**
 * Test database connection
 */
async function testConnection() {
  try {
    const { data, error } = await from('nextsource_candidate_sources').select('id').limit(1);
    if (error && error.code !== '42P01') throw error;
    console.log('NextBid Sources DB connected');
    return true;
  } catch (error) {
    console.error('Database connection failed: ' + error.message);
    return false;
  }
}

/**
 * Table name mapping for reference:
 *
 * review_queue      -> nextsource_review_queue       (task queue for URLs to process)
 * candidate_sources -> nextsource_candidate_sources  (learned sources awaiting approval)
 * explorations      -> nextsource_explorations       (exploration attempt records)
 * activity_log      -> nextsource_activity_log       (system activity log)
 * seed_entities     -> nextsource_seed_entities      (cities, counties, agencies to search)
 * known_platforms   -> nextsource_known_platforms    (recognized procurement platforms)
 * hunted_opportunities -> nextsource_hunted_opportunities (sample opps found during hunting)
 * web_search_results -> nextsource_web_search_results (web search results cache)
 * dashboard_stats   -> nextsource_dashboard_stats    (dashboard statistics)
 */

module.exports = {
  supabase,
  from,
  raw,
  testConnection
};
