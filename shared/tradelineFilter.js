/**
 * Tradeline Filter - Module 6
 *
 * Filters and scores opportunities based on tradeline relevance.
 * This module determines if a source or opportunity is relevant to
 * the user's business (security, low voltage, electrical, etc.)
 *
 * Matching methods:
 * 1. Keyword matching - text contains relevant terms
 * 2. NAICS code matching - industry classification codes
 * 3. PSC code matching - federal product/service codes
 * 4. Category matching - procurement category names
 */

const { Logger } = require('./logger');

const logger = new Logger('TradelineFilter');

/**
 * Tradeline configuration
 * Each tradeline has keywords, NAICS codes, PSC codes, and category patterns
 */
const TRADELINE_CONFIG = {
  security: {
    name: 'Security Systems',
    keywords: {
      // Primary - highest relevance
      primary: [
        'security system', 'access control', 'surveillance', 'cctv',
        'intrusion detection', 'video surveillance', 'security camera',
        'alarm system', 'burglar alarm', 'fire alarm', 'card reader',
        'door access', 'security monitoring', 'security installation'
      ],
      // Secondary - moderate relevance
      secondary: [
        'guard service', 'security patrol', 'security service',
        'badge reader', 'biometric', 'keycard', 'perimeter security',
        'security integration', 'duress alarm', 'panic button',
        'motion detector', 'glass break', 'security consultant'
      ],
      // Tertiary - low relevance but still interesting
      tertiary: [
        'security', 'protection', 'monitoring', 'alarm',
        'camera', 'access', 'detection'
      ]
    },
    naics_codes: [
      '561621',  // Security Systems Services (except Locksmiths)
      '561612',  // Security Guards and Patrol Services
      '238210',  // Electrical Contractors (for low voltage work)
      '334290',  // Other Communications Equipment Manufacturing
      '541512',  // Computer Systems Design Services
    ],
    psc_codes: [
      'J063',  // Security System Services
      'J099',  // Other Maintenance and Repair
      'D399',  // IT Security Services
      'S206',  // Guard Services
    ],
    category_patterns: [
      /security/i,
      /alarm/i,
      /surveillance/i,
      /cctv/i,
      /access\s*control/i,
      /fire\s*(alarm|detection|suppression)/i
    ],
    negative_keywords: [
      'cybersecurity', 'network security', 'data security',
      'information security', 'it security', 'computer security'
    ]
  },

  lowvoltage: {
    name: 'Low Voltage / Cabling',
    keywords: {
      primary: [
        'low voltage', 'structured cabling', 'data cabling',
        'network cabling', 'fiber optic', 'cat6', 'cat5',
        'telecommunications', 'av system', 'audio visual',
        'intercom', 'paging system', 'sound system'
      ],
      secondary: [
        'cable installation', 'network infrastructure',
        'voice data', 'telecom', 'public address', 'pa system',
        'video distribution', 'digital signage', 'av integration'
      ],
      tertiary: [
        'cabling', 'wiring', 'fiber', 'network',
        'telecom', 'audio', 'visual'
      ]
    },
    naics_codes: [
      '238210',  // Electrical Contractors
      '517311',  // Wired Telecommunications Carriers
      '238990',  // All Other Specialty Trade Contractors
      '334290',  // Other Communications Equipment Manufacturing
    ],
    psc_codes: [
      'D301',  // Telecommunications Network Management
      'D316',  // Telecommunications/Transmission
      'J066',  // Communications Equipment Repair
    ],
    category_patterns: [
      /low\s*voltage/i,
      /cabling/i,
      /fiber\s*optic/i,
      /telecommunication/i,
      /audio\s*visual/i,
      /av\s*system/i
    ],
    negative_keywords: []
  },

  electrical: {
    name: 'Electrical',
    keywords: {
      primary: [
        'electrical contractor', 'electrical installation',
        'electrical service', 'electrical repair', 'electrical upgrade',
        'panel upgrade', 'transformer', 'generator', 'switchgear',
        'lighting installation', 'led lighting', 'electrical maintenance'
      ],
      secondary: [
        'electrician', 'electrical work', 'power distribution',
        'conduit', 'wire installation', 'circuit', 'electrical system',
        'emergency lighting', 'parking lot lighting', 'street lighting'
      ],
      tertiary: [
        'electrical', 'power', 'lighting', 'generator',
        'panel', 'wiring'
      ]
    },
    naics_codes: [
      '238210',  // Electrical Contractors
      '221122',  // Electric Power Distribution
      '335311',  // Power, Distribution, and Specialty Transformer Manufacturing
    ],
    psc_codes: [
      'Y1DA',  // Electrical Work
      'J061',  // Electric Power Equipment Repair
      '6130',  // Electrical Equipment and Components
    ],
    category_patterns: [
      /electrical/i,
      /electrician/i,
      /lighting/i,
      /generator/i,
      /transformer/i
    ],
    negative_keywords: [
      'electric vehicle', 'ev charging'
    ]
  }
};

/**
 * Score an opportunity against a tradeline
 *
 * @param {object} opportunity - Opportunity with title, description, etc.
 * @param {string} tradeline - Tradeline key (security, lowvoltage, electrical)
 * @returns {object} - Scoring result
 */
function scoreOpportunity(opportunity, tradeline) {
  const config = TRADELINE_CONFIG[tradeline];
  if (!config) {
    logger.warn('Unknown tradeline', { tradeline });
    return { score: 0, isRelevant: false, tradeline };
  }

  // Combine all text for matching
  const text = [
    opportunity.title || '',
    opportunity.description || '',
    opportunity.category || '',
    opportunity.naics_code || '',
    opportunity.psc_code || ''
  ].join(' ').toLowerCase();

  let score = 0;
  const matches = {
    primary: [],
    secondary: [],
    tertiary: [],
    naics: [],
    psc: [],
    category: [],
    negative: []
  };

  // Primary keyword matches (30 points each, max 90)
  for (const keyword of config.keywords.primary) {
    if (text.includes(keyword.toLowerCase())) {
      matches.primary.push(keyword);
      score += 30;
    }
  }
  score = Math.min(score, 90);

  // Secondary keyword matches (15 points each, max 45)
  let secondaryScore = 0;
  for (const keyword of config.keywords.secondary) {
    if (text.includes(keyword.toLowerCase())) {
      matches.secondary.push(keyword);
      secondaryScore += 15;
    }
  }
  score += Math.min(secondaryScore, 45);

  // Tertiary keyword matches (5 points each, max 15)
  let tertiaryScore = 0;
  for (const keyword of config.keywords.tertiary) {
    if (text.includes(keyword.toLowerCase())) {
      matches.tertiary.push(keyword);
      tertiaryScore += 5;
    }
  }
  score += Math.min(tertiaryScore, 15);

  // NAICS code match (25 points)
  if (opportunity.naics_code) {
    for (const naics of config.naics_codes) {
      if (opportunity.naics_code.startsWith(naics.substring(0, 4))) {
        matches.naics.push(naics);
        score += 25;
        break;
      }
    }
  }

  // PSC code match (25 points)
  if (opportunity.psc_code) {
    for (const psc of config.psc_codes) {
      if (opportunity.psc_code.toUpperCase().startsWith(psc.substring(0, 2))) {
        matches.psc.push(psc);
        score += 25;
        break;
      }
    }
  }

  // Category pattern match (10 points)
  for (const pattern of config.category_patterns) {
    if (pattern.test(text)) {
      matches.category.push(pattern.toString());
      score += 10;
      break;
    }
  }

  // Negative keyword penalty (-20 points each)
  for (const keyword of config.negative_keywords) {
    if (text.includes(keyword.toLowerCase())) {
      matches.negative.push(keyword);
      score -= 20;
    }
  }

  // Cap score at 100
  score = Math.max(0, Math.min(score, 100));

  return {
    tradeline,
    tradelineName: config.name,
    score,
    isRelevant: score >= 20,
    isHighRelevance: score >= 50,
    matches,
    opportunity: {
      title: opportunity.title,
      naics: opportunity.naics_code,
      psc: opportunity.psc_code
    }
  };
}

/**
 * Filter a list of opportunities by tradeline relevance
 *
 * @param {array} opportunities - Array of opportunity objects
 * @param {string} tradeline - Tradeline to filter by
 * @param {number} minScore - Minimum score to include (default 20)
 * @returns {object} - Filtered results
 */
function filterOpportunities(opportunities, tradeline, minScore = 20) {
  const results = {
    tradeline,
    total: opportunities.length,
    relevant: [],
    highRelevance: [],
    filtered: 0
  };

  for (const opp of opportunities) {
    const scoring = scoreOpportunity(opp, tradeline);

    if (scoring.score >= minScore) {
      results.relevant.push({
        ...opp,
        tradelineScore: scoring.score,
        tradelineMatches: scoring.matches
      });

      if (scoring.isHighRelevance) {
        results.highRelevance.push(opp);
      }
    } else {
      results.filtered++;
    }
  }

  // Sort by score descending
  results.relevant.sort((a, b) => b.tradelineScore - a.tradelineScore);

  logger.info('Opportunities filtered', {
    tradeline,
    total: results.total,
    relevant: results.relevant.length,
    highRelevance: results.highRelevance.length,
    filtered: results.filtered
  });

  return results;
}

/**
 * Check if a source/page text is relevant to a tradeline
 * Used during exploration phase
 */
function checkSourceRelevance(pageText, tradeline) {
  const config = TRADELINE_CONFIG[tradeline];
  if (!config) {
    return { isRelevant: false, score: 0 };
  }

  const textLower = pageText.toLowerCase();
  let score = 0;
  const matches = [];

  // Check primary keywords
  for (const keyword of config.keywords.primary) {
    if (textLower.includes(keyword.toLowerCase())) {
      matches.push(keyword);
      score += 10;
    }
  }

  // Check secondary keywords
  for (const keyword of config.keywords.secondary) {
    if (textLower.includes(keyword.toLowerCase())) {
      matches.push(keyword);
      score += 5;
    }
  }

  // Cap score
  score = Math.min(score, 100);

  return {
    tradeline,
    isRelevant: score >= 10,
    score,
    matchCount: matches.length,
    matches: matches.slice(0, 10)  // Limit matches returned
  };
}

/**
 * Get all available tradelines
 */
function getAvailableTradelines() {
  return Object.keys(TRADELINE_CONFIG).map(key => ({
    id: key,
    name: TRADELINE_CONFIG[key].name,
    keywordCount: TRADELINE_CONFIG[key].keywords.primary.length +
                  TRADELINE_CONFIG[key].keywords.secondary.length
  }));
}

/**
 * Get tradeline config by key
 */
function getTradelineConfig(tradeline) {
  return TRADELINE_CONFIG[tradeline] || null;
}

module.exports = {
  scoreOpportunity,
  filterOpportunities,
  checkSourceRelevance,
  getAvailableTradelines,
  getTradelineConfig,
  TRADELINE_CONFIG
};
