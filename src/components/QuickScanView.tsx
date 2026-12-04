import React, { useRef, useState } from 'react';
import type { DecodedVin, GeAddonSdk, JobView } from '../types';
import { scanVehicleImage } from '../lib/ocr';
import { decodeVin, isValidVinFormat, normalizeVin } from '../lib/vin';
import { CameraIcon, SparklesIcon } from './Icons';

interface Props {
  sdk: GeAddonSdk;
  jobs: JobView[];
  onAttached: () => void;
}

export default function QuickScanView({ sdk, jobs, onAttached }: Props) {
  const [vin, setVin] = useState('');
  const [plate, setPlate] = useState('');
  const [odometer, setOdometer] = useState('');
  const [decoded, setDecoded] = useState<DecodedVin | null>(null);
  const [selectedJobId, setSelectedJobId] = useState(jobs.find(j => !j.is_archived && j.mode === 'budget')?.id || '');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const activeJobs = jobs.filter(j => !j.is_archived && !j.locked && j.mode === 'budget');

  const handleScan = async (file: File) => {
    setBusy('Scanning with AI Vision (Tesseract fallback)…');
    setMsg(null);
    try {
      const res = await scanVehicleImage(sdk, file, 'any');
      if (res.vin) setVin(res.vin);
      if (res.license_plate) setPlate(res.license_plate);
      if (res.odometer) setOdometer(res.odometer);
      if (res.vin && isValidVinFormat(res.vin)) {
        setBusy('Decoding VIN via NHTSA…');
        const dec = await decodeVin(sdk, res.vin);
        setDecoded(dec);
        setMsg(`Decoded ${dec.year} ${dec.make} ${dec.model} (${res.source === 'ai_vision' ? 'AI Vision' : 'Tesseract'})`);
      } else {
        setMsg(`Scan complete (${res.source === 'ai_vision' ? 'AI Vision' : 'Tesseract'}).`);
      }
    } catch (e: any) {
      setMsg(e?.message || 'Scan failed');
    } finally {
      setBusy(null);
    }
  };

  const handleDecode = async () => {
    const clean = normalizeVin(vin);
    setVin(clean);
    if (!isValidVinFormat(clean)) return;
    setBusy('Decoding via NHTSA…');
    try {
      const dec = await decodeVin(sdk, clean);
      setDecoded(dec);
      setMsg(`Decoded ${dec.year} ${dec.make} ${dec.model}`);
    } catch (e: any) {
      setMsg(e?.message || 'Decode failed');
    } finally {
      setBusy(null);
    }
  };

  const handleAttachToJob = async () => {
    if (!selectedJobId) return;
    setBusy('Syncing to selected Job…');
    try {
      await sdk.jobs.updateIntake(selectedJobId, {
        vehicle: {
          vin: normalizeVin(vin),
          ...(decoded?.year ? { year: decoded.year } : {}),
          ...(decoded?.make ? { make: decoded.make } : {}),
          ...(decoded?.model ? { model: decoded.model } : {}),
          ...(decoded?.engine ? { engine: decoded.engine } : {}),
        },
        fields: {
          ...(plate ? { license_plate: plate.toUpperCase() } : {}),
          ...(odometer ? { mileage: odometer.replace(/[^0-9]/g, '') } : {}),
        },
      });
      setMsg('Attached vehicle details to Job!');
      onAttached();
    } catch (e: any) {
      setMsg(e?.message || 'Failed to attach');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingTop: 14 }}>
      <div className="fa-glass" style={{ padding: 20, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          capture="environment"
          style={{ display: 'none' }}
          onChange={(e) => { const fl = e.target.files?.[0]; if (fl) void handleScan(fl); e.target.value = ''; }}
        />
        <div style={{ width: 60, height: 60, borderRadius: 20, background: 'var(--fa-accent-soft)', color: 'var(--fa-accent)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <CameraIcon size={28} />
        </div>
        <div style={{ fontWeight: 800, fontSize: 18 }}>Quick VIN & Plate Scanner</div>
        <div style={{ fontSize: 13, color: 'var(--fa-text-muted)', maxWidth: 320 }}>
          Snap a windshield VIN, door sticker, license plate, or odometer. Uses AI Vision first with local Tesseract fallback and NHTSA VIN decoding.
        </div>
        <button type="button" className="fa-btn fa-btn-primary" disabled={Boolean(busy)} onClick={() => fileRef.current?.click()}>
          <CameraIcon size={16} />
          <span>{busy ? busy : 'Capture Photo'}</span>
        </button>
      </div>

      {msg && (
        <div className="fa-glass" style={{ padding: '10px 14px', fontSize: 13, fontWeight: 600, color: 'var(--fa-accent)' }}>
          {msg}
        </div>
      )}

      <div className="fa-glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', gap: 8 }}>
          <input
            type="text"
            value={vin}
            onChange={(e) => setVin(normalizeVin(e.target.value))}
            placeholder="17-char VIN"
            className="fa-input"
            style={{ fontFamily: 'ui-monospace, SFMono-Regular, monospace' }}
          />
          <button type="button" className="fa-btn fa-btn-sm" disabled={Boolean(busy) || vin.length !== 17} onClick={handleDecode}>
            <SparklesIcon size={14} />
            <span>Decode</span>
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <input type="text" value={plate} onChange={(e) => setPlate(e.target.value.toUpperCase())} placeholder="License Plate" className="fa-input" />
          <input type="number" inputMode="numeric" value={odometer} onChange={(e) => setOdometer(e.target.value)} placeholder="Odometer (mi)" className="fa-input" />
        </div>

        {decoded && (
          <div style={{ padding: 12, borderRadius: 14, background: 'var(--fa-success-soft)', color: 'var(--fa-success)', fontSize: 13, fontWeight: 600 }}>
            {[decoded.year, decoded.make, decoded.model, decoded.trim, decoded.engine, decoded.driveType].filter(Boolean).join(' · ')}
          </div>
        )}

        <div>
          <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Attach to Active Job</label>
          <select value={selectedJobId} onChange={(e) => setSelectedJobId(e.target.value)} className="fa-input">
            <option value="">Select a job…</option>
            {activeJobs.map(j => <option key={j.id} value={j.id}>{j.title}</option>)}
          </select>
        </div>

        <button type="button" className="fa-btn fa-btn-primary" disabled={!selectedJobId || Boolean(busy)} onClick={handleAttachToJob}>
          Save to Job
        </button>
      </div>
    </div>
  );
}
