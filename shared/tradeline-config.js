const path = require('path');
const fs = require('fs');
const { createClient } = require('@supabase/supabase-js');

// Load tradeline configuration
const tradelinesConfigPath = path.join(__dirname, 'tradelines.json');
const tradelinesConfig = JSON.parse(fs.readFileSync(tradelinesConfigPath, 'utf8'));

// Get current tradeline from environment variable
const CURRENT_TRADELINE = process.env.TRADELINE;

// Get valid tradelines from config
const validTradelines = Object.keys(tradelinesConfig.tradelines);

if (!CURRENT_TRADELINE) {
  throw new Error(`TRADELINE environment variable is not set. Must be one of: ${validTradelines.join(', ')}`);
}

// Validate tradeline exists in config
if (!tradelinesConfig.tradelines[CURRENT_TRADELINE]) {
  throw new Error(`Invalid TRADELINE: ${CURRENT_TRADELINE}. Must be one of: ${Object.keys(tradelinesConfig.tradelines).join(', ')}`);
}

// Get tradeline configuration
const tradelineConfig = tradelinesConfig.tradelines[CURRENT_TRADELINE];

// Create single Supabase client for shared database
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY,
  { auth: { persistSession: false, autoRefreshToken: false } }
);

/**
 * Get the current tradeline identifier
 * @returns {string} - Current tradeline (e.g., 'technical', 'administrative')
 */
function getCurrentTradeline() {
  return CURRENT_TRADELINE;
}

/**
 * Get the current tradeline configuration
 * @returns {object} - Full tradeline config from tradelines.json
 */
function getTradelineConfig() {
  return tradelineConfig;
}

/**
 * Get NAICS codes for current tradeline
 * @returns {string[]} - Array of NAICS codes
 */
function getTradelineNAICS() {
  return tradelineConfig.naics_codes || [];
}

/**
 * Get UNSPSC codes for current tradeline
 * @returns {string[]} - Array of UNSPSC codes
 */
function getTradelineUNSPSC() {
  return tradelineConfig.unspsc_codes || [];
}

/**
 * Get keywords for current tradeline
 * @returns {string[]} - Array of keywords
 */
function getTradelineKeywords() {
  return tradelineConfig.keywords || [];
}

/**
 * Get company names for current tradeline
 * @returns {string[]} - Array of company names
 */
function getTradelineCompanies() {
  return tradelineConfig.companies || [];
}

/**
 * Get trades for current tradeline
 * @returns {string[]} - Array of trade names
 */
function getTradelineTrades() {
  return tradelineConfig.trades || [];
}

/**
 * Check if current tradeline has a minimum project value filter
 * @returns {number|null} - Minimum project value or null if no filter
 */
function getMinProjectValue() {
  return tradelineConfig.filters?.min_project_value || null;
}

/**
 * Get all tradeline configurations (for reference)
 * @returns {object} - All tradeline configs
 */
function getAllTradelines() {
  return tradelinesConfig.tradelines;
}

// Log startup information
console.log('=== Tradeline Configuration ===');
console.log(`Tradeline: ${CURRENT_TRADELINE}`);
console.log(`Name: ${tradelineConfig.name}`);
console.log(`Companies: ${tradelineConfig.companies.join(', ')}`);
console.log(`NAICS Codes: ${tradelineConfig.naics_codes.length} codes`);
console.log(`UNSPSC Codes: ${tradelineConfig.unspsc_codes.length} codes`);
console.log(`Keywords: ${tradelineConfig.keywords.length} keywords`);
console.log(`Database: Shared (${process.env.SUPABASE_URL})`);
console.log('==============================\n');

module.exports = {
  // Supabase client for shared database
  supabase,

  // Tradeline identifier
  TRADELINE: CURRENT_TRADELINE,

  // Helper functions
  getCurrentTradeline,
  getTradelineConfig,
  getTradelineNAICS,
  getTradelineUNSPSC,
  getTradelineKeywords,
  getTradelineCompanies,
  getTradelineTrades,
  getMinProjectValue,
  getAllTradelines,

  // Configuration objects
  tradelineConfig,
  tradelinesConfig
};
