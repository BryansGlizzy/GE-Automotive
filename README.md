# GE Automotive (GlassExpense Sandboxed v2 Addon)

Mobile-first **Apple-style Liquid Glass** PWA (light-mode first with dark-mode toggle) that runs inside GlassExpense's **opaque-origin iframe sandbox** at `/apps/automotive` (or `/apps/u/<token>` for personal user installs) with **zero server-side JS** — using GlassExpense's declarative SSRF-guarded proxies for NHTSA & OpenStreetMap and `sdk.ai.vision()` for private BYOK Vision OCR.

## Features
- **Jobs & Dispatch:** Active GlassExpense Jobs with status stages (`Scheduled → En Route → Diagnosing → In Progress → Completed`), one-tap Maps navigation, and an **In-Job Trip & Booking Dispatch** pane pulling customer address, vehicle, services, parts policy, and preferred window directly from GE intake.
- **VIN / License Plate / Odometer OCR + NHTSA Decode:** AI Vision primary (via GlassExpense BYOK AI settings) with local `tesseract.js` fallback and free **NHTSA vPIC** VIN decoding, syncing straight into GE `JobBlob.intake` and Invoicing 2.0.
- **Encrypted Job Photos:** Multi-photo capture (`VIN`, `Plate`, `Before`, `During`, `After`, `Diagnostic`) encrypted client-side with `jobKey` via `job_attachments`, and selectable directly inside GlassExpense's Invoicing 2.0 preview, print view, and PDF/email exports.
- **Parts & Labor → GE Estimate Draft:** Logs parts (creating GE Job expenses with optional receipt photos) and labor hours directly into GE's Invoicing 2.0 Estimate draft.
- **Point-to-Point Mileage (Self-Hosted OpenStreetMap):** Regional **OSRM** + **Photon** Docker stack with automatic US/Google Maps address abbreviation expansion, one-tap **My Location** approximate self-locate (reverse geocoded via Photon/Nominatim), saved starting presets, One-Way/Round-Trip toggle, and IRS CSV export.
- **Multi-Vehicle Fleet & Tax Center Sync:** 1-to-N service vehicles linked 1-to-1 with GE Vehicle Expense ledgers, Fuel Fill-ups (gallons, \$/gal, MPG, receipt), Maintenance records, Fleet CSV export, and automatic Schedule C mileage & Part IV sync into GlassExpense's Tax Center.

---

## Two Ways to Install in GlassExpense

### Option 1: Prebuilt Runtime Release (Recommended for Production / Docker)
No Node toolchain or GlassExpense rebuild required!
1. Go to the [Releases](https://github.com/BryansGlizzy/GE-Automotive/releases) page and copy the `.tar.gz` URL (and optional SHA-256 from `.sha256`).
2. In GlassExpense, open **Settings → Apps & Addons → Install Prebuilt Addon**, paste the URL + SHA-256, and click **Install Addon**.
   - Or via CLI inside `glassexpense`:
     ```bash
     npm run addon:install -- https://github.com/BryansGlizzy/GE-Automotive/releases/download/v0.1.0/ge-automotive-v0.1.0.tar.gz <sha256>
     ```

### Option 2: Build from Source (Development / Customization)
```bash
git clone https://github.com/BryansGlizzy/GE-Automotive.git
cd GE-Automotive
npm install
npm run build            # compiles dist/client/index.js & dist/server/index.js
```
Then point `glassexpense/.env` at the folder:
```env
GE_LOCAL_ADDONS=/path/to/GE-Automotive
OSM_OSRM_URL=http://localhost:5050
OSM_PHOTON_URL=http://localhost:2322
```

---

## Publishing a New Release (Automated via GitHub Actions)
1. Bump `"version"` in `ge-addon.json` and `package.json`.
2. Commit & push to `main`, then push a matching version tag:
   ```bash
   git tag v0.1.0
   git push origin v0.1.0
   ```
3. `.github/workflows/release.yml` automatically typechecks, builds `ge-automotive-v0.1.0.tar.gz` + `.sha256`, and publishes them to **GitHub Releases**.

---

## Self-Hosted OpenStreetMap Stack (Docker / OrbStack)
```bash
./docker/prepare-virginia-osm.sh
docker compose -f docker/docker-compose.osm.yml up -d
```
- **OSRM (Virginia driving routes):** `http://localhost:5050`
- **Photon (US address geocoding):** `http://localhost:2322`
- Configurable anytime via `.env` or **Trips → ⚙️ OSM Settings** (includes optional Nominatim dev fallback).
