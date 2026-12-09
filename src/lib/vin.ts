import type { DecodedVin, GeAddonSdk } from '../types';

const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;

const TRANSLITERATE: Record<string, number> = {
  A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8,
  J: 1, K: 2, L: 3, M: 4, N: 5, P: 7, R: 9,
  S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9,
};
const WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];

export function normalizeVin(raw: string): string {
  return raw.toUpperCase().replace(/[^A-HJ-NPR-Z0-9]/g, '').slice(0, 17);
}

export function isValidVinFormat(vin: string): boolean {
  return VIN_RE.test(normalizeVin(vin));
}

export function isValidVinChecksum(vin: string): boolean {
  const clean = normalizeVin(vin);
  if (!VIN_RE.test(clean)) return false;
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    const ch = clean[i];
    const val = /[0-9]/.test(ch) ? Number(ch) : TRANSLITERATE[ch];
    if (val === undefined) return false;
    sum += val * WEIGHTS[i];
  }
  const rem = sum % 11;
  const expected = rem === 10 ? 'X' : String(rem);
  return clean[8] === expected;
}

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

export async function decodeVin(sdk: GeAddonSdk, rawVin: string): Promise<DecodedVin> {
  const vin = normalizeVin(rawVin);
  if (!VIN_RE.test(vin)) {
    throw new Error('VIN must be 17 characters (letters/numbers, no I, O, or Q).');
  }
  const json: any = await sdk.proxyFetch('nhtsa', `vehicles/DecodeVinValuesExtended/${encodeURIComponent(vin)}`, {
    query: { format: 'json' },
  });
  const r = json?.Results?.[0] || {};
  return {
    vin,
    year: pick(r, 'ModelYear'),
    make: pick(r, 'Make'),
    model: pick(r, 'Model'),
    trim: pick(r, 'Trim'),
    engine: formatEngine(r),
    bodyClass: pick(r, 'BodyClass'),
    driveType: pick(r, 'DriveType'),
    fuelType: pick(r, 'FuelTypePrimary'),
  };
}
