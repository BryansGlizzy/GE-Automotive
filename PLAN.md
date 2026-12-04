# GlassExpense Platform + `Futures-Automotive` — Finalized Master Plan

> [!NOTE]
> **Status:** Implemented & Verified — Phases 1–5 Complete  
> **Repositories:** `glassexpense` (Core Platform), `Futures-Automotive` (First Addon Repo), `futures-services` (Customer Booking Site)

---

## 1. Architecture Overview: The "Odoo-Style" Triangle

**GlassExpense (GE)** evolves into a **modular zero-knowledge E2EE platform**, while **`Futures-Automotive`** lives in its own GitHub repository as an **installable GE Addon** that mounts inside GE at `/apps/automotive` **and** installs on mobile devices as its own standalone PWA.

```mermaid
flowchart TD
    FS["futures-services (Next.js Booking Site)"] -->|"POST /api/agent/v1/jobs"| GE
    
    subgraph GE["GlassExpense Core (Single Backend + SQLite + Zero-Knowledge E2EE)"]
        CORE["Core: Auth, E2EE, Jobs / Expense Accounts, Invoicing 2.0, Tax Center"]
        ORG["Org & Team Layer (Org Key, Roles, Auto-Adopt / Per-Ledger Access)"]
        PLAT["Addon Platform (Build-Time + Prebuilt Runtime Loader, job_attachments, app_records, Hooks)"]
        CORE --- ORG
        CORE --- PLAT
    end

    PLAT -->|"Mounted at /apps/automotive\n(Own PWA Manifest + Lazy Bundle)"| FA["Futures-Automotive Addon\n(Separate GitHub Repo)"]
    FA -->|"VIN Decode"| NHTSA["NHTSA vPIC API (Free)"]
    FA -->|"Address & Distance\n(Virginia OSM)"| OSM["Self-Hosted OSM\n(OSRM + Photon, .env + Settings UI)"]
    FA -->|"AI Vision OCR (Primary)\n+ Tesseract.js (Fallback)"| AI["GE BYOK AI Relay"]
```

---

## 2. Locked-In Design Decisions

| Decision Area | Finalized Approach |
|---|---|
| **Technician Visibility** | Assigned technicians reuse the existing `jobKey` on assigned Jobs (full visibility on their assigned jobs—simple, fast, rock-solid E2EE). **Per-ledger access control** on Company Expense Accounts so techs can log fuel/maintenance to their assigned vehicle without seeing owner-only overhead/tax ledgers. |
| **Account Modes & Labels** | Onboarding modal (Personal/Share vs. Organization, switchable anytime in Settings). Underlying DB modes stay backward-compatible (`budget` vs `expense` + optional `ledger_type`), with clean, consistent UI labels across both modes:<br>• **Jobs** *(formerly `budget`)* — two-way tracking (income, invoices, direct costs)<br>• **Expenses** *(formerly `expense`)* — spending-only tracking (Personal bills/trackers, or Org Service Vehicles, Shop Overhead, Subscriptions) |
| **Addon Installation** | **Dual-mode GitHub Addon System**: supports both **dev/build-time** (cloning/linking an addon repo into `addons/`) AND **prebuilt runtime releases** (downloading a compiled `.tar.gz`/`.zip` from GitHub Releases into `DATA_DIR/addons/` without rebuilding GE). Includes full developer docs & starter templates. |
| **OCR & VIN Decoding** | **AI Vision primary** (via GE's BYOK AI relay) with **local `tesseract.js` fallback**, piped into the free **NHTSA vPIC VIN Decoder API** (proxied & cached by GE) to auto-populate Year, Make, Model, Engine, Trim, and Fuel Type. |
| **Mileage / OSM Routing** | **Self-hosted OpenStreetMap (Virginia region)** using **OSRM + Photon** (~1–2 GB RAM, <1 GB disk). Configured via `.env` defaults + an in-app **OSM Settings Modal** (supports dev fallback until self-hosted containers are deployed). Point-to-point only (auto-fills customer address, tech picks start preset); **no live GPS tracking**. |
| **Job Stages & Billing** | Includes **Job Status Stages** (`Scheduled → En Route → Diagnosing → In Progress → Completed`) and **Parts/Labor Logging** that writes parts expenses to the Job and feeds line items straight into GE's **Invoicing 2.0 Estimate draft** (owner still confirms before finalizing). |
| **Fleet & Offline** | Built for **multi-vehicle scaling** (1 vehicle today, N tomorrow). **One Expense Account per Service Vehicle** for clean tax records. Offline queueing is deferred past v1 (nice-to-have later). |

---

## 3. GlassExpense Core Upgrades (`glassexpense`)

### 3.1 Account Setup Modal & Context-Aware Mode Labels
- **Onboarding & Settings:** Add `account_mode: 'personal' | 'organization'` inside the user's `preferences` E2EE blob (and optional UI preference). Shown as a clean choice modal on first account setup and toggleable anytime in Settings.
- **Ledger / Job Classification:**
  - Keep existing `mode: 'budget' | 'expense'` on `JobBlob` so existing accounts migrate cleanly with zero breakage.
  - Add optional `ledger_type?: 'client_job' | 'vehicle' | 'overhead' | 'subscriptions' | 'general'` on `JobBlob` (updated across all `JobBlob` copies per `DOCUMENTATION.md §13.2` invariant C6).
  - UI consistently uses **Jobs** (two-way income & spending) and **Expenses** (spending-only trackers/ledgers) across both Personal and Organization modes, avoiding confusion with docs and API terminology.

### 3.2 Organization & Technician E2EE Sharing
- **New Tables (`server/db.ts`):**
  - `orgs`: `(id, name_enc, owner_id, created_at)`
  - `org_members`: `(org_id, user_id, role ['owner'|'admin'|'technician'], status ['pending'|'active'], joined_at)`
  - `org_keys`: `(org_id, user_id, encrypted_org_key, wrapped_by)` — `orgKey` wrapped once via the existing ECDH security-code flow when a technician joins the org.
  - `job_assignments`: `(job_id, user_id, assigned_by, assigned_at)` — tracks which technician(s) are assigned to a Job or granted access to a specific Expense Account (e.g., Service Truck #1).
- **Zero-Friction Dispatch:**
  - Because the technician's verified `public_key` is already trusted at the Org level, assigning a Job or Vehicle Expense Account automatically ECDH-wraps that `jobKey` for the technician in `job_keys`—no per-job invite codes or repeated approvals!
  - Optional org toggle: **Auto-adopt all new Client Jobs** for org members vs. **Explicit assignment only**.
  - **Per-ledger isolation:** Owner-only Expense Accounts (*Shop Overhead*, *Taxes*, *Payroll*) are simply never wrapped for technician `user_id`s, so technicians cannot decrypt or see them.

### 3.3 Generic Core Primitives for Addons
1. **`job_attachments` Table + Encrypted Binary API:**
   - `(id, job_id, user_id, app_id, category, file_url, mime_enc, meta_enc, created_at)`
   - Client encrypts images with `jobKey` before uploading to `DATA_DIR/uploads/`. Accessible to anyone with access to `job_id` (owner + assigned tech).
2. **`app_records` Generic E2EE Table:**
   - `(id, app_id, record_type, scope_type ['job'|'org'|'user'], scope_id, user_id, enc, created_at, updated_at)`
   - Encrypted with `jobKey` (`scope_type='job'`), `orgKey` (`'org'`), or `user-data` key (`'user'`).
   - Powers `service_vehicle`, `mileage_trip`, `fuel_fillup`, `maintenance_record`, `job_status`, and `labor_log` without adding automotive-specific SQLite tables to GE Core.
3. **Browser Extension Hooks:**
   - **Job Detail Tabs:** Addons register a tab/panel inside GE's Job Detail view (e.g., *Vehicle, Status & Field Photos*).
   - **Intake & Invoice Draft Helpers:** Standardized E2EE helpers to patch `JobBlob.intake.vehicle` / `intake.fields` and append draft line items (parts & labor) to a Job's unconfirmed Invoicing 2.0 Estimate.
   - **Tax Provider Hook:** Addons register a `TaxDataProvider` into GE's browser Tax Center ([tax.ts](file:///Users/future/Desktop/local-dev/glassexpense/src/e2ee/handlers/tax.ts), [taxCalculator.ts](file:///Users/future/Desktop/local-dev/glassexpense/src/utils/taxCalculator.ts)) to automatically aggregate annual `business_miles` and per-vehicle business-use % for IRS Schedule C.

---

## 4. How the Dual GitHub Addon System Works (With Examples)

To make addon authoring and installation approachable—even if you haven't built a plugin host before—GE will support a single, simple **Addon Contract** (`ge-addon.json`) that works in **both** modes:

### 4.1 The Addon Manifest (`ge-addon.json`)
```json
{
  "id": "automotive",
  "name": "Futures Automotive",
  "shortName": "Futures Auto",
  "version": "1.0.0",
  "minGeVersion": "2.1.0",
  "routePrefix": "/apps/automotive",
  "pwa": {
    "themeColor": "#0f172a",
    "backgroundColor": "#0f172a",
    "icons": ["assets/icon-192.png", "assets/icon-512.png"]
  },
  "entry": {
    "client": "dist/client/index.js",
    "server": "dist/server/index.js"
  },
  "permissions": [
    "jobs:read",
    "jobs:write_intake",
    "jobs:attachments",
    "expenses:write",
    "invoices:draft",
    "app_records:read_write",
    "tax:provide_mileage",
    "ai:vision"
  ]
}
```

### 4.2 Mode A: Development / Build-Time Install (From GitHub Repo)
Best while developing `Futures-Automotive` or customizing code:
1. Clone or link the addon repo into `glassexpense/addons/automotive` (or point `GE_LOCAL_ADDONS=/Users/future/Desktop/local-dev/Futures-Automotive` in `.env`).
2. Run `npm run addon:build` (or `npm run dev` with live HMR).
3. Vite compiles the addon's `src/index.ts` into a standard ES Module (`dist/client/index.js`) using GE's shared React/Tailwind runtime (so React isn't bundled twice).

### 4.3 Mode B: Prebuilt Runtime Install (From GitHub Releases — Odoo Style)
Best for end-users running GE in Docker who don't want to touch code or rebuild containers:
1. A GitHub Action in `Futures-Automotive` runs `npm run build:addon` on every version tag (`v1.0.0`) and attaches `futures-automotive-v1.0.0.tar.gz` (containing `ge-addon.json`, `dist/client/*`, `dist/server/*`, `assets/*`) to the GitHub Release.
2. In GE's **Admin → Addons** UI (or via CLI `ge-addon install github:user/Futures-Automotive@v1.0.0`), GE downloads the release tarball, verifies its SHA-256 checksum, extracts it to `DATA_DIR/addons/automotive/`, and enables it.
3. **How GE loads it at runtime (no rebuild needed):**
   - **Frontend:** GE's Express server serves `/addons/automotive/dist/client/index.js` and `/apps/automotive/manifest.webmanifest`. GE's shell dynamically `import()`s the addon's ES module, passing it the `GeAddonSdk` object (auth, E2EE crypto helpers, `app_records` API, `job_attachments` API, React Router mount).
   - **Backend (Optional Proxy Routes):** GE mounts the addon's `dist/server/index.js` Express router under `/api/addons/automotive/*` (protected by GE's JWT auth middleware + strict SSRF/allowlist rules).

> [!TIP]
> As part of Phase 2, we will write a dedicated `docs/ADDON_DEVELOPMENT.md` guide + a minimal `hello-world` example addon in `glassexpense/docs/examples/` so you have a complete, copy-pasteable reference for building and releasing addons on GitHub.

---

## 5. `Futures-Automotive` Addon Specification

### 5.1 Standalone Mobile PWA (`/apps/automotive`)
- **Own PWA Manifest & Icons:** Installing `/apps/automotive` on iOS/Android creates a dedicated **Futures Auto** home-screen icon with zero GE finance/accounting clutter.
- **4-Tab Mobile Navigation:**
  1. **Jobs** — Active & upcoming assigned Jobs (pulled from GE), status pill (`Scheduled → En Route → Diagnosing → In Progress → Completed`), one-tap address launch to Maps, quick open.
  2. **Job Workspace** — Vehicle card (Year/Make/Model/Engine/VIN/Plate/Odometer), **Scan VIN / Plate** camera button, **Add Photos** (`VIN`, `Plate`, `Before`, `During`, `After`, `Diagnostic`), **Log Parts & Labor**, and **Log Trip**.
  3. **Trips** — Point-to-point mileage log (filterable by vehicle/date/job), one-tap new trip.
  4. **Fleet** — Service Vehicle(s) switcher, **Log Fill-up** (gallons, \$/gal, odometer, MPG, receipt), **Log Maintenance** (service type, vendor, cost, odometer, next-due reminder, receipt), and YTD deductible summary.

### 5.2 OCR + NHTSA VIN Decoder Pipeline
1. Tech snaps photo of windshield VIN, door-jamb sticker, or license plate.
2. **Primary:** Image is sent to GE's BYOK AI Vision relay (`/api/ai/*`) with a strict JSON extraction prompt (`{ vin?, license_plate?, state?, odometer? }`).
3. **Fallback:** If AI is unconfigured/offline/errors, falls back to on-device `tesseract.js` + 17-character VIN regex & check-digit validation.
4. **NHTSA Decode:** Valid 17-char VIN calls `/api/addons/automotive/vin/:vin` (server-side proxy to `vpic.nhtsa.dot.gov` with local cache) → auto-fills `year`, `make`, `model`, `engine`, `trim`, `fuel_type`.
5. **GE Sync:** Saves verified vehicle fields to `JobBlob.intake.vehicle` & `intake.fields` and stores the photo in `job_attachments`.

### 5.3 Parts & Labor → GE Estimate/Invoice Draft
- **Labor Entry:** Tech taps "Add Labor" → enters hours (or start/stop timer) + description → auto-pulls rate from `JobBlob.intake.quote.hourlyRate` (e.g. \$55/hr) and optional base diagnostic fee (\$45).
- **Parts Entry:** Tech taps "Add Part" → part name, qty, unit cost (and optional customer markup/price), optional receipt photo.
  - Creates a linked GE `expense` on that Job (with receipt) for shop cost tracking.
  - Appends a draft line item to the Job's Invoicing 2.0 **Estimate** (`docType: 'estimate'`), keeping the owner in full control of final pricing and invoice confirmation.

### 5.4 Self-Hosted OpenStreetMap (Virginia) Point-to-Point Mileage
- **Configuration:** Configured via `.env` (`OSM_OSRM_URL`, `OSM_PHOTON_URL`) with an in-app **OSM Settings Modal** (allowing URL override and a dev/testing mode using public OSM endpoints before you spin up your own containers).
- **Docker Compose Sidecar Recipe (Virginia):** We will include a ready-to-run `docker-compose.osm.yml` that downloads Geofabrik's `virginia-latest.osm.pbf` (~300 MB) and runs **OSRM** (driving route distance) + **Photon** (fast address autocomplete), fitting comfortably in ~1–2 GB RAM.
- **Trip Flow:**
  - From any Job: Destination auto-fills from `client_address`; Start defaults to saved presets (*Home*, *Shop*, *Previous Job*) with Photon autocomplete.
  - Toggle **One-Way / Round-Trip** → OSRM returns exact driving miles → select Service Vehicle → save encrypted `mileage_trip` in `app_records`.
  - Automatically feeds GE's Tax Center `business_miles` and generates IRS-compliant mileage log exports (Date, Start, Destination, Business Purpose/Job, Vehicle, Miles).

### 5.5 Multi-Vehicle Fleet & Tax Center Integration
- Each Service Vehicle in `Futures-Automotive` links 1-to-1 with a dedicated GE **Expense Account** (`mode: 'expense'`, `ledger_type: 'vehicle'`, e.g., *"Service Truck #1"*).
- **Fuel Fill-up** → saves rich `fuel_fillup` `app_record` (`gallons`, `price_per_gallon`, `odometer`, `mpg`) **and** creates a linked GE `expense` in that vehicle's Expense Account (with receipt + `line_9_vehicle` tag).
- **Maintenance Record** → saves rich `maintenance_record` `app_record` (`service_type`, `odometer`, `next_due_miles`, `vendor`) **and** creates a linked GE `expense` in that vehicle's Expense Account.
- **Tax Center Integration:** GE's browser Tax Center consumes the Automotive addon's `TaxDataProvider` so Standard Mileage (auto-summed from `mileage_trip` records) vs. Actual Vehicle Expenses (auto-summed from vehicle Expense Accounts, weighted by per-vehicle `business_use_pct`) are compared automatically with zero double-counting.

---

## 6. Phased Implementation Roadmap

| Phase | Target Repo | Deliverables |
|---|---|---|
| **Phase 1: GE Org & Mode Foundation** | `glassexpense` | Account Mode modal (Personal vs. Org) + context-aware UI labels; `ledger_type` on `JobBlob`; `orgs`, `org_members`, `org_keys`, `job_assignments` tables & E2EE ECDH auto-wrap; per-ledger access control. |
| **Phase 2: GE Addon Platform** | `glassexpense` | `job_attachments` & `app_records` E2EE tables/APIs; `ge-addon.json` loader (local dev + GitHub Release runtime tarball); `/apps/<id>` multi-PWA manifest & Service Worker routing; `GeAddonSdk` + browser hooks (Job Tabs, Intake/Estimate helpers, Tax Provider); `docs/ADDON_DEVELOPMENT.md` + `hello-world` example. |
| **Phase 3: `Futures-Automotive` Core PWA & Job Flow** | `Futures-Automotive` | Scaffold repo as a GE addon with GitHub Release build script; 4-tab mobile PWA shell; Job list + Status Stages; AI Vision + Tesseract OCR; NHTSA VIN decoder proxy; encrypted multi-photo capture; Parts & Labor logging → GE Estimate draft. |
| **Phase 4: Virginia OSM Mileage & Multi-Vehicle Fleet** | `Futures-Automotive` | `docker-compose.osm.yml` (Virginia OSRM + Photon) + OSM Settings modal; point-to-point Trip Logger; Multi-vehicle Fleet manager linked to GE Vehicle Expense Accounts; Fuel Fill-up (gallons, \$/gal, MPG) & Maintenance logging. |
| **Phase 5: Tax Center Integration & Polish** | Both | Wire `TaxDataProvider` into GE Tax Center (auto-summed business miles, per-vehicle business-use %, Schedule C Part IV); IRS CSV/PDF mileage & maintenance exports; end-to-end verification across `futures-services` → `glassexpense` → `Futures-Automotive`. |
