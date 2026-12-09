import type { GeAddonSdk, OcrResult } from '../types';
import { isValidVinChecksum, normalizeVin } from './vin';

function extractFromRawText(text: string): Omit<OcrResult, 'source'> {
  const upper = text.toUpperCase();
  const tokens = upper.replace(/[^A-Z0-9\s-]/g, ' ').split(/\s+/);
  let vin = '';
  for (const t of tokens) {
    const clean = normalizeVin(t);
    if (clean.length === 17) {
      if (isValidVinChecksum(clean)) { vin = clean; break; }
      if (!vin) vin = clean;
    }
  }
  let plate = '';
  for (const t of tokens) {
    const clean = t.replace(/[^A-Z0-9-]/g, '');
    if (clean.length >= 5 && clean.length <= 8 && clean !== vin && /[A-Z]/.test(clean) && /[0-9]/.test(clean)) {
      plate = clean;
      break;
    }
  }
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
 * Primary: Host-executed AI Vision via `sdk.ai.vision()` (addon never sees the user's API key; skipped when local Tesseract is selected).
 * Fallback: On-device Tesseract.js via `sdk.ai.ocrTextLocal()`.
 */
export async function scanVehicleImage(
  sdk: GeAddonSdk,
  file: File | Blob,
  target?: 'vin' | 'plate' | 'odometer' | 'any',
): Promise<OcrResult> {
  const prepared = await fileToResizedBlob(file, 1600);

  // 1. Try AI Vision via host SDK if configured AND user did not select on-device Tesseract
  try {
    const profile = await sdk.ai.getSettings();
    const canUseCloud = !profile?.use_on_device_ai && (profile?.configured || Boolean(profile?.api_key));
    if (canUseCloud) {
      const prompt = [
        'You are an automotive technician OCR assistant. Extract vehicle identifiers from this photo.',
        target ? `Focus specifically on: ${String(target).slice(0, 40)}.` : '',
        'Return ONLY a JSON object with optional string keys: "vin" (17-char uppercase, no I/O/Q), "license_plate" (uppercase alphanumeric), "state" (2-letter US state if visible), "odometer" (digits only). Omit keys you cannot read clearly.',
      ].filter(Boolean).join(' ');
      const res = await sdk.ai.vision({ image: prepared, prompt, json: true });
      const cleaned = String(res?.content || '{}').replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
      const parsed = JSON.parse(cleaned);
      const out: OcrResult = {
        source: 'ai_vision',
        vin: typeof parsed.vin === 'string' ? parsed.vin.toUpperCase().replace(/[^A-HJ-NPR-Z0-9]/g, '').slice(0, 17) : '',
        license_plate: typeof parsed.license_plate === 'string' ? parsed.license_plate.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12) : '',
        state: typeof parsed.state === 'string' ? parsed.state.toUpperCase().slice(0, 2) : '',
        odometer: typeof parsed.odometer === 'string' || typeof parsed.odometer === 'number'
          ? String(parsed.odometer).replace(/[^0-9]/g, '').slice(0, 7)
          : '',
      };
      if (out.vin || out.license_plate || out.odometer) return out;
    }
  } catch {
    // Fall through cleanly to local Tesseract
  }

  // 2. Local on-device Tesseract.js
  const rawText = await sdk.ai.ocrTextLocal(prepared);
  return {
    source: 'tesseract',
    ...extractFromRawText(rawText),
  };
}
