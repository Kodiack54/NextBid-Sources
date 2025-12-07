/**
 * PSC (Product Service Code) Descriptions - SECURITY & FIRE SAFETY ONLY
 * Federal procurement codes used by SAM.gov
 */

const PSC_CODES = {
  // Security & Fire Safety Maintenance (J-Series)
  'J015': 'Maintenance of Security Systems',
  'J016': 'Maintenance of Fire Protection Equipment',
  'J017': 'Maintenance of Alarms, Signals and Security Detection Systems',
  'J041': 'Maintenance/Repair of Miscellaneous Alarm, Signal and Security Detection Systems',

  // Security Equipment (W-Series)
  'W101': 'Security Alarms and Systems',
  'W102': 'Surveillance and Detection Equipment',
  'W199': 'Miscellaneous Alarm and Signal Systems',

  // Fire Protection Equipment (4-Series)
  '4210': 'Fire Fighting Equipment',

  // Security Guard Services (R-Series)
  'R706': 'Security Guard Services'
};

/**
 * Get PSC code description
 * @param {string} code - PSC code
 * @returns {string} Description or 'Unknown PSC Code'
 */
function getPSCDescription(code) {
  return PSC_CODES[code] || 'Unknown PSC Code';
}

/**
 * Get all PSC codes sorted by code
 * @returns {Array} Array of {code, description} objects
 */
function getAllPSCCodes() {
  return Object.entries(PSC_CODES)
    .map(([code, description]) => ({ code, description }))
    .sort((a, b) => a.code.localeCompare(b.code));
}

/**
 * Search PSC codes by keyword
 * @param {string} keyword - Search keyword
 * @returns {Array} Array of matching {code, description} objects
 */
function searchPSCCodes(keyword) {
  const lowerKeyword = keyword.toLowerCase();
  return Object.entries(PSC_CODES)
    .filter(([code, description]) =>
      code.toLowerCase().includes(lowerKeyword) ||
      description.toLowerCase().includes(lowerKeyword)
    )
    .map(([code, description]) => ({ code, description }))
    .sort((a, b) => a.code.localeCompare(b.code));
}

module.exports = {
  PSC_CODES,
  getPSCDescription,
  getAllPSCCodes,
  searchPSCCodes
};
