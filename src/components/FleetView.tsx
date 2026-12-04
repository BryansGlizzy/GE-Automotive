import React, { useEffect, useMemo, useState } from 'react';
import {
  MAINTENANCE_TYPES,
  type AppRecordView, type FuelFillupRecord, type GeAddonSdk, type JobView,
  type MaintenanceRecord, type MaintenanceType, type ServiceVehicleRecord,
} from '../types';
import { CameraIcon, DownloadIcon, FuelIcon, PlusIcon, TrashIcon, TruckIcon, WrenchIcon } from './Icons';

interface Props {
  sdk: GeAddonSdk;
  jobs: JobView[];
  vehicles: AppRecordView<ServiceVehicleRecord>[];
  onReloadFleet: () => Promise<void>;
  onReloadJobs: () => Promise<void>;
}

const today = () => new Date().toISOString().slice(0, 10);

export default function FleetView({ sdk, jobs, vehicles, onReloadFleet, onReloadJobs }: Props) {
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>('');
  const [subTab, setSubTab] = useState<'fuel' | 'maintenance' | 'vehicles'>('fuel');
  const [fillups, setFillups] = useState<AppRecordView<FuelFillupRecord>[]>([]);
  const [maint, setMaint] = useState<AppRecordView<MaintenanceRecord>[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Add Vehicle form
  const [vName, setVName] = useState('');
  const [vYear, setVYear] = useState('');
  const [vMake, setVMake] = useState('');
  const [vModel, setVModel] = useState('');
  const [vPlate, setVPlate] = useState('');
  const [vOdo, setVOdo] = useState('');
  const [vBizPct, setVBizPct] = useState('100');
  const [vLedgerId, setVLedgerId] = useState('__create__');

  // Fuel Fill-up form
  const [fDate, setFDate] = useState(today());
  const [fGallons, setFGallons] = useState('');
  const [fPpg, setFPpg] = useState('');
  const [fTotal, setFTotal] = useState('');
  const [fOdo, setFOdo] = useState('');
  const [fStation, setFStation] = useState('');
  const [fReceipt, setFReceipt] = useState<File | null>(null);

  // Maintenance form
  const [mDate, setMDate] = useState(today());
  const [mType, setMType] = useState<MaintenanceType>('Oil Change');
  const [mCost, setMCost] = useState('');
  const [mOdo, setMOdo] = useState('');
  const [mVendor, setMVendor] = useState('');
  const [mNotes, setMNotes] = useState('');
  const [mNextMiles, setMNextMiles] = useState('');
  const [mNextDate, setMNextDate] = useState('');
  const [mReceipt, setMReceipt] = useState<File | null>(null);

  const expenseLedgers = useMemo(
    () => jobs.filter(j => !j.is_archived && !j.locked && j.mode === 'expense'),
    [jobs],
  );

  useEffect(() => {
    if (!selectedVehicleId && vehicles[0]) {
      setSelectedVehicleId(vehicles[0].id);
    }
  }, [vehicles, selectedVehicleId]);

  const activeVehicle = vehicles.find(v => v.id === selectedVehicleId) ?? vehicles[0] ?? null;

  const loadLogs = async () => {
    try {
      const [fRecs, mRecs] = await Promise.all([
        sdk.records.list<FuelFillupRecord>('user', sdk.user.id, 'fuel_fillup'),
        sdk.records.list<MaintenanceRecord>('user', sdk.user.id, 'maintenance_record'),
      ]);
      setFillups(fRecs.sort((a, b) => b.data.date.localeCompare(a.data.date)));
      setMaint(mRecs.sort((a, b) => b.data.date.localeCompare(a.data.date)));
    } catch { /* ignore */ }
  };

  useEffect(() => { void loadLogs(); }, []);

  const vehicleFillups = useMemo(
    () => (activeVehicle ? fillups.filter(f => f.data.vehicleId === activeVehicle.id) : fillups),
    [fillups, activeVehicle],
  );
  const vehicleMaint = useMemo(
    () => (activeVehicle ? maint.filter(m => m.data.vehicleId === activeVehicle.id) : maint),
    [maint, activeVehicle],
  );

  const currentYear = new Date().getFullYear().toString();
  const ytdFuel = vehicleFillups.filter(f => f.data.date.startsWith(currentYear)).reduce((s, f) => s + (f.data.totalCost || 0), 0);
  const ytdMaint = vehicleMaint.filter(m => m.data.date.startsWith(currentYear)).reduce((s, m) => s + (m.data.cost || 0), 0);
  const mpgSamples = vehicleFillups.map(f => f.data.mpg).filter((n): n is number => typeof n === 'number' && n > 2 && n < 120);
  const avgMpg = mpgSamples.length ? (mpgSamples.reduce((a, b) => a + b, 0) / mpgSamples.length).toFixed(1) : '—';

  const handleAddVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vName.trim()) return;
    setBusy('Saving service vehicle…');
    setMsg(null);
    try {
      let linkedLedgerId: string | null = vLedgerId === '__create__' || !vLedgerId ? null : vLedgerId;
      if (vLedgerId === '__create__') {
        // Create a dedicated Vehicle Expense ledger in GlassExpense via the E2EE router
        const res = await fetch('/api/jobs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: `${vName.trim()} — Fleet`,
            description: `Service vehicle expense ledger managed by GE Automotive (${[vYear, vMake, vModel].filter(Boolean).join(' ')})`,
            mode: 'expense',
            ledger_type: 'vehicle',
          }),
        });
        if (res.ok) {
          const createdJob = await res.json();
          linkedLedgerId = createdJob.id;
          await onReloadJobs();
        }
      }

      const saved = await sdk.records.put<ServiceVehicleRecord>({
        scopeType: 'user',
        scopeId: sdk.user.id,
        recordType: 'service_vehicle',
        data: {
          name: vName.trim(),
          year: vYear.trim() || undefined,
          make: vMake.trim() || undefined,
          model: vModel.trim() || undefined,
          plate: vPlate.trim().toUpperCase() || undefined,
          startingOdometer: Number(vOdo) || undefined,
          businessUsePct: Math.min(100, Math.max(1, Number(vBizPct) || 100)),
          linkedLedgerId,
          created_at: new Date().toISOString(),
        },
      });
      setVName(''); setVYear(''); setVMake(''); setVModel(''); setVPlate(''); setVOdo('');
      await onReloadFleet();
      setSelectedVehicleId(saved.id);
      setSubTab('fuel');
      setMsg({ kind: 'ok', text: `Added "${saved.data.name}"${linkedLedgerId ? ' & linked to GE Vehicle Expense ledger' : ''}.` });
    } catch (e: any) {
      setMsg({ kind: 'err', text: e?.message || 'Failed to add vehicle' });
    } finally {
      setBusy(null);
    }
  };

  const handleLogFuel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeVehicle) {
      setMsg({ kind: 'err', text: 'Add a service vehicle first.' });
      return;
    }
    let gallons = Number(fGallons) || 0;
    let ppg = Number(fPpg) || 0;
    let total = Number(fTotal) || 0;
    if (gallons > 0 && ppg > 0 && !total) total = Math.round(gallons * ppg * 100) / 100;
    else if (total > 0 && ppg > 0 && !gallons) gallons = Math.round((total / ppg) * 1000) / 1000;
    else if (total > 0 && gallons > 0 && !ppg) ppg = Math.round((total / gallons) * 1000) / 1000;

    if (total <= 0) {
      setMsg({ kind: 'err', text: 'Enter gallons + $/gal or total cost.' });
      return;
    }

    const odo = Number(fOdo) || undefined;
    let mpg: number | undefined;
    if (odo && gallons > 0) {
      const prevWithOdo = vehicleFillups.find(f => f.data.odometer && f.data.odometer < odo);
      if (prevWithOdo?.data.odometer) {
        const diff = odo - prevWithOdo.data.odometer;
        if (diff > 5 && diff < 2000) mpg = Math.round((diff / gallons) * 10) / 10;
      }
    }

    setBusy('Logging fill-up to GlassExpense…');
    setMsg(null);
    try {
      let synced = false;
      if (activeVehicle.data.linkedLedgerId) {
        const desc = [
          `Fuel: ${gallons ? `${gallons} gal` : 'Fill-up'}`,
          ppg ? `@ $${ppg.toFixed(3)}/gal` : '',
          fStation.trim() ? `— ${fStation.trim()}` : '',
          odo ? `(${odo.toLocaleString()} mi)` : '',
        ].filter(Boolean).join(' ');
        await sdk.expenses.create(activeVehicle.data.linkedLedgerId, {
          amount: total,
          description: desc,
          entry_type: 'expense',
          date: fDate,
          receiptFile: fReceipt,
        });
        synced = true;
      }

      await sdk.records.put<FuelFillupRecord>({
        scopeType: 'user',
        scopeId: sdk.user.id,
        recordType: 'fuel_fillup',
        data: {
          vehicleId: activeVehicle.id,
          date: fDate,
          gallons,
          pricePerGallon: ppg,
          totalCost: total,
          odometer: odo,
          mpg,
          station: fStation.trim() || undefined,
          syncedToExpense: synced,
          created_at: new Date().toISOString(),
        },
      });
      setFGallons(''); setFTotal(''); setFOdo(''); setFStation(''); setFReceipt(null);
      await loadLogs();
      setMsg({
        kind: 'ok',
        text: `Logged $${total.toFixed(2)} fill-up${mpg ? ` (${mpg} MPG)` : ''}${synced ? ' & synced to GE Tax/Expense ledger' : ''}.`,
      });
    } catch (e: any) {
      setMsg({ kind: 'err', text: e?.message || 'Failed to log fill-up' });
    } finally {
      setBusy(null);
    }
  };

  const handleLogMaintenance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeVehicle) {
      setMsg({ kind: 'err', text: 'Add a service vehicle first.' });
      return;
    }
    const cost = Number(mCost) || 0;
    if (cost <= 0) {
      setMsg({ kind: 'err', text: 'Enter the service cost.' });
      return;
    }
    setBusy('Logging maintenance to GlassExpense…');
    setMsg(null);
    try {
      let synced = false;
      if (activeVehicle.data.linkedLedgerId) {
        const keywordPrefix = mType === 'Insurance' ? 'Auto Insurance' : `Vehicle Maintenance (${mType})`;
        const desc = [
          keywordPrefix,
          mVendor.trim() ? `— ${mVendor.trim()}` : '',
          mOdo ? `(${Number(mOdo).toLocaleString()} mi)` : '',
          mNotes.trim() ? `: ${mNotes.trim()}` : '',
        ].filter(Boolean).join(' ');
        await sdk.expenses.create(activeVehicle.data.linkedLedgerId, {
          amount: cost,
          description: desc,
          entry_type: 'expense',
          date: mDate,
          receiptFile: mReceipt,
        });
        synced = true;
      }

      await sdk.records.put<MaintenanceRecord>({
        scopeType: 'user',
        scopeId: sdk.user.id,
        recordType: 'maintenance_record',
        data: {
          vehicleId: activeVehicle.id,
          date: mDate,
          serviceType: mType,
          cost,
          odometer: Number(mOdo) || undefined,
          vendor: mVendor.trim() || undefined,
          notes: mNotes.trim() || undefined,
          nextDueMiles: Number(mNextMiles) || undefined,
          nextDueDate: mNextDate || undefined,
          syncedToExpense: synced,
          created_at: new Date().toISOString(),
        },
      });
      setMCost(''); setMOdo(''); setMVendor(''); setMNotes(''); setMNextMiles(''); setMNextDate(''); setMReceipt(null);
      await loadLogs();
      setMsg({ kind: 'ok', text: `Logged ${mType} ($${cost.toFixed(2)})${synced ? ' & synced to GE Tax/Expense ledger' : ''}.` });
    } catch (e: any) {
      setMsg({ kind: 'err', text: e?.message || 'Failed to log maintenance' });
    } finally {
      setBusy(null);
    }
  };

  const handleExportFleetCsv = () => {
    const vehicleName = (id: string) => vehicles.find(v => v.id === id)?.data.name || 'Primary Vehicle';
    const esc = (v: string) => `"${String(v || '').replace(/"/g, '""')}"`;
    const rows = [
      ['Date', 'Category', 'Vehicle', 'Details / Vendor', 'Gallons', '$/Gal', 'Odometer', 'MPG', 'Total ($)'].join(','),
      ...fillups.map(f => [
        esc(f.data.date),
        esc('Fuel'),
        esc(vehicleName(f.data.vehicleId)),
        esc(f.data.station || 'Fuel Fill-up'),
        f.data.gallons ? f.data.gallons.toFixed(3) : '',
        f.data.pricePerGallon ? f.data.pricePerGallon.toFixed(3) : '',
        f.data.odometer ?? '',
        f.data.mpg ?? '',
        f.data.totalCost.toFixed(2),
      ].join(',')),
      ...maint.map(m => [
        esc(m.data.date),
        esc(m.data.serviceType),
        esc(vehicleName(m.data.vehicleId)),
        esc([m.data.vendor, m.data.notes].filter(Boolean).join(' — ')),
        '', '', m.data.odometer ?? '', '', m.data.cost.toFixed(2),
      ].join(',')),
    ];
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ge-auto-fleet-${new Date().getFullYear()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingTop: 14 }}>
      {/* Vehicle Switcher */}
      <div className="fa-scroll-row" style={{ alignItems: 'center' }}>
        {vehicles.map(v => (
          <button
            key={v.id}
            type="button"
            className="fa-chip"
            data-active={activeVehicle?.id === v.id}
            onClick={() => {
              setSelectedVehicleId(v.id);
              if (v.data.defaultGasRate) setFPpg(String(v.data.defaultGasRate));
            }}
          >
            <TruckIcon size={13} />
            <span>{v.data.name}</span>
          </button>
        ))}
        <button
          type="button"
          className="fa-chip"
          data-active={subTab === 'vehicles'}
          onClick={() => setSubTab('vehicles')}
        >
          <PlusIcon size={13} />
          <span>{vehicles.length === 0 ? 'Add Service Vehicle' : 'Manage Fleet'}</span>
        </button>
        {(fillups.length > 0 || maint.length > 0) && (
          <button type="button" className="fa-chip" onClick={handleExportFleetCsv} title="Export Fuel & Maintenance CSV for Taxes">
            <DownloadIcon size={13} />
            <span>Export CSV</span>
          </button>
        )}
      </div>

      {/* YTD Summary Strip */}
      {activeVehicle && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
          <div className="fa-glass" style={{ padding: 13 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--fa-text-soft)', textTransform: 'uppercase' }}>{currentYear} Fuel</div>
            <div style={{ fontSize: 19, fontWeight: 800, marginTop: 2 }}>${ytdFuel.toFixed(0)}</div>
          </div>
          <div className="fa-glass" style={{ padding: 13 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--fa-text-soft)', textTransform: 'uppercase' }}>Avg MPG</div>
            <div style={{ fontSize: 19, fontWeight: 800, marginTop: 2, color: 'var(--fa-accent)' }}>{avgMpg}</div>
          </div>
          <div className="fa-glass" style={{ padding: 13 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--fa-text-soft)', textTransform: 'uppercase' }}>{currentYear} Maint.</div>
            <div style={{ fontSize: 19, fontWeight: 800, marginTop: 2 }}>${ytdMaint.toFixed(0)}</div>
          </div>
        </div>
      )}

      {/* Sub-tabs */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
        {([
          ['fuel', 'Fuel Fill-up'],
          ['maintenance', 'Maintenance'],
          ['vehicles', `Vehicles (${vehicles.length})`],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className="fa-btn fa-btn-sm"
            onClick={() => setSubTab(key)}
            style={subTab === key ? { background: 'var(--fa-accent)', color: '#fff', borderColor: 'transparent' } : undefined}
          >
            {label}
          </button>
        ))}
      </div>

      {(busy || msg) && (
        <div className="fa-glass" style={{ padding: '10px 14px', fontSize: 13, fontWeight: 600, color: busy ? 'var(--fa-accent)' : msg?.kind === 'ok' ? 'var(--fa-success)' : 'var(--fa-danger)' }}>
          {busy || msg?.text}
        </div>
      )}

      {/* FUEL TAB */}
      {subTab === 'fuel' && (
        <>
          <form onSubmit={handleLogFuel} className="fa-glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontWeight: 700, fontSize: 15, display: 'flex', alignItems: 'center', gap: 7 }}>
              <FuelIcon size={16} />
              <span>Record Fuel Fill-up</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Date</label>
                <input type="date" value={fDate} onChange={e => setFDate(e.target.value)} className="fa-input" />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Odometer (mi)</label>
                <input type="number" inputMode="numeric" value={fOdo} onChange={e => setFOdo(e.target.value)} placeholder="112450" className="fa-input" />
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Gallons</label>
                <input type="number" step="0.001" value={fGallons} onChange={e => setFGallons(e.target.value)} placeholder="16.4" className="fa-input" />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>$ / Gal</label>
                <input type="number" step="0.001" value={fPpg} onChange={e => setFPpg(e.target.value)} placeholder="3.499" className="fa-input" />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Total ($)</label>
                <input type="number" step="0.01" value={fTotal} onChange={e => setFTotal(e.target.value)} placeholder="Auto" className="fa-input" />
              </div>
            </div>
            <input type="text" value={fStation} onChange={e => setFStation(e.target.value)} placeholder="Station / Vendor (e.g. Sheetz, Shell)" className="fa-input" />
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <label className="fa-btn fa-btn-sm" style={{ flex: 1, justifyContent: 'center', cursor: 'pointer' }}>
                <CameraIcon size={15} />
                <span>{fReceipt ? `Receipt: ${fReceipt.name}` : 'Attach Fuel Receipt Photo'}</span>
                <input type="file" accept="image/*" capture="environment" onChange={e => setFReceipt(e.target.files?.[0] || null)} style={{ display: 'none' }} />
              </label>
              {fReceipt && (
                <button type="button" className="fa-btn fa-btn-sm" onClick={() => setFReceipt(null)} title="Remove receipt">
                  <TrashIcon size={14} />
                </button>
              )}
            </div>
            <button type="submit" className="fa-btn fa-btn-primary" disabled={Boolean(busy) || !activeVehicle}>
              Save Fill-up {activeVehicle?.data.linkedLedgerId ? '& Sync to GE' : ''}
            </button>
          </form>

          {vehicleFillups.length > 0 && (
            <div className="fa-glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>Recent Fill-ups</div>
              {vehicleFillups.slice(0, 15).map(r => (
                <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--fa-border)', fontSize: 13 }}>
                  <div>
                    <div style={{ fontWeight: 600 }}>
                      {r.data.gallons ? `${r.data.gallons} gal @ $${r.data.pricePerGallon.toFixed(2)}` : 'Fuel Fill-up'}
                      {r.data.station ? ` · ${r.data.station}` : ''}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--fa-text-muted)' }}>
                      {r.data.date}
                      {r.data.odometer ? ` · ${r.data.odometer.toLocaleString()} mi` : ''}
                      {r.data.mpg ? ` · ${r.data.mpg} MPG` : ''}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontWeight: 800 }}>${r.data.totalCost.toFixed(2)}</span>
                    <button type="button" onClick={async () => { await sdk.records.remove(r.id); await loadLogs(); }} style={{ background: 'none', border: 'none', color: 'var(--fa-text-soft)', cursor: 'pointer' }}>
                      <TrashIcon size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* MAINTENANCE TAB */}
      {subTab === 'maintenance' && (
        <>
          <form onSubmit={handleLogMaintenance} className="fa-glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontWeight: 700, fontSize: 15, display: 'flex', alignItems: 'center', gap: 7 }}>
              <WrenchIcon size={16} />
              <span>Record Vehicle Maintenance / Expense</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Service Type</label>
                <select value={mType} onChange={e => setMType(e.target.value as MaintenanceType)} className="fa-input">
                  {MAINTENANCE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Date</label>
                <input type="date" value={mDate} onChange={e => setMDate(e.target.value)} className="fa-input" />
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Cost ($)</label>
                <input type="number" step="0.01" value={mCost} onChange={e => setMCost(e.target.value)} placeholder="89.95" className="fa-input" required />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Odometer (mi)</label>
                <input type="number" inputMode="numeric" value={mOdo} onChange={e => setMOdo(e.target.value)} placeholder="112500" className="fa-input" />
              </div>
            </div>
            <input type="text" value={mVendor} onChange={e => setMVendor(e.target.value)} placeholder="Vendor / Shop (e.g. AutoZone, Discount Tire)" className="fa-input" />
            <input type="text" value={mNotes} onChange={e => setMNotes(e.target.value)} placeholder="Notes (e.g. 5W-30 full synthetic + OEM filter)" className="fa-input" />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <input type="number" value={mNextMiles} onChange={e => setMNextMiles(e.target.value)} placeholder="Next due miles (opt)" className="fa-input" />
              <input type="date" value={mNextDate} onChange={e => setMNextDate(e.target.value)} className="fa-input" />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <label className="fa-btn fa-btn-sm" style={{ flex: 1, justifyContent: 'center', cursor: 'pointer' }}>
                <CameraIcon size={15} />
                <span>{mReceipt ? `Receipt: ${mReceipt.name}` : 'Attach Service Receipt Photo'}</span>
                <input type="file" accept="image/*" capture="environment" onChange={e => setMReceipt(e.target.files?.[0] || null)} style={{ display: 'none' }} />
              </label>
              {mReceipt && (
                <button type="button" className="fa-btn fa-btn-sm" onClick={() => setMReceipt(null)} title="Remove receipt">
                  <TrashIcon size={14} />
                </button>
              )}
            </div>
            <button type="submit" className="fa-btn fa-btn-primary" disabled={Boolean(busy) || !activeVehicle}>
              Save Service Record {activeVehicle?.data.linkedLedgerId ? '& Sync to GE' : ''}
            </button>
          </form>

          {vehicleMaint.length > 0 && (
            <div className="fa-glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>Service History</div>
              {vehicleMaint.slice(0, 20).map(r => (
                <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--fa-border)', fontSize: 13 }}>
                  <div>
                    <div style={{ fontWeight: 600 }}>{r.data.serviceType}{r.data.vendor ? ` · ${r.data.vendor}` : ''}</div>
                    <div style={{ fontSize: 11, color: 'var(--fa-text-muted)' }}>
                      {r.data.date}
                      {r.data.odometer ? ` · ${r.data.odometer.toLocaleString()} mi` : ''}
                      {r.data.nextDueMiles ? ` · Next @ ${r.data.nextDueMiles.toLocaleString()} mi` : ''}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontWeight: 800 }}>${r.data.cost.toFixed(2)}</span>
                    <button type="button" onClick={async () => { await sdk.records.remove(r.id); await loadLogs(); }} style={{ background: 'none', border: 'none', color: 'var(--fa-text-soft)', cursor: 'pointer' }}>
                      <TrashIcon size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* VEHICLES / FLEET MANAGER TAB */}
      {subTab === 'vehicles' && (
        <>
          <form onSubmit={handleAddVehicle} className="fa-glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>Add Service Vehicle</div>
            <input type="text" value={vName} onChange={e => setVName(e.target.value)} placeholder="Vehicle nickname (e.g. Service Truck #1)" className="fa-input" required />
            <div style={{ display: 'grid', gridTemplateColumns: '80px 1fr 1fr', gap: 8 }}>
              <input type="text" value={vYear} onChange={e => setVYear(e.target.value)} placeholder="Year" className="fa-input" />
              <input type="text" value={vMake} onChange={e => setVMake(e.target.value)} placeholder="Make" className="fa-input" />
              <input type="text" value={vModel} onChange={e => setVModel(e.target.value)} placeholder="Model" className="fa-input" />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>License Plate</label>
                <input type="text" value={vPlate} onChange={e => setVPlate(e.target.value.toUpperCase())} placeholder="VA-ABC1234" className="fa-input" />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Business Use %</label>
                <input type="number" min="1" max="100" value={vBizPct} onChange={e => setVBizPct(e.target.value)} placeholder="100" className="fa-input" />
              </div>
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>
                Linked GlassExpense Expense Ledger (for Tax & P&L sync)
              </label>
              <select value={vLedgerId} onChange={e => setVLedgerId(e.target.value)} className="fa-input">
                <option value="__create__">+ Auto-create new GE Vehicle Expense ledger</option>
                <option value="">None (track in GE Auto only)</option>
                {expenseLedgers.map(j => <option key={j.id} value={j.id}>{j.title}</option>)}
              </select>
            </div>
            <button type="submit" className="fa-btn fa-btn-primary" disabled={Boolean(busy)}>
              <PlusIcon size={15} />
              <span>Add Service Vehicle</span>
            </button>
          </form>

          {vehicles.length > 0 && (
            <div className="fa-glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>Your Fleet ({vehicles.length})</div>
              {vehicles.map(v => {
                const linked = expenseLedgers.find(j => j.id === v.data.linkedLedgerId);
                return (
                  <div key={v.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--fa-border)', fontSize: 13 }}>
                    <div>
                      <div style={{ fontWeight: 700 }}>{v.data.name}</div>
                      <div style={{ fontSize: 11, color: 'var(--fa-text-muted)' }}>
                        {[v.data.year, v.data.make, v.data.model, v.data.plate && `Plate ${v.data.plate}`, `${v.data.businessUsePct}% business`].filter(Boolean).join(' · ')}
                        {linked ? ` · GE Ledger: ${linked.title}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!confirm(`Remove "${v.data.name}" from fleet list?`)) return;
                        await sdk.records.remove(v.id);
                        await onReloadFleet();
                      }}
                      style={{ background: 'none', border: 'none', color: 'var(--fa-text-soft)', cursor: 'pointer' }}
                    >
                      <TrashIcon size={14} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
