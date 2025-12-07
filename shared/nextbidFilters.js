/**
 * NextBid Unified Filter System
 * Location: shared/nextbidFilters.js
 *
 * Single source of truth for all opportunity filtering across NextBid.
 * Used by controllers, services, and views.
 */

const { Logger } = require('./logger');
const logger = new Logger('NextBidFilters');

/**
 * Default filter state - clean starting point
 */
const DEFAULT_FILTERS = {
  // Source & Stage
  source: null,           // 'SAM.gov', 'CalProcure', 'PlanetBids', 'PublicPurchase'
  stage: null,            // '1', '1.5', '2', '3', '4'
  status: null,           // 'archived', 'shortlisted', etc.

  // Set-Asides (always an array)
  setAsides: [],          // ['SB', 'SDVOSB', 'WOSB', 'HZ', '8A', 'None']

  // Date Range
  postedAfter: null,      // ISO date string
  dueBefore: null,        // ISO date string

  // Value Range
  minValue: null,         // number
  maxValue: null,         // number

  // Location & Search
  location: null,         // state, city, or zip
  search: null,           // NAICS, keywords, title text

  // Notice Type
  noticeType: null,       // 'Solicitation', 'Award Notice', etc.
  showAwards: false,      // include award/closed notices
  showExpired: false,     // include past-due opportunities

  // Pagination
  page: 1,
  pageSize: 50
};

/**
 * Stage to status mapping
 */
const STAGE_STATUS_MAP = {
  '1': ['new_discovery_awaiting_details', 'sam_new', 'calprocure_new', 'planetbids_new', 'publicpurchase_new'],
  '1.5': ['publicpurchase_needs_external', 'publicpurchase_external_scraped', 'publicpurchase_manual_review'],
  '2': ['details_scraped', 'sam_details_scraped', 'calprocure_details_scraped', 'planetbids_details_scraped', 'publicpurchase_details_scraped', 'stage2_complete'],
  '3': ['sam_documents_scrubbed', 'calprocure_documents_scrubbed', 'planetbids_documents_scrubbed', 'publicpurchase_documents_scrubbed', 'summary_generated'],
  '4': ['sam_ai_summarized', 'calprocure_ai_summarized', 'planetbids_ai_summarized', 'publicpurchase_ai_summarized', 'ai_summary_complete', 'ready_for_review']
};

/**
 * Planning notice types - non-biddable but worth tracking
 * These go to the Planning section, not auto-archived
 */
const PLANNING_NOTICE_TYPES = [
  'Sources Sought',
  'Request for Information',
  'RFI',
  'Market Research',
  'Industry Day',
  'Draft Solicitation',
  'Draft RFP',
  'Pre-solicitation Conference',
  'Presolicitation',
  'Intent to Sole Source',
  'Special Notice',
  'Planning'
];

/**
 * Set-aside code mappings
 */
const SET_ASIDE_CODES = {
  'SB': ['SBA', 'SBP', 'Small Business'],
  'SDVOSB': ['SDVOSB'],
  'WOSB': ['WOSB'],
  'HZ': ['HZ', 'HUBZone'],
  '8A': ['8A', '8(a)']
};

/**
 * Parse filters from Express query params
 * Normalizes everything into a clean filter object
 */
function fromQuery(query = {}) {
  const filters = { ...DEFAULT_FILTERS };

  // Source & Stage
  if (query.source) filters.source = query.source;
  if (query.stage) filters.stage = query.stage;
  if (query.status) filters.status = query.status;

  // Set-Asides - always normalize to array
  if (query.setAsides) {
    filters.setAsides = Array.isArray(query.setAsides) ? query.setAsides : [query.setAsides];
  }

  // Date Range
  if (query.postedAfter) filters.postedAfter = query.postedAfter;
  if (query.dueBefore) filters.dueBefore = query.dueBefore;

  // Value Range
  if (query.minValue && query.minValue !== '') filters.minValue = parseFloat(query.minValue);
  if (query.maxValue && query.maxValue !== '') filters.maxValue = parseFloat(query.maxValue);

  // Location & Search
  if (query.location) filters.location = query.location;
  if (query.search) filters.search = query.search;

  // Notice Type
  if (query.notice_type) filters.noticeType = query.notice_type;
  if (query.show_awards === 'true') filters.showAwards = true;
  if (query.show_expired === 'true') filters.showExpired = true;

  // Pagination
  if (query.page) filters.page = Math.max(1, parseInt(query.page) || 1);
  if (query.pageSize) filters.pageSize = Math.min(250, Math.max(10, parseInt(query.pageSize) || 50));

  // Legacy support: 'naics' query param
  if (query.naics && !filters.search) filters.search = query.naics;

  return filters;
}

/**
 * Apply filters to an array of opportunities
 * Returns filtered array
 */
function apply(opportunities, filters) {
  if (!opportunities || opportunities.length === 0) return [];

  let result = [...opportunities];
  const today = new Date().toISOString().split('T')[0];

  // Source filter
  if (filters.source) {
    result = result.filter(opp => opp.discovery_source === filters.source);
  }

  // Stage filter
  if (filters.stage && STAGE_STATUS_MAP[filters.stage]) {
    const validStatuses = STAGE_STATUS_MAP[filters.stage];
    result = result.filter(opp => validStatuses.includes(opp.status));
  }

  // Set-Aside filter
  if (filters.setAsides && filters.setAsides.length > 0) {
    result = result.filter(opp => {
      const oppSetAside = opp.set_aside || 'None';
      const oppCode = opp.set_aside_code || '';

      return filters.setAsides.some(filterType => {
        if (filterType === 'None') {
          return !opp.set_aside || oppSetAside === 'None';
        }
        const codes = SET_ASIDE_CODES[filterType] || [];
        return codes.some(code => oppCode.includes(code));
      });
    });
  }

  // Posted After filter
  if (filters.postedAfter) {
    const afterDate = new Date(filters.postedAfter);
    result = result.filter(opp => {
      const posted = opp.published_date || opp.discovered_at;
      return posted && new Date(posted) >= afterDate;
    });
  }

  // Due Before filter
  if (filters.dueBefore) {
    const beforeDate = new Date(filters.dueBefore);
    result = result.filter(opp => {
      return opp.due_date && new Date(opp.due_date) <= beforeDate;
    });
  }

  // Min Value filter
  if (filters.minValue !== null && filters.minValue !== undefined) {
    result = result.filter(opp => {
      const value = opp.contract_value || opp.estimated_value || opp.award_amount || 0;
      return value >= filters.minValue;
    });
  }

  // Max Value filter
  if (filters.maxValue !== null && filters.maxValue !== undefined) {
    result = result.filter(opp => {
      const value = opp.contract_value || opp.estimated_value || opp.award_amount || 0;
      return value <= filters.maxValue;
    });
  }

  // Location filter
  if (filters.location) {
    const locationLower = filters.location.toLowerCase();
    result = result.filter(opp => {
      const oppLocation = (opp.opportunity_location || '').toLowerCase();
      const placeOfPerf = (opp.place_of_performance || '').toLowerCase();
      const sowStates = (opp.sow_states || []).map(s => s.toLowerCase());
      return oppLocation.includes(locationLower) ||
             placeOfPerf.includes(locationLower) ||
             sowStates.some(s => s.includes(locationLower));
    });
  }

  // Search filter (NAICS, keywords, title, description)
  if (filters.search) {
    const searchLower = filters.search.toLowerCase();
    result = result.filter(opp => {
      // NAICS codes
      if (opp.naics_codes && opp.naics_codes.some(code => String(code).includes(searchLower))) return true;
      // PSC codes
      if (opp.fed_psc_codes && opp.fed_psc_codes.some(code => String(code).toLowerCase().includes(searchLower))) return true;
      // Keywords
      if (opp.keywords && opp.keywords.some(kw => kw.toLowerCase().includes(searchLower))) return true;
      // Title
      if ((opp.opportunity_title || '').toLowerCase().includes(searchLower)) return true;
      // Description
      if ((opp.description || '').toLowerCase().includes(searchLower)) return true;
      return false;
    });
  }

  // Expired filter
  if (!filters.showExpired && filters.status !== 'archived') {
    result = result.filter(opp => {
      if (!opp.due_date) return true;
      return opp.due_date >= today;
    });
  }

  return result;
}

/**
 * Count active filters (for badge display)
 */
function countActive(filters) {
  let count = 0;

  if (filters.source) count++;
  if (filters.stage) count++;
  if (filters.setAsides && filters.setAsides.length > 0) count++;
  if (filters.postedAfter) count++;
  if (filters.dueBefore) count++;
  if (filters.minValue !== null) count++;
  if (filters.maxValue !== null) count++;
  if (filters.location) count++;
  if (filters.search) count++;
  if (filters.noticeType) count++;

  return count;
}

/**
 * Convert filters back to query string for URLs
 */
function toQueryString(filters) {
  const params = new URLSearchParams();

  if (filters.source) params.append('source', filters.source);
  if (filters.stage) params.append('stage', filters.stage);
  if (filters.status) params.append('status', filters.status);

  if (filters.setAsides && filters.setAsides.length > 0) {
    filters.setAsides.forEach(sa => params.append('setAsides', sa));
  }

  if (filters.postedAfter) params.append('postedAfter', filters.postedAfter);
  if (filters.dueBefore) params.append('dueBefore', filters.dueBefore);
  if (filters.minValue !== null) params.append('minValue', filters.minValue);
  if (filters.maxValue !== null) params.append('maxValue', filters.maxValue);
  if (filters.location) params.append('location', filters.location);
  if (filters.search) params.append('search', filters.search);
  if (filters.noticeType) params.append('notice_type', filters.noticeType);
  if (filters.showAwards) params.append('show_awards', 'true');
  if (filters.showExpired) params.append('show_expired', 'true');
  if (filters.page > 1) params.append('page', filters.page);
  if (filters.pageSize !== 50) params.append('pageSize', filters.pageSize);

  return params.toString();
}

/**
 * Check if any filters are active
 */
function hasActiveFilters(filters) {
  return countActive(filters) > 0;
}

/**
 * Get stage statuses for database query
 */
function getStageStatuses(stage) {
  return STAGE_STATUS_MAP[stage] || null;
}

/**
 * Check if a notice type is a planning type (Sources Sought, RFI, etc.)
 */
function isPlanningNoticeType(noticeType) {
  if (!noticeType) return false;
  const normalized = noticeType.toLowerCase();
  return PLANNING_NOTICE_TYPES.some(pt => normalized.includes(pt.toLowerCase()));
}

/**
 * Get all planning notice types
 */
function getPlanningNoticeTypes() {
  return PLANNING_NOTICE_TYPES;
}

module.exports = {
  DEFAULT_FILTERS,
  STAGE_STATUS_MAP,
  SET_ASIDE_CODES,
  PLANNING_NOTICE_TYPES,
  fromQuery,
  apply,
  countActive,
  toQueryString,
  hasActiveFilters,
  getStageStatuses,
  isPlanningNoticeType,
  getPlanningNoticeTypes
};
