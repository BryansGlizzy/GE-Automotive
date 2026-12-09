import type { GeAddonSdk, OsmSettingsRecord } from '../types';

const VA_LAT = 37.5407;
const VA_LON = -77.4360;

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

export function expandUsAddress(raw: string): string {
  const cleaned = raw.replace(/,?\s*(USA|United States)$/i, '').trim();
  const parts = cleaned.split(',');
  if (parts.length === 0) return cleaned;
  parts[0] = parts[0].replace(/\b([A-Za-z]+)\.?\b/g, (m, word) => {
    const up = word.toUpperCase();
    if (US_SUFFIXES[up]) return US_SUFFIXES[up];
    if (US_DIRS[up]) return US_DIRS[up];
    return m;
  });
  for (let i = 1; i < parts.length; i++) {
    parts[i] = parts[i].replace(/\bVA\b/i, 'Virginia');
  }
  return parts.join(',').replace(/\s+/g, ' ').trim();
}

export function parseCoordsString(s: string): { lat: number; lon: number } | null {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(s);
  if (!m) return null;
  const la = Number(m[1]), lo = Number(m[2]);
  return Number.isFinite(la) && Number.isFinite(lo) && la >= -90 && la <= 90 && lo >= -180 && lo <= 180
    ? { lat: la, lon: lo }
    : null;
}

export async function getOsmEnv(sdk: GeAddonSdk): Promise<{ osrmUrl: string; photonUrl: string; region: string }> {
  try {
    const env = await sdk.getProxyEnv();
    return { osrmUrl: env.osrmUrl || '', photonUrl: env.photonUrl || '', region: env.region || 'Virginia' };
  } catch {
    return { osrmUrl: '', photonUrl: '', region: 'Virginia' };
  }
}

async function queryPhoton(
  sdk: GeAddonSdk,
  query: string,
  overrideBaseUrl?: string,
): Promise<Array<{ label: string; lat: number; lon: number }>> {
  const json: any = await sdk.proxyFetch('photon', 'api', {
    query: { q: query, limit: 5, lat: VA_LAT, lon: VA_LON },
    ...(overrideBaseUrl ? { overrideBaseUrl } : {}),
  });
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

async function queryNominatim(sdk: GeAddonSdk, query: string): Promise<Array<{ label: string; lat: number; lon: number }>> {
  const rows: any[] = await sdk.proxyFetch('nominatim', 'search', {
    query: { format: 'json', limit: 5, countrycodes: 'us', q: query },
  });
  if (!Array.isArray(rows)) return [];
  return rows
    .map((r: any) => ({ label: String(r.display_name || query), lat: Number(r.lat), lon: Number(r.lon) }))
    .filter(x => Number.isFinite(x.lat) && Number.isFinite(x.lon));
}

export async function geocodeAddress(
  sdk: GeAddonSdk,
  query: string,
  osmSettings?: Pick<OsmSettingsRecord, 'photonUrl' | 'allowPublicFallback'>,
): Promise<{ results: Array<{ label: string; lat: number; lon: number }>; provider: string }> {
  const q = query.trim().slice(0, 250);
  if (q.length < 3) return { results: [], provider: 'none' };
  const allowPublic = osmSettings?.allowPublicFallback !== false;
  const customPhoton = osmSettings?.photonUrl?.trim() || undefined;
  const expanded = expandUsAddress(q);
  const withoutZip = expanded.replace(/\b\d{5}(?:-\d{4})?\b/g, '').replace(/,\s*$/, '').replace(/\s+/g, ' ').trim();

  // 1. Try self-hosted Photon first (when env or user URL is configured)
  try {
    const env = await getOsmEnv(sdk);
    if (customPhoton || env.photonUrl) {
      const candidates = Array.from(new Set([expanded, withoutZip, q].filter(s => s.length >= 3)));
      for (const candidate of candidates) {
        const results = await queryPhoton(sdk, candidate, customPhoton);
        if (results.length > 0) return { results, provider: 'self_hosted_photon' };
      }
    }
  } catch (err) {
    if (!allowPublic) throw err;
  }

  if (!allowPublic) return { results: [], provider: 'self_hosted_photon' };

  const results = await queryNominatim(sdk, q);
  if (results.length > 0) return { results, provider: 'public_nominatim' };
  if (expanded !== q) {
    const expRes = await queryNominatim(sdk, expanded);
    return { results: expRes, provider: 'public_nominatim' };
  }
  return { results: [], provider: 'public_nominatim' };
}

export async function reverseGeocodeCoords(
  sdk: GeAddonSdk,
  lat: number,
  lon: number,
  osmSettings?: Pick<OsmSettingsRecord, 'photonUrl' | 'allowPublicFallback'>,
): Promise<{ label: string; lat: number; lon: number; provider: string }> {
  const allowPublic = osmSettings?.allowPublicFallback !== false;
  const customPhoton = osmSettings?.photonUrl?.trim() || undefined;

  try {
    const env = await getOsmEnv(sdk);
    if (customPhoton || env.photonUrl) {
      const json: any = await sdk.proxyFetch('photon', 'reverse', {
        query: { lat, lon, limit: 1 },
        ...(customPhoton ? { overrideBaseUrl: customPhoton } : {}),
      });
      const f = Array.isArray(json?.features) ? json.features[0] : null;
      const p = f?.properties || {};
      const street = [p.housenumber, p.street || p.name].filter(Boolean).join(' ');
      const label = [street, p.city || p.town || p.village, p.state, p.postcode].filter(Boolean).join(', ');
      if (label) return { label, lat, lon, provider: 'self_hosted_photon' };
    }
  } catch { /* fall through */ }

  if (allowPublic) {
    try {
      const row: any = await sdk.proxyFetch('nominatim', 'reverse', {
        query: { format: 'json', lat, lon },
      });
      const a = row?.address || {};
      const street = [a.house_number, a.road].filter(Boolean).join(' ');
      const city = a.city || a.town || a.village || a.hamlet || a.county;
      const shortLabel = [street, city, a.state, a.postcode].filter(Boolean).join(', ');
      const label = shortLabel || String(row?.display_name || '');
      if (label) return { label, lat, lon, provider: 'public_nominatim' };
    } catch { /* fall through */ }
  }

  return { label: `${lat.toFixed(5)}, ${lon.toFixed(5)}`, lat, lon, provider: 'coords' };
}

export async function calculateDrivingRoute(
  sdk: GeAddonSdk,
  params: {
    fromAddress: string;
    toAddress: string;
    osmSettings?: Pick<OsmSettingsRecord, 'osrmUrl' | 'photonUrl' | 'allowPublicFallback'>;
  },
): Promise<{
  oneWayMiles: number;
  roundTripMiles: number;
  oneWayMinutes: number;
  from: { label: string; lat: number; lon: number };
  to: { label: string; lat: number; lon: number };
  provider: string;
}> {
  let fromLabel = params.fromAddress.trim();
  let toLabel = params.toAddress.trim();
  if (!fromLabel) throw new Error('Starting address is required');
  if (!toLabel) throw new Error('Destination address is required');

  let fromLat: number, fromLon: number;
  const directFrom = parseCoordsString(fromLabel);
  if (directFrom) {
    fromLat = directFrom.lat; fromLon = directFrom.lon;
  } else {
    const { results } = await geocodeAddress(sdk, fromLabel, params.osmSettings);
    if (!results[0]) throw new Error(`Could not locate starting address: "${fromLabel}"`);
    fromLat = results[0].lat; fromLon = results[0].lon; fromLabel = results[0].label;
  }

  let toLat: number, toLon: number;
  const directTo = parseCoordsString(toLabel);
  if (directTo) {
    toLat = directTo.lat; toLon = directTo.lon;
  } else {
    const { results } = await geocodeAddress(sdk, toLabel, params.osmSettings);
    if (!results[0]) throw new Error(`Could not locate destination address: "${toLabel}"`);
    toLat = results[0].lat; toLon = results[0].lon; toLabel = results[0].label;
  }

  const customOsrm = params.osmSettings?.osrmUrl?.trim() || undefined;
  const env = await getOsmEnv(sdk);
  if (!customOsrm && !env.osrmUrl && params.osmSettings?.allowPublicFallback === false) {
    throw new Error('OSM OSRM URL is not configured. Set OSM_OSRM_URL or enable public fallback in OSM Settings.');
  }

  const json: any = await sdk.proxyFetch('osrm', `route/v1/driving/${fromLon},${fromLat};${toLon},${toLat}`, {
    query: { overview: 'false' },
    ...(customOsrm ? { overrideBaseUrl: customOsrm } : {}),
  });
  const route = json?.routes?.[0];
  if (!route || typeof route.distance !== 'number') {
    throw new Error('No driving route found between those addresses');
  }

  const oneWayMiles = Math.round((route.distance / 1609.344) * 10) / 10;
  const oneWayMinutes = Math.round(route.duration / 60);
  return {
    oneWayMiles,
    roundTripMiles: Math.round(oneWayMiles * 2 * 10) / 10,
    oneWayMinutes,
    from: { label: fromLabel, lat: fromLat, lon: fromLon },
    to: { label: toLabel, lat: toLat, lon: toLon },
    provider: customOsrm || env.osrmUrl ? 'self_hosted' : 'public_osrm',
  };
}
