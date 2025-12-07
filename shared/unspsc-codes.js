/**
 * UNSPSC Code Descriptions - SECURITY & FIRE SAFETY ONLY
 * United Nations Standard Products and Services Code (8-digit hierarchical classification)
 */

const UNSPSC_CODES = {
  // Security & Access Control Systems
  '46181500': 'Security systems',
  '46181504': 'Access control systems',
  '46181506': 'Intrusion detection',
  '46181507': 'CCTV equipment',
  '46181600': 'Security access control',

  // Fire Safety Systems
  '46191500': 'Fire alarm systems',
  '46191501': 'Fire detection',

  // Surveillance Equipment
  '45121500': 'Surveillance equipment',
  '45121501': 'Surveillance equipment (variant)',
  '45121600': 'Video surveillance systems',
  '45111700': 'Security monitoring equipment',

  // Gate & Door Automation
  '30181600': 'Gate and door automation'
};

/**
 * Get UNSPSC code description
 * @param {string} code - UNSPSC code
 * @returns {string} Description or 'Unknown UNSPSC Code'
 */
function getUNSPSCDescription(code) {
  return UNSPSC_CODES[code] || 'Unknown UNSPSC Code';
}

/**
 * Get all UNSPSC codes sorted by code
 * @returns {Array} Array of {code, description} objects
 */
function getAllUNSPSCCodes() {
  return Object.entries(UNSPSC_CODES)
    .map(([code, description]) => ({ code, description }))
    .sort((a, b) => a.code.localeCompare(b.code));
}

/**
 * Search UNSPSC codes by keyword
 * @param {string} keyword - Search keyword
 * @returns {Array} Array of matching {code, description} objects
 */
function searchUNSPSCCodes(keyword) {
  const lowerKeyword = keyword.toLowerCase();
  return Object.entries(UNSPSC_CODES)
    .filter(([code, description]) =>
      code.includes(lowerKeyword) ||
      description.toLowerCase().includes(lowerKeyword)
    )
    .map(([code, description]) => ({ code, description }))
    .sort((a, b) => a.code.localeCompare(b.code));
}

module.exports = {
  UNSPSC_CODES,
  getUNSPSCDescription,
  getAllUNSPSCCodes,
  searchUNSPSCCodes
};
