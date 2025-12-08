# NextBid Sources - Development Journal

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

### Dec 7, 2025 - Session 6 - Supervisor Panel & Code Cleanup
- Created supervisor panel slide-out UI with worker controls
- Added Pause, Resume, Watch, Logs, Reboot/Start buttons per worker
- Added Queue Management section (New’Validation, Validated’Navigation, etc.)
- Added worker role dropdown (validation, navigation, learning, extraction, manual)
- Added full logs modal with persistent log history per worker
- Added Autopilot toggle
- Changed Reboot button to show "Start" when worker offline, "Reboot" when online
- Removed old orchestrator code that bypassed supervisor:
  - Deleted `index.js` (old orchestrator)
  - Deleted `scripts/validateQueued.js`
  - Deleted `test-nav.js`, `test-amtrak.js`, `test-activity.js`
  - Updated `package.json` - `npm start` now runs admin server
- Fixed worker status mapping: `queued_navigation` ’ navigation stage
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

## Next Session
- Test 200+ CA sites through validation pipeline
- Review classification results
- Fix any edge cases in site validation
- Improve worker navigation intelligence
- Fix bad seed data domains
- Test Cloudflare new tab bypass on more OpenGov sites
