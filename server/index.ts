import type { Router } from 'express';

/**
 * GE-Automotive server router mounted at `/api/addons/automotive/*`.
 * All routes are automatically protected by GlassExpense's JWT session middleware.
 *
 * Endpoints:
 *   GET  /vin/:vin      — Free NHTSA vPIC VIN decoder proxy (with 24h in-memory cache)
 *   POST /ocr           — AI Vision multimodal extraction (VIN, plate, state, odometer)
 *   GET  /osm/config    — Returns configured .env OSM defaults (OSRM + Photon)
 *   POST /osm/geocode   — Geocodes / autocompletes addresses via self-hosted Photon (or public dev fallback)
 *   POST /osm/route     — Computes point-to-point road driving distance (miles) via self-hosted OSRM
 */

const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
const vinCache = new Map<string, { at: number; data: any }>();
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

const PUBLIC_NOMINATIM_URL = 'https://nominatim.openstreetmap.org';
const PUBLIC_OSRM_URL = 'https://router.project-osrm.org';
// Virginia center bias for Photon autocomplete
const VA_LAT = 37.5407;
const VA_LON = -77.4360;

function pick(obj: Record<string, any>, key: string): string {
  const v = obj?.[key];
  if (typeof v !== 'string') return '';
  const t = v.trim();
  return t && t.toLowerCase() !== 'not applicable' ? t : '';
}

function formatEngine(r: Record<string, any>): string {
  const disp = pick(r, 'DisplacementL');
  const cyl = pick(r, 'EngineCylinders');
  const cfg = pick(r, 'EngineConfiguration');
  const fuel = pick(r, 'FuelTypePrimary');
  const parts: string[] = [];
  if (disp) parts.push(`${Number(disp).toFixed(1)}L`);
  if (cyl) parts.push(cfg && /v/i.test(cfg) ? `V${cyl}` : `${cyl}-Cyl`);
  if (fuel && !/gasoline/i.test(fuel)) parts.push(fuel);
  return parts.join(' ');
}

function cleanHttpUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const t = raw.trim().replace(/\/+$/, '');
  return /^https?:\/\/[a-zA-Z0-9._:-]+(\/[^\s]*)?$/.test(t) ? t : '';
}

async function geocodePhoton(query: string, photonBase: string): Promise<Array<{ label: string; lat: number; lon: number }>> {
  const url = `${photonBase}/api?q=${encodeURIComponent(query)}&limit=5&lat=${VA_LAT}&lon=${VA_LON}`;
  const resp = await fetch(url, {
    headers: { 'User-Agent': 'GE-Automotive/1.0 (dev@futurelabz.dev)' },
    signal: AbortSignal.timeout(5_000),
  });
  if (!resp.ok) throw new Error(`Photon returned HTTP ${resp.status}`);
  const json: any = await resp.json();
  const features = Array.isArray(json?.features) ? json.features : [];
  return features
    .map((f: any) => {
      const coords = f?.geometry?.coordinates;
      const p = f?.properties || {};
      if (!Array.isArray(coords) || coords.length < 2) return null;
      const street = [p.housenumber, p.street || p.name].filter(Boolean).join(' ');
      const label = [street, p.city || p.town || p.village, p.state, p.postcode].filter(Boolean).join(', ');
      return { label: label || query, lon: Number(coords[0]), lat: Number(coords[1]) };
    })
    .filter((x: any): x is { label: string; lat: number; lon: number } => Boolean(x && Number.isFinite(x.lat) && Number.isFinite(x.lon)));
}

async function geocodeNominatim(query: string): Promise<Array<{ label: string; lat: number; lon: number }>> {
  const url = `${PUBLIC_NOMINATIM_URL}/search?format=json&limit=5&countrycodes=us&q=${encodeURIComponent(query)}`;
  const resp = await fetch(url, {
    headers: { 'User-Agent': 'GE-Automotive/1.0 (dev@futurelabz.dev)' },
    signal: AbortSignal.timeout(8_000),
  });
  if (!resp.ok) throw new Error(`Nominatim returned HTTP ${resp.status}`);
  const rows: any[] = await resp.json();
  if (!Array.isArray(rows)) return [];
  return rows
    .map((r: any) => ({ label: String(r.display_name || query), lat: Number(r.lat), lon: Number(r.lon) }))
    .filter(x => Number.isFinite(x.lat) && Number.isFinite(x.lon));
}

const US_SUFFIXES: Record<string, string> = {
  ST: 'Street', RD: 'Road', DR: 'Drive', LN: 'Lane', BLVD: 'Boulevard', AVE: 'Avenue',
  CT: 'Court', CIR: 'Circle', PL: 'Place', PKWY: 'Parkway', HWY: 'Highway', TRL: 'Trail',
  TER: 'Terrace', SQ: 'Square', PT: 'Point', CV: 'Cove', LOOP: 'Loop', PASS: 'Pass',
  PIKE: 'Pike', TPKE: 'Turnpike', EXPY: 'Expressway', FWY: 'Freeway',
};
const US_DIRS: Record<string, string> = {
  NE: 'Northeast', NW: 'Northwest', SE: 'Southeast', SW: 'Southwest',
  N: 'North', S: 'South', E: 'East', W: 'West',
};

/**
 * Expands Google Maps / USPS abbreviations (e.g. "4844 Nelms Ln NE, Roanoke, VA 24019")
 * into OpenStreetMap's canonical form ("4844 Nelms Lane Northeast, Roanoke, Virginia 24019")
 * so self-hosted Photon matches US addresses accurately.
 */
function expandUsAddress(raw: string): string {
  const cleaned = raw.replace(/,?\s*(USA|United States)$/i, '').trim();
  const parts = cleaned.split(',');
  if (parts.length === 0) return cleaned;

  // Expand street suffixes & compass directionals in the first (street) segment
  parts[0] = parts[0].replace(/\b([A-Za-z]+)\.?\b/g, (m, word) => {
    const up = word.toUpperCase();
    if (US_SUFFIXES[up]) return US_SUFFIXES[up];
    if (US_DIRS[up]) return US_DIRS[up];
    return m;
  });

  // Expand ", VA" / " VA 24019" -> "Virginia" in trailing segments
  for (let i = 1; i < parts.length; i++) {
    parts[i] = parts[i].replace(/\bVA\b/i, 'Virginia');
  }

  return parts.join(',').replace(/\s+/g, ' ').trim();
}

async function geocodeAddress(
  query: string,
  photonBase: string,
  allowPublicFallback: boolean,
): Promise<{ results: Array<{ label: string; lat: number; lon: number }>; provider: string }> {
  const expanded = expandUsAddress(query);
  const withoutZip = expanded.replace(/\b\d{5}(?:-\d{4})?\b/g, '').replace(/,\s*$/, '').replace(/\s+/g, ' ').trim();

  if (photonBase) {
    try {
      const candidates = Array.from(new Set([expanded, withoutZip, query].filter(s => s.length >= 3)));
      for (const candidate of candidates) {
        const results = await geocodePhoton(candidate, photonBase);
        if (results.length > 0) {
          return { results, provider: 'self_hosted_photon' };
        }
      }
    } catch (err) {
      if (!allowPublicFallback) throw err;
    }
  }
  if (!allowPublicFallback) {
    return { results: [], provider: 'self_hosted_photon' };
  }
  const results = await geocodeNominatim(query);
  if (results.length > 0) return { results, provider: 'public_nominatim' };
  if (expanded !== query) {
    const expRes = await geocodeNominatim(expanded);
    return { results: expRes, provider: 'public_nominatim' };
  }
  return { results: [], provider: 'public_nominatim' };
}

export default function registerAddonRouter(router: Router) {
  // ── NHTSA vPIC Free VIN Decoder Proxy ─────────────────────────────────────
  router.get('/vin/:vin', async (req, res) => {
    const vin = String(req.params.vin || '').trim().toUpperCase();
    if (!VIN_RE.test(vin)) {
      return res.status(400).json({ error: 'VIN must be 17 alphanumeric characters (excluding I, O, Q).' });
    }

    const hit = vinCache.get(vin);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
      return res.json(hit.data);
    }

    try {
      const url = `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValuesExtended/${encodeURIComponent(vin)}?format=json`;
      const resp = await fetch(url, { signal: AbortSignal.timeout(12_000) });
      if (!resp.ok) return res.status(502).json({ error: `NHTSA API returned HTTP ${resp.status}` });
      const json: any = await resp.json();
      const r = json?.Results?.[0] || {};
      const data = {
        vin,
        year: pick(r, 'ModelYear'),
        make: pick(r, 'Make'),
        model: pick(r, 'Model'),
        trim: pick(r, 'Trim'),
        engine: formatEngine(r),
        bodyClass: pick(r, 'BodyClass'),
        driveType: pick(r, 'DriveType'),
        fuelType: pick(r, 'FuelTypePrimary'),
        errorCode: pick(r, 'ErrorCode'),
        errorText: pick(r, 'ErrorText'),
      };
      if (vinCache.size > 500) vinCache.clear();
      vinCache.set(vin, { at: Date.now(), data });
      res.json(data);
    } catch (err: any) {
      res.status(502).json({ error: err?.message || 'Could not reach NHTSA VIN decoder' });
    }
  });

  // ── AI Vision OCR Proxy (Primary; client falls back to local Tesseract) ───
  router.post('/ocr', async (req, res) => {
    try {
      const { imageBase64, mimeType, target, profile } = req.body ?? {};
      if (typeof imageBase64 !== 'string' || imageBase64.length < 32 || imageBase64.length > 8_000_000) {
        return res.status(400).json({ error: 'Valid imageBase64 is required' });
      }
      const baseUrl = String(profile?.base_url || process.env.AI_BASE_URL || '').trim().replace(/\/+$/, '');
      const apiKey = String(profile?.api_key || process.env.AI_API_KEY || '').trim();
      const model = String(profile?.model || process.env.AI_MODEL || 'gpt-4o-mini').trim();
      if (!baseUrl || !apiKey) {
        return res.status(503).json({ error: 'AI Vision is not configured in GlassExpense Settings → AI & OCR', fallback: true });
      }

      const safeMime = /^image\/(jpeg|png|webp)$/.test(String(mimeType || '')) ? mimeType : 'image/jpeg';
      const prompt = [
        'You are an automotive technician OCR assistant. Extract vehicle identifiers from this photo.',
        target ? `Focus specifically on: ${String(target).slice(0, 40)}.` : '',
        'Return ONLY a JSON object with optional string keys: "vin" (17-char uppercase, no I/O/Q), "license_plate" (uppercase alphanumeric), "state" (2-letter US state if visible), "odometer" (digits only). Omit keys you cannot read clearly.',
      ].filter(Boolean).join(' ');

      const endpoint = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: `data:${safeMime};base64,${imageBase64}` } },
              ],
            },
          ],
        }),
        signal: AbortSignal.timeout(25_000),
      });

      if (!resp.ok) {
        return res.status(502).json({ error: `AI Vision endpoint returned HTTP ${resp.status}`, fallback: true });
      }
      const json: any = await resp.json();
      const rawText = json?.choices?.[0]?.message?.content || '{}';
      const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
      const parsed = JSON.parse(cleaned);
      res.json({
        source: 'ai_vision',
        vin: typeof parsed.vin === 'string' ? parsed.vin.toUpperCase().replace(/[^A-HJ-NPR-Z0-9]/g, '').slice(0, 17) : '',
        license_plate: typeof parsed.license_plate === 'string' ? parsed.license_plate.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12) : '',
        state: typeof parsed.state === 'string' ? parsed.state.toUpperCase().slice(0, 2) : '',
        odometer: typeof parsed.odometer === 'string' || typeof parsed.odometer === 'number'
          ? String(parsed.odometer).replace(/[^0-9]/g, '').slice(0, 7)
          : '',
      });
    } catch (err: any) {
      res.status(502).json({ error: err?.message || 'AI Vision OCR failed', fallback: true });
    }
  });

  // ── Self-Hosted OpenStreetMap (OSRM + Photon) Proxies ─────────────────────
  router.get('/osm/config', (_req, res) => {
    res.json({
      osrmUrl: cleanHttpUrl(process.env.OSM_OSRM_URL),
      photonUrl: cleanHttpUrl(process.env.OSM_PHOTON_URL),
      region: process.env.OSM_REGION || 'Virginia',
    });
  });

  router.post('/osm/geocode', async (req, res) => {
    try {
      const q = String(req.body?.query || '').trim().slice(0, 250);
      if (q.length < 3) return res.json({ results: [] });
      const allowPublic = req.body?.allowPublicFallback !== false;
      const photonBase = cleanHttpUrl(req.body?.photonUrl) || cleanHttpUrl(process.env.OSM_PHOTON_URL);
      const { results, provider } = await geocodeAddress(q, photonBase, allowPublic);
      res.json({ results, provider });
    } catch (err: any) {
      res.status(502).json({ error: err?.message || 'Address geocoding failed' });
    }
  });

  router.post('/osm/reverse', async (req, res) => {
    try {
      const lat = Number(req.body?.lat);
      const lon = Number(req.body?.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
        return res.status(400).json({ error: 'Valid lat and lon coordinates are required' });
      }
      const allowPublic = req.body?.allowPublicFallback !== false;
      const photonBase = cleanHttpUrl(req.body?.photonUrl) || cleanHttpUrl(process.env.OSM_PHOTON_URL);

      if (photonBase) {
        try {
          const resp = await fetch(`${photonBase}/reverse?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&limit=1`, {
            headers: { 'User-Agent': 'GE-Automotive/1.0 (dev@futurelabz.dev)' },
            signal: AbortSignal.timeout(5_000),
          });
          if (resp.ok) {
            const json: any = await resp.json();
            const f = Array.isArray(json?.features) ? json.features[0] : null;
            const p = f?.properties || {};
            const street = [p.housenumber, p.street || p.name].filter(Boolean).join(' ');
            const label = [street, p.city || p.town || p.village, p.state, p.postcode].filter(Boolean).join(', ');
            if (label) return res.json({ label, lat, lon, provider: 'self_hosted_photon' });
          }
        } catch {
          if (!allowPublic) {
            return res.json({ label: `${lat.toFixed(5)}, ${lon.toFixed(5)}`, lat, lon, provider: 'coords' });
          }
        }
      }

      if (allowPublic) {
        try {
          const resp = await fetch(`${PUBLIC_NOMINATIM_URL}/reverse?format=json&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`, {
            headers: { 'User-Agent': 'GE-Automotive/1.0 (dev@futurelabz.dev)' },
            signal: AbortSignal.timeout(8_000),
          });
          if (resp.ok) {
            const row: any = await resp.json();
            const a = row?.address || {};
            const street = [a.house_number, a.road].filter(Boolean).join(' ');
            const city = a.city || a.town || a.village || a.hamlet || a.county;
            const shortLabel = [street, city, a.state, a.postcode].filter(Boolean).join(', ');
            const label = shortLabel || String(row?.display_name || '');
            if (label) return res.json({ label, lat, lon, provider: 'public_nominatim' });
          }
        } catch { /* fall through to coords */ }
      }

      res.json({ label: `${lat.toFixed(5)}, ${lon.toFixed(5)}`, lat, lon, provider: 'coords' });
    } catch (err: any) {
      res.status(502).json({ error: err?.message || 'Reverse geocoding failed' });
    }
  });

  router.post('/osm/route', async (req, res) => {
    try {
      const b = req.body ?? {};
      const allowPublic = b.allowPublicFallback !== false;
      const photonBase = cleanHttpUrl(b.photonUrl) || cleanHttpUrl(process.env.OSM_PHOTON_URL);
      const osrmBase = cleanHttpUrl(b.osrmUrl) || cleanHttpUrl(process.env.OSM_OSRM_URL) || (allowPublic ? PUBLIC_OSRM_URL : '');

      if (!osrmBase) {
        return res.status(503).json({ error: 'OSM OSRM URL is not configured. Set OSM_OSRM_URL or enable public dev fallback in OSM Settings.' });
      }

      let fromLat = Number(b.fromLat), fromLon = Number(b.fromLon);
      let toLat = Number(b.toLat), toLon = Number(b.toLon);
      let fromLabel = String(b.fromAddress || '').trim();
      let toLabel = String(b.toAddress || '').trim();

      const parseCoords = (s: string): { lat: number; lon: number } | null => {
        const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(s);
        if (!m) return null;
        const la = Number(m[1]), lo = Number(m[2]);
        return Number.isFinite(la) && Number.isFinite(lo) && la >= -90 && la <= 90 && lo >= -180 && lo <= 180 ? { lat: la, lon: lo } : null;
      };

      if (!Number.isFinite(fromLat) || !Number.isFinite(fromLon)) {
        if (!fromLabel) return res.status(400).json({ error: 'Starting address is required' });
        const direct = parseCoords(fromLabel);
        if (direct) {
          fromLat = direct.lat; fromLon = direct.lon;
        } else {
          const { results: hits } = await geocodeAddress(fromLabel, photonBase, allowPublic);
          if (!hits[0]) return res.status(404).json({ error: `Could not locate starting address: "${fromLabel}"` });
          fromLat = hits[0].lat; fromLon = hits[0].lon; fromLabel = hits[0].label;
        }
      }

      if (!Number.isFinite(toLat) || !Number.isFinite(toLon)) {
        if (!toLabel) return res.status(400).json({ error: 'Destination address is required' });
        const direct = parseCoords(toLabel);
        if (direct) {
          toLat = direct.lat; toLon = direct.lon;
        } else {
          const { results: hits } = await geocodeAddress(toLabel, photonBase, allowPublic);
          if (!hits[0]) return res.status(404).json({ error: `Could not locate destination address: "${toLabel}"` });
          toLat = hits[0].lat; toLon = hits[0].lon; toLabel = hits[0].label;
        }
      }

      const routeUrl = `${osrmBase}/route/v1/driving/${fromLon},${fromLat};${toLon},${toLat}?overview=false`;
      const resp = await fetch(routeUrl, {
        headers: { 'User-Agent': 'GE-Automotive-GlassExpense/1.0' },
        signal: AbortSignal.timeout(12_000),
      });
      if (!resp.ok) return res.status(502).json({ error: `OSRM returned HTTP ${resp.status}` });
      const json: any = await resp.json();
      const route = json?.routes?.[0];
      if (!route || typeof route.distance !== 'number') {
        return res.status(404).json({ error: 'No driving route found between those addresses' });
      }

      const oneWayMiles = Math.round((route.distance / 1609.344) * 10) / 10;
      const oneWayMinutes = Math.round(route.duration / 60);

      res.json({
        oneWayMiles,
        roundTripMiles: Math.round(oneWayMiles * 2 * 10) / 10,
        oneWayMinutes,
        from: { label: fromLabel, lat: fromLat, lon: fromLon },
        to: { label: toLabel, lat: toLat, lon: toLon },
        provider: osrmBase === PUBLIC_OSRM_URL ? 'public_osrm' : 'self_hosted',
      });
    } catch (err: any) {
      res.status(502).json({ error: err?.message || 'Route calculation failed' });
    }
  });
}
