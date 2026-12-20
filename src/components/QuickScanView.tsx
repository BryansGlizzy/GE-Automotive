import React, { useRef, useState } from 'react';
import type { DecodedVin, GeAddonSdk, JobVehicleEntry, JobView } from '../types';
import { formatOcrDiagnosticSuffix, formatOcrEngineLabel, scanVehicleImage } from '../lib/ocr';
import { decodeVin, isValidVinFormat, normalizeVin } from '../lib/vin';
import { CameraIcon, ScanIcon, SparklesIcon } from './Icons';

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
  const [attachMode, setAttachMode] = useState<'replace' | 'add'>('replace');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const vinRef = useRef<HTMLInputElement>(null);
  const plateRef = useRef<HTMLInputElement>(null);
  const odoRef = useRef<HTMLInputElement>(null);

  const activeJobs = jobs.filter(j => !j.is_archived && !j.locked && j.mode === 'budget');

  const handleScan = async (file: File, target: 'vin' | 'plate' | 'odometer') => {
    const label = target === 'vin' ? 'VIN' : target === 'plate' ? 'License Plate' : 'Odometer';
    setBusy(`Scanning ${label} (On-Device OCR / Barcode)…`);
    setMsg(null);
    try {
      const res = await scanVehicleImage(sdk, file, target);
      const engine = formatOcrEngineLabel(res);
      const diag = formatOcrDiagnosticSuffix(res);
      if (target === 'vin') {
        if (res.vin) {
          setVin(res.vin);
          if (isValidVinFormat(res.vin)) {
            setBusy('Decoding VIN via NHTSA…');
            try {
              const dec = await decodeVin(sdk, res.vin);
              setDecoded(dec);
              setMsg(`Decoded ${dec.year} ${dec.make} ${dec.model} (${engine})`);
            } catch {
              setMsg(`Extracted VIN ${res.vin} (${engine})`);
            }
          } else {
            setMsg(`Partial VIN "${res.vin}" (${engine}) — verify 17 chars.`);
          }
        } else {
          setMsg(`No VIN clearly read (${engine}).${diag} Try closer or type manually.`);
        }
      } else if (target === 'plate') {
        if (res.license_plate) {
          const fullPlate = res.state && !res.license_plate.startsWith(`${res.state}-`) ? `${res.state}-${res.license_plate}` : res.license_plate;
          setPlate(fullPlate);
          setMsg(`Extracted Plate ${fullPlate} (${engine})${diag}`);
        } else {
          setMsg(`No license plate clearly read (${engine}).${diag}`);
        }
      } else {
        if (res.odometer) {
          setOdometer(res.odometer);
          setMsg(`Extracted Odometer ${Number(res.odometer).toLocaleString()} mi (${engine})${diag}`);
        } else {
          setMsg(`No odometer reading clearly read (${engine}).${diag}`);
        }
      }
    } catch (e: any) {
      setMsg(e?.message || `${label} scan failed`);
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

  const selectedJob = activeJobs.find(j => j.id === selectedJobId) || null;
  const selectedHasVehicle = Boolean(
    selectedJob?.intake?.vehicles?.length ||
    selectedJob?.intake?.vehicle?.vin ||
    selectedJob?.intake?.vehicle?.make ||
    selectedJob?.intake?.vehicle?.model,
  );

  const handleAttachToJob = async () => {
    if (!selectedJobId) return;
    setBusy('Syncing to selected Job…');
    try {
      const cleanVin = normalizeVin(vin);
      const cleanPlate = plate.trim().toUpperCase();
      const cleanOdo = odometer.replace(/[^0-9]/g, '');

      if (attachMode === 'add' && selectedJob) {
        const existingList: JobVehicleEntry[] = Array.isArray(selectedJob.intake?.vehicles) && selectedJob.intake!.vehicles!.length > 0
          ? selectedJob.intake!.vehicles!
          : selectedHasVehicle
            ? [{
                id: 'veh-1',
                year: selectedJob.intake?.vehicle?.year ? String(selectedJob.intake.vehicle.year) : '',
                make: selectedJob.intake?.vehicle?.make || '',
                model: selectedJob.intake?.vehicle?.model || '',
                engine: selectedJob.intake?.vehicle?.engine || '',
                vin: selectedJob.intake?.vehicle?.vin || '',
                licensePlate: selectedJob.intake?.fields?.license_plate || '',
                mileage: selectedJob.intake?.fields?.mileage || '',
              }]
            : [];
        const newEntry: JobVehicleEntry = {
          id: `veh-${Date.now().toString(36)}`,
          vin: cleanVin,
          year: decoded?.year || '',
          make: decoded?.make || '',
          model: decoded?.model || '',
          engine: decoded?.engine || '',
          licensePlate: cleanPlate,
          mileage: cleanOdo,
        };
        await sdk.jobs.updateIntake(selectedJobId, { vehicles: [...existingList, newEntry] });
        setMsg(`Added as Vehicle #${existingList.length + 1} on Job!`);
      } else {
        await sdk.jobs.updateIntake(selectedJobId, {
          vehicle: {
            vin: cleanVin,
            ...(decoded?.year ? { year: decoded.year } : {}),
            ...(decoded?.make ? { make: decoded.make } : {}),
            ...(decoded?.model ? { model: decoded.model } : {}),
            ...(decoded?.engine ? { engine: decoded.engine } : {}),
          },
          fields: {
            ...(cleanPlate ? { license_plate: cleanPlate } : {}),
            ...(cleanOdo ? { mileage: cleanOdo } : {}),
          },
        });
        setMsg('Attached vehicle details to Job!');
      }
      onAttached();
    } catch (e: any) {
      setMsg(e?.message || 'Failed to attach');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingTop: 14 }}>
      <input ref={vinRef} type="file" accept="image/*" capture="environment" style={{ display: 'none' }}
        onChange={(e) => { const fl = e.target.files?.[0]; if (fl) void handleScan(fl, 'vin'); e.target.value = ''; }} />
      <input ref={plateRef} type="file" accept="image/*" capture="environment" style={{ display: 'none' }}
        onChange={(e) => { const fl = e.target.files?.[0]; if (fl) void handleScan(fl, 'plate'); e.target.value = ''; }} />
      <input ref={odoRef} type="file" accept="image/*" capture="environment" style={{ display: 'none' }}
        onChange={(e) => { const fl = e.target.files?.[0]; if (fl) void handleScan(fl, 'odometer'); e.target.value = ''; }} />

      <div className="fa-glass" style={{ padding: 20, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
        <div style={{ width: 56, height: 56, borderRadius: 18, background: 'var(--fa-accent-soft)', color: 'var(--fa-accent)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <CameraIcon size={26} />
        </div>
        <div style={{ fontWeight: 800, fontSize: 18 }}>Quick Vehicle Scanner</div>
        <div style={{ fontSize: 13, color: 'var(--fa-text-muted)', maxWidth: 340 }}>
          Choose what you are scanning so each photo only fills its own field (AI Vision first, local Tesseract fallback).
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 8 }}>
          <button type="button" className="fa-btn fa-btn-primary fa-btn-sm" disabled={Boolean(busy)} onClick={() => vinRef.current?.click()}>
            <ScanIcon size={15} />
            <span>Scan VIN</span>
          </button>
          <button type="button" className="fa-btn fa-btn-sm" disabled={Boolean(busy)} onClick={() => plateRef.current?.click()}>
            <ScanIcon size={15} />
            <span>Scan Plate</span>
          </button>
          <button type="button" className="fa-btn fa-btn-sm" disabled={Boolean(busy)} onClick={() => odoRef.current?.click()}>
            <ScanIcon size={15} />
            <span>Scan Odometer</span>
          </button>
        </div>
        {busy && <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--fa-accent)' }}>{busy}</div>}
      </div>

      {msg && (
        <div className="fa-glass" style={{ padding: '10px 14px', fontSize: 13, fontWeight: 600, color: 'var(--fa-accent)' }}>
          {msg}
        </div>
      )}

      <div className="fa-glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div>
          <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>VIN (17 characters)</label>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <input
              type="text"
              value={vin}
              onChange={(e) => setVin(normalizeVin(e.target.value))}
              placeholder="17-char VIN"
              className="fa-input"
              style={{ flex: '1 1 160px', fontFamily: 'ui-monospace, SFMono-Regular, monospace' }}
            />
            <button type="button" className="fa-btn fa-btn-sm" disabled={Boolean(busy)} onClick={() => vinRef.current?.click()}>
              <ScanIcon size={14} />
              <span>Scan</span>
            </button>
            <button type="button" className="fa-btn fa-btn-sm" disabled={Boolean(busy) || vin.length !== 17} onClick={handleDecode}>
              <SparklesIcon size={14} />
              <span>Decode</span>
            </button>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
          <div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>License Plate</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input type="text" value={plate} onChange={(e) => setPlate(e.target.value.toUpperCase())} placeholder="License Plate" className="fa-input" style={{ flex: 1, minWidth: 0 }} />
              <button type="button" className="fa-btn fa-btn-sm" disabled={Boolean(busy)} onClick={() => plateRef.current?.click()}>
                <ScanIcon size={14} />
              </button>
            </div>
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Odometer (mi)</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input type="number" inputMode="numeric" value={odometer} onChange={(e) => setOdometer(e.target.value)} placeholder="Odometer (mi)" className="fa-input" style={{ flex: 1, minWidth: 0 }} />
              <button type="button" className="fa-btn fa-btn-sm" disabled={Boolean(busy)} onClick={() => odoRef.current?.click()}>
                <ScanIcon size={14} />
              </button>
            </div>
          </div>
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

        {selectedHasVehicle && (
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="fa-chip" data-active={attachMode === 'replace'} onClick={() => setAttachMode('replace')} style={{ flex: 1, justifyContent: 'center' }}>
              Update Primary Vehicle
            </button>
            <button type="button" className="fa-chip" data-active={attachMode === 'add'} onClick={() => setAttachMode('add')} style={{ flex: 1, justifyContent: 'center' }}>
              Add as Another Vehicle
            </button>
          </div>
        )}

        <button type="button" className="fa-btn fa-btn-primary" disabled={!selectedJobId || Boolean(busy)} onClick={handleAttachToJob}>
          {attachMode === 'add' && selectedHasVehicle ? 'Add Vehicle to Job' : 'Save to Job'}
        </button>
      </div>
    </div>
  );
}
