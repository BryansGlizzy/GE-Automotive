import React, { useEffect, useRef, useState } from 'react';
import {
  JOB_STAGES, PHOTO_CATEGORIES,
  type AppRecordView, type GeAddonSdk, type JobAttachmentView, type JobStage,
  type JobStatusRecord, type JobView, type LaborLogRecord, type MileageTripRecord,
  type OsmSettingsRecord, type PartLogRecord, type PhotoCategory, type ServiceVehicleRecord,
} from '../types';
import { decodeVin, isValidVinFormat, normalizeVin } from '../lib/vin';
import { scanVehicleImage } from '../lib/ocr';
import { locateCurrentAddress } from '../lib/location';
import { calculateDrivingRoute } from '../lib/osm';
import { ArrowLeftIcon, CameraIcon, CheckIcon, MapPinIcon, NavigationIcon, PlusIcon, ScanIcon, SparklesIcon, TrashIcon } from './Icons';

interface Props {
  sdk: GeAddonSdk;
  job: JobView;
  vehicles: AppRecordView<ServiceVehicleRecord>[];
  initialStage: JobStage;
  onBack: () => void;
  onStageChanged: (jobId: string, stage: JobStage) => void;
  onJobUpdated: (job: JobView) => void;
}

export default function JobWorkspace({ sdk, job, vehicles, initialStage, onBack, onStageChanged, onJobUpdated }: Props) {
  const [activeSection, setActiveSection] = useState<'vehicle' | 'trip' | 'photos' | 'work'>('vehicle');
  const [stage, setStage] = useState<JobStage>(initialStage);
  const [statusRecId, setStatusRecId] = useState<string | undefined>(undefined);

  // Vehicle fields
  const v = job.intake?.vehicle || {};
  const f = job.intake?.fields || {};
  const [vin, setVin] = useState(v.vin || '');
  const [plate, setPlate] = useState(f.license_plate || '');
  const [odometer, setOdometer] = useState(f.mileage || '');
  const [year, setYear] = useState(v.year || '');
  const [make, setMake] = useState(v.make || '');
  const [model, setModel] = useState(v.model || '');
  const [engine, setEngine] = useState(v.engine || '');

  // Attachments
  const [attachments, setAttachments] = useState<JobAttachmentView[]>([]);
  const [photoUrls, setPhotoUrls] = useState<Record<string, string>>({});
  const [photoCat, setPhotoCat] = useState<PhotoCategory>('before');
  const [photoCaption, setPhotoCaption] = useState('');

  // Parts & Labor
  const [laborLogs, setLaborLogs] = useState<AppRecordView<LaborLogRecord>[]>([]);
  const [partLogs, setPartLogs] = useState<AppRecordView<PartLogRecord>[]>([]);
  const defaultRate = job.intake?.quote?.hourlyRate || job.job_rate || 55;
  const defaultBaseFee = job.intake?.quote?.baseFee ?? 45;
  const [laborDesc, setLaborDesc] = useState('');
  const [laborHours, setLaborHours] = useState('1');
  const [laborRate, setLaborRate] = useState(String(defaultRate));
  const [includeBaseFee, setIncludeBaseFee] = useState(false);

  const [partName, setPartName] = useState('');
  const [partQty, setPartQty] = useState('1');
  const [partCost, setPartCost] = useState('');
  const [partPrice, setPartPrice] = useState('');
  const [partReceipt, setPartReceipt] = useState<File | null>(null);
  const [syncToEstimate, setSyncToEstimate] = useState(true);

  // In-job Trip pane state
  const suppliedAddress = job.client_address || job.intake?.location?.raw || '';
  const [jobTrips, setJobTrips] = useState<AppRecordView<MileageTripRecord>[]>([]);
  const [osmSettings, setOsmSettings] = useState<OsmSettingsRecord>({ osrmUrl: '', photonUrl: '', allowPublicFallback: true, presets: [] });
  const [tripStart, setTripStart] = useState('');
  const [tripDest, setTripDest] = useState(suppliedAddress);
  const [tripDate, setTripDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [tripRoundTrip, setTripRoundTrip] = useState(true);
  const [tripOneWay, setTripOneWay] = useState('');
  const [tripEstMin, setTripEstMin] = useState<number | undefined>(undefined);
  const [tripVehicleId, setTripVehicleId] = useState(() => vehicles[0]?.id || '');

  const [busy, setBusy] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const ocrInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);

  const loadJobData = async () => {
    try {
      const [statusRecs, lRecs, pRecs, atts, allTrips, osmRecs] = await Promise.all([
        sdk.records.list<JobStatusRecord>('job', job.id, 'job_status'),
        sdk.records.list<LaborLogRecord>('job', job.id, 'labor_log'),
        sdk.records.list<PartLogRecord>('job', job.id, 'part_log'),
        sdk.attachments.list(job.id),
        sdk.records.list<MileageTripRecord>('user', sdk.user.id, 'mileage_trip'),
        sdk.records.list<OsmSettingsRecord>('user', sdk.user.id, 'osm_settings'),
      ]);
      if (statusRecs[0]) {
        setStatusRecId(statusRecs[0].id);
        setStage(statusRecs[0].data.stage);
      }
      setLaborLogs(lRecs);
      setPartLogs(pRecs);
      setAttachments(atts);
      setJobTrips(allTrips.filter(t => t.data.jobId === job.id).sort((a, b) => b.data.date.localeCompare(a.data.date)));
      if (osmRecs[0]?.data) {
        setOsmSettings(osmRecs[0].data);
        const firstPreset = osmRecs[0].data.presets?.find(p => p.address.trim());
        if (firstPreset && !tripStart) setTripStart(firstPreset.address);
      }

      // Decrypt image previews
      const urls: Record<string, string> = {};
      await Promise.all(atts.slice(0, 24).map(async (a) => {
        try { urls[a.id] = await sdk.attachments.downloadBlobUrl(job.id, a); } catch { /* skip */ }
      }));
      setPhotoUrls(prev => {
        Object.values(prev).forEach(u => URL.revokeObjectURL(u));
        return urls;
      });
    } catch { /* ignore */ }
  };

  useEffect(() => {
    void loadJobData();
    return () => {
      Object.values(photoUrls).forEach(u => URL.revokeObjectURL(u));
    };
  }, [job.id]);

  const handleStageSelect = async (next: JobStage) => {
    setStage(next);
    onStageChanged(job.id, next);
    try {
      const saved = await sdk.records.put<JobStatusRecord>({
        id: statusRecId,
        scopeType: 'job',
        scopeId: job.id,
        recordType: 'job_status',
        data: { stage: next, updated_at: new Date().toISOString() },
      });
      setStatusRecId(saved.id);
    } catch (e: any) {
      setBanner({ kind: 'err', text: e?.message || 'Could not save stage' });
    }
  };

  const handleScanFile = async (file: File) => {
    setBusy('Scanning image (AI Vision → Tesseract)…');
    setBanner(null);
    try {
      const res = await scanVehicleImage(sdk, file, 'any');
      if (res.vin) setVin(res.vin);
      if (res.license_plate) setPlate(res.license_plate);
      if (res.odometer) setOdometer(res.odometer);

      // Also attach the scan photo automatically to the job!
      const cat: PhotoCategory = res.vin ? 'vin' : res.license_plate ? 'plate' : 'diagnostic';
      await sdk.attachments.upload(job.id, file, {
        category: cat,
        caption: `OCR scan (${res.source === 'ai_vision' ? 'AI Vision' : 'Tesseract'})`,
      });

      if (res.vin && isValidVinFormat(res.vin)) {
        setBusy('Decoding VIN via NHTSA…');
        try {
          const decoded = await decodeVin(sdk, res.vin);
          if (decoded.year) setYear(decoded.year);
          if (decoded.make) setMake(decoded.make);
          if (decoded.model) setModel(decoded.model);
          if (decoded.engine) setEngine(decoded.engine);
          setBanner({ kind: 'ok', text: `Scanned via ${res.source === 'ai_vision' ? 'AI Vision' : 'Tesseract'} & decoded ${decoded.year} ${decoded.make} ${decoded.model}!` });
        } catch {
          setBanner({ kind: 'ok', text: `Extracted VIN ${res.vin} via ${res.source === 'ai_vision' ? 'AI Vision' : 'Tesseract'}.` });
        }
      } else if (res.license_plate || res.odometer) {
        setBanner({ kind: 'ok', text: `Extracted ${[res.license_plate && `Plate ${res.license_plate}`, res.odometer && `Odometer ${res.odometer}`].filter(Boolean).join(' · ')} (${res.source === 'ai_vision' ? 'AI Vision' : 'Tesseract'}).` });
      } else {
        setBanner({ kind: 'err', text: 'Photo attached, but no VIN/plate could be read clearly. You can type it below.' });
      }
      await loadJobData();
    } catch (e: any) {
      setBanner({ kind: 'err', text: e?.message || 'OCR scan failed' });
    } finally {
      setBusy(null);
    }
  };

  const handleDecodeVin = async () => {
    const clean = normalizeVin(vin);
    setVin(clean);
    if (!isValidVinFormat(clean)) {
      setBanner({ kind: 'err', text: 'Enter a valid 17-character VIN first.' });
      return;
    }
    setBusy('Decoding VIN via NHTSA…');
    setBanner(null);
    try {
      const decoded = await decodeVin(sdk, clean);
      if (decoded.year) setYear(decoded.year);
      if (decoded.make) setMake(decoded.make);
      if (decoded.model) setModel(decoded.model);
      if (decoded.engine) setEngine(decoded.engine);
      setBanner({ kind: 'ok', text: `Decoded: ${[decoded.year, decoded.make, decoded.model, decoded.trim, decoded.engine].filter(Boolean).join(' ')}` });
    } catch (e: any) {
      setBanner({ kind: 'err', text: e?.message || 'NHTSA VIN decode failed' });
    } finally {
      setBusy(null);
    }
  };

  const handleSaveVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('Saving vehicle details to GlassExpense…');
    setBanner(null);
    try {
      const updated = await sdk.jobs.updateIntake(job.id, {
        vehicle: {
          vin: normalizeVin(vin),
          year: year.trim(),
          make: make.trim(),
          model: model.trim(),
          engine: engine.trim(),
        },
        fields: {
          license_plate: plate.trim().toUpperCase(),
          mileage: odometer.replace(/[^0-9]/g, ''),
        },
      });
      if (updated) onJobUpdated(updated);
      const summary = [year.trim(), make.trim(), model.trim(), engine.trim()].filter(Boolean).join(' ');
      const cleanVin = normalizeVin(vin);
      const cleanPlate = plate.trim().toUpperCase();
      const cleanOdo = odometer.replace(/[^0-9]/g, '');
      void sdk.jobs.setAddonCard?.(job.id, {
        title: 'GE Automotive',
        subtitle: summary || 'Vehicle details recorded',
        badges: [
          ...(cleanVin ? [{ label: 'VIN', value: cleanVin }] : []),
          ...(cleanPlate ? [{ label: 'Plate', value: cleanPlate }] : []),
          ...(cleanOdo ? [{ label: 'Odometer', value: `${Number(cleanOdo).toLocaleString()} mi` }] : []),
        ],
        actionLabel: 'Open in GE Auto',
      }).catch(() => {});
      setBanner({ kind: 'ok', text: 'Vehicle info synced to GlassExpense job & invoicing.' });
    } catch (e: any) {
      setBanner({ kind: 'err', text: e?.message || 'Failed to save vehicle details' });
    } finally {
      setBusy(null);
    }
  };

  const handleUploadPhoto = async (file: File) => {
    setBusy('Encrypting & uploading photo…');
    setBanner(null);
    try {
      await sdk.attachments.upload(job.id, file, {
        category: photoCat,
        caption: photoCaption.trim() || undefined,
      });
      setPhotoCaption('');
      await loadJobData();
      setBanner({ kind: 'ok', text: 'Encrypted photo attached to job.' });
    } catch (e: any) {
      setBanner({ kind: 'err', text: e?.message || 'Photo upload failed' });
    } finally {
      setBusy(null);
    }
  };

  const handleAddLabor = async (e: React.FormEvent) => {
    e.preventDefault();
    const hours = Number(laborHours) || 0;
    const rate = Number(laborRate) || defaultRate;
    if (!laborDesc.trim() || hours <= 0) return;
    setBusy('Logging labor…');
    setBanner(null);
    try {
      const lines: Array<{ description: string; quantity: number; unitPrice: number; kind: 'labor' | 'fee' }> = [
        { description: laborDesc.trim(), quantity: hours, unitPrice: rate, kind: 'labor' },
      ];
      if (includeBaseFee && defaultBaseFee > 0) {
        lines.push({ description: 'Base Diagnostic & Travel Fee', quantity: 1, unitPrice: defaultBaseFee, kind: 'fee' });
      }
      if (syncToEstimate) {
        await sdk.jobs.appendEstimateItems(job.id, lines);
      }
      await sdk.records.put<LaborLogRecord>({
        scopeType: 'job',
        scopeId: job.id,
        recordType: 'labor_log',
        data: {
          description: laborDesc.trim(),
          hours,
          rate,
          includeBaseFee,
          baseFee: includeBaseFee ? defaultBaseFee : 0,
          syncedToEstimate: syncToEstimate,
          created_at: new Date().toISOString(),
        },
      });
      setLaborDesc('');
      setLaborHours('1');
      setIncludeBaseFee(false);
      await loadJobData();
      setBanner({ kind: 'ok', text: syncToEstimate ? 'Labor logged & added to GE Estimate draft.' : 'Labor logged.' });
    } catch (e: any) {
      setBanner({ kind: 'err', text: e?.message || 'Failed to log labor' });
    } finally {
      setBusy(null);
    }
  };

  const handleAddPart = async (e: React.FormEvent) => {
    e.preventDefault();
    const qty = Number(partQty) || 1;
    const cost = Number(partCost) || 0;
    const price = Number(partPrice) || cost;
    if (!partName.trim() || (cost <= 0 && price <= 0)) return;
    setBusy('Logging part to GlassExpense…');
    setBanner(null);
    try {
      if (cost > 0) {
        await sdk.expenses.create(job.id, {
          amount: Math.round(cost * qty * 100) / 100,
          description: `Part: ${partName.trim()}${qty > 1 ? ` (x${qty})` : ''}`,
          entry_type: 'expense',
          date: new Date().toISOString().slice(0, 10),
          receiptFile: partReceipt,
        });
      }
      if (syncToEstimate && price > 0) {
        await sdk.jobs.appendEstimateItems(job.id, [
          { description: `Part: ${partName.trim()}`, quantity: qty, unitPrice: price, kind: 'materials' },
        ]);
      }
      await sdk.records.put<PartLogRecord>({
        scopeType: 'job',
        scopeId: job.id,
        recordType: 'part_log',
        data: {
          name: partName.trim(),
          quantity: qty,
          unitCost: cost,
          unitPrice: price,
          syncedToExpense: cost > 0,
          syncedToEstimate: syncToEstimate && price > 0,
          created_at: new Date().toISOString(),
        },
      });
      setPartName('');
      setPartQty('1');
      setPartCost('');
      setPartPrice('');
      setPartReceipt(null);
      await loadJobData();
      setBanner({ kind: 'ok', text: 'Part recorded in GE expenses & estimate draft.' });
    } catch (e: any) {
      setBanner({ kind: 'err', text: e?.message || 'Failed to log part' });
    } finally {
      setBusy(null);
    }
  };

  const handleCalcJobTrip = async () => {
    if (!tripStart.trim() || !tripDest.trim()) {
      setBanner({ kind: 'err', text: 'Enter both starting and destination addresses.' });
      return;
    }
    setBusy('Calculating road distance (OSM)…');
    setBanner(null);
    try {
      const res = await calculateDrivingRoute(sdk, {
        fromAddress: tripStart.trim(),
        toAddress: tripDest.trim(),
        osmSettings,
      });
      setTripOneWay(String(res.oneWayMiles));
      setTripEstMin(res.oneWayMinutes);
      setBanner({ kind: 'ok', text: `${res.oneWayMiles} mi one-way (${res.roundTripMiles} mi round-trip · ~${res.oneWayMinutes} min).` });
    } catch (e: any) {
      setBanner({ kind: 'err', text: e?.message || 'Route calculation failed' });
    } finally {
      setBusy(null);
    }
  };

  const handleSaveJobTrip = async (e: React.FormEvent) => {
    e.preventDefault();
    const ow = Number(tripOneWay) || 0;
    if (ow <= 0) {
      setBanner({ kind: 'err', text: 'Calculate or enter one-way miles first.' });
      return;
    }
    const totalMiles = Math.round((tripRoundTrip ? ow * 2 : ow) * 10) / 10;
    setBusy('Saving trip for this job…');
    setBanner(null);
    try {
      await sdk.records.put<MileageTripRecord>({
        scopeType: 'user',
        scopeId: sdk.user.id,
        recordType: 'mileage_trip',
        data: {
          vehicleId: tripVehicleId || vehicles[0]?.id || 'default',
          jobId: job.id,
          jobTitle: job.title,
          date: tripDate,
          startAddress: tripStart.trim(),
          destAddress: tripDest.trim(),
          purpose: `Service call: ${job.title}`,
          roundTrip: tripRoundTrip,
          oneWayMiles: ow,
          miles: totalMiles,
          estimatedMinutes: tripEstMin,
          created_at: new Date().toISOString(),
        },
      });
      setTripOneWay('');
      setTripEstMin(undefined);
      await loadJobData();
      setBanner({ kind: 'ok', text: `Saved ${totalMiles} business miles for this job (synced to Trips & GE Tax Center).` });
    } catch (e: any) {
      setBanner({ kind: 'err', text: e?.message || 'Failed to save trip' });
    } finally {
      setBusy(null);
    }
  };

  const mapsUrl = suppliedAddress
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(suppliedAddress)}`
    : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingTop: 12 }}>
      {/* Back + Title */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <button type="button" className="fa-btn fa-btn-sm" onClick={onBack}>
          <ArrowLeftIcon size={15} />
          <span>Jobs</span>
        </button>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="fa-btn fa-btn-sm" onClick={() => setActiveSection('trip')}>
            <MapPinIcon size={14} />
            <span>Trip</span>
          </button>
          {mapsUrl && (
            <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className="fa-btn fa-btn-sm" style={{ textDecoration: 'none', color: 'var(--fa-accent)' }}>
              <NavigationIcon size={14} />
              <span>Navigate</span>
            </a>
          )}
        </div>
      </div>

      {/* Job Summary Card + Stage Stepper */}
      <div className="fa-glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div>
          <div style={{ fontSize: 18, fontWeight: 800, letterSpacing: '-0.02em' }}>{job.title}</div>
          <div style={{ fontSize: 13, color: 'var(--fa-text-muted)', marginTop: 3 }}>
            {[job.client_name, job.client_phone, job.client_address].filter(Boolean).join(' · ') || 'No customer details'}
          </div>
          {job.intake?.symptoms && (
            <div style={{ marginTop: 8, padding: '8px 12px', borderRadius: 12, background: 'var(--fa-surface-subtle)', border: '1px solid var(--fa-border)', fontSize: 12, color: 'var(--fa-text-muted)' }}>
              <strong style={{ color: 'var(--fa-text)' }}>Symptoms:</strong> {job.intake.symptoms}
            </div>
          )}
        </div>

        {/* Status Stage Stepper */}
        <div>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--fa-text-soft)', marginBottom: 6 }}>
            Job Stage
          </div>
          <div className="fa-scroll-row">
            {JOB_STAGES.map(s => (
              <button
                key={s.id}
                type="button"
                className="fa-chip"
                data-active={stage === s.id}
                onClick={() => handleStageSelect(s.id)}
                style={stage === s.id ? { background: s.color } : undefined}
              >
                {stage === s.id && <CheckIcon size={12} />}
                {s.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Status Banner */}
      {(busy || banner) && (
        <div
          className="fa-glass"
          style={{
            padding: '10px 14px',
            fontSize: 13,
            fontWeight: 600,
            color: busy ? 'var(--fa-accent)' : banner?.kind === 'ok' ? 'var(--fa-success)' : 'var(--fa-danger)',
          }}
        >
          {busy || banner?.text}
        </div>
      )}

      {/* Workspace Section Tabs */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
        {([
          ['vehicle', 'Vehicle'],
          ['trip', `Trip (${jobTrips.length})`],
          ['photos', `Photos (${attachments.length})`],
          ['work', `Work (${laborLogs.length + partLogs.length})`],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className="fa-btn fa-btn-sm"
            onClick={() => setActiveSection(key)}
            style={activeSection === key ? { background: 'var(--fa-accent)', color: '#fff', borderColor: 'transparent', padding: '7px 6px' } : { padding: '7px 6px' }}
          >
            {label}
          </button>
        ))}
      </div>

      {/* SECTION: IN-JOB TRIP & BOOKING DISPATCH PANE */}
      {activeSection === 'trip' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Auto-pulled Website / GE Intake Dispatch Summary */}
          <div className="fa-glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>Booking & Dispatch Info (from GE)</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: 12 }}>
              <div style={{ padding: 10, borderRadius: 12, background: 'var(--fa-glass-subtle)', border: '1px solid var(--fa-border)' }}>
                <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', color: 'var(--fa-text-soft)' }}>Vehicle</div>
                <div style={{ fontWeight: 600, marginTop: 2 }}>
                  {[year || v.year, make || v.make, model || v.model, engine || v.engine].filter(Boolean).join(' ') || 'Not provided'}
                </div>
              </div>
              <div style={{ padding: 10, borderRadius: 12, background: 'var(--fa-glass-subtle)', border: '1px solid var(--fa-border)' }}>
                <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', color: 'var(--fa-text-soft)' }}>Schedule / Window</div>
                <div style={{ fontWeight: 600, marginTop: 2 }}>
                  {[job.start_date || job.intake?.preferred?.start, job.intake?.preferred?.window].filter(Boolean).join(' · ') || 'Flexible'}
                </div>
              </div>
            </div>
            <div style={{ padding: 10, borderRadius: 12, background: 'var(--fa-glass-subtle)', border: '1px solid var(--fa-border)', fontSize: 12 }}>
              <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', color: 'var(--fa-text-soft)' }}>Customer Address</div>
              <div style={{ fontWeight: 600, marginTop: 2 }}>{suppliedAddress || 'No address supplied on booking'}</div>
            </div>
            {(job.intake?.services?.length || job.intake?.partsPolicy) && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
                {job.intake?.partsPolicy && (
                  <span className="fa-chip" style={{ cursor: 'default', fontSize: 11 }}>
                    Parts: {job.intake.partsPolicy}
                  </span>
                )}
                {(job.intake?.services || []).map((srv, idx) => (
                  <span key={idx} className="fa-chip" style={{ cursor: 'default', fontSize: 11 }}>{srv}</span>
                ))}
              </div>
            )}
          </div>

          {/* In-Job Trip Calculator & Logger */}
          <form onSubmit={handleSaveJobTrip} className="fa-glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontWeight: 700, fontSize: 15, display: 'flex', alignItems: 'center', gap: 7 }}>
              <MapPinIcon size={16} />
              <span>Log Mileage for This Job</span>
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4, flexWrap: 'wrap', gap: 4 }}>
                <label style={{ fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)' }}>Starting Address</label>
                <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="fa-chip"
                    disabled={Boolean(busy)}
                    style={{ padding: '2px 8px', fontSize: 11, color: 'var(--fa-accent)' }}
                    onClick={async () => {
                      setBusy('Locating approx. position…');
                      setBanner(null);
                      try {
                        const loc = await locateCurrentAddress(sdk, osmSettings);
                        setTripStart(loc.label);
                        setBanner({ kind: 'ok', text: `Located: ${loc.label}` });
                      } catch (err: any) {
                        setBanner({ kind: 'err', text: err?.message || 'Could not get current location' });
                      } finally {
                        setBusy(null);
                      }
                    }}
                  >
                    <MapPinIcon size={11} />
                    <span>My Location</span>
                  </button>
                  {(osmSettings.presets || []).filter(p => p.address.trim()).map((p, i) => (
                    <button key={i} type="button" className="fa-chip" style={{ padding: '2px 8px', fontSize: 11 }} onClick={() => setTripStart(p.address)}>
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
              <input
                type="text"
                value={tripStart}
                onChange={e => setTripStart(e.target.value)}
                placeholder="Starting address (e.g. Shop or Home)"
                className="fa-input"
                required
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Destination (auto-filled from Job)</label>
              <input
                type="text"
                value={tripDest}
                onChange={e => setTripDest(e.target.value)}
                placeholder="Customer address"
                className="fa-input"
                required
              />
            </div>

            <button type="button" className="fa-btn fa-btn-sm" disabled={Boolean(busy)} onClick={handleCalcJobTrip}>
              <NavigationIcon size={14} />
              <span>Calculate Road Distance (OSM)</span>
            </button>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, alignItems: 'end' }}>
              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>One-Way Miles</label>
                <input type="number" step="0.1" min="0.1" value={tripOneWay} onChange={e => setTripOneWay(e.target.value)} placeholder="12.4" className="fa-input" required />
              </div>
              <label className="fa-btn fa-btn-sm" style={{ justifyContent: 'flex-start', padding: '10px 12px', cursor: 'pointer' }}>
                <input type="checkbox" checked={tripRoundTrip} onChange={e => setTripRoundTrip(e.target.checked)} />
                <span>Round-Trip ({tripOneWay ? `${(Number(tripOneWay) * (tripRoundTrip ? 2 : 1)).toFixed(1)} mi` : '×2'})</span>
              </label>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: vehicles.length > 0 ? '1fr 1fr' : '1fr', gap: 10 }}>
              <input type="date" value={tripDate} onChange={e => setTripDate(e.target.value)} className="fa-input" />
              {vehicles.length > 0 && (
                <select value={tripVehicleId} onChange={e => setTripVehicleId(e.target.value)} className="fa-input">
                  {vehicles.map(veh => <option key={veh.id} value={veh.id}>{veh.data.name}</option>)}
                </select>
              )}
            </div>

            <button type="submit" className="fa-btn fa-btn-primary" disabled={Boolean(busy)}>
              <PlusIcon size={15} />
              <span>Save Trip for This Job</span>
            </button>
          </form>

          {jobTrips.length > 0 && (
            <div className="fa-glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>
                Trips on This Job ({jobTrips.reduce((s, t) => s + t.data.miles, 0).toFixed(1)} mi total)
              </div>
              {jobTrips.map(t => (
                <div key={t.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '7px 0', borderBottom: '1px solid var(--fa-border)', fontSize: 12, gap: 8 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {t.data.startAddress} → {t.data.destAddress}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--fa-text-muted)' }}>
                      {t.data.date}{t.data.roundTrip ? ' · Round-Trip' : ' · One-Way'}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontWeight: 800, color: 'var(--fa-accent)' }}>{t.data.miles.toFixed(1)} mi</span>
                    <button type="button" onClick={async () => { await sdk.records.remove(t.id); await loadJobData(); }} style={{ background: 'none', border: 'none', color: 'var(--fa-text-soft)', cursor: 'pointer' }}>
                      <TrashIcon size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SECTION 1: VEHICLE & OCR */}
      {activeSection === 'vehicle' && (
        <form onSubmit={handleSaveVehicle} className="fa-glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>Vehicle Identification</div>
            <input
              ref={ocrInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              style={{ display: 'none' }}
              onChange={(e) => { const fl = e.target.files?.[0]; if (fl) void handleScanFile(fl); e.target.value = ''; }}
            />
            <button
              type="button"
              className="fa-btn fa-btn-primary fa-btn-sm"
              disabled={Boolean(busy)}
              onClick={() => ocrInputRef.current?.click()}
            >
              <ScanIcon size={14} />
              <span>Scan VIN / Plate</span>
            </button>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>VIN (17 characters)</label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="text"
                value={vin}
                onChange={(e) => setVin(normalizeVin(e.target.value))}
                placeholder="1FTFW1E50KFA00000"
                className="fa-input"
                style={{ fontFamily: 'ui-monospace, SFMono-Regular, monospace', letterSpacing: '0.04em' }}
              />
              <button type="button" className="fa-btn fa-btn-sm" disabled={Boolean(busy) || vin.length !== 17} onClick={handleDecodeVin}>
                <SparklesIcon size={14} />
                <span>Decode</span>
              </button>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>License Plate</label>
              <input type="text" value={plate} onChange={(e) => setPlate(e.target.value.toUpperCase())} placeholder="VA-ABC1234" className="fa-input" />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Odometer (mi)</label>
              <input type="number" inputMode="numeric" value={odometer} onChange={(e) => setOdometer(e.target.value)} placeholder="84250" className="fa-input" />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '90px 1fr 1fr', gap: 10 }}>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Year</label>
              <input type="text" value={year} onChange={(e) => setYear(e.target.value)} placeholder="2020" className="fa-input" />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Make</label>
              <input type="text" value={make} onChange={(e) => setMake(e.target.value)} placeholder="Ford" className="fa-input" />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Model</label>
              <input type="text" value={model} onChange={(e) => setModel(e.target.value)} placeholder="F-150" className="fa-input" />
            </div>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Engine / Drivetrain</label>
            <input type="text" value={engine} onChange={(e) => setEngine(e.target.value)} placeholder="3.5L V6 EcoBoost" className="fa-input" />
          </div>

          <button type="submit" className="fa-btn fa-btn-primary" disabled={Boolean(busy)}>
            Save & Sync to GlassExpense
          </button>
        </form>
      )}

      {/* SECTION 2: ENCRYPTED PHOTOS */}
      {activeSection === 'photos' && (
        <div className="fa-glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ fontWeight: 700, fontSize: 15 }}>Encrypted Job Photos</div>
          <div className="fa-scroll-row">
            {PHOTO_CATEGORIES.map(c => (
              <button
                key={c.id}
                type="button"
                className="fa-chip"
                data-active={photoCat === c.id}
                onClick={() => setPhotoCat(c.id)}
              >
                {c.label}
              </button>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              type="text"
              value={photoCaption}
              onChange={(e) => setPhotoCaption(e.target.value)}
              placeholder="Optional caption (e.g. Front rotor wear)"
              className="fa-input"
              style={{ flex: 1 }}
            />
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              style={{ display: 'none' }}
              onChange={(e) => { const fl = e.target.files?.[0]; if (fl) void handleUploadPhoto(fl); e.target.value = ''; }}
            />
            <button type="button" className="fa-btn fa-btn-primary fa-btn-sm" disabled={Boolean(busy)} onClick={() => photoInputRef.current?.click()}>
              <CameraIcon size={15} />
              <span>Snap</span>
            </button>
          </div>

          {attachments.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center', fontSize: 13, color: 'var(--fa-text-muted)' }}>
              No photos attached yet. All photos are encrypted with this job’s E2EE key before upload.
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(135px, 1fr))', gap: 10 }}>
              {attachments.map(att => (
                <div key={att.id} style={{ borderRadius: 16, overflow: 'hidden', border: '1px solid var(--fa-border)', background: 'var(--fa-surface-subtle)' }}>
                  <div style={{ aspectRatio: '4/3', background: 'rgba(15,23,42,0.08)', position: 'relative' }}>
                    {photoUrls[att.id] && (
                      <img src={photoUrls[att.id]} alt={att.meta?.caption || att.category} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    )}
                    <span style={{ position: 'absolute', top: 6, left: 6, padding: '2px 7px', borderRadius: 8, fontSize: 10, fontWeight: 700, textTransform: 'uppercase', background: 'rgba(15,23,42,0.68)', color: '#fff' }}>
                      {att.category}
                    </span>
                    <button
                      type="button"
                      onClick={async () => { await sdk.attachments.remove(job.id, att.id); await loadJobData(); }}
                      style={{ position: 'absolute', top: 6, right: 6, width: 24, height: 24, borderRadius: 8, border: 'none', background: 'rgba(225,29,72,0.85)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                      title="Delete photo"
                    >
                      <TrashIcon size={12} />
                    </button>
                  </div>
                  {att.meta?.caption && (
                    <div style={{ padding: '6px 8px', fontSize: 11, color: 'var(--fa-text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {att.meta.caption}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SECTION 3: PARTS & LABOR -> GE ESTIMATE DRAFT */}
      {activeSection === 'work' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label className="fa-glass" style={{ padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
            <input type="checkbox" checked={syncToEstimate} onChange={(e) => setSyncToEstimate(e.target.checked)} />
            <span>Auto-append logged parts & labor to GlassExpense Estimate draft</span>
          </label>

          {/* Labor Form */}
          <form onSubmit={handleAddLabor} className="fa-glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>Log Labor</div>
            <input type="text" value={laborDesc} onChange={(e) => setLaborDesc(e.target.value)} placeholder="Work performed (e.g. Front pads & rotors replacement)" className="fa-input" required />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Hours</label>
                <input type="number" step="0.25" min="0.25" value={laborHours} onChange={(e) => setLaborHours(e.target.value)} className="fa-input" />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Rate ($/hr)</label>
                <input type="number" step="1" min="0" value={laborRate} onChange={(e) => setLaborRate(e.target.value)} className="fa-input" />
              </div>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--fa-text-muted)', cursor: 'pointer' }}>
              <input type="checkbox" checked={includeBaseFee} onChange={(e) => setIncludeBaseFee(e.target.checked)} />
              <span>Include Base Diagnostic & Travel Fee (${defaultBaseFee})</span>
            </label>
            <button type="submit" className="fa-btn fa-btn-primary fa-btn-sm" disabled={Boolean(busy)}>
              <PlusIcon size={14} />
              <span>Add Labor (${((Number(laborHours) || 0) * (Number(laborRate) || 0) + (includeBaseFee ? defaultBaseFee : 0)).toFixed(2)})</span>
            </button>
          </form>

          {/* Parts Form */}
          <form onSubmit={handleAddPart} className="fa-glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>Log Part</div>
            <input type="text" value={partName} onChange={(e) => setPartName(e.target.value)} placeholder="Part name (e.g. Bosch Ceramic Brake Pads)" className="fa-input" required />
            <div style={{ display: 'grid', gridTemplateColumns: '70px 1fr 1fr', gap: 10 }}>
              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Qty</label>
                <input type="number" min="1" value={partQty} onChange={(e) => setPartQty(e.target.value)} className="fa-input" />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Shop Cost ($)</label>
                <input type="number" step="0.01" min="0" value={partCost} onChange={(e) => setPartCost(e.target.value)} placeholder="48.50" className="fa-input" />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Client Price ($)</label>
                <input type="number" step="0.01" min="0" value={partPrice} onChange={(e) => setPartPrice(e.target.value)} placeholder="65.00" className="fa-input" />
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <label className="fa-btn fa-btn-sm" style={{ flex: 1, justifyContent: 'center', cursor: 'pointer' }}>
                <CameraIcon size={15} />
                <span>{partReceipt ? `Receipt: ${partReceipt.name}` : 'Attach Part Receipt Photo'}</span>
                <input type="file" accept="image/*" capture="environment" onChange={(e) => setPartReceipt(e.target.files?.[0] || null)} style={{ display: 'none' }} />
              </label>
              {partReceipt && (
                <button type="button" className="fa-btn fa-btn-sm" onClick={() => setPartReceipt(null)} title="Remove receipt">
                  <TrashIcon size={14} />
                </button>
              )}
            </div>
            <button type="submit" className="fa-btn fa-btn-primary fa-btn-sm" disabled={Boolean(busy)}>
              <PlusIcon size={14} />
              <span>Add Part to Job</span>
            </button>
          </form>

          {/* Logged Items History */}
          {(laborLogs.length > 0 || partLogs.length > 0) && (
            <div className="fa-glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>Logged on This Job</div>
              {laborLogs.map(l => (
                <div key={l.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '6px 0', borderBottom: '1px solid var(--fa-border)' }}>
                  <div>
                    <div style={{ fontWeight: 600 }}>{l.data.description}</div>
                    <div style={{ fontSize: 11, color: 'var(--fa-text-muted)' }}>
                      {l.data.hours}h × ${l.data.rate}/hr{l.data.syncedToEstimate ? ' · In Estimate' : ''}
                    </div>
                  </div>
                  <div style={{ fontWeight: 700 }}>${(l.data.hours * l.data.rate + (l.data.baseFee || 0)).toFixed(2)}</div>
                </div>
              ))}
              {partLogs.map(p => (
                <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '6px 0', borderBottom: '1px solid var(--fa-border)' }}>
                  <div>
                    <div style={{ fontWeight: 600 }}>{p.data.name} (×{p.data.quantity})</div>
                    <div style={{ fontSize: 11, color: 'var(--fa-text-muted)' }}>
                      Cost ${(p.data.unitCost * p.data.quantity).toFixed(2)}{p.data.syncedToEstimate ? ' · In Estimate' : ''}
                    </div>
                  </div>
                  <div style={{ fontWeight: 700 }}>${(p.data.unitPrice * p.data.quantity).toFixed(2)}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
