# NextBid Sources

> **The Universal Web Learning Engine**

NextBid Sources is an AI-driven system that teaches itself how to navigate ANY website, find ANY type of data, and extract it reliably. Think of it as a room full of procurement specialists - each one actively hunting down exactly what you need.

---

## Table of Contents

1. [The Big Picture](#the-big-picture)
2. [How It Works](#how-it-works)
3. [Architecture](#architecture)
4. [The Workers](#the-workers)
5. [Admin Dashboard (War Room)](#admin-dashboard-war-room)
6. [Data Types](#data-types)
7. [Cost Management](#cost-management)
8. [Integration with NextBid Platform](#integration-with-nextbid-platform)
9. [Future Spin-offs](#future-spin-offs)
10. [Project Structure](#project-structure)
11. [Database Schema](#database-schema)
12. [API Endpoints](#api-endpoints)
13. [Configuration](#configuration)
14. [Development](#development)

---

## The Big Picture

### The Problem

Setting up a new procurement source is painful:
- Find the agency's website
- Navigate through 3-4 pages to find where bids are listed
- Figure out the page structure
- Build selectors to extract data
- Test and validate

Doing this manually for 250+ California sources alone would take a year.

### The Solution

**Teach machines to do what you do.**

NextBid Sources watches how you navigate websites, learns the patterns, and replicates the process autonomously. Feed it a URL and a goal - it figures out the rest.

```
┌─────────────────────────────────────────────────────────────────────────┐
│                        NEXTBID SOURCES                                  │
│                   "A Room Full of Specialists"                          │
├─────────────────────────────────────────────────────────────────────────┤
│                                                                         │
│   ┌─────────┐    ┌─────────┐    ┌─────────┐    ┌─────────┐            │
│   │Worker 1 │    │Worker 2 │    │Worker 3 │    │Worker N │            │
│   │ :10098  │    │ :20098  │    │ :30098  │    │ :N0098  │            │
│   └────┬────┘    └────┬────┘    └────┬────┘    └────┬────┘            │
│        │              │              │              │                  │
│        └──────────────┴──────────────┴──────────────┘                  │
│                              │                                          │
│                     ┌────────▼────────┐                                │
│                     │  Admin Dashboard │                                │
│                     │      :3098       │                                │
│                     │   (War Room)     │                                │
│                     └────────┬─────────┘                                │
│                              │                                          │
│              ┌───────────────┼───────────────┐                         │
│              ▼               ▼               ▼                         │
│     ┌────────────┐   ┌────────────┐   ┌────────────┐                  │
│     │   Seed     │   │  Secondary │   │   Manual   │                  │
│     │   Lists    │   │   URLs     │   │   Input    │                  │
│     │ (250+ CA)  │   │ (from PP)  │   │            │                  │
│     └────────────┘   └────────────┘   └────────────┘                  │
│                                                                         │
└─────────────────────────────────────────────────────────────────────────┘
```

### Core Concept: Teach It Once, Run Forever

```
Any URL + Goal → AI Learns Navigation → Extracts Data → Repeatable Config

Examples:
┌─────────────────────────────────────────────────────────────────────────┐
│ INPUT                        │ GOAL                │ OUTPUT             │
├─────────────────────────────────────────────────────────────────────────┤
│ cityofxyz.gov                │ Find security bids  │ Opportunities      │
│ gsaadvantage.gov             │ Competitor pricing  │ Competitor catalog │
│ sam.gov/wage-determinations  │ Labor rates         │ Labor catalog      │
│ instantmarketplace.com       │ Equipment auctions  │ Auction alerts     │
│ dol.gov/whd                  │ Prevailing wages    │ Wage data          │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## How It Works

### The 4-Phase Learning Lifecycle

Every URL goes through this process:

```
Random URL + Goal → Learned Source Config → Production-Ready Source

┌──────────────────────────────────────────────────────────────────────┐
│ PHASE 1: EXPLORATION                                                 │
│ "What kind of site is this?"                                         │
├──────────────────────────────────────────────────────────────────────┤
│ - Open URL with Puppeteer (stealth mode)                             │
│ - Take snapshot (screenshot, HTML, text)                             │
│ - AI analyzes: What's the structure? What's available?               │
│ - Identify potential navigation paths                                │
└──────────────────────────────────────────────────────────────────────┘
                                │
                                ▼
┌──────────────────────────────────────────────────────────────────────┐
│ PHASE 2: NAVIGATION LEARNING                                         │
│ "How do I get to the data?"                                          │
├──────────────────────────────────────────────────────────────────────┤
│ - Scan for keywords: "Solicitations", "Bids", "RFPs", "Procurement"  │
│ - Find links, buttons, menu items                                    │
│ - Click through: Home → Category → Subcategory → Results             │
│ - Could be 3-4 pages deep                                            │
│ - Map the site structure                                             │
│ - Find the ACTUAL listing page with active opportunities             │
│ - Save that as the starting URL                                      │
└──────────────────────────────────────────────────────────────────────┘
                                │
                                ▼
┌──────────────────────────────────────────────────────────────────────┐
│ PHASE 3: PATTERN LEARNING                                            │
│ "What does the data look like?"                                      │
├──────────────────────────────────────────────────────────────────────┤
│ - Identify repeating elements (rows, cards, list items)              │
│ - Build CSS selectors for each field                                 │
│ - Learn pagination (next page, load more, infinite scroll)           │
│ - Handle authentication if needed                                    │
│ - Generate draft source config                                       │
└──────────────────────────────────────────────────────────────────────┘
                                │
                                ▼
┌──────────────────────────────────────────────────────────────────────┐
│ PHASE 4: EXTRACTION & VALIDATION                                     │
│ "Did I get it right?"                                                │
├──────────────────────────────────────────────────────────────────────┤
│ - Extract sample data using learned patterns                         │
│ - Validate: Enough results? Correct format? Required fields?         │
│ - Quality gate:                                                      │
│   ✓ Found >= 5 valid opportunities                                   │
│   ✓ Error rate < 20%                                                 │
│   ✓ Patterns work across multiple pages                              │
│ - If passes → Ready for testing                                      │
│ - If fails → Flag for human intervention                             │
└──────────────────────────────────────────────────────────────────────┘
```

---

### Site Mapping & Related URL Tracking

The system builds a **site map** over time, not just a single URL validation. Every domain becomes a tree of related URLs, each classified by what it actually is.

#### How It Works

**1. Validation Phase establishes the Root:**
```
Imported URL: scusd.edu/old-broken-page (404)
         ↓
Fallback: scusd.edu (works!)
         ↓
Identity check: Is this Sacramento City USD? YES
         ↓
Result: scusd.edu becomes the ROOT URL (parent source)
        /old-broken-page marked as related_url (broken_page)
```

**2. Navigation Phase maps the site (NO AI, 5 clicks per session):**
```
Session 1:
  scusd.edu                    → [root_url] [homepage]
  scusd.edu/about              → [related_url] [about_page]
  scusd.edu/explore            → [related_url] [info_page]
  scusd.edu/enroll             → [related_url] [enrollment_page]
  scusd.edu/connect            → [related_url] [contact_page]
  → Status: still_mapping

Session 2:
  scusd.edu/departments        → [related_url] [department_index]
  scusd.edu/departments/hr     → [related_url] [department_page]
  scusd.edu/departments/business-and-operations
                               → [related_url] [department_page]
  scusd.edu/departments/business-and-operations/contracts-department
                               → [related_url] [rfq_page] ← BINGO!
  → Status: listing_found
```

**3. Duplicate Detection:**
```
Later import: scusd.edu/purchasing
         ↓
Check: "scusd.edu already exists as parent"
         ↓
Mark as: related_url (not new source)
         ↓
Validate: Is /purchasing valid? What type?
         ↓
Add to site map: [related_url] [procurement_page]
```

#### URL Classifications

Each URL in the site map gets classified:

| Type | Meaning |
|------|---------|
| `root_url` | The parent/home domain |
| `related_url` | Any path under the root |

| Page Classification | Meaning |
|---------------------|---------|
| `homepage` | Main landing page |
| `about_page` | About us, history, mission |
| `contact_page` | Contact info, connect with us |
| `department_index` | List of departments |
| `department_page` | Single department page |
| `procurement_page` | Mentions bids/purchasing but no listings |
| `rfq_page` | **THE GOAL** - actual bid listings |
| `info_page` | General information |
| `broken_page` | 404 or soft error |
| `login_wall` | Requires authentication |

#### Zero AI Cost for Validation & Navigation

**Validation Phase (Phase 1) - NO AI:**
- HTTP reachability check (fetch)
- Platform detection (string matching against known signatures)
- Login detection (check for password fields, "sign in" text)
- Procurement keywords (regex: "bid", "rfp", "solicitation", etc.)
- Page structure (count tables, list items)
- Identity verification (match entity name against page title/headers)

**Navigation Phase (Phase 3) - NO AI:**
- Find all links on page (DOM query)
- Score links by procurement keywords
- Click top 5 promising links per session
- Classify each page by content (heuristics, not AI)
- Record what we found
- Repeat until rfq_page found

**Human-Like Behavior During Mapping:**
- Puppeteer stealth mode always enabled
- Random delays between clicks (2-5 seconds)
- Only 5 clicks per session (don't hammer the site)
- Wait before next session (respect the server)
- Realistic mouse movements and scrolling
- User agent rotation
- No rapid-fire requests that trigger bot detection

**End Result - The Entry Point:**
Once navigation is complete and the RFQ page is found, the source URL updates:

```
Original import:     scusd.edu
                          ↓
                    [Validation: root confirmed]
                          ↓
                    [Navigation: 3 sessions, 15 clicks]
                          ↓
                    [Found: rfq_page]
                          ↓
Final source URL:   scusd.edu/departments/business-and-operations/contracts-department
```

This final URL becomes the **entry point** for:
- Pattern learning (Phase 4)
- Extraction (Phase 5)
- Production scraping

We never start from the homepage again. We go straight to the bid listings.

**When AI IS used (later phases only):**
- Pattern learning (Phase 4) - figure out CSS selectors for extraction
- Extraction validation (Phase 5) - verify extracted data makes sense
- Edge cases - when heuristics fail completely

#### Why This Matters

1. **No wasted work** - If fresno.gov is imported 5 times with different paths, we don't re-validate 5 times
2. **Incremental mapping** - 5 clicks per session means we don't get banned, but eventually map the whole site
3. **$0 cost for discovery** - Validation and navigation are 100% heuristic-based
4. **Clear progress** - We know exactly which pages we've seen and what they are
5. **Find the needle** - Keep clicking until we find the RFQ/bid listing page

---

### Human-Like Behavior

Workers are designed to behave like humans to avoid detection and bans:

- **Random delays** between actions (2-5 seconds)
- **Puppeteer stealth mode** always enabled
- **Realistic mouse movements** and scrolling
- **Session management** - don't hammer the same site
- **User agent rotation**
- **Request throttling** per domain

### When Workers Get Stuck

Sometimes a worker can't figure out a site. When this happens:

1. Worker flags the source as "needs_human"
2. Admin dashboard shows it in the intervention queue
3. Human clicks into the worker
4. Uses "Hey You" button to pause and chat
5. Can provide hints:
   - "Look for the menu on the left"
   - "The bids are under 'Vendor Services'"
   - Upload a screenshot with annotations
6. Worker learns from the guidance and continues

---

## Architecture

### Port Structure

```
Port 3098   = Admin Dashboard (War Room)
Port 10098  = Worker 1
Port 20098  = Worker 2
Port 30098  = Worker 3
Port 40098  = Worker 4 (future)
...
```

### Process Model

Each worker is a **separate Node.js process** with its own:
- Puppeteer browser instance
- Task queue
- State machine
- WebSocket connection to admin dashboard

```
┌─────────────────────────────────────────────────────────────────────┐
│                         SYSTEM ARCHITECTURE                          │
├─────────────────────────────────────────────────────────────────────┤
│                                                                      │
│  ┌──────────────────────────────────────────────────────────────┐   │
│  │                    ADMIN DASHBOARD (:3098)                    │   │
│  │  ┌─────────┐  ┌─────────┐  ┌─────────┐  ┌─────────────────┐  │   │
│  │  │ KPIs    │  │ Worker  │  │ Queue   │  │ Intervention    │  │   │
│  │  │ Panel   │  │ Monitor │  │ Manager │  │ Chat            │  │   │
│  │  └─────────┘  └─────────┘  └─────────┘  └─────────────────┘  │   │
│  └──────────────────────────┬───────────────────────────────────┘   │
│                             │ WebSocket                              │
│          ┌──────────────────┼──────────────────┐                    │
│          ▼                  ▼                  ▼                     │
│  ┌──────────────┐   ┌──────────────┐   ┌──────────────┐            │
│  │  WORKER 1    │   │  WORKER 2    │   │  WORKER 3    │            │
│  │   (:10098)   │   │   (:20098)   │   │   (:30098)   │            │
│  ├──────────────┤   ├──────────────┤   ├──────────────┤            │
│  │ ┌──────────┐ │   │ ┌──────────┐ │   │ ┌──────────┐ │            │
│  │ │ Browser  │ │   │ │ Browser  │ │   │ │ Browser  │ │            │
│  │ │(Puppeteer)│ │   │ │(Puppeteer)│ │   │ │(Puppeteer)│ │            │
│  │ └──────────┘ │   │ └──────────┘ │   │ └──────────┘ │            │
│  │ ┌──────────┐ │   │ ┌──────────┐ │   │ ┌──────────┐ │            │
│  │ │ AI Client│ │   │ │ AI Client│ │   │ │ AI Client│ │            │
│  │ │ (Claude) │ │   │ │ (Claude) │ │   │ │ (Claude) │ │            │
│  │ └──────────┘ │   │ └──────────┘ │   │ └──────────┘ │            │
│  │ ┌──────────┐ │   │ ┌──────────┐ │   │ ┌──────────┐ │            │
│  │ │Task Queue│ │   │ │Task Queue│ │   │ │Task Queue│ │            │
│  │ └──────────┘ │   │ └──────────┘ │   │ └──────────┘ │            │
│  └──────────────┘   └──────────────┘   └──────────────┘            │
│          │                  │                  │                     │
│          └──────────────────┼──────────────────┘                    │
│                             ▼                                        │
│                    ┌────────────────┐                               │
│                    │    SUPABASE    │                               │
│                    │   (Database)   │                               │
│                    └────────────────┘                               │
│                                                                      │
└─────────────────────────────────────────────────────────────────────┘
```

### Communication Flow

1. **Admin → Worker**: Task assignment, pause/resume, hints
2. **Worker → Admin**: Status updates, screenshots, progress
3. **Worker → Database**: Save explorations, configs, results
4. **Admin → Database**: Read KPIs, manage queues

---

## The Workers

### What Workers Do

Each worker is a **generalist** that can learn any type of website. They all share the same core skills:

1. **Navigate** - Click through menus, forms, links
2. **Analyze** - Understand page structure with AI
3. **Learn** - Build extraction patterns
4. **Extract** - Pull data reliably
5. **Report** - Send status to dashboard

### Worker States

```
IDLE        → Waiting for work
ASSIGNED    → Got a URL, starting
EXPLORING   → Phase 1 - Understanding the site
NAVIGATING  → Phase 2 - Finding the data
LEARNING    → Phase 3 - Building patterns
EXTRACTING  → Phase 4 - Pulling sample data
VALIDATING  → Checking if extraction worked
STUCK       → Needs human help
COMPLETE    → Source ready for testing
ERROR       → Something went wrong
```

### Worker Queue

Workers pull from a shared queue (first-come-first-served):

```javascript
// Queue priority
1. Human-flagged high priority
2. Secondary URLs from Public Purchase
3. Seed list URLs
4. Re-attempts (previously stuck)
```

---

## Admin Dashboard (War Room)

### Main View

When you log in, you see the **War Room** - all workers at a glance:

```
┌─────────────────────────────────────────────────────────────────────┐
│  NEXTBID SOURCES                                    [+ Add URL]     │
├─────────────────────────────────────────────────────────────────────┤
│                                                                      │
│  ┌─────────────────── MASTER KPIs ───────────────────┐              │
│  │                                                    │              │
│  │  Total Sources    In Progress    Completed    Stuck              │
│  │      266              3             47          12               │
│  │                                                    │              │
│  │  Today: +5 found    Success Rate: 78%    Avg Time: 4.2 min      │
│  │                                                    │              │
│  └────────────────────────────────────────────────────┘              │
│                                                                      │
│  ┌──────────── WORKERS ─────────────┐                               │
│  │                                   │                               │
│  │  ┌─────────────────────────────┐ │  ┌─────────────────────────┐  │
│  │  │ WORKER 1         ● ACTIVE   │ │  │ WORKER 2      ● ACTIVE  │  │
│  │  │ fresno.gov                  │ │  │ oakland.gov             │  │
│  │  │ Phase: NAVIGATING           │ │  │ Phase: LEARNING         │  │
│  │  │ Time: 2m 34s                │ │  │ Time: 5m 12s            │  │
│  │  │ [View] [Pause] [Hey You]    │ │  │ [View] [Pause] [Hey You]│  │
│  │  └─────────────────────────────┘ │  └─────────────────────────┘  │
│  │                                   │                               │
│  │  ┌─────────────────────────────┐ │  ┌─────────────────────────┐  │
│  │  │ WORKER 3         ● STUCK    │ │  │ WORKER 4      ○ IDLE    │  │
│  │  │ saccounty.gov               │ │  │ Waiting for work...     │  │
│  │  │ Phase: NAVIGATING           │ │  │                         │  │
│  │  │ Time: 8m 45s                │ │  │                         │  │
│  │  │ [View] [Help] [Skip]        │ │  │ [Assign Task]           │  │
│  │  └─────────────────────────────┘ │  └─────────────────────────┘  │
│  │                                   │                               │
│  └───────────────────────────────────┘                               │
│                                                                      │
│  ┌──────────── NEEDS ATTENTION (12) ─────────────┐                  │
│  │ saccounty.gov     - Stuck at login page       │                  │
│  │ ci.berkeley.ca.us - Can't find bids link      │                  │
│  │ smcgov.org        - Timeout on navigation     │                  │
│  │ [View All]                                    │                  │
│  └───────────────────────────────────────────────┘                  │
│                                                                      │
│  ┌──────────── READY FOR TESTING (47) ───────────┐                  │
│  │ fresnocounty.gov  - 12 opps extracted         │                  │
│  │ cityofvacaville   - 8 opps extracted          │                  │
│  │ marinwater.org    - 5 opps extracted          │                  │
│  │ [View All] [Export to Dev]                    │                  │
│  └───────────────────────────────────────────────┘                  │
│                                                                      │
└─────────────────────────────────────────────────────────────────────┘
```

### Worker Detail View

Click into a worker to watch it work in real-time:

```
┌─────────────────────────────────────────────────────────────────────┐
│  ← Back to Dashboard           WORKER 1 - fresno.gov               │
├─────────────────────────────────────────────────────────────────────┤
│                                                                      │
│  ┌─────────────────────────────────────────────────────────────────┐│
│  │                                                                  ││
│  │                     [LIVE SCREENSHOT]                           ││
│  │                                                                  ││
│  │              Currently viewing: fresno.gov/bids                 ││
│  │                                                                  ││
│  │                                                                  ││
│  └─────────────────────────────────────────────────────────────────┘│
│                                                                      │
│  Phase: NAVIGATING                              Time: 2m 34s        │
│  Status: Looking for bid listing page...                            │
│                                                                      │
│  ┌─────────────── ACTIVITY LOG ─────────────────┐                   │
│  │ 2:34 - Clicked "Departments" menu            │                   │
│  │ 2:31 - Scanning page for procurement links   │                   │
│  │ 2:28 - Found potential link: "Purchasing"    │                   │
│  │ 2:25 - Loaded homepage successfully          │                   │
│  │ 2:22 - Started exploration of fresno.gov     │                   │
│  └──────────────────────────────────────────────┘                   │
│                                                                      │
│  ┌─────────────── SCREENSHOTS ──────────────────┐                   │
│  │ [img1] [img2] [img3] [img4] [img5]           │                   │
│  │ Click to view full size                       │                   │
│  └──────────────────────────────────────────────┘                   │
│                                                                      │
│  [Pause] [Resume] [Skip This Source] [Hey You - Chat]               │
│                                                                      │
└─────────────────────────────────────────────────────────────────────┘
```

### "Hey You" Chat Interface

When you need to help a worker:

```
┌─────────────────────────────────────────────────────────────────────┐
│  Chat with Worker 1                                          [X]    │
├─────────────────────────────────────────────────────────────────────┤
│                                                                      │
│  WORKER: I'm having trouble finding the bids page on fresno.gov.    │
│          I've clicked through Departments but can't find            │
│          procurement or purchasing links.                           │
│                                                                      │
│  YOU: Look in the footer - there's usually a "Doing Business"       │
│       or "Vendors" section down there.                              │
│                                                                      │
│  WORKER: Found it! There's a "Business" link in the footer.         │
│          Navigating there now...                                    │
│                                                                      │
│  WORKER: I see "Bid Opportunities" - clicking that.                 │
│                                                                      │
│  WORKER: Success! Found listing page with 12 active bids.           │
│          Saving this as the starting URL.                           │
│                                                                      │
│  ┌─────────────────────────────────────────────────────────────┐    │
│  │ Type a message...                              [Send] [📎]  │    │
│  └─────────────────────────────────────────────────────────────┘    │
│                                                                      │
│  [Upload Screenshot] [Upload Doc] [Mark as Resolved]                │
│                                                                      │
└─────────────────────────────────────────────────────────────────────┘
```

---

## Data Types

### Currently Supported

#### 1. Opportunities (Bids/RFPs)
- Government procurement portals
- PlanetBids, PublicPurchase, IonWave, BidNet
- Direct agency sites
- **Output:** `discovered_opportunities` table
- **Destination:** `C:\Projects\nextbid-dev\sources\[source-name]\`

#### 2. Competitor Intelligence
- GSA Advantage pricing
- GSA eLibrary contract info
- State contract databases
- **Output:** `catalog_competitors` table

#### 3. Labor Rates
- DOL Wage Determinations
- SAM.gov wage data
- State prevailing wage sites
- **Output:** `catalog_labor` table

#### 4. Materials/Equipment
- Instant Marketplace auctions
- GovPlanet surplus
- GSA pricing for equipment
- **Output:** `catalog_materials` table

### Future Data Types

- Subcontractor databases
- Bonding company rates
- Insurance quotes
- Permit requirements by jurisdiction

---

## Cost Management

### The Problem

AI isn't free. Every Claude API call costs money:
- **Text input:** ~$3/million tokens (Sonnet)
- **Text output:** ~$15/million tokens (Sonnet)
- **Vision/Images:** ~$4.50/1000 images - MUCH more expensive

Processing 250+ sources with careless AI usage could cost hundreds of dollars.

### Our Strategy: Be Smart, Not Wasteful

#### 1. Text-First Analysis (Cheap)

```
WRONG: Take screenshot → Send to AI → "What's on this page?"
RIGHT: Extract HTML text → Parse locally → Send summary to AI
```

- Parse HTML/DOM locally BEFORE calling AI
- Extract visible text, links, forms with Puppeteer
- Only send relevant chunks to AI (not entire pages)
- Use regex/DOM parsing for simple pattern detection

#### 2. Screenshot Rules

```
Screenshots are for HUMANS, not AI

✓ Show in dashboard for debugging
✓ Save for human review of stuck sources
✓ Display in worker detail view

✗ NEVER send to AI for analysis
✗ NEVER use vision API for navigation
✗ Only exception: Complete last resort for stuck source
```

#### 3. Tiered AI Usage

```
┌─────────────────────────────────────────────────────────────────────┐
│ TIER 1: FREE (No AI)                                                │
├─────────────────────────────────────────────────────────────────────┤
│ - DOM parsing for links/buttons                                     │
│ - Regex keyword matching ("Bids", "RFP", "Solicitations")          │
│ - CSS selector building from element patterns                       │
│ - Platform detection via URL/meta tags                              │
└─────────────────────────────────────────────────────────────────────┘
                              ↓ Only if needed
┌─────────────────────────────────────────────────────────────────────┐
│ TIER 2: CHEAP (Text-only AI)                                        │
├─────────────────────────────────────────────────────────────────────┤
│ - Page structure analysis (text, not images)                        │
│ - Navigation hint generation                                        │
│ - Pattern confirmation                                              │
│ - Field mapping assistance                                          │
└─────────────────────────────────────────────────────────────────────┘
                              ↓ Absolute last resort
┌─────────────────────────────────────────────────────────────────────┐
│ TIER 3: EXPENSIVE (Avoid!)                                          │
├─────────────────────────────────────────────────────────────────────┤
│ - Image/screenshot analysis                                         │
│ - Only for sources that are completely stuck                        │
│ - Requires human approval first                                     │
└─────────────────────────────────────────────────────────────────────┘
```

#### 4. Smart Caching

- Cache AI responses for known platforms
- PlanetBids portal analyzed once → use cached patterns for all 50+ PlanetBids sites
- IonWave analyzed once → apply to all IonWave instances
- Platform fingerprinting saves HUGE costs

#### 5. Budget Controls

```
Daily Budget:   $10.00
Weekly Budget:  $50.00
Monthly Budget: $150.00

At 80%: Warning alert
At 100%: Workers auto-pause
```

### Cost Tracking Dashboard

```
┌─────────────────────────────────────────────────────────────────────┐
│                         COST OVERVIEW                                │
├─────────────────────────────────────────────────────────────────────┤
│                                                                      │
│  Today         This Week       This Month                           │
│  $2.34/$10     $12.50/$50      $45.00/$150                          │
│  ████████░░    █████░░░░░      ███░░░░░░░                           │
│                                                                      │
│  Avg Cost per Source: $0.08                                         │
│  Sources Processed:   156                                           │
│  Total Spent:         $12.48                                        │
│                                                                      │
├─────────────────────────────────────────────────────────────────────┤
│  MOST EXPENSIVE                    CHEAPEST (Cached)                │
│  saccounty.gov     $0.45           planetbids (all)  $0.02          │
│  sfgov.org         $0.38           ionwave (all)     $0.02          │
│  lacounty.gov      $0.32           publicpurchase    $0.02          │
└─────────────────────────────────────────────────────────────────────┘
```

### Cost Database Tables

```sql
-- Track every AI call
CREATE TABLE nbs_cost_tracking (
  id UUID PRIMARY KEY,
  source_id UUID,
  worker_id VARCHAR(50),
  api_call_type VARCHAR(50),    -- 'text_analysis', 'navigation', 'pattern'
  model VARCHAR(50),            -- 'claude-sonnet', 'claude-haiku'
  tokens_input INTEGER,
  tokens_output INTEGER,
  estimated_cost DECIMAL(10,6),
  cached BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP
);

-- Budget management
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

### Implementation

All AI calls go through `shared/costTracker.js`:

```javascript
// Every AI call wrapped
const result = await costTracker.callAI({
  type: 'text_analysis',
  model: 'claude-sonnet',
  prompt: '...',
  sourceId: source.id,
  workerId: 'worker-1'
});

// Automatically:
// - Logs tokens used
// - Calculates cost
// - Checks budget
// - Returns cached if available
// - Pauses if over budget
```

---

## Log Management

### The Problem

Dev server ate 98GB in one day. Something got stuck in a loop writing logs for hours. We can't let that happen here.

### Log Strategy

#### 1. Hard Limits

```
Per File:     50MB max (then rotate)
Retention:    7 days
Total Cap:    1GB max storage
```

#### 2. Loop Detection

If the same log message appears 100+ times in 60 seconds:
1. STOP logging that message
2. Alert admin immediately
3. Auto-pause the worker
4. Log ONE summary: "Message X repeated 100 times - suppressed"

#### 3. Log Levels

```
PRODUCTION:
  ERROR  ✓  Always (problems)
  WARN   ✓  Always (potential issues)
  INFO   ✓  Major actions only
  DEBUG  ✗  Disabled
  TRACE  ✗  Disabled

DEVELOPMENT:
  All levels enabled
```

#### 4. What NOT to Log

```
✗ Full HTML pages (too big - summarize instead)
✗ Every single navigation step (batch into "Navigated 5 pages")
✗ Repeated status checks ("Still waiting..." x1000)
✗ Heartbeat success (only log heartbeat failures)
✗ Full API responses (just log success/fail + key data)
```

#### 5. Storage Monitoring

```
Every Hour:
  Check logs/ folder size

At 500MB:  ⚠️  Warning alert
At 800MB:  🔶  Auto-delete oldest logs
At 1GB:    🔴  STOP EVERYTHING, alert admin
```

### Log Configuration

```javascript
// shared/logger.js
const config = {
  maxFileSize: '50MB',
  maxFiles: 7,              // days retention
  maxTotalSize: '1GB',

  loopDetection: {
    threshold: 100,         // same message count
    window: 60,             // seconds
    action: 'suppress'      // 'suppress' or 'pause_worker'
  },

  levels: {
    production: 'info',
    development: 'debug'
  },

  storageAlerts: {
    warning: 500 * 1024 * 1024,    // 500MB
    cleanup: 800 * 1024 * 1024,    // 800MB
    critical: 1024 * 1024 * 1024   // 1GB
  }
};
```

### Dashboard Log Widget

```
┌─────────────────────────────────────────────────────────────────────┐
│  LOG STORAGE                                                         │
├─────────────────────────────────────────────────────────────────────┤
│                                                                      │
│  Current Size: 234MB / 1GB                                          │
│  ██████░░░░░░░░░░░░░░ 23%                                           │
│                                                                      │
│  Files: 12  |  Oldest: 2 days ago  |  Status: ✓ Healthy             │
│                                                                      │
│  [View Logs] [Clear Old] [Download All]                             │
└─────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────┐
│  ⚠️ LOOP DETECTED                                                   │
├─────────────────────────────────────────────────────────────────────┤
│  Worker 2: "Waiting for element..." repeated 847 times              │
│  Auto-suppressed at 12:34:56                                        │
│  [View Worker] [Clear Alert]                                        │
└─────────────────────────────────────────────────────────────────────┘
```

---

## Integration with NextBid Platform

### How Sources Flow to Production

```
┌─────────────────────────────────────────────────────────────────────┐
│                        SOURCE LIFECYCLE                              │
├─────────────────────────────────────────────────────────────────────┤
│                                                                      │
│  NEXTBID SOURCES (This Server)                                      │
│  ┌──────────────────────────────────────────────────────────────┐   │
│  │                                                               │   │
│  │  1. Feed URL → 2. Workers Learn → 3. Validate → 4. Export    │   │
│  │                                                               │   │
│  └──────────────────────────────────────────────────────────────┘   │
│                                │                                     │
│                                ▼                                     │
│  NEXTBID DEV (Testing)                                              │
│  ┌──────────────────────────────────────────────────────────────┐   │
│  │                                                               │   │
│  │  C:\Projects\nextbid-dev\sources\[new-source]\               │   │
│  │  ├── config.json       (learned patterns)                    │   │
│  │  ├── discovery.js      (extraction logic)                    │   │
│  │  └── test-results.json (validation data)                     │   │
│  │                                                               │   │
│  │  5. Test SOW extraction → 6. Verify data quality             │   │
│  │                                                               │   │
│  └──────────────────────────────────────────────────────────────┘   │
│                                │                                     │
│                                ▼                                     │
│  NEXTBID LIVE (Production)                                          │
│  ┌──────────────────────────────────────────────────────────────┐   │
│  │                                                               │   │
│  │  Patcher deploys to tradeline servers                        │   │
│  │  Source joins SAM, CalProcure, PlanetBids in rotation        │   │
│  │  Produces actual detailed opportunities                      │   │
│  │                                                               │   │
│  └──────────────────────────────────────────────────────────────┘   │
│                                                                      │
└─────────────────────────────────────────────────────────────────────┘
```

### Secondary URL Integration

When Public Purchase (or other sources) find secondary URLs:

```
Public Purchase Discovery
         │
         │ Finds: secondary_url = "https://bids.cityofxyz.gov"
         │
         ▼
┌─────────────────────┐
│  NextBid Engine     │
│  (nextbid-dev)      │
│                     │
│  Sends to Sources   │──────────────▶ NextBid Sources
│  via API            │                     │
└─────────────────────┘                     │
                                            ▼
                                   Workers learn the site
                                            │
                                            ▼
                                   New source config created
                                            │
                                            ▼
                                   Exported back to Dev
                                            │
                                            ▼
                                   Added to discovery rotation
```

### Source File Structure

When a source is ready for export, it matches the existing structure:

```
nextbid-dev/sources/city-of-fresno/
├── config.json           # Source configuration
│   {
│     "id": "city_of_fresno",
│     "name": "City of Fresno",
│     "domain": "fresno.gov",
│     "listing_url": "https://fresno.gov/bids/opportunities",
│     "platform": "custom",
│     "selectors": {
│       "list_container": "table.bids-table",
│       "list_item": "tbody tr",
│       "title": "td.title a",
│       "number": "td.bid-number",
│       "due_date": "td.due-date",
│       "detail_link": "td.title a[href]"
│     },
│     "detail_selectors": {
│       "description": ".bid-description",
│       "documents": ".attachments a",
│       "contact": ".contact-info"
│     },
│     "pagination": {
│       "type": "numbered",
│       "selector": ".pagination a"
│     },
│     "schedule": "0 */6 * * *",
│     "learned_by": "nextbid-sources",
│     "learned_at": "2025-12-05T10:30:00Z"
│   }
│
├── discovery.js          # Extraction logic
├── credentials.json      # If auth required (encrypted)
└── README.md             # Notes about this source
```

---

## Future Spin-offs

### The Strategy: Generalize Now, Specialize Later

Right now, all workers are **generalists** - they learn the same core skill: figure out any website. This lets us:

1. Build ONE solid learning engine
2. Test thoroughly on diverse sites
3. Identify which site types are hardest

Once the engine is proven, we spin off **specialists**:

### Planned Spin-offs

#### [NextBid Advantage]
- **Focus:** GSA and competitor pricing
- **Purpose:** Know what competitors charge
- **Data:** Contract prices, labor rates, product pricing
- **Use case:** "Competitor X charges $45/hr for this - we can bid $42"

#### [NextBidder]
- **Focus:** Auctions and deal-finding
- **Purpose:** Find opportunities below market rate
- **Data:** Instant Marketplace, GovPlanet, surplus auctions
- **Use case:** "Agency needs toilet paper for $20K, we can do it for $12K"

#### [NextBid Labor]
- **Focus:** Wage determinations
- **Purpose:** Accurate labor rates for estimates
- **Data:** DOL, state prevailing wage, union rates
- **Use case:** "This job requires Davis-Bacon wages: $52/hr electrician"

### Spin-off Architecture

Each spin-off gets:
- Copy of the learning engine
- Specialized seed lists
- Custom output tables
- Domain-specific business logic
- Own server/port allocation

```
┌─────────────────────────────────────────────────────────────────────┐
│                       SPIN-OFF ARCHITECTURE                          │
├─────────────────────────────────────────────────────────────────────┤
│                                                                      │
│                    ┌─────────────────────┐                          │
│                    │   LEARNING ENGINE   │                          │
│                    │      (CORE)         │                          │
│                    └──────────┬──────────┘                          │
│                               │                                      │
│           ┌───────────────────┼───────────────────┐                 │
│           │                   │                   │                 │
│           ▼                   ▼                   ▼                 │
│  ┌─────────────────┐ ┌─────────────────┐ ┌─────────────────┐       │
│  │ NextBid Sources │ │NextBid Advantage│ │   NextBidder    │       │
│  │                 │ │                 │ │                 │       │
│  │ Bid Portals     │ │ GSA/Competitor  │ │ Auctions/Deals  │       │
│  │ → Opportunities │ │ → Pricing Data  │ │ → Deal Alerts   │       │
│  └─────────────────┘ └─────────────────┘ └─────────────────┘       │
│                                                                      │
└─────────────────────────────────────────────────────────────────────┘
```

---

## Project Structure

```
nextbid-sources/
├── index.js                    # Main process manager
├── package.json
├── .env
├── README.md                   # This file
├── TODO.md                     # Development tracker
│
├── admin/                      # WAR ROOM DASHBOARD (:3098)
│   ├── server.js               # Express server
│   ├── routes/
│   │   ├── dashboard.js        # Main KPI view
│   │   ├── workers.js          # Worker management
│   │   ├── queue.js            # Task queue
│   │   └── intervention.js     # Human help interface
│   ├── views/
│   │   ├── dashboard.ejs       # War room view
│   │   ├── worker-detail.ejs   # Single worker view
│   │   ├── chat.ejs            # Hey You interface
│   │   └── partials/
│   ├── public/
│   │   ├── css/
│   │   └── js/
│   │       └── websocket.js    # Real-time updates
│   └── services/
│       ├── kpiService.js       # Dashboard metrics
│       ├── workerService.js    # Worker communication
│       └── queueService.js     # Task management
│
├── worker/                     # WORKER PROCESS (:10098, :20098, etc.)
│   ├── index.js                # Worker entry point
│   ├── stateMachine.js         # Worker state management
│   ├── taskRunner.js           # Execute learning phases
│   ├── websocket.js            # Communication with admin
│   └── supervisor.js           # Role assignments, queue management
│
├── discovery/                  # LEARNING ENGINE (shared by workers)
│   ├── explorer.js             # Phase 1: Explore URL
│   ├── navigator.js            # Phase 2: Learn navigation
│   ├── patternLearner.js       # Phase 3: Learn patterns
│   ├── extractor.js            # Phase 4: Extract data
│   ├── validator.js            # Validate extraction
│   ├── authChecker.js          # Handle authentication
│   ├── codeSearcher.js         # Search with codes/keywords
│   ├── seedLoader.js           # Load seed lists
│   └── webSearcher.js          # Web search for sites
│
├── extractors/                 # DATA-TYPE EXTRACTORS
│   ├── base.js                 # Base extractor class
│   ├── opportunities.js        # Bid/RFP extraction
│   ├── competitors.js          # GSA/pricing extraction
│   ├── labor.js                # Wage data extraction
│   └── materials.js            # Auction extraction
│
├── configs/                    # LEARNED SITE CONFIGS
│   ├── opportunities/
│   ├── competitors/
│   ├── labor/
│   └── materials/
│
├── data/                       # SEED URL LISTS
│   ├── ca-sources.json         # 210 California sources
│   ├── federal-sources.json    # 56 federal sources
│   ├── gsa-sources.json        # GSA sites
│   ├── labor-sources.json      # Labor rate sites
│   └── auction-sources.json    # Auction sites
│
├── shared/                     # SHARED UTILITIES
│   ├── aiClient.js             # Claude API
│   ├── browser.js              # Puppeteer (stealth)
│   ├── db.js                   # Supabase helper
│   ├── logger.js               # Logging
│   ├── supabase.js             # DB client
│   └── websocket.js            # WS utilities
│
├── migrations/
│   └── 001_create_tables.sql
│
├── snapshots/                  # Runtime: page captures
└── logs/                       # Runtime: log files
```

---

## Database Schema

### Learning Engine Tables

```sql
-- Exploration records
CREATE TABLE nbs_explorations (
  id UUID PRIMARY KEY,
  domain VARCHAR(255),
  initial_url TEXT,
  discovered_via VARCHAR(50),       -- seed, secondary, manual
  discovery_context JSONB,
  snapshot_paths JSONB,
  page_type VARCHAR(50),
  platform_guess VARCHAR(100),
  platform_confidence DECIMAL(3,2),
  fields_found JSONB,
  navigation_clues JSONB,
  tradeline_relevance JSONB,
  status VARCHAR(50),
  error_message TEXT,
  explored_at TIMESTAMP,
  worker_id VARCHAR(50)
);

-- Candidate sources (being learned)
CREATE TABLE nbs_candidate_sources (
  id UUID PRIMARY KEY,
  domain VARCHAR(255),
  exploration_id UUID REFERENCES nbs_explorations(id),
  name VARCHAR(255),
  display_name VARCHAR(255),
  platform_guess VARCHAR(100),
  listing_url TEXT,
  initial_url TEXT,
  list_pattern JSONB,
  detail_pattern JSONB,
  sample_items JSONB,
  status VARCHAR(50),               -- learning, validating, ready, stuck
  tradeline_relevance JSONB,
  discovered_via VARCHAR(50),
  worker_id VARCHAR(50),
  human_notes TEXT,
  created_at TIMESTAMP,
  updated_at TIMESTAMP
);

-- Successfully learned configs
CREATE TABLE nbs_learned_configs (
  id UUID PRIMARY KEY,
  source_id VARCHAR(100) UNIQUE,
  domain VARCHAR(255),
  name VARCHAR(255),
  config JSONB,                     -- Full source config
  validation_results JSONB,
  opportunities_found INTEGER,
  exported_to_dev BOOLEAN DEFAULT FALSE,
  exported_at TIMESTAMP,
  created_at TIMESTAMP
);

-- Worker status
CREATE TABLE nbs_workers (
  id VARCHAR(50) PRIMARY KEY,
  port INTEGER,
  status VARCHAR(50),
  current_task_id UUID,
  current_url TEXT,
  current_phase VARCHAR(50),
  started_at TIMESTAMP,
  last_heartbeat TIMESTAMP
);

-- Task queue
CREATE TABLE nbs_task_queue (
  id UUID PRIMARY KEY,
  url TEXT,
  source VARCHAR(50),               -- seed, secondary, manual
  priority INTEGER DEFAULT 5,
  data_type VARCHAR(50),            -- opportunities, competitors, labor, materials
  status VARCHAR(50),               -- pending, assigned, processing, complete, failed
  assigned_worker VARCHAR(50),
  attempts INTEGER DEFAULT 0,
  last_error TEXT,
  created_at TIMESTAMP,
  assigned_at TIMESTAMP,
  completed_at TIMESTAMP
);

-- Dashboard stats
CREATE TABLE nbs_dashboard_stats (
  id INTEGER PRIMARY KEY,
  total_sources INTEGER,
  sources_completed INTEGER,
  sources_stuck INTEGER,
  sources_in_progress INTEGER,
  today_found INTEGER,
  success_rate DECIMAL(5,2),
  avg_learning_time INTEGER,        -- seconds
  updated_at TIMESTAMP
);
```

---

## API Endpoints

### Admin Dashboard API

```
GET  /api/dashboard/kpis           - Master KPIs
GET  /api/dashboard/workers        - All worker statuses
GET  /api/dashboard/queue          - Task queue
GET  /api/dashboard/stuck          - Sources needing help
GET  /api/dashboard/ready          - Sources ready for export

GET  /api/workers/:id              - Worker detail
POST /api/workers/:id/pause        - Pause worker
POST /api/workers/:id/resume       - Resume worker
POST /api/workers/:id/skip         - Skip current task
POST /api/workers/:id/chat         - Send message to worker

POST /api/queue/add                - Add URL to queue
POST /api/queue/prioritize/:id     - Bump priority

POST /api/sources/:id/export       - Export to nextbid-dev
GET  /api/sources/:id/config       - Get learned config
```

### Worker API

```
GET  /api/status                   - Worker status
POST /api/task/complete            - Mark task complete
POST /api/task/stuck               - Flag as stuck
POST /api/screenshot               - Upload screenshot
WS   /ws                           - Real-time updates
```

### External API (for NextBid integration)

```
POST /api/v1/secondary-url         - Receive secondary URL from PP
GET  /api/v1/ready-sources         - Get sources ready for export
POST /api/v1/export/:id            - Trigger export to dev
```

---

## Configuration

### Environment Variables (.env)

```bash
# Server
NODE_ENV=development
ADMIN_PORT=3098
WORKER_BASE_PORT=10098              # Workers at 10098, 20098, 30098...
NUM_WORKERS=3

# Database
SUPABASE_URL=https://xxx.supabase.co
SUPABASE_KEY=xxx

# AI
ANTHROPIC_API_KEY=xxx

# Browser
STEALTH_MODE=true
DEFAULT_DELAY_MIN=2000              # ms
DEFAULT_DELAY_MAX=5000              # ms
SCREENSHOT_DIR=./snapshots
MAX_NAVIGATION_DEPTH=5

# Paths
DEV_SOURCES_PATH=C:\Projects\nextbid-dev\sources

# Logging
LOG_LEVEL=info
LOG_DIR=./logs
```

---

## Development

### Starting the System

```bash
# Install dependencies
npm install

# Start admin dashboard only
npm run admin

# Start single worker (for testing)
npm run worker -- --port 10098 --id worker-1

# Start everything (admin + 3 workers)
npm start

# Start with specific number of workers
npm start -- --workers 5
```

### Testing

```bash
# Test single URL
npm run test-url -- https://fresno.gov

# Test learning engine
npm run test-learning

# Test worker communication
npm run test-websocket
```

### Logs

```bash
# View admin logs
tail -f logs/admin.log

# View worker logs
tail -f logs/worker-1.log

# View all logs
tail -f logs/*.log
```

---

## Progress Meter / Source Lifecycle

The progress bar shows which phase has been **completed**. Use it as a visual checkpoint:

| Progress | Status | Phase | Meaning |
|----------|--------|-------|---------|
| 10% | `queued` | - | Waiting in queue, nothing done yet |
| 15% | `validating` | 1 | Currently checking if site is reachable |
| 25% | `validated` | 1 done | Site reachable, ready for navigation |
| 50% | `navigating` | 3 done | Found path to bid listings |
| 75% | `learning` | 4 done | Learned page patterns/selectors |
| 90% | `extracting` | 5 done | Extracted sample opportunities |
| 95% | `testing` | 6 | Testing extraction reliability |
| 100% | `complete` | 6 done | Ready for deployment to production |

**At a glance:**
- 25% = validated, site is reachable
- 50% = navigation complete, found the listing page
- 75% = patterns learned, knows how to extract
- 90% = sample data extracted successfully
- 100% = tested and ready for deployment

### Failure Statuses

| Status | Meaning |
|--------|---------|
| `auth_required` | Login wall detected, needs credentials |
| `captcha_blocked` | CAPTCHA preventing access |
| `unreachable` | Cannot connect to site |
| `no_listing_found` | Couldn't find bid listings |
| `pattern_unclear` | Couldn't learn extraction patterns |
| `extraction_failed` | Patterns didn't work |
| `timeout` | Took too long |
| `error` | Something went wrong |

---

## Quick Reference

| Port | Service |
|------|---------|
| 3098 | Admin Dashboard |
| 10098 | Worker 1 |
| 20098 | Worker 2 |
| 30098 | Worker 3 |

| Status | Meaning |
|--------|---------|
| `pending` | In queue, waiting |
| `assigned` | Given to worker |
| `exploring` | Phase 1 |
| `navigating` | Phase 2 |
| `learning` | Phase 3 |
| `extracting` | Phase 4 |
| `validating` | Checking results |
| `ready` | Ready for export |
| `stuck` | Needs human help |
| `exported` | Sent to dev |

---

*Last updated: Dec 7, 2025*
