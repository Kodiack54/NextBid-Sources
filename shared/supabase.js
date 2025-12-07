const { createClient } = require('@supabase/supabase-js');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) {
  console.error('❌ Missing Supabase credentials in .env file');
  process.exit(1);
}

// Get tradeline from environment - defaults to 'security' for backwards compatibility
const TRADELINE = process.env.TRADELINE || 'security';

const supabaseClient = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY,
  {
    auth: {
      persistSession: false,
      autoRefreshToken: false
    }
  }
);

// Tables that should use tradeline prefix (e.g., security_, lowvoltage_, etc.)
// Note: trades, products, company_trades, labor_rates, material_pricing, competitor_contracts are SHARED catalog tables (no prefix)
const PREFIXED_TABLES = [
  'discovered_opportunities',
  'discovery_sources',
  'pipeline_activity',
  'companies',
  'documents',
  'credentials',
  'api_keys'
];

/**
 * Get tradeline-prefixed table name
 */
function table(tableName) {
  if (PREFIXED_TABLES.includes(tableName)) {
    return `${TRADELINE}_${tableName}`;
  }
  return tableName;
}

// Create a proxy that intercepts .from() calls and adds tradeline prefix
const supabase = new Proxy(supabaseClient, {
  get(target, prop) {
    if (prop === 'from') {
      return (tableName) => {
        return target.from(table(tableName));
      };
    }
    return target[prop];
  }
});

async function testConnection() {
  try {
    const { data, error } = await supabase
      .from('discovered_opportunities')
      .select('id')
      .limit(1);

    if (error) throw error;

    console.log(`✅ Supabase connection successful (${TRADELINE}_ tables)`);
    return true;
  } catch (error) {
    console.error('❌ Supabase connection failed:', error.message);
    return false;
  }
}

module.exports = {
  supabase,
  supabaseClient, // Raw client if needed
  testConnection,
  table,
  TRADELINE,
  PREFIXED_TABLES
};
