import type { GeAddonSdk, OcrResult, OcrTarget } from '../types';
import { isValidVinChecksum, normalizeVin } from './vin';

const PLATE_NOISE_WORDS = new Set([
  'ALABAMA', 'ALASKA', 'ARIZONA', 'ARKANSAS', 'CALIFORNIA', 'COLORADO', 'CONNECTICUT', 'DELAWARE',
  'FLORIDA', 'GEORGIA', 'HAWAII', 'IDAHO', 'ILLINOIS', 'INDIANA', 'IOWA', 'KANSAS', 'KENTUCKY',
  'LOUISIANA', 'MAINE', 'MARYLAND', 'MASSACHUSETTS', 'MICHIGAN', 'MINNESOTA', 'MISSISSIPPI',
  'MISSOURI', 'MONTANA', 'NEBRASKA', 'NEVADA', 'HAMPSHIRE', 'JERSEY', 'MEXICO', 'YORK',
  'CAROLINA', 'DAKOTA', 'OHIO', 'OKLAHOMA', 'OREGON', 'PENNSYLVANIA', 'RHODE', 'ISLAND',
  'TENNESSEE', 'TEXAS', 'UTAH', 'VERMONT', 'VIRGINIA', 'WASHINGTON', 'WISCONSIN', 'WYOMING',
  'DISTRICT', 'COLUMBIA', 'LOVERS', 'DEALER', 'MOTORS', 'AUTO', 'SALES', 'SERVICE', 'COUNTY',
  'STATE', 'TRUCK', 'COMMERCIAL', 'TRAILER', 'VEHICLE', 'EXPIRES', 'MONTH', 'YEAR', 'USA',
  'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC',
]);

const US_STATE_NAMES: Array<[string, string]> = [
  ['NORTH CAROLINA', 'NC'], ['SOUTH CAROLINA', 'SC'], ['NORTH DAKOTA', 'ND'], ['SOUTH DAKOTA', 'SD'],
  ['WEST VIRGINIA', 'WV'], ['NEW HAMPSHIRE', 'NH'], ['NEW JERSEY', 'NJ'], ['NEW MEXICO', 'NM'],
  ['NEW YORK', 'NY'], ['RHODE ISLAND', 'RI'], ['DISTRICT OF COLUMBIA', 'DC'],
  ['ALABAMA', 'AL'], ['ALASKA', 'AK'], ['ARIZONA', 'AZ'], ['ARKANSAS', 'AR'], ['CALIFORNIA', 'CA'],
  ['COLORADO', 'CO'], ['CONNECTICUT', 'CT'], ['DELAWARE', 'DE'], ['FLORIDA', 'FL'], ['GEORGIA', 'GA'],
  ['HAWAII', 'HI'], ['IDAHO', 'ID'], ['ILLINOIS', 'IL'], ['INDIANA', 'IN'], ['IOWA', 'IA'],
  ['KANSAS', 'KS'], ['KENTUCKY', 'KY'], ['LOUISIANA', 'LA'], ['MAINE', 'ME'], ['MARYLAND', 'MD'],
  ['MASSACHUSETTS', 'MA'], ['MICHIGAN', 'MI'], ['MINNESOTA', 'MN'], ['MISSISSIPPI', 'MS'],
  ['MISSOURI', 'MO'], ['MONTANA', 'MT'], ['NEBRASKA', 'NE'], ['NEVADA', 'NV'], ['OHIO', 'OH'],
  ['OKLAHOMA', 'OK'], ['OREGON', 'OR'], ['PENNSYLVANIA', 'PA'], ['TENNESSEE', 'TN'], ['TEXAS', 'TX'],
  ['UTAH', 'UT'], ['VERMONT', 'VT'], ['VIRGINIA', 'VA'], ['WASHINGTON', 'WA'], ['WISCONSIN', 'WI'],
  ['WYOMING', 'WY'],
];

const SERIAL_DIGIT_MAP: Record<string, string> = { S: '5', B: '8', Z: '2', G: '6', D: '0', L: '1', T: '7' };

/** Repairs common OCR misreads in VIN candidates (O/Q -> 0, I -> 1) before standard VIN normalization. */
export function repairVinCandidate(raw: string): string {
  const repaired = raw
    .toUpperCase()
    .replace(/[OQ]/g, '0')
    .replace(/I/g, '1')
    .replace(/[^A-HJ-NPR-Z0-9]/g, '');
  return normalizeVin(repaired);
}

/** Attempts to repair a 17-char VIN candidate using serial-digit normalization (indices 11..16) against the ISO 3779 check digit.
 * Avoids mutating WMI/VDS positions so multi-error reads never falsely pass checksum validation. */
function tryRepairVinChecksum(vin: string): string | null {
  if (vin.length !== 17) return null;
  if (isValidVinChecksum(vin)) return vin;

  // Repair common letter->digit confusions in the 6-digit sequential serial number (indices 11..16)
  const serialFixed = vin.slice(0, 11) + vin.slice(11).replace(/[SBZGDTL]/g, ch => SERIAL_DIGIT_MAP[ch] || ch);
  if (serialFixed !== vin && isValidVinChecksum(serialFixed)) return serialFixed;
  return null;
}

/** Extracts the best 17-char VIN from raw OCR text, preferring checksum-valid candidates. */
export function extractVinFromText(text: string): string {
  const upper = String(text || '').toUpperCase();
  const candidates: string[] = [];

  // 1. Explicit "VIN ..." / "UIN ..." labeled match first (PP-OCRv4 sometimes reads dot-matrix "VIN:" as "UIN:")
  const labeled = upper.match(/[VU]\s*I\s*N[\s:#-]*([A-Z0-9\s-]{17,24})/g) || [];
  for (const m of labeled) {
    const after = m.replace(/^[VU]\s*I\s*N[\s:#-]*/i, '');
    const clean = repairVinCandidate(after);
    if (clean.length === 17) candidates.push(clean);
  }

  // 2. Whitespace tokens & line-collapsed runs (handles OCR inserting spaces inside a VIN)
  const lines = upper.split(/\r?\n/);
  for (const line of lines) {
    const tokens = line.replace(/[^A-Z0-9\s-]/g, ' ').split(/\s+/).filter(Boolean);
    for (const t of tokens) {
      const compact = t.replace(/-/g, '');
      if (compact.length >= 17 && compact.length <= 22) {
        for (let i = 0; i <= compact.length - 17; i++) {
          const slice = repairVinCandidate(compact.slice(i, i + 17));
          if (slice.length === 17) candidates.push(slice);
        }
      }
    }
    const collapsed = line.replace(/[^A-Z0-9]/g, '');
    if (collapsed.length >= 17 && collapsed.length <= 40) {
      for (let i = 0; i <= collapsed.length - 17; i++) {
        const slice = repairVinCandidate(collapsed.slice(i, i + 17));
        if (slice.length === 17) candidates.push(slice);
      }
    }
  }

  const unique = Array.from(new Set(candidates)).filter(
    c => c.length === 17 && /[A-Z]/.test(c) && /[0-9]/.test(c) && /^[1-9A-HJ-NPR-Z]/.test(c),
  );
  const validChecksum = unique.find(c => isValidVinChecksum(c));
  if (validChecksum) return validChecksum;
  for (const c of unique) {
    const repaired = tryRepairVinChecksum(c);
    if (repaired) return repaired;
  }
  if (!unique[0]) return '';
  // Apply serial-digit normalization on best fallback candidate so e.g. ...HS42564 -> ...H542564
  return unique[0].slice(0, 11) + unique[0].slice(11).replace(/[SBZGDTL]/g, ch => SERIAL_DIGIT_MAP[ch] || ch);
}

/** Detects a 2-letter US state abbreviation from full state names visible on a license plate. */
export function extractStateFromText(text: string): string {
  const upper = String(text || '').toUpperCase().replace(/[^A-Z\s]/g, ' ');
  for (const [name, abbr] of US_STATE_NAMES) {
    if (upper.includes(name)) return abbr;
  }
  return '';
}

const isDecalSerial = (alnum: string): boolean => /^[A-Z]{2}\d{6,9}$/.test(alnum);

/** Extracts the most plausible license plate token from raw OCR text. */
export function extractPlateFromText(text: string, excludeVin = ''): string {
  const upper = String(text || '').toUpperCase();
  const lines = upper.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const scored: Array<{ value: string; score: number }> = [];
  const fallbackCandidates: string[] = [];

  for (const line of lines) {
    // Check two-part spaced/hyphenated plates like "UMZ-7947", "VUB-7751", "ABC 1234", or "VA-KTR4821"
    const spaced = line.match(/\b([A-Z0-9]{2,4})[\s-]+([A-Z0-9]{2,7})\b/g) || [];
    for (const m of spaced) {
      const joined = m.replace(/\s+/g, '-').replace(/[^A-Z0-9-]/g, '');
      const alnum = joined.replace(/-/g, '');
      const parts = joined.split('-');
      if (parts.some(p => PLATE_NOISE_WORDS.has(p))) continue;
      if (isDecalSerial(alnum)) continue;
      if (alnum.length >= 5 && alnum.length <= 8 && alnum !== excludeVin && /[A-Z]/.test(alnum) && /[0-9]/.test(alnum)) {
        const hasHyphenInRaw = m.includes('-');
        const classicUs = /^[A-Z]{2,3}-\d{3,4}$|^\d{3,4}-[A-Z]{2,3}$/.test(joined);
        scored.push({ value: joined, score: (classicUs ? 100 : 70) + (hasHyphenInRaw ? 15 : 0) });
      }
    }

    const tokens = line.replace(/[^A-Z0-9\s-]/g, ' ').split(/\s+/).filter(Boolean);
    for (const raw of tokens) {
      const clean = raw.replace(/[^A-Z0-9-]/g, '').replace(/^-+|-+$/g, '');
      const alnum = clean.replace(/-/g, '');
      if (!alnum || alnum === excludeVin || PLATE_NOISE_WORDS.has(alnum)) continue;
      if (isDecalSerial(alnum)) continue; // skip registration decal serial numbers like VA5728397
      if (/^(19|20)\d{2}$/.test(alnum)) continue; // skip model/tag years
      if (alnum.length >= 5 && alnum.length <= 8 && /[A-Z]/.test(alnum) && /[0-9]/.test(alnum)) {
        const classicUs = /^[A-Z]{2,3}-?\d{3,4}$|^\d{3,4}-?[A-Z]{2,3}$/.test(clean);
        scored.push({ value: clean, score: classicUs ? 90 : 55 });
      } else if (alnum.length >= 4 && alnum.length <= 8 && /^[A-Z0-9-]+$/.test(clean) && !/^\d+$/.test(alnum)) {
        fallbackCandidates.push(clean);
      }
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.value || fallbackCandidates[0] || '';
}

/** Extracts an odometer mileage reading (whole digits) while avoiding years, decimals/trip meters, and VIN fragments. */
export function extractOdometerFromText(text: string): string {
  // Normalize comma-separated thousands (e.g. "84,250" -> "84250")
  const normalized = String(text || '').toUpperCase().replace(/(\d),(\d{3})\b/g, '$1$2');

  // 1. Prefer explicit ODO / MI / MILES / KM labeled readings (avoid decimal trip meters like 123.4)
  const labeledBefore = normalized.match(/\b(?:ODO|ODOMETER|MILEAGE)\s*[:#-]?\s*(\d{1,7})(?!\.\d)\b/);
  if (labeledBefore?.[1]) return labeledBefore[1];

  const labeledAfter = normalized.match(/\b(\d{2,7})(?!\.\d)\s*(?:MI|MILES|KM)\b/);
  if (labeledAfter?.[1]) return labeledAfter[1];

  // 2. Fallback: standalone whole integers (skip decimals like 142.6 trip meter and obvious 17-char VIN runs)
  const stripped = normalized.replace(/\b\d+\.\d+\b/g, ' ').replace(/\b[A-Z0-9]{17}\b/g, ' ');
  const nums = Array.from(stripped.matchAll(/(?<![A-Z0-9.])(\d{3,6})(?![A-Z0-9.])/g)).map(m => m[1]);
  if (!nums.length) return '';

  // Prefer 5-6 digit values over 4-digit year-like numbers
  const nonYear = nums.filter(n => {
    const v = Number(n);
    return !(n.length === 4 && v >= 1980 && v <= 2035);
  });
  const pool = nonYear.length ? nonYear : nums;
  pool.sort((a, b) => b.length - a.length || Number(b) - Number(a));
  return pool[0] || '';
}

/** Pure target-scoped extraction from raw OCR text (exported for unit tests). */
export function extractFromRawText(text: string, target: OcrTarget = 'any'): Omit<OcrResult, 'source'> {
  if (target === 'vin') {
    const vin = extractVinFromText(text);
    return {
      target,
      vin,
      vinChecksumValid: vin ? isValidVinChecksum(vin) : undefined,
      license_plate: '',
      state: '',
      odometer: '',
      rawText: text,
    };
  }
  if (target === 'plate') {
    const license_plate = extractPlateFromText(text);
    return {
      target,
      vin: '',
      license_plate,
      state: license_plate ? extractStateFromText(text) : '',
      odometer: '',
      rawText: text,
    };
  }
  if (target === 'odometer') {
    return {
      target,
      vin: '',
      license_plate: '',
      state: '',
      odometer: extractOdometerFromText(text),
      rawText: text,
    };
  }

  // 'any' mode: extract carefully without letting VIN digits pollute plate/odometer
  const vin = extractVinFromText(text);
  const textWithoutVin = vin ? String(text || '').toUpperCase().replace(vin, ' ') : text;
  const license_plate = extractPlateFromText(textWithoutVin, vin);
  return {
    target,
    vin,
    vinChecksumValid: vin ? isValidVinChecksum(vin) : undefined,
    license_plate,
    state: license_plate ? extractStateFromText(textWithoutVin) : '',
    odometer: extractOdometerFromText(textWithoutVin),
    rawText: text,
  };
}

/** Sanitizes and strictly scopes parsed AI Vision JSON to the requested `target`. */
export function sanitizeAiOcrResult(parsed: Record<string, any>, target: OcrTarget = 'any'): OcrResult {
  const rawVin = typeof parsed?.vin === 'string' ? repairVinCandidate(parsed.vin) : '';
  const rawPlate = typeof parsed?.license_plate === 'string'
    ? parsed.license_plate.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12)
    : '';
  const rawState = typeof parsed?.state === 'string'
    ? parsed.state.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2)
    : '';
  const rawOdo = typeof parsed?.odometer === 'string' || typeof parsed?.odometer === 'number'
    ? String(parsed.odometer).split('.')[0].replace(/[^0-9]/g, '').slice(0, 7)
    : '';

  const vin = target === 'vin' || target === 'any' ? rawVin : '';
  const license_plate = target === 'plate' || target === 'any' ? rawPlate : '';
  const state = target === 'plate' || target === 'any' ? rawState : '';
  const odometer = target === 'odometer' || target === 'any' ? rawOdo : '';

  return {
    source: 'ai_vision',
    target,
    vin,
    ...(vin ? { vinChecksumValid: isValidVinChecksum(vin) } : {}),
    license_plate,
    state,
    odometer,
  };
}

function promptForTarget(target: OcrTarget): string {
  if (target === 'vin') {
    return [
      'You are an automotive technician OCR assistant.',
      'Read ONLY the 17-character Vehicle Identification Number (VIN) from this photo.',
      'Ignore dates, GVWR, tire pressure, odometer mileage, part numbers, and license plates.',
      'Return ONLY a JSON object with a single string key: {"vin": "<17-char uppercase alphanumeric, no I/O/Q>"}.',
      'Return {} if no VIN is clearly readable.',
    ].join(' ');
  }
  if (target === 'plate') {
    return [
      'You are an automotive technician OCR assistant.',
      'Read ONLY the vehicle license plate registration number (and 2-letter US state abbreviation if clearly visible) from this photo.',
      'Ignore dealer frames, slogans, bumper stickers, and registration month/year decals.',
      'Return ONLY a JSON object with optional string keys: {"license_plate": "<uppercase alphanumeric>", "state": "<2-letter US state>"}.',
      'Return {} if no license plate is clearly readable.',
    ].join(' ');
  }
  if (target === 'odometer') {
    return [
      'You are an automotive technician OCR assistant.',
      'Read ONLY the vehicle main total odometer mileage reading (whole number digits only, no tenths/decimals) from this instrument cluster photo.',
      'Ignore Trip A/B meters, speedometer, RPM, clock, outside temperature, and fuel range.',
      'Return ONLY a JSON object with a single string key: {"odometer": "<digits only>"}.',
      'Return {} if no odometer reading is clearly readable.',
    ].join(' ');
  }
  return [
    'You are an automotive technician OCR assistant. Extract vehicle identifiers from this photo.',
    'Return ONLY a JSON object with optional string keys: "vin" (17-char uppercase, no I/O/Q), "license_plate" (uppercase alphanumeric), "state" (2-letter US state if visible), "odometer" (whole digits only). Omit keys you cannot read clearly.',
  ].join(' ');
}

async function fileToResizedBlob(file: File | Blob, maxDim = 1600): Promise<Blob> {
  const imgUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = imgUrl;
    });
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    return blob || file;
  } catch {
    return file;
  } finally {
    URL.revokeObjectURL(imgUrl);
  }
}

/** Human-friendly label for the active OCR/barcode engine and timing. */
export function formatOcrEngineLabel(res: OcrResult): string {
  const base = res.source === 'ai_vision'
    ? 'AI Vision'
    : res.source === 'barcode'
      ? 'Barcode (ZXing)'
      : res.source === 'paddleocr'
        ? 'PaddleOCR'
        : 'Tesseract fallback';
  if (typeof res.durationMs === 'number' && res.durationMs > 0) {
    const t = res.durationMs >= 1000 ? `${(res.durationMs / 1000).toFixed(1)}s` : `${res.durationMs}ms`;
    return `${base} · ${t}`;
  }
  return base;
}

/** Compact diagnostic suffix when an on-device engine errored or fell back (helpful on mobile devices without DevTools). */
export function formatOcrDiagnosticSuffix(res: OcrResult): string {
  const notes: string[] = [];
  if (res.paddleError) notes.push(`PaddleOCR: ${res.paddleError.slice(0, 90)}`);
  if (res.barcodeError) notes.push(`Barcode: ${res.barcodeError.slice(0, 90)}`);
  if (res.tesseractError) notes.push(`Tesseract: ${res.tesseractError.slice(0, 90)}`);
  return notes.length ? ` [${notes.join(' | ')}]` : '';
}

/**
 * Primary: Host-executed AI Vision via `sdk.ai.vision()` (addon never sees the user's API key; skipped when on-device OCR is selected).
 * On-device: ZXing Barcode → PaddleOCR PP-OCRv4 (ONNX) → Tesseract.js fallback via `sdk.ai.ocrLocalDetailed()` / `sdk.ai.ocrTextLocal()`.
 * Results are strictly scoped to `target` so scanning a VIN can never overwrite Plate or Odometer.
 */
export async function scanVehicleImage(
  sdk: GeAddonSdk,
  file: File | Blob,
  target: OcrTarget = 'any',
): Promise<OcrResult> {
  const prepared = await fileToResizedBlob(file, 1600);
  let fallbackReason: string | undefined;

  // 1. Try AI Vision via host SDK if configured AND user did not select on-device OCR
  try {
    const profile = await sdk.ai.getSettings();
    const canUseCloud = !profile?.use_on_device_ai && (profile?.configured || Boolean(profile?.api_key));
    if (canUseCloud) {
      const res = await sdk.ai.vision({ image: prepared, prompt: promptForTarget(target), json: true });
      const cleaned = String(res?.content || '{}').replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
      const parsed = JSON.parse(cleaned);
      const out = sanitizeAiOcrResult(parsed, target);
      if (out.vin || out.license_plate || out.odometer) return out;
      fallbackReason = 'AI Vision found no match; tried on-device OCR.';
    }
  } catch (err: any) {
    fallbackReason = err?.message ? `AI Vision unavailable (${err.message}); used on-device OCR.` : 'AI Vision failed; used on-device OCR.';
  }

  // 2. Local on-device Barcode + PaddleOCR PP-OCRv4 (with Tesseract fallback), strictly target-scoped
  if (sdk.ai.ocrLocalDetailed) {
    const detailed = await sdk.ai.ocrLocalDetailed(prepared, { target });
    return {
      source: detailed.engine,
      ...extractFromRawText(detailed.text || '', target),
      durationMs: detailed.durationMs,
      ...(fallbackReason ? { fallbackReason } : {}),
      ...(detailed.barcodeError ? { barcodeError: detailed.barcodeError } : {}),
      ...(detailed.paddleError ? { paddleError: detailed.paddleError } : {}),
      ...(detailed.tesseractError ? { tesseractError: detailed.tesseractError } : {}),
    };
  }

  const rawText = await sdk.ai.ocrTextLocal(prepared, { target });
  return {
    source: 'tesseract',
    ...extractFromRawText(rawText, target),
    ...(fallbackReason ? { fallbackReason } : {}),
  };
}
