/**
 * NAICS Code Descriptions - SECURITY & FIRE SAFETY ONLY
 * Focused on security systems, fire alarm, and related electrical/gate services
 */

const NAICS_CODES = {
  // Security Systems Services
  '561621': 'Security Systems Services (except Locksmiths)',

  // Electrical Contractors (for security/fire system installation)
  '238210': 'Electrical Contractors and Other Wiring Installation Contractors',

  // Communications Equipment Manufacturing (security equipment)
  '334290': 'Other Communications Equipment Manufacturing'
};

/**
 * Get NAICS code description
 * @param {string} code - NAICS code
 * @returns {string} Description or 'Unknown NAICS Code'
 */
function getNAICSDescription(code) {
  return NAICS_CODES[code] || 'Unknown NAICS Code';
}

/**
 * Get all NAICS codes sorted by code
 * @returns {Array} Array of {code, description} objects
 */
function getAllNAICSCodes() {
  return Object.entries(NAICS_CODES)
    .map(([code, description]) => ({ code, description }))
    .sort((a, b) => a.code.localeCompare(b.code));
}

/**
 * Search NAICS codes by keyword
 * @param {string} keyword - Search keyword
 * @returns {Array} Array of matching {code, description} objects
 */
function searchNAICSCodes(keyword) {
  const lowerKeyword = keyword.toLowerCase();
  return Object.entries(NAICS_CODES)
    .filter(([code, description]) =>
      code.includes(lowerKeyword) ||
      description.toLowerCase().includes(lowerKeyword)
    )
    .map(([code, description]) => ({ code, description }))
    .sort((a, b) => a.code.localeCompare(b.code));
}

module.exports = {
  NAICS_CODES,
  getNAICSDescription,
  getAllNAICSCodes,
  searchNAICSCodes
};
