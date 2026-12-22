# GE Automotive — GlassExpense Sandboxed v2 Addon (Reference Template)

Mobile-first **Apple-style Liquid Glass** PWA (light-mode first with dark-mode toggle) that runs inside GlassExpense's **opaque-origin iframe sandbox (`sandbox: 2`)** at `/apps/automotive` (global install) or `/apps/u/<installToken>` (per-user personal install) with **zero server-side Node.js code**.

> **Developer Note:** GE Automotive is the **official reference template** for building third-party GlassExpense v2 addons. Fork or clone this repo to build your own vertical PWA (HVAC, plumbing, photography, consulting, fleet, field service, etc.) on top of GlassExpense's zero-knowledge E2EE vault, invoicing, attachments, and tax engine.

---

## Features
- **Jobs, Dispatch & Built-In Job Timer:** Active GlassExpense Jobs with status stages (`Scheduled → En Route → Diagnosing → In Progress → Completed`), one-tap Maps navigation, declarative summary cards published back onto GlassExpense Job pages (`sdk.jobs.setAddonCard`), an **In-Job Trip & Booking Dispatch** pane, and a persistent E2EE **Job Timer** (`src/lib/timer.ts`) that auto-starts on `Diagnosing`/`In Progress`, survives lock/reload, and auto-fills Labor Hours rounded to `0.25 hr` on `Completed`.
- **Multi-Vehicle Jobs & Separate Per-Field OCR + NHTSA Decode:** Add and manage multiple vehicles on a single job (vehicle tabs, per-vehicle VIN/plate/odometer/photos, and GlassExpense **Page per Vehicle** invoice PDFs). Dedicated **Scan VIN**, **Scan Plate**, and **Scan Odometer** buttons enforce strict target-scoped extraction (BYOK AI Vision via `sdk.ai.vision()` + on-device `tesseract.js` fallback via `sdk.ai.ocrTextLocal()` + NHTSA vPIC VIN decoding via `sdk.proxyFetch('nhtsa', ...)`).
- **Customer Garage & Past Service History:** Two-way sync with GlassExpense's E2EE Recurring Customers & Saved Subjects store (`sdk.customers.*`). Discovered VINs, plates, mileage updates, and newly added vehicles save straight to the customer's Garage, returning clients get `"Add from garage"` quick chips, and each job displays filterable **Past Service History** (`All` vs `This Vehicle`).
- **Encrypted Job Photos:** Multi-photo capture (`VIN`, `Plate`, `Before`, `During`, `After`, `Diagnostic`) encrypted client-side with each job's E2EE key via `sdk.attachments.upload()`, automatically surfaced in GlassExpense's **Assets**, **Job Media**, and **Invoicing 2.0** PDF/email exports.
- **Parts, Fees, Labor & Payment Sync → GE Invoicing:** Logs parts (creating encrypted expenses with optional receipt photos via `sdk.expenses.create()`), routes the Base Diagnostic & Travel Fee (`$45`) directly into Invoicing **Fees, Tax & Totals** (`kind: 'fee'`), appends labor/parts lines to Estimate drafts (`sdk.jobs.appendEstimateItems()`), and marks jobs **Paid** with Payment Method (`sdk.jobs.recordPayment()` — marks Estimates Paid without finalizing and creates the income entry automatically).
- **Point-to-Point Mileage (Self-Hosted OpenStreetMap):** Regional **OSRM** + **Photon** Docker stack via declarative proxies, US address abbreviation expansion, one-tap **My Location** via host-proxied `sdk.location.getCurrentPosition()` (works natively on iOS Safari), saved starting presets, One-Way/Round-Trip toggle, and IRS CSV export.
- **Multi-Vehicle Fleet & Tax Center Sync:** 1-to-N service vehicles linked 1-to-1 with GlassExpense ledgers, fuel fill-ups, maintenance records, CSV export, and declarative Schedule C / Part IV mileage sync via `sdk.tax.setContribution()`.

---

## Installing in GlassExpense

### Option 1: Prebuilt GitHub Release (Recommended — No Rebuild Needed)
1. In GlassExpense, open **Settings → Apps & Add-ons → Install Addon**.
2. Paste either:
   - The GitHub repo shorthand: `BryansGlizzy/GE-Automotive` (auto-resolves the latest GitHub Release & `.sha256`), **or**
   - A direct `.tar.gz` release URL from the [Releases](https://github.com/BryansGlizzy/GE-Automotive/releases) page.
3. Review the **Pre-Install Security Check** modal (sandbox tier, requested permissions, declared outbound proxies, SHA-256 checksum), choose **Global** (admin) or **Personal** (per-user, if allowed in Admin Portal), and click **Approve & Install**.
4. Future releases update in 1 click via **Check Updates → Update** (any newly added permissions or proxies trigger a diff approval modal).

### Option 2: Local Development (From Source)
```bash
git clone https://github.com/BryansGlizzy/GE-Automotive.git
cd GE-Automotive
npm install
npm run build            # bundles self-contained dist/client/index.js (zero server code)
```
Point `glassexpense/.env` at your local checkout and restart GlassExpense:
```env
GE_LOCAL_ADDONS=/path/to/GE-Automotive
# Optional self-hosted OSM endpoints (auto-allowlisted by GlassExpense's proxy SSRF guard):
OSM_OSRM_URL=http://localhost:5050
OSM_PHOTON_URL=http://localhost:2322
OSM_REGION=Virginia
```

---

## Building Your Own GlassExpense v2 Addon (Template Guide)

### 1. Security Model (`sandbox: 2`)
GlassExpense v2 addons are **client-only bundles** that execute inside a dedicated opaque-origin iframe (`GET /addons/__sandbox__`):
- **Iframe flags:** `sandbox="allow-scripts allow-forms allow-downloads allow-popups allow-popups-to-escape-sandbox"` (**no** `allow-same-origin`).
- **Strict HTTP CSP:** `default-src 'none'; script-src 'sha256-...' blob:; style-src 'unsafe-inline'; img-src blob: data: <host>; font-src data:; connect-src 'none'; frame-ancestors 'self'`.
- **Zero secret exposure:** Addons cannot read GlassExpense's DOM, `localStorage`, `sessionStorage`, cookies, JWT session token, E2EE `master_key`, or raw `ai_api_key`.
- **Zero arbitrary server code:** Server-side Node.js code (`entry.server`) is **disabled by default** (`ADDON_ALLOW_SERVER_CODE=false`) and strictly forbidden for per-user installs. External APIs go through **declarative proxies** in `ge-addon.json`.
- **Permission-enforced RPC bridge:** Every `sdk.*` call crosses `postMessage` (with zero-copy `ArrayBuffer` transfers for binary files/photos) and is verified against your manifest's `permissions` list on the host before execution.

---

### 2. Repository & Package Layout
```text
my-addon/
├── ge-addon.json              # Manifest: id, version, sandbox: 2, pwa, entry, proxies, permissions
├── package.json               # Bundle React/UI deps directly into dist/client/index.js
├── scripts/
│   └── build.mjs              # esbuild script (outputs dist/client/index.js + --pack tarball)
├── assets/
│   ├── icon-192.png           # Required PNG for iOS & Android Home Screen install
│   ├── icon-512.png           # Required PNG for splash screen & maskable icon
│   └── icon.svg               # Optional vector favicon
├── src/
│   ├── index.tsx              # Exports mount(container, { sdk, addon, subpath })
│   ├── types.ts               # GeAddonSdk TypeScript contract & addon record types
│   ├── lib/                   # Pure client helpers (proxy calls, OCR, timer, host geolocation)
│   └── components/            # UI views
└── .github/workflows/
    └── release.yml            # Builds & publishes <id>-vX.Y.Z.tar.gz + .sha256 on git tag push
```

> **Tarball Safety Rules:** GlassExpense inspects every `.tar.gz` before extraction and **rejects** symlinks, hardlinks, FIFOs, device nodes, or `..` path traversal entries. Package only `ge-addon.json`, `dist/client/`, and `assets/` (see [`scripts/build.mjs`](./scripts/build.mjs)).

---

### 3. Manifest (`ge-addon.json`)
```json
{
  "id": "my-addon",
  "name": "My Addon",
  "shortName": "My App",
  "version": "0.1.0",
  "sandbox": 2,
  "repository": "owner/my-addon",
  "description": "Short description shown in GlassExpense Settings & Apps drawer.",
  "minGeVersion": "2.2.0",
  "routePrefix": "/apps/my-addon",
  "pwa": {
    "themeColor": "#f3f6fb",
    "backgroundColor": "#f3f6fb",
    "description": "Installable standalone PWA description.",
    "icons": [
      { "src": "assets/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any" },
      { "src": "assets/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any" },
      { "src": "assets/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "maskable" },
      { "src": "assets/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
    ]
  },
  "entry": {
    "client": "dist/client/index.js"
  },
  "proxies": {
    "my_api": {
      "baseUrl": "https://api.example.com/v1",
      "methods": ["GET"],
      "cacheTtlSec": 3600
    }
  },
  "permissions": [
    "jobs:read",
    "app_records:read_write"
  ]
}
```

#### Manifest Field Rules
- `id`: lowercase `^[a-z0-9][a-z0-9_-]{0,31}$` (also used as your namespace in `app_records` and `job_attachments`).
- `shortName`: keep ≤ 12 characters (displayed under the iOS/Android Home Screen icon).
- `sandbox`: always set `2` for modern addons (required for per-user installs).
- `repository`: `"owner/repo"` enables 1-click **Check Updates** & automatic `.sha256` verification in GlassExpense.
- `entry.client`: relative path to your bundled ESM module (`dist/client/index.js`). Omit `entry.server`.

---

### 4. Permissions Reference

Declare **only** the permissions your addon actually uses. Users inspect this list before installing, and adding a new permission in a future version triggers an explicit re-approval prompt during updates. Calling an SDK method without its required permission throws an immediate runtime error on the host.

| Permission | SDK Methods / Capabilities Unlocked | Notes |
| :--- | :--- | :--- |
| `jobs:read` | `sdk.jobs.list()`, `sdk.jobs.get(jobId)` | Read decrypted job metadata, notes, and parsed `intake`. |
| `jobs:write_intake` | `sdk.jobs.updateIntake(jobId, { vehicle, fields })` | Merges structured intake fields into `JobBlob.intake` (never wipes notes or existing fields). |
| `jobs:attachments` | `sdk.attachments.list()`, `.upload()`, `.downloadBlobUrl()`, `.remove()` | Also grants `camera` iframe feature; uploaded photos encrypt under `jobKey` and appear in GE **Assets**, **Job Media**, and **Invoicing 2.0**. |
| `expenses:write` | `sdk.expenses.create(jobId, input)` | Creates encrypted expenses/income entries with optional encrypted receipt photo. |
| `invoices:draft` | `sdk.jobs.appendEstimateItems(jobId, items)`, `sdk.jobs.getInvoiceSummary(jobId)`, `sdk.jobs.recordPayment(jobId, payment)` | Appends labor/parts/fee lines (`kind: 'labor' \| 'part' \| 'fee'`) into the job's Invoicing 2.0 Estimate draft and records payments/methods without auto-finalizing estimates. |
| `customers:read` | `sdk.customers.list()`, `.get()`, `.getForJob(jobId)`, `.listSubjects()`, `.listJobHistory()` | Read recurring Customer profiles, saved Garage/Assets, and cross-job service history (job-scoped for technicians). |
| `customers:write` | `sdk.customers.upsert()`, `.upsertSubject()`, `.linkJob()` | Create/enrich recurring Customers and save newly scanned VINs, plates, mileage, or added vehicles back to the customer's Garage. |
| `app_records:read_write` | `sdk.records.list()`, `.put()`, `.remove()`, `sdk.jobs.setAddonCard()` | Encrypted JSON KV storage in `app_records` strictly namespaced to your `addonId` (`scopeType`: `'user' \| 'job' \| 'org'`). |
| `orgs:read` | `sdk.orgs.list()`, `.listMembers(orgId)`, `.listAssignments(orgId, jobId?)` | Read organization teams and job assignments. |
| `tax:provide_mileage` | `sdk.tax.setContribution(taxYear, data)` | Publishes declarative encrypted mileage/vehicle totals read natively by GlassExpense's **Tax Center**. Also permits `sdk.location.getCurrentPosition()`. |
| `ai:vision` | `sdk.ai.getSettings()`, `sdk.ai.vision({ image, prompt, json })`, `sdk.ai.ocrTextLocal(file)` | Runs multimodal AI Vision via GlassExpense's host relay without exposing the user's `ai_api_key`, plus self-hosted on-device `tesseract.js` OCR. |
| `camera` | Delegates `allow="camera"` on the sandbox iframe | Declare alongside `jobs:attachments` / `ai:vision` when capturing photos. |
| `geolocation` | `sdk.location.getCurrentPosition(opts)` + `allow="geolocation"` | Runs Geolocation on the top-level host origin so iOS Safari site permissions work seamlessly inside the sandbox iframe. |

---

### 5. Declarative Outbound Proxies (`manifest.proxies`)

Because the sandbox iframe enforces `connect-src 'none'`, **all external HTTP requests** must be declared under `proxies` in `ge-addon.json` and called via `sdk.proxyFetch(proxyName, subpath, init)`.

GlassExpense's server proxy enforces:
- **Strict SSRF protection:** Public hosts must use `https://`, contain no embedded credentials, reject redirects (`redirect: 'error'`), and resolve only to public IPs.
- **Self-hosted LAN/localhost services:** Plain `http://` and private IPs are allowed **only** when explicitly allowlisted in the server's `.env` (`ADDON_ALLOWED_LOCAL_HOSTS`, which auto-includes `OSM_OSRM_URL` and `OSM_PHOTON_URL`).
- **Safe env binding:** `baseUrlEnv` may only reference operator-approved non-secret variables (`OSM_OSRM_URL`, `OSM_PHOTON_URL`) — secret variables like `JWT_SECRET` or `SMTP_PASS` are strictly rejected.
- **5 MB response cap & rate limiting** (120 req/min per user/addon).

| Proxy Rule Property | Type | Description |
| :--- | :--- | :--- |
| `baseUrl` | `string` | Fixed HTTPS origin + optional base path (e.g. `"https://vpic.nhtsa.dot.gov/api"`). |
| `baseUrlEnv` | `string` | Safe operator `.env` key providing the base URL (`"OSM_OSRM_URL"` or `"OSM_PHOTON_URL"`). |
| `fallbackUrl` | `string` | Fallback HTTPS URL used when `baseUrlEnv` is unset. |
| `methods` | `('GET' \| 'POST')[]` | Allowed HTTP methods (defaults to `["GET"]`). |
| `cacheTtlSec` | `number` | Optional in-memory `GET` response cache TTL in seconds (max `86400`). |
| `allowCustomBaseUrl` | `boolean` | Allows user-supplied override URL via `overrideBaseUrl` (still SSRF-checked against HTTPS/public or `ADDON_ALLOWED_LOCAL_HOSTS`). |
| `userAgent` | `string` | Optional custom `User-Agent` header sent upstream. |

Example call from client code:
```ts
const decoded = await sdk.proxyFetch('nhtsa', `vehicles/DecodeVinValuesExtended/${vin}`, {
  query: { format: 'json' },
});
```

---

### 6. Client Entrypoint (`src/index.tsx`) & `GeAddonSdk`

Bundle React (or your UI library of choice) directly into `dist/client/index.js` as a self-contained ESM bundle (`format: 'esm'`, `bundle: true` — see [`scripts/build.mjs`](./scripts/build.mjs)) and export `mount(container, { sdk, addon, subpath })`:

```tsx
import React from 'react';
import { createRoot } from 'react-dom/client';
import type { GeAddonSdk } from './types';

export function App({ sdk }: { sdk: GeAddonSdk }) {
  return (
    <header>
      {/* Addon icon & Back-to-GlassExpense button (inlined as data: URLs by host) */}
      <img src={sdk.host?.addonIconUrl} alt="My Addon" width={36} height={36} />
      <a href={sdk.host?.homeUrl || '/dashboard'} title="Back to GlassExpense">
        <img src={sdk.host?.iconUrl} alt="GlassExpense" width={20} height={20} />
      </a>
    </header>
  );
}

export function mount(container: HTMLElement, props: { sdk: GeAddonSdk; addon?: any; subpath?: string }) {
  const root = createRoot(container);
  root.render(<App sdk={props.sdk} />);
  return () => root.unmount();
}

export default { App, mount };
```

#### Complete `GeAddonSdk` Surface
- `sdk.addonId`, `sdk.user` (`{ id, username }`)
- `sdk.host` — `{ name, homeUrl, iconUrl, addonIconUrl }` (`iconUrl` and `addonIconUrl` are pre-inlined as `data:` URLs by the host so they always render inside the opaque-origin iframe, even offline; relative `<a href="/...">` links are automatically intercepted to navigate GlassExpense cleanly)
- `sdk.jobs` — `list()`, `get(jobId)`, `updateIntake(jobId, patch)`, `appendEstimateItems(jobId, items)`, `getInvoiceSummary(jobId)`, `recordPayment(jobId, input)`, `setAddonCard(jobId, card)`
- `sdk.customers` — `list(query?)`, `get(customerId)`, `getForJob(jobId)`, `upsert(input)`, `listSubjects(customerId, kind?)`, `upsertSubject(customerId, subject)`, `linkJob(jobId, customerId, subjectIds?)`, `listJobHistory(customerId, subjectId?)`
- `sdk.attachments` — `list(jobId, opts?)`, `upload(jobId, file, opts?)`, `downloadBlobUrl(jobId, attachment)`, `remove(jobId, attachmentId)`
- `sdk.records` — `list(scopeType, scopeId, recordType?)`, `put({ id?, scopeType, scopeId, recordType, data })`, `remove(id)`
- `sdk.expenses` — `create(jobId, { amount, description, entry_type?, date?, tagIds?, receiptFile? })`
- `sdk.orgs` — `list()`, `listMembers(orgId)`, `listAssignments(orgId, jobId?)`
- `sdk.ai` — `getSettings()`, `vision({ image, prompt, json? })`, `ocrTextLocal(file)`
- `sdk.tax` — `setContribution(taxYear, { businessMiles?, vehicles? })`
- `sdk.location` — `getCurrentPosition({ enableHighAccuracy?, timeout?, maximumAge? })`
- `sdk.proxyFetch(proxyName, subpath?, init?)` & `sdk.getProxyEnv()`

---

### 7. Standalone Mobile PWA & Sandbox Gotchas (Learn from Our Production Fixes!)

1. **Always use `sdk.location.getCurrentPosition()` for geolocation:** iOS Safari/WebKit rejects `navigator.geolocation` inside opaque-origin iframes even when site permissions are enabled. `sdk.location.getCurrentPosition()` executes on the top-level GlassExpense origin so Safari's permission grant applies cleanly.
2. **Always use `sdk.host.iconUrl` and `sdk.host.addonIconUrl` for header icons:** Relative paths like `/addons/.../icon-192.png` fail inside opaque-origin iframes; the host pre-fetches and inlines both icons as `data:` URLs.
3. **Always ship PNG icons (`192x192` + `512x512`, `any` + `maskable`) in `assets/`:** iOS Safari ignores SVGs for Home Screen tiles. Keep artwork centered inside the inner ~75–80% safe zone for Android adaptive crops.
4. **Never call `window.open(blobUrl, '_blank')` after an `await`:** iOS Safari and standalone PWAs block async popups. Render decrypted photos/receipts in an in-app modal/lightbox with explicit user-tapped **Open** / **Save** controls.
5. **Respect on-device OCR settings & resize mobile photos:** Check `sdk.ai.getSettings()?.use_on_device_ai` before calling `sdk.ai.vision()`, and resize large camera captures to JPEG (≤ 1600px) before passing them to `sdk.ai.ocrTextLocal(file)`.
6. **Do not rely on `localStorage` for durable state:** Inside an opaque-origin iframe, `localStorage` may throw `SecurityError` or be ephemeral. Wrap theme preferences in `try/catch` and store all real user/app settings encrypted via `sdk.records.put({ scopeType: 'user', scopeId: sdk.user.id, ... })`.
7. **Publish declarative summaries for Job pages & Tax Center:** Use `sdk.jobs.setAddonCard()` and `sdk.tax.setContribution()` so GlassExpense renders your job cards and tax totals natively without loading addon JS outside your iframe.

---

## Publishing Releases (Automated via GitHub Actions)

> **Important (Agents & Contributors):** Pushing to `main` alone does **not** trigger a new GitHub Release or 1-click update in GlassExpense. [`.github/workflows/release.yml`](./.github/workflows/release.yml) only runs on `v*` tags (or manual `workflow_dispatch`). Whenever shipping code changes to `GE-Automotive`, **always complete all steps below and verify the workflow run**:

1. Bump `"version"` in both [`ge-addon.json`](./ge-addon.json) and [`package.json`](./package.json) (must match the `vX.Y.Z` tag).
2. Verify cleanly locally (and remove the local archive afterward so tarballs are not committed):
   ```bash
   npm run lint
   npm run package:release   # verifies dist/client/index.js + ge-automotive-vX.Y.Z.tar.gz + .sha256
   rm -f ge-automotive-v*.tar.gz ge-automotive-v*.tar.gz.sha256
   ```
3. Commit & push to `main`, then create and push a matching annotated `v*` tag:
   ```bash
   git tag -a v0.3.3 -m "v0.3.3: release summary"
   git push origin main
   git push origin v0.3.3
   ```
4. **Verify GitHub Actions & Release Assets:** Confirm [`.github/workflows/release.yml`](./.github/workflows/release.yml) succeeds and attaches both `ge-automotive-vX.Y.Z.tar.gz` and `ge-automotive-vX.Y.Z.tar.gz.sha256` to the GitHub Release (required for GlassExpense 1-click **Check Updates → Update**):
   ```bash
   gh run list -R BryansGlizzy/GE-Automotive --workflow=release.yml --limit 3
   gh run watch -R BryansGlizzy/GE-Automotive --exit-status
   gh release view v0.3.3 -R BryansGlizzy/GE-Automotive --json tagName,assets
   ```

---

## Self-Hosted OpenStreetMap Stack (Docker / OrbStack)
```bash
./docker/prepare-virginia-osm.sh
docker compose -f docker/docker-compose.osm.yml up -d
```
- **OSRM (Virginia driving routes):** `http://localhost:5050`
- **Photon (US address geocoding):** `http://localhost:2322`
- Configure via `OSM_OSRM_URL` / `OSM_PHOTON_URL` / `OSM_REGION` in `glassexpense/.env` (automatically allowlisted by GlassExpense's SSRF guard) or override per user in **Trips → OSM Settings**.
