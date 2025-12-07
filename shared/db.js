/**
 * Tradeline-Isolated Database Helper
 *
 * All database queries use automatic table prefixing based on TRADELINE env var.
 *
 * Usage:
 *   const { from, table, TRADELINE } = require('../shared/db');
 *   const { data } = await from('discovered_opportunities').select('*');
 *   // -> Queries 'security_discovered_opportunities'
 */

const { createClient } = require('@supabase/supabase-js');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env'), override: true });

// Validate required environment variables
if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) {
  console.error('Missing Supabase credentials in .env file');
  process.exit(1);
}

const TRADELINE = process.env.TRADELINE;

if (!TRADELINE) {
  console.error('TRADELINE environment variable is required');
  process.exit(1);
}

const VALID_TRADELINES = ['security', 'lowvoltage', 'facilities', 'administrative', 'construction', 'logistics'];
if (!VALID_TRADELINES.includes(TRADELINE.toLowerCase())) {
  console.error(`Invalid TRADELINE: ${TRADELINE}`);
  console.error(`Valid values: ${VALID_TRADELINES.join(', ')}`);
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
 * Get the actual table name
 * - nextsource_ tables are shared (no tradeline prefix)
 * - Other tables get tradeline prefix
 */
function table(tableName) {
  // nextsource_ tables are shared across tradelines - no prefix
  if (tableName.startsWith('nextsource_')) {
    return tableName;
  }
  // Tradeline-specific table - add prefix
  return `${TRADELINE}_${tableName}`;
}

/**
 * Query helper - wraps supabase.from() with automatic table prefixing
 */
function from(tableName) {
  return supabase.from(table(tableName));
}

/**
 * Test database connection
 */
async function testConnection() {
  try {
    const { data, error } = await from('discovered_opportunities').select('id').limit(1);
    if (error) throw error;
    console.log(`Database connected (TRADELINE=${TRADELINE})`);
    return true;
  } catch (error) {
    console.error(`Database connection failed: ${error.message}`);
    return false;
  }
}

module.exports = {
  supabase,
  TRADELINE,
  table,
  from,
  testConnection,
  VALID_TRADELINES
};
