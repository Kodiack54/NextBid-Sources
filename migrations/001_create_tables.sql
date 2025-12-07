-- NextBid Sources - Database Schema
-- Uses nextsource_ prefix for isolation from tradeline-specific tables
-- When sources are promoted, they create entries in {tradeline}_discovery_sources
--
-- Run this against your Supabase database to create the required tables

-- =====================================================
-- SEED ENTITIES TABLE
-- Entities to search for procurement portals
-- =====================================================
CREATE TABLE IF NOT EXISTS nextsource_seed_entities (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT DEFAULT 'city', -- city, county, school_district, transit, water_district, special_district, state_agency, doe_lab, nasa_center, federal_agency
  state TEXT DEFAULT 'CA',
  region TEXT, -- geographic region within state
  agency TEXT, -- parent agency (DOE, NASA, DOD, etc.)
  metadata JSONB DEFAULT '{}',
  status TEXT DEFAULT 'pending', -- pending, searching, found, not_found, error
  priority INTEGER DEFAULT 0,
  result JSONB,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(name, state)
);

CREATE INDEX IF NOT EXISTS idx_nextsource_seed_status ON nextsource_seed_entities(status);
CREATE INDEX IF NOT EXISTS idx_nextsource_seed_state ON nextsource_seed_entities(state);
CREATE INDEX IF NOT EXISTS idx_nextsource_seed_type ON nextsource_seed_entities(type);

-- =====================================================
-- EXPLORATIONS TABLE
-- Records of portal exploration attempts
-- =====================================================
CREATE TABLE IF NOT EXISTS nextsource_explorations (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  domain TEXT NOT NULL,
  initial_url TEXT NOT NULL,
  discovered_via TEXT, -- public_purchase, web_search, manual, secondary_link
  discovery_context JSONB DEFAULT '{}',

  -- Snapshot data
  snapshot_paths JSONB, -- {screenshot, text, html}

  -- AI Analysis results
  page_type TEXT, -- bid_detail, bid_list, search_page, login_page, other
  platform_guess TEXT, -- planetbids, opengov, bonfire, bidnet, civicplus, custom, unknown
  platform_confidence FLOAT,
  fields_found JSONB,
  navigation_clues JSONB,

  -- Tradeline relevance
  tradeline_relevance JSONB, -- {tradeline, matches, matchCount, isRelevant}

  -- Status tracking
  status TEXT DEFAULT 'explored',
  -- explored, ready_for_pattern_learning, needs_navigation_discovery,
  -- needs_manual, low_priority, promoted_to_candidate, error
  error_message TEXT,

  -- Links
  candidate_source_id UUID,

  explored_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_nextsource_exp_domain ON nextsource_explorations(domain);
CREATE INDEX IF NOT EXISTS idx_nextsource_exp_status ON nextsource_explorations(status);
CREATE INDEX IF NOT EXISTS idx_nextsource_exp_platform ON nextsource_explorations(platform_guess);

-- =====================================================
-- CANDIDATE SOURCES TABLE
-- Sources that have learned patterns, awaiting promotion
-- This is the staging area before sources go into {tradeline}_discovery_sources
-- =====================================================
CREATE TABLE IF NOT EXISTS nextsource_candidate_sources (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,

  -- Identity (matches discovery_sources schema)
  domain TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL, -- snake_case identifier (becomes source_name in discovery_sources)
  display_name TEXT NOT NULL, -- Human readable
  platform_guess TEXT,

  -- URLs
  listing_url TEXT,
  initial_url TEXT,
  base_url TEXT,

  -- Learned patterns (stored in config when promoted)
  list_pattern JSONB, -- {container_selector, item_selector, fields, pagination}
  detail_pattern JSONB, -- {fields}
  sample_items JSONB, -- Array of sample opportunities

  -- Hunt results
  hunt_results JSONB, -- Stats from lead hunting
  hunt_metrics JSONB, -- Calculated metrics
  promotion_decision JSONB, -- {promotable, reasons, recommendation}

  -- Tradeline info
  tradeline_relevance JSONB,
  matched_tradelines TEXT[], -- Array of tradelines this source is relevant to

  -- Status
  status TEXT DEFAULT 'patterns_learned',
  -- patterns_learned, ready_for_review, approved, rejected,
  -- promoted, insufficient_leads, hunt_failed, error

  -- Auth info (if discovered)
  auth_required BOOLEAN DEFAULT false,
  auth_type TEXT, -- none, login, api_key, free_registration
  auth_notes TEXT,
  credentials_stored BOOLEAN DEFAULT false,

  -- Metadata
  discovered_via TEXT,
  exploration_id UUID REFERENCES nextsource_explorations(id),
  error_message TEXT,

  -- Review
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  review_notes TEXT,

  -- Promotion (links to tradeline discovery_sources table)
  promoted_at TIMESTAMPTZ,
  promoted_to_tradelines TEXT[], -- Which tradelines this was promoted to
  -- After promotion, look up by domain in {tradeline}_discovery_sources

  -- Generated config (ready for NextBid - matches discovery_sources.config)
  generated_config JSONB,

  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  last_hunt_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_nextsource_cand_status ON nextsource_candidate_sources(status);
CREATE INDEX IF NOT EXISTS idx_nextsource_cand_domain ON nextsource_candidate_sources(domain);

-- =====================================================
-- HUNTED OPPORTUNITIES TABLE
-- Opportunities found during lead hunting (for review)
-- Schema aligned with discovered_opportunities for easy promotion
-- =====================================================
CREATE TABLE IF NOT EXISTS nextsource_hunted_opportunities (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  candidate_source_id UUID REFERENCES nextsource_candidate_sources(id),

  -- Fields matching discovered_opportunities schema
  solicitation_number TEXT,
  opportunity_title TEXT,
  title TEXT, -- alias for opportunity_title
  agency TEXT,
  description TEXT,
  due_date TEXT,
  published_date TEXT,
  source_url TEXT,
  detail_url TEXT, -- alias for source_url

  -- Classification codes (if found)
  naics_codes TEXT[],
  fed_psc_codes TEXT[],
  unspsc_codes TEXT[],

  -- Raw data from extraction
  raw_data JSONB,

  -- Relevance scoring
  tradeline_matches TEXT[],
  is_relevant BOOLEAN DEFAULT false,
  relevance_score FLOAT,

  scraped_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_nextsource_hunt_source ON nextsource_hunted_opportunities(candidate_source_id);
CREATE INDEX IF NOT EXISTS idx_nextsource_hunt_relevant ON nextsource_hunted_opportunities(is_relevant);

-- =====================================================
-- ACTIVITY LOG TABLE
-- Track all system activity for monitoring
-- =====================================================
CREATE TABLE IF NOT EXISTS nextsource_activity_log (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  activity_type TEXT NOT NULL, -- exploration, pattern_learning, hunting, promotion, error
  entity_type TEXT, -- seed, exploration, candidate_source
  entity_id UUID,
  domain TEXT,
  status TEXT,
  message TEXT,
  details JSONB,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_nextsource_activity_type ON nextsource_activity_log(activity_type);
CREATE INDEX IF NOT EXISTS idx_nextsource_activity_created ON nextsource_activity_log(created_at DESC);

-- =====================================================
-- WEB SEARCH RESULTS TABLE
-- Cache web search results to avoid re-searching
-- =====================================================
CREATE TABLE IF NOT EXISTS nextsource_web_search_results (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  query TEXT NOT NULL,
  seed_entity_id UUID REFERENCES nextsource_seed_entities(id),
  results JSONB, -- Array of {url, title, snippet}
  result_count INTEGER,
  searched_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(query)
);

CREATE INDEX IF NOT EXISTS idx_nextsource_search_query ON nextsource_web_search_results(query);

-- =====================================================
-- KNOWN PLATFORMS TABLE
-- Signatures for detecting known platforms
-- =====================================================
CREATE TABLE IF NOT EXISTS nextsource_known_platforms (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  name TEXT NOT NULL UNIQUE, -- planetbids, opengov, bonfire, etc.
  display_name TEXT NOT NULL,

  -- Detection signatures
  url_patterns TEXT[], -- URL patterns that indicate this platform
  html_signatures TEXT[], -- HTML/text patterns
  dom_signatures JSONB, -- DOM structure patterns

  -- Template config (base config for discovery_sources)
  default_config JSONB,

  -- Stats
  instances_found INTEGER DEFAULT 0,

  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Insert known platforms
INSERT INTO nextsource_known_platforms (name, display_name, url_patterns, html_signatures) VALUES
  ('planetbids', 'PlanetBids',
   ARRAY['planetbids.com', 'pbsystem.planetbids.com'],
   ARRAY['PlanetBids', 'Ember', 'pbsystem']),

  ('opengov', 'OpenGov/ProcureNow',
   ARRAY['procurenow.com', 'opengov.com', 'vendor.opengov'],
   ARRAY['OpenGov', 'ProcureNow']),

  ('bonfire', 'Bonfire',
   ARRAY['gobonfire.com', 'bonfirehub.com'],
   ARRAY['Bonfire', 'bonfirehub']),

  ('bidnet', 'BidNet',
   ARRAY['bidnetdirect.com', 'bidnet.com'],
   ARRAY['BidNet', 'bidnetdirect']),

  ('civicplus', 'CivicPlus',
   ARRAY['civicplus.com'],
   ARRAY['CivicPlus', 'MuniCode']),

  ('ionwave', 'IonWave',
   ARRAY['ionwave.net', 'negometrix'],
   ARRAY['IonWave', 'Negometrix']),

  ('periscope', 'Periscope/NIGP',
   ARRAY['periscopeholdings.com', 'bidsync.com'],
   ARRAY['Periscope', 'BidSync']),

  ('publicpurchase', 'PublicPurchase',
   ARRAY['publicpurchase.com'],
   ARRAY['PublicPurchase', 'The Public Group'])
ON CONFLICT (name) DO NOTHING;

-- =====================================================
-- VIEWS FOR ADMIN UI
-- =====================================================

-- Pending review queue
CREATE OR REPLACE VIEW nextsource_review_queue AS
SELECT
  cs.id,
  cs.domain,
  cs.display_name,
  cs.platform_guess,
  cs.status,
  cs.hunt_metrics,
  cs.promotion_decision,
  cs.matched_tradelines,
  cs.auth_required,
  cs.auth_type,
  cs.created_at,
  cs.last_hunt_at,
  (SELECT COUNT(*) FROM nextsource_hunted_opportunities ho WHERE ho.candidate_source_id = cs.id AND ho.is_relevant = true) as relevant_opps_count,
  (SELECT COUNT(*) FROM nextsource_hunted_opportunities ho WHERE ho.candidate_source_id = cs.id) as total_opps_count
FROM nextsource_candidate_sources cs
WHERE cs.status = 'ready_for_review'
ORDER BY cs.created_at DESC;

-- Dashboard stats
CREATE OR REPLACE VIEW nextsource_dashboard_stats AS
SELECT
  (SELECT COUNT(*) FROM nextsource_seed_entities WHERE status = 'pending') as seeds_pending,
  (SELECT COUNT(*) FROM nextsource_seed_entities WHERE status = 'found') as seeds_found,
  (SELECT COUNT(*) FROM nextsource_explorations WHERE status = 'ready_for_pattern_learning') as explorations_ready,
  (SELECT COUNT(*) FROM nextsource_candidate_sources WHERE status = 'patterns_learned') as candidates_learning,
  (SELECT COUNT(*) FROM nextsource_candidate_sources WHERE status = 'ready_for_review') as candidates_review,
  (SELECT COUNT(*) FROM nextsource_candidate_sources WHERE status = 'approved') as candidates_approved,
  (SELECT COUNT(*) FROM nextsource_candidate_sources WHERE status = 'promoted') as sources_promoted,
  (SELECT COUNT(*) FROM nextsource_hunted_opportunities WHERE is_relevant = true) as relevant_opps_found;

-- =====================================================
-- PROMOTION FUNCTION
-- Promotes a candidate source to a tradeline's discovery_sources table
-- =====================================================
CREATE OR REPLACE FUNCTION nextsource_promote_to_tradeline(
  p_candidate_id UUID,
  p_tradeline TEXT
) RETURNS UUID AS $$
DECLARE
  v_candidate RECORD;
  v_new_source_id UUID;
  v_table_name TEXT;
BEGIN
  -- Get candidate details
  SELECT * INTO v_candidate
  FROM nextsource_candidate_sources
  WHERE id = p_candidate_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Candidate source not found: %', p_candidate_id;
  END IF;

  -- Build table name
  v_table_name := p_tradeline || '_discovery_sources';

  -- Insert into tradeline discovery_sources
  -- Note: This uses dynamic SQL since table name varies by tradeline
  EXECUTE format(
    'INSERT INTO %I (source_name, display_name, base_url, is_active, config, created_at)
     VALUES ($1, $2, $3, true, $4, NOW())
     RETURNING id',
    v_table_name
  ) INTO v_new_source_id
  USING v_candidate.name, v_candidate.display_name, v_candidate.base_url, v_candidate.generated_config;

  -- Update candidate status
  UPDATE nextsource_candidate_sources
  SET status = 'promoted',
      promoted_at = NOW(),
      promoted_to_tradelines = array_append(COALESCE(promoted_to_tradelines, '{}'), p_tradeline)
  WHERE id = p_candidate_id;

  RETURN v_new_source_id;
END;
$$ LANGUAGE plpgsql;

-- Comments
COMMENT ON TABLE nextsource_seed_entities IS 'Entities (cities, counties, agencies) to search for procurement portals';
COMMENT ON TABLE nextsource_explorations IS 'Records of portal exploration and analysis attempts';
COMMENT ON TABLE nextsource_candidate_sources IS 'Sources with learned patterns awaiting approval and promotion to tradeline discovery_sources';
COMMENT ON TABLE nextsource_hunted_opportunities IS 'Sample opportunities found during lead hunting';
COMMENT ON TABLE nextsource_activity_log IS 'System activity log for monitoring and debugging';
COMMENT ON FUNCTION nextsource_promote_to_tradeline IS 'Promotes an approved candidate source to a specific tradeline discovery_sources table';
