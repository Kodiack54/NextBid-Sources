# NextBid Sources - Codebase Reference

---

## Database Tables

### NextBid Sources Tables (nextsource_ prefix)

| Table | Description |
|-------|-------------|
| `nextsource_candidate_sources` | Main sources table - URLs being learned/processed |
| `nextsource_review_queue` | Task queue for URLs to process |
| `nextsource_explorations` | Exploration attempt records |
| `nextsource_activity_log` | System activity log |
| `nextsource_seed_entities` | Cities, counties, agencies to search |
| `nextsource_known_platforms` | Recognized procurement platforms |
| `nextsource_hunted_opportunities` | Sample opps found during hunting |
| `nextsource_web_search_results` | Web search results cache |
| `nextsource_dashboard_stats` | Dashboard statistics |

### Tradeline-Prefixed Tables (security_, lowvoltage_, etc.)

| Table | Description |
|-------|-------------|
| `{tradeline}_discovered_opportunities` | Discovered bid opportunities |
| `{tradeline}_discovery_sources` | Sources for discovery pipeline |
| `{tradeline}_pipeline_activity` | Pipeline activity tracking |
| `{tradeline}_companies` | Company records |
| `{tradeline}_documents` | Document storage |
| `{tradeline}_credentials` | Stored credentials |
| `{tradeline}_api_keys` | API keys |

### Shared Catalog Tables (no prefix)

| Table | Description |
|-------|-------------|
| `trades` | Trade/skill categories |
| `products` | Product catalog |
| `company_trades` | Company-trade relationships |
| `labor_rates` | Labor rate data |
| `material_pricing` | Material pricing data |
| `competitor_contracts` | Competitor contract info |

---

## Folder Structure

```
nextbid-sources/
├── admin/                          # Admin Dashboard (:3098)
│   ├── server.js                   # Express server, all routes
│   ├── public/
│   │   ├── css/
│   │   │   └── styles.css          # Global styles
│   │   └── js/
│   │       ├── dashboard.js        # Dashboard page JS
│   │       ├── queue.js            # Queue page JS
│   │       └── websocket.js        # WebSocket client
│   └── views/
│       ├── dashboard.ejs           # Main dashboard view
│       ├── deploy.ejs              # Deploy page
│       ├── error.ejs               # Error page
│       ├── materials.ejs           # Materials page
│       ├── queue.ejs               # Queue management
│       ├── sources.ejs             # Sources list
│       ├── testing.ejs             # Testing page
│       └── partials/
│           ├── header.ejs          # Page header
│           ├── header-styles.ejs   # Header styles
│           ├── source-details-modal.ejs  # Source detail modal
│           └── supervisor-panel.ejs      # Supervisor slide-out panel
│
├── api/                            # External API endpoints
│   ├── catalog-upload.js           # Catalog upload API
│   ├── discovery-credentials.js    # Credentials API
│   └── opportunities.js            # Opportunities API
│
├── config/                         # Configuration files
│   └── platforms.json              # Known platform configs
│
├── data/                           # Seed data
│   ├── ca-sources.json             # California sources (210)
│   └── federal-sources.json        # Federal sources (56)
│
├── discovery/                      # Discovery/Learning Engine
│   ├── authChecker.js              # Detect auth requirements
│   ├── codeSearcher.js             # Search code patterns
│   ├── explorer.js                 # Deep page analysis
│   ├── extractor.js                # Extract opportunity data
│   ├── leadHunter.js               # Hunt for leads
│   ├── patternLearner.js           # Learn DOM patterns
│   ├── seedLoader.js               # Load seed data
│   ├── sourceGenerator.js          # Generate NextBid configs
│   └── webSearcher.js              # Web search helper
│
├── scripts/                        # Utility scripts
│   ├── add-related-urls-column.js  # Migration script
│   ├── check-queue.js              # Check queue status
│   ├── check-sources.js            # Check sources status
│   ├── deploy-source.js            # Deploy a source
│   ├── import-sources.js           # Import sources
│   ├── run-migration.js            # Run migrations
│   ├── seed-ca-sources.js          # Seed CA sources
│   ├── test-deploy.js              # Test deployment
│   └── test-insert.js              # Test database insert
│
├── shared/                         # Shared utilities
│   ├── activityLog.js              # Activity logging
│   ├── aiClient.js                 # Anthropic AI client
│   ├── browser.js                  # Puppeteer browser manager
│   ├── canonicalId.js              # ID generation
│   ├── db.js                       # Database helper
│   ├── logger.js                   # Logging utility
│   ├── nbs-db.js                   # NextBid Sources DB helper
│   ├── supabase.js                 # Supabase client
│   ├── tradelineFilter.js          # NAICS/PSC filtering
│   ├── nextbidFilters.js           # NextBid filters
│   ├── sourceRegistry.js           # Source registry
│   ├── source-configs.js           # Source configurations
│   ├── summarizer.js               # Text summarizer
│   ├── atAGlanceExtractor.js       # Quick data extractor
│   ├── naics-codes.js              # NAICS code data
│   ├── psc-codes.js                # PSC code data
│   ├── unspsc-codes.js             # UNSPSC code data
│   ├── tradeline-config.js         # Tradeline configuration
│   ├── tradelines.json             # Tradeline definitions
│   └── keyword-to-unspsc-mapping.json  # Keyword mapping
│   └── alerts/                     # Alerts subsystem
│       ├── alertService.js         # Alert service
│       ├── routes.js               # Alert routes
│       └── views/
│           ├── alerts.ejs
│           └── partials/
│
├── stages/                         # Pipeline Stages
│   ├── navigation.js               # Stage 2: Find listing page
│   └── validation.js               # Stage 1: Site validation
│
├── worker/                         # Worker Process
│   ├── index.js                    # Worker entry point
│   ├── supervisor.js               # Role management
│   └── websocket.js                # WebSocket to admin
│
├── .claude/                        # Claude Code settings
│   └── settings.local.json
│
├── CODEBASE.md                     # This file
├── Jurnal-log.md                   # Development journal
├── README.md                       # Project documentation
├── TODO.md                         # Task tracking
├── TODO-ACTIVITY-LOGGING.md        # Activity logging TODO
├── package.json                    # NPM dependencies
└── package-lock.json               # NPM lock file
```

---

## Root-Level Utility Scripts (not committed)

| Script | Description |
|--------|-------------|
| `check-status.js` | Check source status |
| `clear-worker-assignments.js` | Clear worker assignments |
| `deploy-portals.js` | Deploy portal sources |
| `fix-live-sources.js` | Fix live sources |
| `reset-pending-nav.js` | Reset pending navigation |

---

## Key Files

### Entry Points

| File | Port | Description |
|------|------|-------------|
| `admin/server.js` | 3098 | Admin dashboard server |
| `worker/index.js` | 10098, 20098, 30098 | Worker processes |

### Database Connections

| File | Description |
|------|-------------|
| `shared/supabase.js` | Tradeline-prefixed tables (security_, etc.) |
| `shared/nbs-db.js` | NextBid Sources tables (nextsource_) |

### Browser Automation

| File | Description |
|------|-------------|
| `shared/browser.js` | Puppeteer browser manager with stealth |
| `stages/validation.js` | Site validation, Cloudflare bypass |
| `stages/navigation.js` | Navigation to listing pages |

---

## NPM Scripts

```bash
npm start          # Start admin server
npm run admin      # Start admin server
npm run worker     # Start worker (--port --id)
```

---

*Last updated: Dec 8, 2025*
