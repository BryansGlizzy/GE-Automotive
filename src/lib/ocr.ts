import type { GeAddonSdk, OcrResult } from '../types';
import { isValidVinChecksum, normalizeVin } from './vin';

async function fileToResizedBase64(file: File | Blob, maxDim = 1400): Promise<{ base64: string; mimeType: string }> {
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
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
    return { base64: dataUrl.split(',')[1] || '', mimeType: 'image/jpeg' };
  } finally {
    URL.revokeObjectURL(imgUrl);
  }
}

function extractFromRawText(text: string): Omit<OcrResult, 'source'> {
  const upper = text.toUpperCase();
  // Try to locate a 17-char VIN candidate (prefer one with a valid check digit)
  const tokens = upper.replace(/[^A-Z0-9\s-]/g, ' ').split(/\s+/);
  let vin = '';
  for (const t of tokens) {
    const clean = normalizeVin(t);
    if (clean.length === 17) {
      if (isValidVinChecksum(clean)) { vin = clean; break; }
      if (!vin) vin = clean;
    }
  }
  // License plate heuristic: 5–8 alphanumeric chars (not the VIN, not pure digits unless 6–7)
  let plate = '';
  for (const t of tokens) {
    const clean = t.replace(/[^A-Z0-9-]/g, '');
    if (clean.length >= 5 && clean.length <= 8 && clean !== vin && /[A-Z]/.test(clean) && /[0-9]/.test(clean)) {
      plate = clean;
      break;
    }
  }
  // Odometer heuristic: 4–6 digit number
  const odoMatch = upper.match(/\b(\d{4,6})\b/);
  return {
    vin,
    license_plate: plate,
    state: '',
    odometer: odoMatch ? odoMatch[1] : '',
    rawText: text,
  };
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

/**
 * Primary: AI Vision via `/api/addons/automotive/ocr` using the user's GE BYOK AI settings (unless user selected local Tesseract).
 * Fallback: On-device Tesseract.js via `sdk.ai.ocrTextLocal(file)`.
 */
export async function scanVehicleImage(
  sdk: GeAddonSdk,
  file: File | Blob,
  target?: 'vin' | 'plate' | 'odometer' | 'any',
): Promise<OcrResult> {
  // 1. Try AI Vision first if configured AND user has not explicitly selected on-device Tesseract
  try {
    const profile = await sdk.ai.getSettings();
    if (!profile?.use_on_device_ai && profile?.api_key && profile?.base_url) {
      const { base64, mimeType } = await fileToResizedBase64(file);
      const res = await sdk.addonFetch<OcrResult>('ocr', {
        method: 'POST',
        body: { imageBase64: base64, mimeType, target: target || 'any', profile },
      });
      if (res && (res.vin || res.license_plate || res.odometer)) {
        return { ...res, source: 'ai_vision' };
      }
    }
  } catch {
    // Fall through cleanly to local Tesseract
  }

  // 2. Local Tesseract.js (resize large mobile camera photos to JPEG first for fast, reliable on-device OCR)
  const prepared = await fileToResizedBlob(file, 1600);
  const rawText = await sdk.ai.ocrTextLocal(prepared);
  return {
    source: 'tesseract',
    ...extractFromRawText(rawText),
  };
}
