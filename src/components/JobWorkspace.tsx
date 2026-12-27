import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  JOB_STAGES, PHOTO_CATEGORIES,
  type AppRecordView, type CustomerJobHistoryItem, type CustomerProfileView, type CustomerSubjectView,
  type GeAddonSdk, type JobAttachmentView, type JobInvoiceSummary, type JobStage,
  type JobStatusRecord, type JobTimerRecord, type JobVehicleEntry, type JobView, type LaborLogRecord, type MileageTripRecord,
  type OsmSettingsRecord, type PartLogRecord, type PhotoCategory, type ServiceVehicleRecord, type TimerRoundingIncrement,
} from '../types';
import { decodeVin, isValidVinFormat, normalizeVin } from '../lib/vin';
import { formatOcrDiagnosticSuffix, formatOcrEngineLabel, scanVehicleImage } from '../lib/ocr';
import { locateCurrentAddress } from '../lib/location';
import { calculateDrivingRoute } from '../lib/osm';
import {
  computeBillableHours, createEmptyTimer, formatElapsedClock, formatElapsedHuman,
  getElapsedMs, pauseTimer, resetTimer, startTimer, stopTimerForCompletion,
} from '../lib/timer';
import { computeJobPaymentView, computeLocalWorkTotals } from '../lib/workTotals';
import {
  ArrowLeftIcon, CameraIcon, CarIcon, CheckIcon, ClockIcon, DollarIcon, MapPinIcon, NavigationIcon,
  PauseIcon, PlayIcon, PlusIcon, RotateCcwIcon, ScanIcon, SparklesIcon, TrashIcon,
} from './Icons';

function initialJobVehicles(job: JobView): JobVehicleEntry[] {
  if (Array.isArray(job.intake?.vehicles) && job.intake!.vehicles!.length > 0) {
    return job.intake!.vehicles!.map((mv, idx) => ({
      id: mv.id || `veh-${idx + 1}`,
      year: mv.year !== undefined && mv.year !== null ? String(mv.year) : '',
      make: mv.make || '',
      model: mv.model || '',
      engine: mv.engine || '',
      vin: mv.vin || '',
      licensePlate: mv.licensePlate || '',
      mileage: mv.mileage || '',
      notes: mv.notes || '',
    }));
  }
  const v = job.intake?.vehicle || {};
  const f = job.intake?.fields || {};
  return [{
    id: 'veh-1',
    year: v.year !== undefined && v.year !== null ? String(v.year) : '',
    make: v.make || '',
    model: v.model || '',
    engine: v.engine || '',
    vin: v.vin || '',
    licensePlate: f.license_plate || '',
    mileage: f.mileage || '',
  }];
}

function vehicleChipLabel(v: JobVehicleEntry, idx: number): string {
  const ymm = [v.year, v.make, v.model].filter(Boolean).join(' ').trim();
  return ymm ? `#${idx + 1} ${ymm}` : `Vehicle ${idx + 1}`;
}

interface Props {
  sdk: GeAddonSdk;
  job: JobView;
  vehicles: AppRecordView<ServiceVehicleRecord>[];
  initialStage: JobStage;
  onBack: () => void;
  onStageChanged: (jobId: string, stage: JobStage) => void;
  onTimerChanged?: (jobId: string, timer: JobTimerRecord) => void;
  onPaymentChanged?: (jobId: string, summary: JobInvoiceSummary) => void;
  onJobUpdated: (job: JobView) => void;
}

export default function JobWorkspace({ sdk, job, vehicles, initialStage, onBack, onStageChanged, onTimerChanged, onPaymentChanged, onJobUpdated }: Props) {
  const [activeSection, setActiveSection] = useState<'vehicle' | 'trip' | 'photos' | 'work'>('vehicle');
  const [stage, setStage] = useState<JobStage>(initialStage);
  const [statusRecId, setStatusRecId] = useState<string | undefined>(undefined);
  const [timerRecId, setTimerRecId] = useState<string | undefined>(undefined);
  const [timer, setTimer] = useState<JobTimerRecord>(() => createEmptyTimer());
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Multi-vehicle state (Vehicle 1 mirrors legacy intake.vehicle + intake.fields)
  const [jobVehicles, setJobVehicles] = useState<JobVehicleEntry[]>(() => initialJobVehicles(job));
  const [activeVehicleIdx, setActiveVehicleIdx] = useState(0);
  const safeVehicleIdx = Math.min(activeVehicleIdx, Math.max(0, jobVehicles.length - 1));
  const activeVehicle = jobVehicles[safeVehicleIdx] || jobVehicles[0];
  const [workVehicleId, setWorkVehicleId] = useState<string>(() => initialJobVehicles(job)[0]?.id || 'veh-1');
  const [photoVehicleId, setPhotoVehicleId] = useState<string>(() => initialJobVehicles(job)[0]?.id || 'veh-1');
  const [photoViewAll, setPhotoViewAll] = useState<boolean>(true);

  const updateActiveVehicle = (patch: Partial<JobVehicleEntry>) => {
    setJobVehicles(prev => prev.map((entry, idx) => (idx === safeVehicleIdx ? { ...entry, ...patch } : entry)));
  };

  const vin = activeVehicle?.vin || '';
  const plate = activeVehicle?.licensePlate || '';
  const odometer = activeVehicle?.mileage || '';
  const year = activeVehicle?.year !== undefined && activeVehicle?.year !== null ? String(activeVehicle.year) : '';
  const make = activeVehicle?.make || '';
  const model = activeVehicle?.model || '';
  const engine = activeVehicle?.engine || '';

  const handleAddJobVehicle = () => {
    const newId = `veh-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    setJobVehicles(prev => {
      const next = [...prev, { id: newId, year: '', make: '', model: '', engine: '', vin: '', licensePlate: '', mileage: '' }];
      setActiveVehicleIdx(next.length - 1);
      setWorkVehicleId(newId);
      setPhotoVehicleId(newId);
      return next;
    });
  };

  const handleRemoveJobVehicle = (idx: number) => {
    if (jobVehicles.length <= 1) return;
    const label = vehicleChipLabel(jobVehicles[idx], idx);
    if (!window.confirm(`Remove ${label} from this job?`)) return;
    setJobVehicles(prev => {
      const next = prev.filter((_, k) => k !== idx);
      const nextIdx = Math.max(0, Math.min(idx, next.length - 1));
      setActiveVehicleIdx(nextIdx);
      if (workVehicleId === prev[idx]?.id) setWorkVehicleId(next[nextIdx]?.id || '');
      if (photoVehicleId === prev[idx]?.id) setPhotoVehicleId(next[nextIdx]?.id || '');
      return next;
    });
  };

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

  // Payment / Invoice sync state
  const [invoiceSummary, setInvoiceSummary] = useState<JobInvoiceSummary | null>(null);
  const [payMethod, setPayMethod] = useState('cash');
  const [payAmount, setPayAmount] = useState('');
  const [payDate, setPayDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [payRef, setPayRef] = useState('');

  // Linked Customer & Service History (Customer Garage Sync)
  const [linkedCustomer, setLinkedCustomer] = useState<CustomerProfileView | null>(null);
  const [customerSubjects, setCustomerSubjects] = useState<CustomerSubjectView[]>([]);
  const [customerHistory, setCustomerHistory] = useState<CustomerJobHistoryItem[]>([]);
  const [historyFilter, setHistoryFilter] = useState<'vehicle' | 'all'>('all');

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
  const vinScanInputRef = useRef<HTMLInputElement>(null);
  const plateScanInputRef = useRef<HTMLInputElement>(null);
  const odoScanInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);

  const loadJobData = async () => {
    try {
      const [statusRecs, timerRecs, lRecs, pRecs, atts, allTrips, osmRecs, invSummary, jobCust] = await Promise.all([
        sdk.records.list<JobStatusRecord>('job', job.id, 'job_status'),
        sdk.records.list<JobTimerRecord>('job', job.id, 'job_timer'),
        sdk.records.list<LaborLogRecord>('job', job.id, 'labor_log'),
        sdk.records.list<PartLogRecord>('job', job.id, 'part_log'),
        sdk.attachments.list(job.id),
        sdk.records.list<MileageTripRecord>('user', sdk.user.id, 'mileage_trip'),
        sdk.records.list<OsmSettingsRecord>('user', sdk.user.id, 'osm_settings'),
        sdk.jobs.getInvoiceSummary ? sdk.jobs.getInvoiceSummary(job.id).catch(() => null) : Promise.resolve(null),
        sdk.customers?.getForJob ? sdk.customers.getForJob(job.id).catch(() => null) : Promise.resolve(null),
      ]);
      if (jobCust?.customer) {
        setLinkedCustomer(jobCust.customer);
        setCustomerSubjects(jobCust.subjects || []);
        if (sdk.customers?.listJobHistory) {
          sdk.customers.listJobHistory(jobCust.customer.id).then(h => {
            setCustomerHistory(h.filter(item => item.jobId !== job.id));
          }).catch(() => {});
        }
      } else {
        setLinkedCustomer(null);
        setCustomerSubjects([]);
        setCustomerHistory([]);
      }
      const localWork = computeLocalWorkTotals(lRecs, pRecs);
      if (invSummary) {
        setInvoiceSummary(invSummary);
        onPaymentChanged?.(job.id, invSummary);
        const preferredMethod = invSummary.paymentMethods.find(m => m.enabled)?.key;
        if (preferredMethod) setPayMethod(prev => (prev === 'cash' ? preferredMethod : prev));
      }
      const nextPayView = computeJobPaymentView(localWork, invSummary);
      if (nextPayView.balance > 0) setPayAmount(nextPayView.balance.toFixed(2));
      else if (nextPayView.totalDue > 0 && !nextPayView.fullyPaid) setPayAmount(nextPayView.totalDue.toFixed(2));
      else setPayAmount('');
      if (statusRecs[0]) {
        setStatusRecId(statusRecs[0].id);
        setStage(statusRecs[0].data.stage);
      }
      if (timerRecs[0]?.data) {
        setTimerRecId(timerRecs[0].id);
        setTimer(timerRecs[0].data);
        onTimerChanged?.(job.id, timerRecs[0].data);
        if (timerRecs[0].data.lastCompletedHours && timerRecs[0].data.appliedToLabor === false) {
          setLaborHours(String(timerRecs[0].data.lastCompletedHours));
        }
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

  useEffect(() => {
    if (timer.status !== 'running') return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [timer.status]);

  const saveTimerRecord = async (nextTimer: JobTimerRecord) => {
    setTimer(nextTimer);
    onTimerChanged?.(job.id, nextTimer);
    try {
      const saved = await sdk.records.put<JobTimerRecord>({
        id: timerRecId,
        scopeType: 'job',
        scopeId: job.id,
        recordType: 'job_timer',
        data: nextTimer,
      });
      setTimerRecId(saved.id);
    } catch { /* non-blocking */ }
  };

  const handleStageSelect = async (next: JobStage) => {
    const prevStage = stage;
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

      // Auto-start job timer when entering Diagnosing or In Progress
      if (next === 'diagnosing' || next === 'in_progress') {
        if (timer.status !== 'running') {
          const started = startTimer(timer);
          await saveTimerRecord(started);
          setBanner({ kind: 'ok', text: `Job timer ${timer.accumulatedMs > 0 ? 'resumed' : 'started'} (${next === 'diagnosing' ? 'Diagnosing' : 'In Progress'}).` });
        }
      } else if (next === 'completed') {
        // Auto-stop timer & auto-populate Labor Hours on completion
        const elapsedBefore = getElapsedMs(timer);
        if (timer.status === 'running' || elapsedBefore > 0) {
          const { timer: stopped, billableHours, totalMs } = stopTimerForCompletion(timer, prevStage);
          await saveTimerRecord(stopped);
          if (billableHours > 0) {
            setLaborHours(String(billableHours));
            setBanner({
              kind: 'ok',
              text: `Job completed! Timer tracked ${formatElapsedHuman(totalMs)} → ${billableHours} hrs auto-filled in Work → Labor Hours.`,
            });
          }
        }
      }
    } catch (e: any) {
      setBanner({ kind: 'err', text: e?.message || 'Could not save stage' });
    }
  };

  const handleScanField = async (file: File, target: 'vin' | 'plate' | 'odometer') => {
    const label = target === 'vin' ? 'VIN' : target === 'plate' ? 'License Plate' : 'Odometer';
    setBusy(`Scanning ${label} (On-Device OCR / Barcode)…`);
    setBanner(null);
    try {
      const res = await scanVehicleImage(sdk, file, target);
      const engineLabel = formatOcrEngineLabel(res);
      const diag = formatOcrDiagnosticSuffix(res);

      const activeVehLabel = activeVehicle ? vehicleChipLabel(activeVehicle, safeVehicleIdx) : undefined;
      // Attach the scan photo automatically to the active vehicle under the matching category
      const cat: PhotoCategory = target === 'vin' ? 'vin' : target === 'plate' ? 'plate' : 'diagnostic';
      await sdk.attachments.upload(job.id, file, {
        category: cat,
        caption: `${label} scan (${engineLabel})`,
        ...(activeVehicle?.id ? { vehicleId: activeVehicle.id, vehicleLabel: activeVehLabel } : {}),
      });

      if (target === 'vin') {
        if (res.vin) {
          updateActiveVehicle({ vin: res.vin });
          if (isValidVinFormat(res.vin)) {
            setBusy('Decoding VIN via NHTSA…');
            try {
              const decoded = await decodeVin(sdk, res.vin);
              updateActiveVehicle({
                vin: res.vin,
                ...(decoded.year ? { year: decoded.year } : {}),
                ...(decoded.make ? { make: decoded.make } : {}),
                ...(decoded.model ? { model: decoded.model } : {}),
                ...(decoded.engine ? { engine: decoded.engine } : {}),
              });
              const checkWarn = res.vinChecksumValid === false ? ' (check digit mismatch — verify 1 character)' : '';
              setBanner({ kind: 'ok', text: `Scanned VIN ${res.vin} via ${engineLabel} & decoded ${decoded.year} ${decoded.make} ${decoded.model}!${checkWarn}` });
            } catch {
              setBanner({ kind: 'ok', text: `Extracted VIN ${res.vin} via ${engineLabel}.${res.vinChecksumValid === false ? ' Verify characters (check digit mismatch).' : ''}` });
            }
          } else {
            setBanner({ kind: 'err', text: `Read partial VIN "${res.vin}" via ${engineLabel} — verify all 17 characters.` });
          }
        } else {
          setBanner({ kind: 'err', text: `Photo attached, but no 17-character VIN could be read clearly (${engineLabel}).${diag} Type or retry closer.` });
        }
      } else if (target === 'plate') {
        if (res.license_plate) {
          const fullPlate = res.state && !res.license_plate.startsWith(`${res.state}-`) ? `${res.state}-${res.license_plate}` : res.license_plate;
          updateActiveVehicle({ licensePlate: fullPlate });
          setBanner({ kind: 'ok', text: `Scanned Plate ${fullPlate} via ${engineLabel}.${diag}` });
        } else {
          setBanner({ kind: 'err', text: `Photo attached, but no license plate could be read clearly (${engineLabel}).${diag} Type or retry.` });
        }
      } else {
        if (res.odometer) {
          updateActiveVehicle({ mileage: res.odometer });
          setBanner({ kind: 'ok', text: `Scanned Odometer ${Number(res.odometer).toLocaleString()} mi via ${engineLabel}.${diag}` });
        } else {
          setBanner({ kind: 'err', text: `Photo attached, but no odometer reading could be read clearly (${engineLabel}).${diag} Type or retry.` });
        }
      }
      await loadJobData();
    } catch (e: any) {
      setBanner({ kind: 'err', text: e?.message || `${label} scan failed` });
    } finally {
      setBusy(null);
    }
  };

  const handleDecodeVin = async () => {
    const clean = normalizeVin(vin);
    updateActiveVehicle({ vin: clean });
    if (!isValidVinFormat(clean)) {
      setBanner({ kind: 'err', text: 'Enter a valid 17-character VIN first.' });
      return;
    }
    setBusy('Decoding VIN via NHTSA…');
    setBanner(null);
    try {
      const decoded = await decodeVin(sdk, clean);
      updateActiveVehicle({
        vin: clean,
        ...(decoded.year ? { year: decoded.year } : {}),
        ...(decoded.make ? { make: decoded.make } : {}),
        ...(decoded.model ? { model: decoded.model } : {}),
        ...(decoded.engine ? { engine: decoded.engine } : {}),
      });
      setBanner({ kind: 'ok', text: `Decoded: ${[decoded.year, decoded.make, decoded.model, decoded.trim, decoded.engine].filter(Boolean).join(' ')}` });
    } catch (e: any) {
      setBanner({ kind: 'err', text: e?.message || 'NHTSA VIN decode failed' });
    } finally {
      setBusy(null);
    }
  };

  const buildCleanedVehicles = (): JobVehicleEntry[] => jobVehicles.map((entry, idx) => ({
    id: entry.id || `veh-${idx + 1}`,
    vin: normalizeVin(entry.vin || ''),
    year: String(entry.year ?? '').trim(),
    make: (entry.make || '').trim(),
    model: (entry.model || '').trim(),
    engine: (entry.engine || '').trim(),
    licensePlate: (entry.licensePlate || '').trim().toUpperCase(),
    mileage: (entry.mileage || '').replace(/[^0-9]/g, ''),
  }));

  const syncVehiclesToIntake = async (cleanedList: JobVehicleEntry[]) => {
    const primary = cleanedList[0];
    if (!primary) return null;
    const updated = await sdk.jobs.updateIntake(job.id, {
      vehicles: cleanedList,
      vehicle: {
        vin: primary.vin || '',
        year: String(primary.year || ''),
        make: primary.make || '',
        model: primary.model || '',
        engine: primary.engine || '',
      },
      fields: {
        year: String(primary.year || ''),
        make: primary.make || '',
        model: primary.model || '',
        engine: primary.engine || '',
        vin: primary.vin || '',
        license_plate: primary.licensePlate || '',
        mileage: primary.mileage || '',
      },
    });
    if (updated) onJobUpdated(updated);
    return updated;
  };

  const handleSaveVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('Saving vehicle details to GlassExpense…');
    setBanner(null);
    try {
      const cleanedList = buildCleanedVehicles();
      setJobVehicles(cleanedList);
      const primary = cleanedList[0];
      await syncVehiclesToIntake(cleanedList);

      // Two-way Garage Sync: enrich existing Customer Subjects (VIN, plate, odometer) & save any newly added vehicles to their Garage!
      let garageSyncedCount = 0;
      if (linkedCustomer && sdk.customers?.upsertSubject) {
        const syncedIds: string[] = [];
        const existingGarage = customerSubjects.filter(s => s.kind === 'vehicle' && !s.archived);
        const todayIso = new Date().toISOString().slice(0, 10);
        for (const entry of cleanedList) {
          const matched = existingGarage.find(s =>
            s.id === entry.id
            || (entry.vin && s.fields.vin && s.fields.vin.toUpperCase() === entry.vin.toUpperCase())
            || (entry.year && entry.make && entry.model && s.fields.year === String(entry.year) && s.fields.make?.toLowerCase() === entry.make.toLowerCase() && s.fields.model?.toLowerCase() === entry.model.toLowerCase()),
          );
          const fields: Record<string, string> = {
            ...(entry.year ? { year: String(entry.year) } : {}),
            ...(entry.make ? { make: entry.make } : {}),
            ...(entry.model ? { model: entry.model } : {}),
            ...(entry.engine ? { engine: entry.engine } : {}),
            ...(entry.vin ? { vin: entry.vin } : {}),
            ...(entry.licensePlate ? { license_plate: entry.licensePlate } : {}),
            ...(entry.mileage ? { mileage: entry.mileage } : {}),
          };
          if (Object.keys(fields).length === 0) continue;
          try {
            const savedSubj = await sdk.customers.upsertSubject(linkedCustomer.id, {
              ...(matched ? { id: matched.id } : {}),
              kind: 'vehicle',
              schemaKey: 'automotive',
              fields,
              lastServicedAt: todayIso,
            });
            syncedIds.push(savedSubj.id);
            garageSyncedCount++;
          } catch { /* non-blocking */ }
        }
        if (syncedIds.length > 0 && sdk.customers.linkJob) {
          await sdk.customers.linkJob(job.id, linkedCustomer.id, syncedIds).catch(() => {});
        }
        if (sdk.customers.listSubjects) {
          const freshSubjects = await sdk.customers.listSubjects(linkedCustomer.id).catch(() => customerSubjects);
          setCustomerSubjects(freshSubjects);
        }
      }

      const primarySummary = [primary.year, primary.make, primary.model, primary.engine].filter(Boolean).join(' ');
      const subtitle = cleanedList.length > 1
        ? `${primarySummary || 'Vehicle 1'} + ${cleanedList.length - 1} more`
        : primarySummary || 'Vehicle details recorded';
      void sdk.jobs.setAddonCard?.(job.id, {
        title: 'GE Automotive',
        subtitle,
        badges: [
          ...(cleanedList.length > 1 ? [{ label: 'Vehicles', value: String(cleanedList.length) }] : []),
          ...(primary.vin ? [{ label: 'VIN', value: primary.vin }] : []),
          ...(primary.licensePlate ? [{ label: 'Plate', value: primary.licensePlate }] : []),
          ...(primary.mileage ? [{ label: 'Odometer', value: `${Number(primary.mileage).toLocaleString()} mi` }] : []),
        ],
        actionLabel: 'Open in GE Auto',
      }).catch(() => {});
      setBanner({
        kind: 'ok',
        text: garageSyncedCount > 0
          ? `Synced ${cleanedList.length} vehicle${cleanedList.length === 1 ? '' : 's'} to GlassExpense job & ${linkedCustomer?.displayName}'s saved Garage.`
          : cleanedList.length > 1
            ? `Synced ${cleanedList.length} vehicles to GlassExpense job & multi-vehicle invoicing.`
            : 'Vehicle info synced to GlassExpense job & invoicing.',
      });
    } catch (e: any) {
      setBanner({ kind: 'err', text: e?.message || 'Failed to save vehicle details' });
    } finally {
      setBusy(null);
    }
  };

  const handleSaveAsCustomer = async () => {
    if (!sdk.customers?.upsert || !sdk.customers?.linkJob) return;
    setBusy('Saving customer & vehicles to GlassExpense directory…');
    setBanner(null);
    try {
      const cust = await sdk.customers.upsert({
        displayName: job.client_name || job.title || 'Customer',
        ...(job.client_email ? { email: job.client_email } : {}),
        ...(job.client_phone ? { phone: job.client_phone } : {}),
        ...(suppliedAddress ? { addresses: [{ id: 'addr-1', label: 'Primary', raw: suppliedAddress, isDefault: true }] } : {}),
        portalEnabled: true,
      });
      const subjectIds: string[] = [];
      for (const entry of jobVehicles) {
        const fields: Record<string, string> = {
          ...(entry.year ? { year: String(entry.year) } : {}),
          ...(entry.make ? { make: entry.make } : {}),
          ...(entry.model ? { model: entry.model } : {}),
          ...(entry.engine ? { engine: entry.engine } : {}),
          ...(entry.vin ? { vin: normalizeVin(entry.vin) } : {}),
          ...(entry.licensePlate ? { license_plate: entry.licensePlate.toUpperCase() } : {}),
          ...(entry.mileage ? { mileage: entry.mileage.replace(/[^0-9]/g, '') } : {}),
        };
        if (Object.keys(fields).length > 0 && sdk.customers.upsertSubject) {
          const s = await sdk.customers.upsertSubject(cust.id, { kind: 'vehicle', schemaKey: 'automotive', fields });
          subjectIds.push(s.id);
        }
      }
      await sdk.customers.linkJob(job.id, cust.id, subjectIds);
      await loadJobData();
      setBanner({ kind: 'ok', text: `Saved ${cust.displayName} & ${subjectIds.length} vehicle${subjectIds.length === 1 ? '' : 's'} to Customer Directory!` });
    } catch (e: any) {
      setBanner({ kind: 'err', text: e?.message || 'Could not save customer' });
    } finally {
      setBusy(null);
    }
  };

  const handleUploadPhoto = async (file: File) => {
    setBusy('Encrypting & uploading photo…');
    setBanner(null);
    try {
      const targetIdx = jobVehicles.length > 1
        ? jobVehicles.findIndex(v => v.id === photoVehicleId)
        : 0;
      const targetVeh = targetIdx >= 0 ? jobVehicles[targetIdx] : undefined;
      const targetLabel = targetVeh ? vehicleChipLabel(targetVeh, targetIdx) : undefined;
      await sdk.attachments.upload(job.id, file, {
        category: photoCat,
        caption: photoCaption.trim() || undefined,
        ...(targetVeh?.id ? { vehicleId: targetVeh.id, vehicleLabel: targetLabel } : {}),
      });
      setPhotoCaption('');
      await loadJobData();
      setBanner({
        kind: 'ok',
        text: targetLabel && jobVehicles.length > 1
          ? `Encrypted photo attached to ${targetLabel}.`
          : 'Encrypted photo attached to job.',
      });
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
      const taggedVehicleIdx = jobVehicles.length > 1 ? jobVehicles.findIndex(v => v.id === workVehicleId) : -1;
      const taggedVehicleId = taggedVehicleIdx >= 0 ? jobVehicles[taggedVehicleIdx].id : undefined;
      const taggedVehicleLabel = taggedVehicleIdx >= 0 ? vehicleChipLabel(jobVehicles[taggedVehicleIdx], taggedVehicleIdx) : undefined;
      const lines: Array<{ description: string; quantity: number; unitPrice: number; kind: 'labor' | 'fee'; vehicleId?: string }> = [
        { description: laborDesc.trim(), quantity: hours, unitPrice: rate, kind: 'labor', ...(taggedVehicleId ? { vehicleId: taggedVehicleId } : {}) },
      ];
      if (includeBaseFee && defaultBaseFee > 0) {
        lines.push({ description: 'Base Diagnostic & Travel Fee', quantity: 1, unitPrice: defaultBaseFee, kind: 'fee' });
      }
      if (syncToEstimate) {
        const cleanedList = buildCleanedVehicles();
        if (cleanedList.some(v => v.vin || v.licensePlate || v.mileage || v.year || v.make || v.model)) {
          await syncVehiclesToIntake(cleanedList).catch(() => {});
        }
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
          ...(taggedVehicleId ? { vehicleId: taggedVehicleId, vehicleLabel: taggedVehicleLabel } : {}),
          syncedToEstimate: syncToEstimate,
          created_at: new Date().toISOString(),
        },
      });
      if (timer.lastCompletedHours && timer.appliedToLabor === false) {
        await saveTimerRecord({ ...timer, appliedToLabor: true, updated_at: new Date().toISOString() });
      }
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
      const taggedVehicleIdx = jobVehicles.length > 1 ? jobVehicles.findIndex(v => v.id === workVehicleId) : -1;
      const taggedVehicleId = taggedVehicleIdx >= 0 ? jobVehicles[taggedVehicleIdx].id : undefined;
      const taggedVehicleLabel = taggedVehicleIdx >= 0 ? vehicleChipLabel(jobVehicles[taggedVehicleIdx], taggedVehicleIdx) : undefined;
      if (cost > 0) {
        await sdk.expenses.create(job.id, {
          amount: Math.round(cost * qty * 100) / 100,
          description: `Part: ${partName.trim()}${qty > 1 ? ` (x${qty})` : ''}${taggedVehicleLabel ? ` [${taggedVehicleLabel}]` : ''}`,
          entry_type: 'expense',
          date: new Date().toISOString().slice(0, 10),
          receiptFile: partReceipt,
        });
      }
      if (syncToEstimate && price > 0) {
        const cleanedList = buildCleanedVehicles();
        if (cleanedList.some(v => v.vin || v.licensePlate || v.mileage || v.year || v.make || v.model)) {
          await syncVehiclesToIntake(cleanedList).catch(() => {});
        }
        await sdk.jobs.appendEstimateItems(job.id, [
          { description: `Part: ${partName.trim()}`, quantity: qty, unitPrice: price, kind: 'materials', ...(taggedVehicleId ? { vehicleId: taggedVehicleId } : {}) },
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
          ...(taggedVehicleId ? { vehicleId: taggedVehicleId, vehicleLabel: taggedVehicleLabel } : {}),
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

  const localWorkTotals = useMemo(() => computeLocalWorkTotals(laborLogs, partLogs), [laborLogs, partLogs]);
  const paymentView = useMemo(() => computeJobPaymentView(localWorkTotals, invoiceSummary), [localWorkTotals, invoiceSummary]);

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sdk.jobs.recordPayment) {
      setBanner({ kind: 'err', text: 'Update GlassExpense to enable direct payment sync.' });
      return;
    }
    const amt = Number(payAmount) || paymentView.balance;
    if (!(amt > 0)) {
      setBanner({ kind: 'err', text: 'Enter a payment amount greater than $0.00 (or log labor/parts first).' });
      return;
    }
    setBusy('Recording payment in GlassExpense…');
    setBanner(null);
    try {
      const updated = await sdk.jobs.recordPayment(job.id, {
        method: payMethod,
        amount: amt,
        date: payDate,
        reference: payRef.trim() || undefined,
      });
      setInvoiceSummary(updated);
      onPaymentChanged?.(job.id, updated);
      setPayRef('');
      const updatedView = computeJobPaymentView(localWorkTotals, updated);
      setPayAmount(updatedView.balance > 0 ? updatedView.balance.toFixed(2) : '');
      const methodLabel = updated.paymentMethods.find(m => m.key === payMethod)?.label || payMethod;
      const docLabel = updated.docType === 'invoice' ? 'Invoice' : 'Estimate (not finalized)';
      setBanner({
        kind: 'ok',
        text: `Recorded $${amt.toFixed(2)} via ${methodLabel} on ${docLabel} ${updated.invoiceNumber || ''} & synced income entry.`,
      });
    } catch (err: any) {
      setBanner({ kind: 'err', text: err?.message || 'Failed to record payment' });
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
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ fontSize: 18, fontWeight: 800, letterSpacing: '-0.02em' }}>{job.title}</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              {linkedCustomer && customerHistory.length > 0 && (
                <span style={{
                  display: 'inline-flex', alignItems: 'center', gap: 4,
                  padding: '3px 9px', borderRadius: 999, fontSize: 11, fontWeight: 700,
                  background: 'var(--fa-accent-soft)', color: 'var(--fa-accent)',
                }}>
                  Returning · {customerHistory.length} prior {customerHistory.length === 1 ? 'visit' : 'visits'}
                </span>
              )}
              {paymentView.fullyPaid && (
                <span style={{
                  display: 'inline-flex', alignItems: 'center', gap: 4,
                  padding: '3px 10px', borderRadius: 999, fontSize: 11, fontWeight: 800,
                  background: 'var(--fa-success-soft)', color: 'var(--fa-success)', letterSpacing: '0.04em',
                }}>
                  <CheckIcon size={12} />
                  PAID{invoiceSummary && invoiceSummary.payments.length > 0 ? ` · ${(invoiceSummary.paymentMethods.find(m => m.key === invoiceSummary.payments[invoiceSummary.payments.length - 1].method)?.label || invoiceSummary.payments[invoiceSummary.payments.length - 1].method).toUpperCase()}` : ''}
                </span>
              )}
            </div>
          </div>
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

        {/* Built-In Job Timer Bar */}
        {(() => {
          const elapsedMs = getElapsedMs(timer, nowMs);
          const inc: TimerRoundingIncrement = timer.roundingIncrement ?? 0.25;
          const previewHrs = computeBillableHours(elapsedMs, inc);
          const isRunning = timer.status === 'running';
          return (
            <div style={{
              display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10,
              padding: '10px 12px', borderRadius: 14, background: 'var(--fa-surface-subtle)', border: '1px solid var(--fa-border)',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{
                  width: 8, height: 8, borderRadius: 99,
                  background: isRunning ? '#10b981' : elapsedMs > 0 ? '#f59e0b' : 'var(--fa-text-soft)',
                  boxShadow: isRunning ? '0 0 0 4px rgba(16,185,129,0.22)' : 'none',
                }} />
                <ClockIcon size={15} color="var(--fa-accent)" />
                <div>
                  <div style={{ fontFamily: 'ui-monospace, SFMono-Regular, monospace', fontWeight: 800, fontSize: 15, lineHeight: 1.1 }}>
                    {formatElapsedClock(elapsedMs)}
                    {previewHrs > 0 && (
                      <span style={{ fontFamily: 'inherit', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginLeft: 8 }}>
                        ≈ {previewHrs}h billable
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 10, color: 'var(--fa-text-soft)', marginTop: 2 }}>
                    {isRunning ? 'Running · auto-fills Labor Hours on Completed' : timer.status === 'paused' ? 'Paused' : elapsedMs > 0 ? 'Stopped · ready to log' : 'Auto-starts on Diagnosing / In Progress'}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                {isRunning ? (
                  <button type="button" className="fa-btn fa-btn-sm" style={{ padding: '5px 10px' }} onClick={() => void saveTimerRecord(pauseTimer(timer, stage))}>
                    <PauseIcon size={13} />
                    <span>Pause</span>
                  </button>
                ) : (
                  <button type="button" className="fa-btn fa-btn-sm" style={{ padding: '5px 10px', color: 'var(--fa-accent)' }} onClick={() => void saveTimerRecord(startTimer(timer))}>
                    <PlayIcon size={13} />
                    <span>{elapsedMs > 0 ? 'Resume' : 'Start'}</span>
                  </button>
                )}
                {previewHrs > 0 && (
                  <button
                    type="button"
                    className="fa-btn fa-btn-sm"
                    style={{ padding: '5px 9px' }}
                    title="Copy tracked billable hours into Labor Hours"
                    onClick={() => {
                      setLaborHours(String(previewHrs));
                      setActiveSection('work');
                      setBanner({ kind: 'ok', text: `Filled ${previewHrs} hrs from job timer into Labor Hours.` });
                    }}
                  >
                    Use {previewHrs}h
                  </button>
                )}
                <select
                  aria-label="Timer rounding increment"
                  value={String(inc)}
                  onChange={(e) => {
                    const nextInc = Number(e.target.value) as TimerRoundingIncrement;
                    const updated: JobTimerRecord = { ...timer, roundingIncrement: nextInc, updated_at: new Date().toISOString() };
                    void saveTimerRecord(updated);
                  }}
                  style={{
                    fontSize: 11, padding: '4px 6px', borderRadius: 8,
                    border: '1px solid var(--fa-border)', background: 'var(--fa-glass-subtle)', color: 'var(--fa-text-muted)',
                  }}
                  title="Billable rounding increment"
                >
                  <option value="0.25">0.25h</option>
                  <option value="0.1">0.1h</option>
                  <option value="0.01">Exact</option>
                </select>
                {elapsedMs > 0 && (
                  <button
                    type="button"
                    className="fa-btn fa-btn-sm"
                    style={{ padding: '5px 8px', color: 'var(--fa-text-soft)' }}
                    title="Reset timer"
                    onClick={() => {
                      if (window.confirm('Reset job timer to 00:00?')) {
                        void saveTimerRecord(resetTimer(new Date(), inc));
                      }
                    }}
                  >
                    <RotateCcwIcon size={13} />
                  </button>
                )}
              </div>
            </div>
          );
        })()}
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
          ['vehicle', jobVehicles.length > 1 ? `Vehicles (${jobVehicles.length})` : 'Vehicle'],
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
                <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', color: 'var(--fa-text-soft)' }}>
                  {jobVehicles.length > 1 ? `Vehicles (${jobVehicles.length})` : 'Vehicle'}
                </div>
                <div style={{ fontWeight: 600, marginTop: 2 }}>
                  {jobVehicles.map((jv, idx) => [jv.year, jv.make, jv.model, jv.engine].filter(Boolean).join(' ') || (jobVehicles.length > 1 ? `Vehicle ${idx + 1}` : '')).filter(Boolean).join(' · ') || 'Not provided'}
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

      {/* SECTION 1: VEHICLE & OCR (MULTI-VEHICLE ENABLED) */}
      {activeSection === 'vehicle' && (
        <form onSubmit={handleSaveVehicle} className="fa-glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ fontWeight: 700, fontSize: 15, display: 'flex', alignItems: 'center', gap: 7 }}>
              <CarIcon size={16} color="var(--fa-accent)" />
              <span>{jobVehicles.length > 1 ? `Vehicles on Job (${jobVehicles.length})` : 'Vehicle Identification'}</span>
            </div>
            <button type="button" className="fa-btn fa-btn-sm" onClick={handleAddJobVehicle} style={{ color: 'var(--fa-accent)' }}>
              <PlusIcon size={13} />
              <span>Add Vehicle</span>
            </button>
          </div>

          {jobVehicles.length > 1 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              {jobVehicles.map((jv, idx) => (
                <div
                  key={jv.id}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: 4, borderRadius: 999,
                    background: idx === safeVehicleIdx ? 'var(--fa-accent)' : 'var(--fa-surface-subtle)',
                    color: idx === safeVehicleIdx ? '#fff' : 'var(--fa-text-muted)',
                    border: '1px solid var(--fa-border)',
                    padding: '4px 10px', fontSize: 12, fontWeight: 700,
                  }}
                >
                  <button
                    type="button"
                    onClick={() => { setActiveVehicleIdx(idx); setWorkVehicleId(jv.id); setPhotoVehicleId(jv.id); }}
                    style={{ background: 'none', border: 'none', color: 'inherit', font: 'inherit', cursor: 'pointer', padding: 0 }}
                  >
                    {vehicleChipLabel(jv, idx)}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemoveJobVehicle(idx)}
                    title={`Remove ${vehicleChipLabel(jv, idx)}`}
                    style={{ background: 'none', border: 'none', color: 'inherit', opacity: 0.75, cursor: 'pointer', padding: '0 0 0 2px', display: 'flex' }}
                  >
                    <TrashIcon size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <input
            ref={vinScanInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            style={{ display: 'none' }}
            onChange={(e) => { const fl = e.target.files?.[0]; if (fl) void handleScanField(fl, 'vin'); e.target.value = ''; }}
          />
          <input
            ref={plateScanInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            style={{ display: 'none' }}
            onChange={(e) => { const fl = e.target.files?.[0]; if (fl) void handleScanField(fl, 'plate'); e.target.value = ''; }}
          />
          <input
            ref={odoScanInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            style={{ display: 'none' }}
            onChange={(e) => { const fl = e.target.files?.[0]; if (fl) void handleScanField(fl, 'odometer'); e.target.value = ''; }}
          />

          <div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>VIN (17 characters)</label>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <input
                type="text"
                value={vin}
                onChange={(e) => updateActiveVehicle({ vin: normalizeVin(e.target.value) })}
                placeholder="1FTFW1E50KFA00000"
                className="fa-input"
                style={{ flex: '1 1 160px', fontFamily: 'ui-monospace, SFMono-Regular, monospace', letterSpacing: '0.04em' }}
              />
              <button
                type="button"
                className="fa-btn fa-btn-primary fa-btn-sm"
                disabled={Boolean(busy)}
                onClick={() => vinScanInputRef.current?.click()}
                title="Scan VIN photo"
              >
                <ScanIcon size={14} />
                <span>Scan VIN</span>
              </button>
              <button type="button" className="fa-btn fa-btn-sm" disabled={Boolean(busy) || vin.length !== 17} onClick={handleDecodeVin}>
                <SparklesIcon size={14} />
                <span>Decode</span>
              </button>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>License Plate</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input type="text" value={plate} onChange={(e) => updateActiveVehicle({ licensePlate: e.target.value.toUpperCase() })} placeholder="VA-ABC1234" className="fa-input" style={{ flex: 1, minWidth: 0 }} />
                <button
                  type="button"
                  className="fa-btn fa-btn-sm"
                  disabled={Boolean(busy)}
                  onClick={() => plateScanInputRef.current?.click()}
                  title="Scan license plate photo"
                >
                  <ScanIcon size={14} />
                  <span>Scan</span>
                </button>
              </div>
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Odometer (mi)</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input type="number" inputMode="numeric" value={odometer} onChange={(e) => updateActiveVehicle({ mileage: e.target.value })} placeholder="84250" className="fa-input" style={{ flex: 1, minWidth: 0 }} />
                <button
                  type="button"
                  className="fa-btn fa-btn-sm"
                  disabled={Boolean(busy)}
                  onClick={() => odoScanInputRef.current?.click()}
                  title="Scan odometer reading photo"
                >
                  <ScanIcon size={14} />
                  <span>Scan</span>
                </button>
              </div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '90px 1fr 1fr', gap: 10 }}>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Year</label>
              <input type="text" value={year} onChange={(e) => updateActiveVehicle({ year: e.target.value })} placeholder="2020" className="fa-input" />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Make</label>
              <input type="text" value={make} onChange={(e) => updateActiveVehicle({ make: e.target.value })} placeholder="Ford" className="fa-input" />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Model</label>
              <input type="text" value={model} onChange={(e) => updateActiveVehicle({ model: e.target.value })} placeholder="F-150" className="fa-input" />
            </div>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Engine / Drivetrain</label>
            <input type="text" value={engine} onChange={(e) => updateActiveVehicle({ engine: e.target.value })} placeholder="3.5L V6 EcoBoost" className="fa-input" />
          </div>

          <button type="submit" className="fa-btn fa-btn-primary" disabled={Boolean(busy)}>
            {jobVehicles.length > 1 ? `Save All ${jobVehicles.length} Vehicles & Sync to GlassExpense` : 'Save & Sync to GlassExpense'}
          </button>

          {/* Linked Customer Garage & Service History */}
          {sdk.customers && (
            <div style={{ marginTop: 4, paddingTop: 12, borderTop: '1px solid var(--fa-border)', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {linkedCustomer ? (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--fa-text)' }}>
                      Customer Garage: {linkedCustomer.displayName} ({customerSubjects.filter(s => s.kind === 'vehicle' && !s.archived).length} saved)
                    </div>
                    {customerHistory.length > 0 && (
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button type="button" className="fa-chip" data-active={historyFilter === 'all'} onClick={() => setHistoryFilter('all')} style={{ padding: '2px 8px', fontSize: 10 }}>
                          All ({customerHistory.length})
                        </button>
                        <button type="button" className="fa-chip" data-active={historyFilter === 'vehicle'} onClick={() => setHistoryFilter('vehicle')} style={{ padding: '2px 8px', fontSize: 10 }}>
                          This Vehicle
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Quick-load another saved vehicle from Customer's Garage onto this job */}
                  {customerSubjects.filter(s => s.kind === 'vehicle' && !s.archived && !jobVehicles.some(jv => jv.id === s.id || (jv.vin && s.fields.vin && jv.vin === s.fields.vin))).length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                      <span style={{ fontSize: 11, color: 'var(--fa-text-soft)' }}>Add from garage:</span>
                      {customerSubjects
                        .filter(s => s.kind === 'vehicle' && !s.archived && !jobVehicles.some(jv => jv.id === s.id || (jv.vin && s.fields.vin && jv.vin === s.fields.vin)))
                        .map(s => (
                          <button
                            key={s.id}
                            type="button"
                            className="fa-chip"
                            style={{ padding: '3px 9px', fontSize: 11, color: 'var(--fa-accent)' }}
                            onClick={() => {
                              setJobVehicles(prev => {
                                const next = [...prev, {
                                  id: s.id,
                                  year: s.fields.year || '',
                                  make: s.fields.make || '',
                                  model: s.fields.model || '',
                                  engine: s.fields.engine || '',
                                  vin: s.fields.vin || '',
                                  licensePlate: s.fields.license_plate || '',
                                  mileage: s.fields.mileage || '',
                                }];
                                setActiveVehicleIdx(next.length - 1);
                                setWorkVehicleId(s.id);
                                setPhotoVehicleId(s.id);
                                return next;
                              });
                            }}
                          >
                            + {s.label}
                          </button>
                        ))}
                    </div>
                  )}

                  {/* Service History List */}
                  {(() => {
                    const activeYmm = [year, make, model].filter(Boolean).join(' ').toLowerCase();
                    const shown = historyFilter === 'vehicle'
                      ? customerHistory.filter(h =>
                          h.subjectIds.includes(activeVehicle?.id)
                          || (activeYmm && h.subjectLabels.some(l => l.toLowerCase().includes(activeYmm))),
                        )
                      : customerHistory;
                    if (shown.length === 0) {
                      return (
                        <div style={{ fontSize: 11, color: 'var(--fa-text-soft)' }}>
                          {customerHistory.length === 0 ? 'First recorded visit for this customer. Saving vehicles keeps their Garage updated.' : 'No prior visits match this specific vehicle.'}
                        </div>
                      );
                    }
                    return (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--fa-text-soft)' }}>
                          Past Service History
                        </div>
                        {shown.slice(0, 8).map(h => (
                          <div key={h.jobId} style={{ padding: '8px 10px', borderRadius: 12, background: 'var(--fa-surface-subtle)', border: '1px solid var(--fa-border)', fontSize: 12 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontWeight: 700 }}>
                              <span>{h.subjectLabels.join(', ') || h.title}</span>
                              <span style={{ color: 'var(--fa-text-soft)', fontSize: 11 }}>{h.startDate || h.createdAt.slice(0, 10)}</span>
                            </div>
                            <div style={{ fontSize: 11, color: 'var(--fa-text-muted)', marginTop: 2 }}>
                              {[
                                h.services.length ? h.services.join(', ') : h.title,
                                h.mileage ? `${Number(h.mileage).toLocaleString()} mi` : '',
                                h.grandTotal ? `$${h.grandTotal.toFixed(2)}${h.invoiceStatus ? ` (${h.invoiceStatus})` : ''}` : '',
                              ].filter(Boolean).join(' · ')}
                            </div>
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                </>
              ) : (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 11, color: 'var(--fa-text-soft)' }}>Not linked to a recurring Customer profile yet.</span>
                  <button type="button" className="fa-btn fa-btn-sm" disabled={Boolean(busy)} onClick={() => void handleSaveAsCustomer()}>
                    <PlusIcon size={13} />
                    <span>Save Customer &amp; Garage</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </form>
      )}

      {/* SECTION 2: ENCRYPTED PHOTOS */}
      {activeSection === 'photos' && (
        <div className="fa-glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>Encrypted Job Photos</div>
            {jobVehicles.length > 1 && (
              <div style={{ display: 'flex', gap: 4 }}>
                <button
                  type="button"
                  className="fa-chip"
                  data-active={photoViewAll}
                  onClick={() => setPhotoViewAll(true)}
                  style={{ padding: '3px 9px', fontSize: 11 }}
                >
                  All Grouped ({attachments.length})
                </button>
                <button
                  type="button"
                  className="fa-chip"
                  data-active={!photoViewAll}
                  onClick={() => setPhotoViewAll(false)}
                  style={{ padding: '3px 9px', fontSize: 11 }}
                >
                  Selected Only
                </button>
              </div>
            )}
          </div>

          {jobVehicles.length > 1 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--fa-text-soft)' }}>
                Pair New Photos With Vehicle
              </div>
              <div className="fa-scroll-row">
                {jobVehicles.map((jv, idx) => {
                  const count = attachments.filter(a => a.meta?.vehicleId === jv.id).length;
                  const active = photoVehicleId === jv.id;
                  return (
                    <button
                      key={jv.id}
                      type="button"
                      className="fa-chip"
                      data-active={active}
                      onClick={() => setPhotoVehicleId(jv.id)}
                    >
                      {vehicleChipLabel(jv, idx)} ({count})
                    </button>
                  );
                })}
                {(() => {
                  const vehIds = new Set(jobVehicles.map(v => v.id));
                  const genCount = attachments.filter(a => !a.meta?.vehicleId || !vehIds.has(a.meta.vehicleId)).length;
                  return (
                    <button
                      type="button"
                      className="fa-chip"
                      data-active={photoVehicleId === ''}
                      onClick={() => setPhotoVehicleId('')}
                    >
                      General Job ({genCount})
                    </button>
                  );
                })()}
              </div>
            </div>
          )}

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

          {(() => {
            const renderPhotoGrid = (list: JobAttachmentView[]) => (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(135px, 1fr))', gap: 10 }}>
                {list.map(att => (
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
            );

            if (attachments.length === 0) {
              return (
                <div style={{ padding: 24, textAlign: 'center', fontSize: 13, color: 'var(--fa-text-muted)' }}>
                  No photos attached yet. All photos are encrypted with this job’s E2EE key before upload.
                </div>
              );
            }

            if (jobVehicles.length > 1) {
              const vehIds = new Set(jobVehicles.map(v => v.id));
              if (!photoViewAll) {
                const filtered = photoVehicleId
                  ? attachments.filter(a => a.meta?.vehicleId === photoVehicleId)
                  : attachments.filter(a => !a.meta?.vehicleId || !vehIds.has(a.meta.vehicleId));
                if (filtered.length === 0) {
                  const selIdx = jobVehicles.findIndex(v => v.id === photoVehicleId);
                  const selLabel = selIdx >= 0 ? vehicleChipLabel(jobVehicles[selIdx], selIdx) : 'General Job';
                  return (
                    <div style={{ padding: 20, textAlign: 'center', fontSize: 13, color: 'var(--fa-text-muted)' }}>
                      No photos paired with {selLabel} yet. Tap <strong>Snap</strong> above to attach one.
                    </div>
                  );
                }
                return renderPhotoGrid(filtered);
              }

              const groups: Array<{ key: string; title: string; items: JobAttachmentView[] }> = [
                ...jobVehicles.map((jv, idx) => ({
                  key: jv.id,
                  title: vehicleChipLabel(jv, idx),
                  items: attachments.filter(a => a.meta?.vehicleId === jv.id),
                })),
                {
                  key: '__general__',
                  title: 'General Job Photos',
                  items: attachments.filter(a => !a.meta?.vehicleId || !vehIds.has(a.meta.vehicleId)),
                },
              ].filter(g => g.items.length > 0);

              return (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  {groups.map(grp => (
                    <div key={grp.key} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--fa-text)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span>{grp.title}</span>
                        <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--fa-text-soft)' }}>
                          {grp.items.length} {grp.items.length === 1 ? 'photo' : 'photos'}
                        </span>
                      </div>
                      {renderPhotoGrid(grp.items)}
                    </div>
                  ))}
                </div>
              );
            }

            return renderPhotoGrid(attachments);
          })()}
        </div>
      )}

      {/* SECTION 3: PARTS & LABOR -> GE ESTIMATE DRAFT */}
      {activeSection === 'work' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label className="fa-glass" style={{ padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
            <input type="checkbox" checked={syncToEstimate} onChange={(e) => setSyncToEstimate(e.target.checked)} />
            <span>Auto-append logged parts &amp; labor to GlassExpense Estimate draft</span>
          </label>

          {jobVehicles.length > 1 && (
            <div className="fa-glass" style={{ padding: '10px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--fa-text-muted)' }}>Assign New Labor / Parts To:</span>
              <select
                value={workVehicleId}
                onChange={(e) => setWorkVehicleId(e.target.value)}
                className="fa-input"
                style={{ width: 'auto', minWidth: 180, padding: '6px 10px', fontSize: 12 }}
              >
                {jobVehicles.map((jv, idx) => (
                  <option key={jv.id} value={jv.id}>{vehicleChipLabel(jv, idx)}</option>
                ))}
                <option value="">General / All Vehicles</option>
              </select>
            </div>
          )}

          {/* Labor Form */}
          <form onSubmit={handleAddLabor} className="fa-glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>Log Labor</div>
            <input type="text" value={laborDesc} onChange={(e) => setLaborDesc(e.target.value)} placeholder="Work performed (e.g. Front pads & rotors replacement)" className="fa-input" required />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <label style={{ fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)' }}>Hours</label>
                  {timer.lastCompletedHours && timer.appliedToLabor === false && (
                    <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--fa-success)' }}>From timer</span>
                  )}
                </div>
                <input type="number" step="0.01" min="0.01" value={laborHours} onChange={(e) => setLaborHours(e.target.value)} className="fa-input" />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Rate ($/hr)</label>
                <input type="number" step="1" min="0" value={laborRate} onChange={(e) => setLaborRate(e.target.value)} className="fa-input" />
              </div>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--fa-text-muted)', cursor: 'pointer', flexWrap: 'wrap' }}>
              <input type="checkbox" checked={includeBaseFee} onChange={(e) => setIncludeBaseFee(e.target.checked)} />
              <span>Include Base Diagnostic &amp; Travel Fee (${defaultBaseFee}) — added to Fees, Tax &amp; Totals</span>
              {laborLogs.some(l => l.data.includeBaseFee && (l.data.baseFee || 0) > 0) && (
                <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 7px', borderRadius: 99, background: 'var(--fa-success-soft)', color: 'var(--fa-success)' }}>
                  Already added
                </span>
              )}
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

          {/* Payment & Mark Paid -> GlassExpense Invoice/Estimate Sync */}
          {sdk.jobs.recordPayment && (
            <form onSubmit={handleRecordPayment} className="fa-glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ fontWeight: 700, fontSize: 15, display: 'flex', alignItems: 'center', gap: 7 }}>
                  <DollarIcon size={16} color="var(--fa-success)" />
                  <span>Payment Status</span>
                </div>
                <span style={{
                  fontSize: 11, fontWeight: 700, padding: '3px 9px', borderRadius: 999,
                  background: paymentView.fullyPaid ? 'var(--fa-success-soft)' : 'var(--fa-surface-subtle)',
                  color: paymentView.fullyPaid ? 'var(--fa-success)' : 'var(--fa-text-muted)',
                  border: '1px solid var(--fa-border)',
                }}>
                  {paymentView.fullyPaid
                    ? `Paid ($${paymentView.paid.toFixed(2)})`
                    : paymentView.totalDue > 0
                      ? `Due $${paymentView.balance.toFixed(2)} of $${paymentView.totalDue.toFixed(2)}`
                      : 'Unpaid'}
                </span>
              </div>

              {(localWorkTotals.grandTotal > 0 || localWorkTotals.partsCostTotal > 0) && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, padding: '8px 10px', borderRadius: 12, background: 'var(--fa-surface-subtle)', border: '1px solid var(--fa-border)', fontSize: 12 }}>
                  <span><strong>Logged Total:</strong> ${localWorkTotals.grandTotal.toFixed(2)}</span>
                  {localWorkTotals.partsCostTotal > 0 && (
                    <span style={{ color: 'var(--fa-text-muted)' }}><strong>Parts Expense:</strong> ${localWorkTotals.partsCostTotal.toFixed(2)}</span>
                  )}
                </div>
              )}

              {invoiceSummary?.payments && invoiceSummary.payments.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '8px 10px', borderRadius: 12, background: 'var(--fa-success-soft)', fontSize: 12 }}>
                  {invoiceSummary.payments.map(p => {
                    const label = invoiceSummary.paymentMethods.find(m => m.key === p.method)?.label || p.method;
                    return (
                      <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, color: 'var(--fa-success)', fontWeight: 600 }}>
                        <span>{label}{p.reference ? ` (${p.reference})` : ''} · {p.date}</span>
                        <span>${p.amount.toFixed(2)}</span>
                      </div>
                    );
                  })}
                </div>
              )}

              {!paymentView.fullyPaid && (
                <>
                  <div>
                    <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 5 }}>Payment Method</label>
                    <div className="fa-scroll-row">
                      {(() => {
                        const base = invoiceSummary?.paymentMethods?.length
                          ? [
                              ...invoiceSummary.paymentMethods.filter(m => m.enabled),
                              ...invoiceSummary.paymentMethods.filter(m => !m.enabled),
                            ]
                          : [
                              { key: 'cash', label: 'Cash', enabled: true },
                              { key: 'zelle', label: 'Zelle', enabled: true },
                              { key: 'venmo', label: 'Venmo', enabled: true },
                              { key: 'cashapp', label: 'Cash App', enabled: true },
                              { key: 'paypal', label: 'PayPal', enabled: true },
                              { key: 'check', label: 'Check', enabled: true },
                              { key: 'other', label: 'Other', enabled: true },
                            ];
                        return base.map(m => (
                          <button
                            key={m.key}
                            type="button"
                            className="fa-chip"
                            data-active={payMethod === m.key}
                            onClick={() => setPayMethod(m.key)}
                          >
                            {payMethod === m.key && <CheckIcon size={12} />}
                            {m.label}
                          </button>
                        ));
                      })()}
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                    <div>
                      <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Amount ($)</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={payAmount}
                        onChange={(e) => setPayAmount(e.target.value)}
                        placeholder={paymentView.balance > 0 ? paymentView.balance.toFixed(2) : '0.00'}
                        className="fa-input"
                        required
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Payment Date</label>
                      <input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} className="fa-input" required />
                    </div>
                  </div>

                  <input
                    type="text"
                    value={payRef}
                    onChange={(e) => setPayRef(e.target.value)}
                    placeholder="Optional reference (e.g. Check #1042 or Zelle confirmation)"
                    className="fa-input"
                  />

                  <div style={{ fontSize: 11, color: 'var(--fa-text-soft)' }}>
                    {invoiceSummary?.docType === 'invoice'
                      ? 'Syncs payment to your GlassExpense Final Invoice & records job income.'
                      : 'Marks the GlassExpense Estimate as Paid & records job income without finalizing it.'}
                  </div>

                  <button type="submit" className="fa-btn fa-btn-primary fa-btn-sm" disabled={Boolean(busy)}>
                    <CheckIcon size={14} />
                    <span>Mark Paid &amp; Sync to GlassExpense{payAmount ? ` ($${Number(payAmount).toFixed(2)})` : ''}</span>
                  </button>
                </>
              )}
            </form>
          )}

          {/* Logged Items History */}
          {(laborLogs.length > 0 || partLogs.length > 0) && (
            <div className="fa-glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>Logged on This Job</div>
              {laborLogs.map(l => (
                <div key={l.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '6px 0', borderBottom: '1px solid var(--fa-border)' }}>
                  <div>
                    <div style={{ fontWeight: 600 }}>{l.data.description}</div>
                    <div style={{ fontSize: 11, color: 'var(--fa-text-muted)' }}>
                      {l.data.hours}h × ${l.data.rate}/hr
                      {l.data.includeBaseFee && (l.data.baseFee || 0) > 0 ? ` + $${l.data.baseFee} Base Fee` : ''}
                      {l.data.vehicleLabel ? ` · ${l.data.vehicleLabel}` : ''}
                      {l.data.syncedToEstimate ? ' · In Estimate' : ''}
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
                      Cost ${(p.data.unitCost * p.data.quantity).toFixed(2)}
                      {p.data.vehicleLabel ? ` · ${p.data.vehicleLabel}` : ''}
                      {p.data.syncedToEstimate ? ' · In Estimate' : ''}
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
