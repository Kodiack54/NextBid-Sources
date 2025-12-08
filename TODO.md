# NextBid Sources - TODO

> **Start of session?** Read this file first, then check README.md for full architecture.

--- WHEN UPDATING THE TODO, IT IS EDIT OR ADD NEVER DELETE

## Quick Status

| Component | Status |
|-----------|--------|
| Discovery Engine | ⚠️ BROKEN - database table missing, function mismatch |
| Worker Process | ⚠️ PARTIAL - runs but fails at Phase 1 |
| Navigator Module | ❌ BROKEN - "Request Interception not enabled" errors |
| Site Validator | ⚠️ UNTESTED - code exists but not being called correctly |
| Budget Tracker | ⚠️ TOO EXPENSIVE - limits need to be near-zero AI calls |
| Extractor Module | ❓ UNTESTED - never reached due to earlier failures |
| Source Generator | ❓ UNTESTED - never reached due to earlier failures |
| Tradeline Filter | ✅ BUILT - shared/tradelineFilter.js (NAICS/PSC/keyword matching) |
| Admin Dashboard | ✅ BUILT - admin/server.js with dashboard, queue pages |
| WebSocket Comms | ✅ BUILT - Real-time worker status to admin |
| Supervisor Module | ✅ BUILT - worker/supervisor.js for role management |
| Worker Role Assignment | ✅ BUILT - Manual role control via dropdown |
| Database | ⚠️ BROKEN - missing table `security_nbs_explorations` |
| Worker ID Tracking | ✅ BUILT - Track which worker processes each source |
| Granular Failure Statuses | ✅ BUILT - auth_required, captcha_blocked, etc. |
| Rework Button | ✅ BUILT - Send failed sources back to queue |
| Auto-refresh Timer | ✅ BUILT - 30-second countdown on queue page |
| Set Portal Feature | ✅ BUILT - Manual portal/platform assignment for failed sources |
| Merge Feature | ✅ BUILT - Merge duplicate sources together |
| Cloudflare Bypass | ✅ BUILT - New tab trick for Turnstile challenges |

## CRITICAL BUGS TO FIX

1. **Database table missing**: Explorer tries to use `security_nbs_explorations` which doesn't exist
2. **Navigator broken**: "Request Interception is not enabled!" - 100+ errors per run
3. **Pattern learner function mismatch**: Code calls `learnPagePatterns` but function is `learnPatterns`
4. **Phase numbering mismatch**: Logs say "Phase 1: Exploration" but should be "Phase 1: Validation"
5. **Budget too high**: 5 AI calls/task = expensive. Need 1-2 max, prefer 0

---

## Implementation Phases

### PHASE 1: Infrastructure Setup ⚠️ MOSTLY DONE (DB issues)
**Goal:** Get the foundation running

- [x] Run database migrations in Supabase (worker_id column added)
- [x] Create .env file with credentials (Anthropic API key updated)
- [x] npm install
- [x] Delete cloned admin folder contents
- [x] Create new admin folder structure:
  ```
  admin/
  ├── server.js
  ├── views/dashboard.ejs, queue.ejs, materials.ejs, sources.ejs
  ├── public/css/styles.css
  └── public/js/websocket.js, dashboard.js
  ```

### PHASE 2: Worker Process ⚠️ BROKEN
**Goal:** One worker that can learn a site

**Worker files (`worker/`):**
- [x] `worker/index.js` - Worker entry point with HTTP API
- [x] `worker/supervisor.js` - Role assignments, queue management
- [x] `worker/websocket.js` - Communicates with admin

**Stage files (`stages/`):**
- [x] `stages/validation.js` - Phase 1: Site validation & classification
- [x] `stages/navigation.js` - Phase 2: Find the listing page

**Worker Pipeline (6 Phases):**
```
Phase 1: VALIDATING  - Quick site classification (reachable? login wall? aggregator?)
Phase 2: EXPLORING   - Deep page analysis
Phase 3: NAVIGATING  - Find the listing page
Phase 4: LEARNING    - Learn page patterns/selectors
Phase 5: EXTRACTING  - Extract sample opportunities
Phase 6: GENERATING  - Generate source config file
```

**Worker capabilities:**
- [x] Pull task from queue
- [x] Claim source with worker_id
- [x] Run Phase 1: Site Validation (quick classification)
- [x] Run Phase 2: Explorer (deep analysis)
- [x] Run Phase 3: Navigator (find the listing page)
- [x] Run Phase 4: Pattern Learner
- [x] Run Phase 5: Extractor (harvest opportunity data)
- [x] Run Phase 6: Source Generator (create NextBid config)
- [x] Budget tracking (max clicks, pages, AI calls, timeout)
- [x] Report status via WebSocket
- [x] Handle "pause" command
- [x] Handle "stuck" state with granular failure reasons
- [ ] Take screenshots at each step (future)

### PHASE 3: Navigation Learning ❌ BROKEN
**Goal:** Workers can navigate from homepage to listing page

**Files created:**
- [x] `discovery/navigator.js` - Learn site navigation with safety rules

**Capabilities:**
- [x] Scan page for keywords: "Bids", "RFPs", "Solicitations", "Procurement", "Vendors", "Business"
- [x] Find clickable elements (links, buttons, menus)
- [x] Click through navigation (up to 5 levels deep)
- [x] Detect when we've found a listing page
- [x] Record the navigation path
- [x] Save final listing URL as starting point
- [x] Detect auth requirements (authChecker.js)
- [x] Handle stuck states with specific reasons
- [x] Safety rules - avoid dangerous links (logout, admin, PDF, external)
- [x] Login bypass detection ("continue as guest", "view public bids", etc.)
- [x] Budget integration - respect click/page limits

### PHASE 3.5: Site Validation ⚠️ UNTESTED (code exists but not called)
**Goal:** Quick classification of sites BEFORE full discovery

**Files created:**
- [x] `discovery/siteValidator.js` - Phase 1 site validation

**Site Classifications:**
- `unreachable` - Site doesn't respond, DNS error, timeout
- `broken_redirect` - Redirect loop or redirect to error page
- `login_wall` - Requires authentication immediately
- `agency_homepage` - General agency site, not procurement-specific
- `procurement_page` - Has procurement content (bids, RFPs, etc.)
- `aggregator` - Multi-agency platform (PlanetBids, BidSync, etc.)
- `listing_page` - Direct bid listing page
- `search_page` - Search interface for bids
- `info_page` - Information/contact page, no actual bids
- `unknown` - Couldn't classify

**Capabilities:**
- [x] Check reachability (HTTP with timeout, track redirects)
- [x] Detect known platforms (PlanetBids, BidSync, OpenGov, Bonfire, etc.)
- [x] Heuristic login detection (password fields, login buttons)
- [x] Procurement keyword matching
- [x] AI classification for uncertain cases
- [x] Early exit for unreachable/login_wall sites (save resources)

### PHASE 3.6: Extraction & Source Generation ❓ UNTESTED
**Goal:** Extract opportunities and generate NextBid-compatible configs

**Files created:**
- [x] `discovery/extractor.js` - Extract opportunity data from listing pages
- [x] `discovery/sourceGenerator.js` - Generate NextBid source configs
- [x] `shared/tradelineFilter.js` - NAICS/PSC/keyword relevance scoring

**Extractor Capabilities:**
- [x] Extract list items using learned patterns
- [x] Normalize opportunity data (title, solicitation_number, due_date, agency, etc.)
- [x] Parse dates in various formats
- [x] Normalize relative URLs to absolute
- [x] Calculate extraction quality score
- [x] Optional detail page enrichment (cost controlled)
- [x] Tradeline filtering (security, low voltage, electrical)

**Source Generator Capabilities:**
- [x] Generate source ID from domain
- [x] Infer jurisdiction (federal, state, county, city, school_district)
- [x] Build complete NextBid-compatible config
- [x] Save to `generated-sources/` directory
- [x] Save to database (`generated_sources` table)
- [x] Calculate confidence score
- [x] Generate review notes

### PHASE 4: Admin Dashboard - Basic ✅ COMPLETE
**Goal:** See workers and KPIs

**Files to create:**
- [x] `admin/server.js` - Express server on :3098
- [ ] `admin/routes/dashboard.js` - Main view
- [ ] `admin/routes/workers.js` - Worker management
- [ ] `admin/routes/api.js` - API endpoints
- [x] `admin/views/dashboard.ejs` - War room view
- [ ] `admin/views/partials/header.ejs`
- [ ] `admin/views/partials/worker-card.ejs`
- [x] `admin/public/css/styles.css`
- [x] `admin/public/js/websocket.js` - Real-time updates
- [ ] `admin/services/kpiService.js` - Calculate KPIs
- [ ] `admin/services/workerService.js` - Worker communication

**Dashboard shows:**
- [x] Master KPIs (total, in progress, completed, stuck)
- [ ] Worker cards (status, current URL, phase, time)
- [x] Queue count
- [x] Stuck sources count
- [ ] Ready for testing count

### PHASE 5: Worker Detail View
**Goal:** Watch a single worker in real-time

**Files to create:**
- [ ] `admin/views/worker-detail.ejs`
- [ ] `admin/routes/workers.js` (add detail route)

**View shows:**
- [ ] Live screenshot (updates as worker navigates)
- [ ] Activity log (what it's doing)
- [ ] Screenshot gallery (all captures)
- [ ] Pause/Resume buttons
- [ ] Skip button

### PHASE 6: Human Intervention ("Hey You")
**Goal:** Chat with a stuck worker

**Files to create:**
- [ ] `admin/views/chat.ejs`
- [ ] `admin/routes/intervention.js`
- [ ] `worker/chatHandler.js` - Receive and process hints

**Capabilities:**
- [ ] "Hey You" button pauses worker at next safe point
- [ ] Chat window opens
- [ ] Human can send text messages
- [ ] Human can upload screenshots/docs
- [ ] Worker processes hint and continues
- [ ] Conversation saved to database

### PHASE 7: Task Queue Management ✅ MOSTLY COMPLETE
**Goal:** Feed URLs to workers

**Files to create:**
- [x] `admin/views/queue.ejs`
- [ ] `admin/routes/queue.js`
- [ ] `admin/services/queueService.js`

**Capabilities:**
- [x] View queue (pending, assigned, completed)
- [x] Status tabs (All, Queued, In Progress, Complete, Failed)
- [x] Worker ID tracking per source
- [x] Granular failure statuses (auth_required, captcha_blocked, no_listing_found, etc.)
- [x] 30-second auto-refresh timer
- [x] Rework button to re-queue failed sources
- [ ] Add single URL
- [ ] Bulk import from JSON
- [ ] Priority adjustment
- [x] Retry failed tasks (rework endpoint)
- [ ] Receive secondary URLs from API

### PHASE 8: Source Export
**Goal:** Export learned sources to nextbid-dev

**Files to create:**
- [ ] `admin/views/ready-sources.ejs`
- [ ] `admin/routes/export.js`
- [ ] `admin/services/exportService.js`

**Export creates:**
```
nextbid-dev/sources/[source-name]/
├── config.json
├── discovery.js
└── README.md
```

### PHASE 9: Multi-Worker Orchestration
**Goal:** Run 3+ workers simultaneously

**Files to create:**
- [ ] `index.js` - Process manager (update existing)
- [ ] `pm2.config.js` - PM2 configuration

**Capabilities:**
- [ ] Start admin + N workers
- [ ] Workers share queue (first-come-first-served)
- [ ] Workers don't grab same URL
- [ ] Graceful shutdown

### PHASE 10: Integration API
**Goal:** NextBid can send secondary URLs

**Files to create:**
- [ ] `api/secondary-url.js`
- [ ] `api/ready-sources.js`

**Endpoints:**
- [ ] `POST /api/v1/secondary-url` - Receive from Public Purchase
- [ ] `GET /api/v1/ready-sources` - List exportable sources
- [ ] `POST /api/v1/export/:id` - Trigger export

---

## File Structure (Target)

```
nextbid-sources/
├── index.js                    # Process manager
├── package.json
├── .env
├── README.md
├── TODO.md
├── pm2.config.js
│
├── admin/                      # DASHBOARD (:3098)
│   ├── server.js
│   ├── routes/
│   │   ├── dashboard.js
│   │   ├── workers.js
│   │   ├── queue.js
│   │   ├── intervention.js
│   │   ├── export.js
│   │   └── api.js
│   ├── views/
│   │   ├── dashboard.ejs
│   │   ├── worker-detail.ejs
│   │   ├── queue.ejs
│   │   ├── chat.ejs
│   │   ├── ready-sources.ejs
│   │   └── partials/
│   ├── public/
│   │   ├── css/styles.css
│   │   └── js/websocket.js
│   └── services/
│       ├── kpiService.js
│       ├── workerService.js
│       ├── queueService.js
│       └── exportService.js
│
├── worker/                     # WORKER PROCESS
│   ├── index.js                # [DONE] - Worker entry point
│   ├── stateMachine.js         # [DONE] - 6-phase state management
│   ├── taskRunner.js           # [DONE] - Execute pipeline phases
│   ├── budgetTracker.js        # [DONE] - Enforce click/page/AI limits
│   ├── websocket.js            # [DONE] - Admin communication
│   ├── supervisor.js           # [DONE] - Role assignments, queue management
│   └── chatHandler.js          # [TODO] - Human intervention chat
│
├── discovery/                  # LEARNING ENGINE
│   ├── explorer.js             # [DONE] - Deep page analysis
│   ├── navigator.js            # [DONE] - Find listing page with safety rules
│   ├── siteValidator.js        # [DONE] - Phase 1 quick classification
│   ├── patternLearner.js       # [DONE] - Learn DOM patterns
│   ├── extractor.js            # [DONE] - Extract opportunity data
│   ├── sourceGenerator.js      # [DONE] - Generate NextBid configs
│   ├── authChecker.js          # [DONE] - Detect auth requirements
│   ├── codeSearcher.js         # [DONE]
│   ├── leadHunter.js           # [DONE]
│   ├── seedLoader.js           # [DONE]
│   └── webSearcher.js          # [DONE]
│
├── extractors/                 # DATA-TYPE SPECIFIC
│   ├── base.js
│   ├── opportunities.js
│   ├── competitors.js
│   ├── labor.js
│   └── materials.js
│
├── api/                        # EXTERNAL API
│   ├── secondary-url.js
│   └── ready-sources.js
│
├── configs/                    # LEARNED CONFIGS
├── data/                       # SEED LISTS
├── shared/                     # UTILITIES
├── migrations/
├── snapshots/
└── logs/
```

---

## Current Session Checklist

When starting work, check off what you're doing:

- [ ] Read TODO.md (this file)
- [ ] Read README.md for context
- [ ] Check current phase
- [ ] Work on next unchecked item
- [ ] Update session log when done

---

## Session Log

### Dec 5, 2025 - Initial Build
- Created nextbid-sources project
- Built discovery modules (explorer, patternLearner, leadHunter, authChecker, codeSearcher)
- Created seed files (CA 210 + Federal 56)
- Deployed to dev droplet (161.35.229.220:3098)
- Admin folder cloned from dev server (wrong - needs rebuild)

### Dec 5, 2025 - Session 2 - Architecture Design
- Clarified full scope: Universal web learning engine
- Discussed data types: Opportunities, Competitors, Labor, Materials
- Designed worker architecture (separate processes, ports 10098/20098/30098)
- Designed admin dashboard (War Room view)
- Designed human intervention flow ("Hey You" chat)
- Strategy: Generalize now, specialize later (spin-offs come after)
- Created comprehensive README.md
- Created phased TODO.md with implementation plan

### Dec 5, 2025 - Session 3 - Worker Testing & Queue Improvements
- Fixed Anthropic API key (created new key for sources)
- Tested worker processing sources from queue
- Added worker_id column to track which worker processes each source
- Added 30-second auto-refresh timer on queue page
- Added granular failure statuses (auth_required, captcha_blocked, no_listing_found, pattern_unclear, extraction_failed, timeout, unreachable, error)
- Added Rework button to send failed sources back to queue
- Added `/sources/:id/rework` endpoint
- Known issue: Some seed data has bad domain format (path in domain field)
- Known issue: SAM.gov navigation couldn't find bids page (no_listing_found)

### Dec 6, 2025 - Session 4 - 6-Phase Pipeline & Site Validation
- Restructured worker pipeline from 5 phases to 6 phases (1-6, not 0-5):
  1. VALIDATING - Quick site classification
  2. EXPLORING - Deep page analysis
  3. NAVIGATING - Find listing page
  4. LEARNING - Learn patterns
  5. EXTRACTING - Extract opportunities
  6. GENERATING - Generate source config
- Created `discovery/siteValidator.js` - Phase 1 quick site classification
- Created `worker/budgetTracker.js` - Enforce limits on clicks, pages, AI calls
- Created `discovery/extractor.js` - Extract opportunity data from listing pages
- Created `discovery/sourceGenerator.js` - Generate NextBid-compatible configs
- Created `shared/tradelineFilter.js` - NAICS/PSC/keyword relevance scoring
- Added `classifySite()` function to `shared/aiClient.js`
- Updated `worker/stateMachine.js` with new 6-phase state machine
- Updated `worker/taskRunner.js` to run all 6 phases
- Added safety rules to navigator (avoid logout, admin, PDF links)
- Added login bypass detection ("continue as guest", etc.)
- Sites classified as unreachable/login_wall now exit early (save resources)

### Dec 7, 2025 - Session 5 - Supervisor Module & Worker Control
- Created `worker/supervisor.js` - dedicated module for supervisor logic
  - Worker role assignments (validation, navigation, learning, extraction, manual)
  - Queue management (move sources from 'new' to 'queued')
  - Source counts by status
  - Batch operations tracking
- Removed "Auto" mode from worker dropdown - workers ONLY work when explicitly assigned a role
- Fixed worker role assignment dropdown not saving (server was rejecting empty values)
- Fixed workers starting without assignments (resume command bypassed role check)
- Fixed header worker counter showing 1 instead of 3 (was using activeWorkerIds instead of workers.size)
- Added role sync when workers connect (sends saved assignment from supervisorState)
- Workers now start PAUSED and wait for explicit role assignment before working
- Valid work roles: validation, navigation, learning, extraction
- "Manual" role = reserved for human testing (worker stays paused)
- Updated server.js to use supervisor module for /api/supervisor/queue-new and /api/supervisor/source-counts

**Key files modified:**
- `worker/supervisor.js` - NEW - supervisor logic module
- `worker/index.js` - resume only works with valid role, supervisor_assignment handler improved
- `admin/server.js` - uses supervisor module, sends role on worker connect
- `admin/views/queue.ejs` - removed Auto option from dropdown

### Next Session
- Test 200+ CA sites through validation pipeline
- Review classification results
- Fix any edge cases in site validation
- Improve worker navigation intelligence
- Fix bad seed data domains
- Test Cloudflare new tab bypass on more OpenGov sites

### Dec 7, 2025 - Session 6 - Supervisor Panel & Code Cleanup
- Created supervisor panel slide-out UI with worker controls
- Added Pause, Resume, Watch, Logs, Reboot/Start buttons per worker
- Added Queue Management section (New→Validation, Validated→Navigation, etc.)
- Added worker role dropdown (validation, navigation, learning, extraction, manual)
- Added full logs modal with persistent log history per worker
- Added Autopilot toggle
- Changed Reboot button to show "Start" when worker offline, "Reboot" when online
- Removed old orchestrator code that bypassed supervisor:
  - Deleted `index.js` (old orchestrator)
  - Deleted `scripts/validateQueued.js`
  - Deleted `test-nav.js`, `test-amtrak.js`, `test-activity.js`
  - Updated `package.json` - `npm start` now runs admin server
- Fixed worker status mapping: `queued_navigation` → navigation stage
- Fixed worker releasing sources when no stage found (was leaving them claimed)
- Workers now ONLY process sources through supervisor control

**Key files modified:**
- `admin/views/partials/supervisor-panel.ejs` - NEW - full supervisor UI
- `admin/views/sources.ejs` - added supervisor button
- `admin/views/queue.ejs` - added supervisor button
- `worker/index.js` - fixed status mapping, added source release on error
- `package.json` - cleaned up scripts

**Known Issues:**
- [ ] Supervisor panel drag functionality not working (cursor shows move but panel doesn't drag)

### Dec 8, 2025 - Session 7 - Cloudflare Bypass, Set Portal, Merge Fixes
- **Cloudflare New Tab Bypass:**
  - Changed from `page.reload()` to actual new tab approach
  - When Cloudflare Turnstile detected ("Just a moment..."), opens new tab in same browser context
  - Cookies from Cloudflare challenge carry over to new tab, bypassing the challenge
  - Reduced wait times (2-4 sec instead of 5-8 sec, timeout 15s instead of 30s)
  - Returns `newPage` in result for caller to swap page reference

- **Set Portal Feature:**
  - Added "Set Portal" button for failed/needs_review sources (purple button)
  - Created modal with platform dropdown (PlanetBids, OpenGov, BidSync, etc.) and listing URL input
  - New endpoint `/sources/:id/set-portal` - sets platform_guess, listing_url, moves to in_testing
  - Stores `manually_set: true` flag in review_notes for tracking

- **Button Label Fix:**
  - Changed "Save & Retry" to just "Save" for failed sources
  - "Retry" remains as separate button next to Save

- **Merge Feature Fixes:**
  - Fixed search query - changed `.not('status', 'in', ...)` to two `.neq()` calls (Supabase syntax)
  - Added `exclude` parameter to filter out current source from search results
  - Fixed "merged_into column not found" - uses `error_message` field instead (matches existing pattern)
  - Merge stores "Merged into: {target name}" in error_message

**Key files modified:**
- `stages/validation.js` - Cloudflare new tab bypass logic
- `admin/views/partials/source-details-modal.ejs` - Set Portal button/modal, Save button fix
- `admin/server.js` - `/sources/:id/set-portal` endpoint, merge search fix, merge endpoint fix
- `admin/views/sources.ejs` - Search exclude parameter

---

## Key Decisions Made

1. **Workers are separate processes** - Each on its own port (10098, 20098, 30098...)
2. **Generalist workers first** - All workers learn same skills, specialize later
3. **Human-like behavior** - Delays, stealth mode, no loops, no bans
4. **Navigation is key** - Must click through 3-4 pages to find listing page
5. **Success = production-ready** - Source must work in discovery pipeline with SAM, CalProcure, etc.
6. **Export to dev** - Learned sources go to `nextbid-dev/sources/` for testing
7. **Chat interface** - "Hey You" pauses worker, opens chat for guidance
8. **Real-time updates** - WebSocket for live screenshots and status
9. **Cost-conscious AI usage** - Track every API call, minimize vision/image analysis

---

## Cost Management

### The Problem
AI isn't free. Claude API costs can spiral if we're not careful:
- **Text input:** ~$3/million tokens (Sonnet)
- **Text output:** ~$15/million tokens (Sonnet)
- **Vision/Images:** Much more expensive - avoid unless necessary

### Cost Strategy

**1. Text-First Analysis**
- Parse HTML/text BEFORE sending to AI
- Extract visible text, links, forms locally
- Only send relevant chunks to AI (not entire pages)
- Use regex/DOM parsing for simple pattern detection

**2. Screenshot Rules**
- Screenshots for HUMAN viewing only (dashboard, debug)
- NEVER send screenshots to AI for analysis
- Use HTML text extraction instead
- Exception: Only if text extraction completely fails

**3. Tiered AI Usage**
```
Level 1: No AI (free)
  - DOM parsing for links/buttons
  - Regex for keyword matching
  - CSS selector building from patterns

Level 2: Cheap AI (text only)
  - Page structure analysis (send text, not images)
  - Navigation hint generation
  - Pattern confirmation

Level 3: Expensive AI (avoid)
  - Image/screenshot analysis
  - Only as last resort for stuck sources
```

**4. Caching**
- Cache AI responses for similar page structures
- If we've seen PlanetBids once, don't re-analyze
- Platform detection → use cached patterns

**5. Budget Limits**
- Set daily/weekly API spend caps
- Alert when approaching limits
- Pause workers if budget exhausted

### Cost Tracking

**Track per source:**
- API calls made
- Tokens used (input/output)
- Estimated cost
- Cost per successful source

**Track globally:**
- Daily spend
- Weekly spend
- Monthly spend
- Cost per source type (opportunities vs competitors)
- Budget remaining

### Dashboard KPIs (Cost)
```
Today's Spend:     $2.34 / $10.00 budget
This Week:         $12.50 / $50.00 budget
Avg Cost/Source:   $0.08
Most Expensive:    saccounty.gov ($0.45 - needed help)
Cheapest:          planetbids.com ($0.02 - cached pattern)
```

### Database Table
```sql
CREATE TABLE nbs_cost_tracking (
  id UUID PRIMARY KEY,
  source_id UUID,
  worker_id VARCHAR(50),
  api_call_type VARCHAR(50),    -- 'text_analysis', 'navigation_hint', 'pattern_confirm'
  model VARCHAR(50),            -- 'claude-sonnet', 'claude-haiku'
  tokens_input INTEGER,
  tokens_output INTEGER,
  estimated_cost DECIMAL(10,6),
  created_at TIMESTAMP
);

CREATE TABLE nbs_budget (
  id INTEGER PRIMARY KEY,
  daily_limit DECIMAL(10,2),
  weekly_limit DECIMAL(10,2),
  monthly_limit DECIMAL(10,2),
  current_daily DECIMAL(10,2),
  current_weekly DECIMAL(10,2),
  current_monthly DECIMAL(10,2),
  last_reset_daily TIMESTAMP,
  last_reset_weekly TIMESTAMP,
  last_reset_monthly TIMESTAMP
);
```

### Implementation Notes
- [ ] Add `shared/costTracker.js` - wrap all AI calls
- [ ] Add cost column to worker status
- [ ] Add budget widget to dashboard
- [ ] Add alerts when 80% of budget used
- [ ] Add auto-pause at 100% budget

---

## Log Management

### The Problem
Dev server ate 98GB yesterday - something got stuck in a loop writing logs for hours.

### Log Strategy

**1. Size Limits**
- Max 50MB per log file
- Auto-rotate when limit hit
- Keep only 7 days of logs
- Max total log storage: 1GB

**2. Loop Detection**
- If same message logged >100 times in 60 seconds → STOP
- Alert admin immediately
- Auto-pause the worker

**3. Log Levels**
```
ERROR   - Always log (problems)
WARN    - Always log (potential issues)
INFO    - Log once per major action
DEBUG   - Only in development, disabled in production
TRACE   - Never in production
```

**4. What NOT to Log**
- Full HTML pages (too big)
- Every navigation step (summarize instead)
- Repeated status checks
- Heartbeats (only log failures)

**5. Storage Monitoring**
- Check log folder size every hour
- Alert at 500MB
- Auto-cleanup at 800MB (delete oldest)
- STOP EVERYTHING at 1GB

### Log Configuration
```javascript
// shared/logger.js settings
{
  maxFileSize: '50MB',
  maxFiles: 7,           // days
  maxTotalSize: '1GB',
  loopThreshold: 100,    // same message
  loopWindow: 60,        // seconds
  levels: {
    production: 'info',
    development: 'debug'
  }
}
```

### Dashboard Alerts
```
⚠️ Log storage at 45% (450MB / 1GB)
🔴 Worker 2 loop detected - auto-paused
```

### Implementation Notes
- [ ] Add loop detection to logger.js
- [ ] Add storage monitoring service
- [ ] Add log alerts to dashboard
- [ ] Add auto-cleanup mechanism
- [ ] Add "clear logs" button in admin

---

## Port Reference

| Port | Service |
|------|---------|
| 3098 | Admin Dashboard |
| 10098 | Worker 1 |
| 20098 | Worker 2 |
| 30098 | Worker 3 |
| 40098 | Worker 4 (future) |

---

## Quick Commands

```bash
# Start admin only
npm run admin

# Start single worker
npm run worker -- --port 10098 --id worker-1

# Start everything
npm start

# Test single URL
npm run test-url -- https://fresno.gov
```

---

---

## Future Refactoring

### Admin Server Modularization (LOW PRIORITY - works but messy)

**Problem:** `admin/server.js` is 2000+ lines - too big, hard to maintain.

**Target Structure:**
```
admin/
├── server.js                 # App setup only (~100 lines)
├── routes/
│   ├── index.js              # Route aggregator
│   ├── dashboard.js          # GET /dashboard
│   ├── sources.js            # Sources CRUD, filtering, status tabs
│   ├── queue.js              # Queue management, worker assignments
│   ├── workers.js            # Worker control endpoints
│   ├── supervisor.js         # Supervisor API endpoints
│   └── api.js                # External API endpoints
├── views/
│   ├── dashboard.ejs
│   ├── sources.ejs
│   ├── queue.ejs
│   └── partials/
│       ├── header.ejs
│       ├── supervisor-panel.ejs
│       └── ...
├── middleware/
│   ├── auth.js               # Authentication (if needed later)
│   └── logging.js            # Request logging
├── services/
│   ├── sourceService.js      # Database operations for sources
│   ├── workerService.js      # Worker communication/management
│   ├── queueService.js       # Queue operations
│   └── supervisorService.js  # Supervisor state management
└── utils/
    ├── statusHelpers.js      # Status filtering/counting logic
    └── categoryHelpers.js    # Category mapping logic
```

**Migration Steps:**
1. [ ] Create `admin/routes/` folder
2. [ ] Extract dashboard route to `routes/dashboard.js`
3. [ ] Extract sources routes to `routes/sources.js`
4. [ ] Extract queue routes to `routes/queue.js`
5. [ ] Extract worker routes to `routes/workers.js`
6. [ ] Extract supervisor routes to `routes/supervisor.js`
7. [ ] Create `routes/index.js` to aggregate all routes
8. [ ] Create `admin/services/` folder
9. [ ] Extract source database ops to `services/sourceService.js`
10. [ ] Extract status/category logic to `utils/statusHelpers.js`
11. [ ] Update `server.js` to use modular routes
12. [ ] Test all endpoints still work
13. [ ] Remove old inline code from server.js

**Notes:**
- Do this incrementally - one route file at a time
- Keep server.js working throughout migration
- Test after each extraction

---

*Last updated: Dec 8, 2025*
