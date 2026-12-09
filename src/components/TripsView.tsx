import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AppRecordView, GeAddonSdk, JobView, MileageTripRecord, OsmSettingsRecord, ServiceVehicleRecord,
} from '../types';
import { DownloadIcon, MapPinIcon, NavigationIcon, PlusIcon, SettingsIcon, TrashIcon } from './Icons';
import { locateCurrentAddress } from '../lib/location';
import { calculateDrivingRoute, geocodeAddress, getOsmEnv } from '../lib/osm';

interface Props {
  sdk: GeAddonSdk;
  jobs: JobView[];
  vehicles: AppRecordView<ServiceVehicleRecord>[];
  prefillJob?: JobView | null;
  onClearPrefill?: () => void;
}

const DEFAULT_OSM: OsmSettingsRecord = {
  osrmUrl: '',
  photonUrl: '',
  allowPublicFallback: true,
  presets: [
    { label: 'Home', address: '' },
    { label: 'Shop', address: '' },
  ],
};

const today = () => new Date().toISOString().slice(0, 10);
const IRS_RATE_2025 = 0.70;

export default function TripsView({ sdk, jobs, vehicles, prefillJob, onClearPrefill }: Props) {
  const [trips, setTrips] = useState<AppRecordView<MileageTripRecord>[]>([]);
  const [osmSettings, setOsmSettings] = useState<OsmSettingsRecord>(DEFAULT_OSM);
  const [osmRecId, setOsmRecId] = useState<string | undefined>(undefined);
  const [envOsm, setEnvOsm] = useState<{ osrmUrl: string; photonUrl: string; region: string }>({ osrmUrl: '', photonUrl: '', region: 'Virginia' });
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Trip form state
  const [selectedJobId, setSelectedJobId] = useState('');
  const [vehicleId, setVehicleId] = useState('');
  const [date, setDate] = useState(today());
  const [startAddr, setStartAddr] = useState('');
  const [destAddr, setDestAddr] = useState('');
  const [purpose, setPurpose] = useState('');
  const [roundTrip, setRoundTrip] = useState(true);
  const [oneWayMiles, setOneWayMiles] = useState('');
  const [estMinutes, setEstMinutes] = useState<number | undefined>(undefined);
  const [startSuggestions, setStartSuggestions] = useState<Array<{ label: string; lat: number; lon: number }>>([]);
  const [destSuggestions, setDestSuggestions] = useState<Array<{ label: string; lat: number; lon: number }>>([]);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const activeJobs = useMemo(
    () => jobs.filter(j => !j.is_archived && !j.locked && j.mode === 'budget'),
    [jobs],
  );

  const loadData = async () => {
    try {
      const [tripRecs, osmRecs, cfg] = await Promise.all([
        sdk.records.list<MileageTripRecord>('user', sdk.user.id, 'mileage_trip'),
        sdk.records.list<OsmSettingsRecord>('user', sdk.user.id, 'osm_settings'),
        getOsmEnv(sdk),
      ]);
      setTrips(tripRecs.sort((a, b) => b.data.date.localeCompare(a.data.date)));
      // Keep GlassExpense Tax Center declaratively synced with this year's mileage
      const yr = new Date().getFullYear();
      const yearTrips = tripRecs.filter(t => String(t.data.date || '').startsWith(`${yr}-`));
      const miles = Math.round(yearTrips.reduce((s, t) => s + (Number(t.data.miles) || 0), 0) * 10) / 10;
      const byVeh = new Map<string, number>();
      for (const t of yearTrips) {
        const vid = t.data.vehicleId || 'default';
        byVeh.set(vid, (byVeh.get(vid) || 0) + (Number(t.data.miles) || 0));
      }
      void sdk.tax?.setContribution(yr, {
        businessMiles: miles,
        vehicles: vehicles.map(v => ({
          id: v.id,
          name: v.data.name,
          businessMiles: Math.round((byVeh.get(v.id) || 0) * 10) / 10,
          businessUsePct: v.data.businessUsePct ?? 100,
          linkedJobId: v.data.linkedLedgerId ?? null,
        })),
      }).catch(() => {});
      setEnvOsm(cfg);
      if (osmRecs[0]) {
        setOsmRecId(osmRecs[0].id);
        setOsmSettings({ ...DEFAULT_OSM, ...osmRecs[0].data });
        const firstPreset = osmRecs[0].data.presets?.find(p => p.address.trim());
        if (firstPreset && !startAddr) setStartAddr(firstPreset.address);
      }
    } catch { /* ignore */ }
  };

  useEffect(() => { void loadData(); }, []);

  useEffect(() => {
    if (!vehicleId && vehicles[0]) setVehicleId(vehicles[0].id);
  }, [vehicles, vehicleId]);

  useEffect(() => {
    if (prefillJob) {
      setSelectedJobId(prefillJob.id);
      if (prefillJob.client_address) setDestAddr(prefillJob.client_address);
      setPurpose(`Service call: ${prefillJob.title}`);
      onClearPrefill?.();
    }
  }, [prefillJob]);

  const handleSelectJob = (jobId: string) => {
    setSelectedJobId(jobId);
    const j = activeJobs.find(x => x.id === jobId);
    if (j) {
      if (j.client_address) setDestAddr(j.client_address);
      setPurpose(`Service call: ${j.title}`);
    }
  };

  const runAutocomplete = (query: string, which: 'start' | 'dest') => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (query.trim().length < 4) {
      if (which === 'start') setStartSuggestions([]); else setDestSuggestions([]);
      return;
    }
    debounceRef.current = setTimeout(async () => {
      try {
        const res = await geocodeAddress(sdk, query, osmSettings);
        if (which === 'start') setStartSuggestions(res.results || []);
        else setDestSuggestions(res.results || []);
      } catch {
        if (which === 'start') setStartSuggestions([]); else setDestSuggestions([]);
      }
    }, 350);
  };

  const handleCalculateDistance = async () => {
    if (!startAddr.trim() || !destAddr.trim()) {
      setMsg({ kind: 'err', text: 'Enter both starting and destination addresses.' });
      return;
    }
    setBusy('Calculating Virginia road distance (OSM)…');
    setMsg(null);
    setStartSuggestions([]);
    setDestSuggestions([]);
    try {
      const res = await calculateDrivingRoute(sdk, {
        fromAddress: startAddr.trim(),
        toAddress: destAddr.trim(),
        osmSettings,
      });
      setOneWayMiles(String(res.oneWayMiles));
      setEstMinutes(res.oneWayMinutes);
      setMsg({
        kind: 'ok',
        text: `${res.oneWayMiles} mi one-way (${res.roundTripMiles} mi round-trip · ~${res.oneWayMinutes} min) via ${res.provider === 'self_hosted' ? 'Self-Hosted OSM' : 'Public OSM Dev Fallback'}.`,
      });
    } catch (e: any) {
      setMsg({ kind: 'err', text: e?.message || 'Route calculation failed' });
    } finally {
      setBusy(null);
    }
  };

  const handleSaveTrip = async (e: React.FormEvent) => {
    e.preventDefault();
    const ow = Number(oneWayMiles) || 0;
    if (ow <= 0) {
      setMsg({ kind: 'err', text: 'Calculate or enter the distance in miles first.' });
      return;
    }
    const totalMiles = Math.round((roundTrip ? ow * 2 : ow) * 10) / 10;
    const job = activeJobs.find(j => j.id === selectedJobId);
    setBusy('Saving encrypted trip…');
    setMsg(null);
    try {
      await sdk.records.put<MileageTripRecord>({
        scopeType: 'user',
        scopeId: sdk.user.id,
        recordType: 'mileage_trip',
        data: {
          vehicleId: vehicleId || vehicles[0]?.id || 'default',
          jobId: job?.id || null,
          jobTitle: job?.title || undefined,
          date,
          startAddress: startAddr.trim(),
          destAddress: destAddr.trim(),
          purpose: purpose.trim() || (job ? `Service call: ${job.title}` : 'Business travel'),
          roundTrip,
          oneWayMiles: ow,
          miles: totalMiles,
          estimatedMinutes: estMinutes,
          created_at: new Date().toISOString(),
        },
      });
      setSelectedJobId('');
      setDestAddr('');
      setPurpose('');
      setOneWayMiles('');
      setEstMinutes(undefined);
      await loadData();
      setMsg({ kind: 'ok', text: `Logged ${totalMiles} business miles (auto-included in GE Tax Center).` });
    } catch (e: any) {
      setMsg({ kind: 'err', text: e?.message || 'Failed to save trip' });
    } finally {
      setBusy(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('Saving OSM settings…');
    try {
      const saved = await sdk.records.put<OsmSettingsRecord>({
        id: osmRecId,
        scopeType: 'user',
        scopeId: sdk.user.id,
        recordType: 'osm_settings',
        data: osmSettings,
      });
      setOsmRecId(saved.id);
      setSettingsOpen(false);
      setMsg({ kind: 'ok', text: 'OSM routing & preset settings saved.' });
    } catch (e: any) {
      setMsg({ kind: 'err', text: e?.message || 'Failed to save OSM settings' });
    } finally {
      setBusy(null);
    }
  };

  const handleExportCsv = () => {
    const vehicleName = (id: string) => vehicles.find(v => v.id === id)?.data.name || 'Primary Vehicle';
    const esc = (v: string) => `"${String(v || '').replace(/"/g, '""')}"`;
    const rows = [
      ['Date', 'Vehicle', 'Purpose', 'Start Address', 'Destination', 'Round Trip', 'Miles'].join(','),
      ...trips.map(t => [
        esc(t.data.date),
        esc(vehicleName(t.data.vehicleId)),
        esc(t.data.purpose),
        esc(t.data.startAddress),
        esc(t.data.destAddress),
        t.data.roundTrip ? 'Yes' : 'No',
        t.data.miles.toFixed(1),
      ].join(',')),
    ];
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ge-auto-mileage-${new Date().getFullYear()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const currentYear = new Date().getFullYear().toString();
  const ytdMiles = trips.filter(t => t.data.date.startsWith(currentYear)).reduce((s, t) => s + (t.data.miles || 0), 0);
  const estDeduction = ytdMiles * IRS_RATE_2025;
  const lastDest = trips[0]?.data.destAddress || '';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingTop: 14 }}>
      {/* YTD Mileage Summary + Controls */}
      <div className="fa-glass" style={{ padding: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <div>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--fa-text-soft)', textTransform: 'uppercase' }}>
            {currentYear} Business Mileage
          </div>
          <div style={{ fontSize: 24, fontWeight: 800, letterSpacing: '-0.02em', marginTop: 2 }}>
            {ytdMiles.toFixed(1)} <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--fa-text-muted)' }}>mi</span>
          </div>
          <div style={{ fontSize: 12, color: 'var(--fa-success)', fontWeight: 600, marginTop: 2 }}>
            Est. IRS Deduction: ${estDeduction.toFixed(2)} (@ ${IRS_RATE_2025.toFixed(2)}/mi)
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="fa-btn fa-btn-sm" onClick={handleExportCsv} disabled={trips.length === 0} title="Export IRS CSV">
            <DownloadIcon size={14} />
            <span>CSV</span>
          </button>
          <button type="button" className="fa-btn fa-btn-sm" onClick={() => setSettingsOpen(v => !v)} title="OSM Routing Settings">
            <SettingsIcon size={14} />
          </button>
        </div>
      </div>

      {(busy || msg) && (
        <div className="fa-glass" style={{ padding: '10px 14px', fontSize: 13, fontWeight: 600, color: busy ? 'var(--fa-accent)' : msg?.kind === 'ok' ? 'var(--fa-success)' : 'var(--fa-danger)' }}>
          {busy || msg?.text}
        </div>
      )}

      {/* OSM SETTINGS PANEL */}
      {settingsOpen && (
        <form onSubmit={handleSaveSettings} className="fa-glass-strong" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontWeight: 700, fontSize: 15 }}>OpenStreetMap ({envOsm.region}) Settings</div>
          <div style={{ fontSize: 12, color: 'var(--fa-text-muted)' }}>
            Point to your self-hosted Virginia OSRM & Photon containers (see <code>docker/docker-compose.osm.yml</code>), or leave blank to use <code>.env</code> / dev fallback.
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>
              OSRM Routing URL {envOsm.osrmUrl ? `(.env: ${envOsm.osrmUrl})` : ''}
            </label>
            <input
              type="url"
              value={osmSettings.osrmUrl}
              onChange={e => setOsmSettings(s => ({ ...s, osrmUrl: e.target.value }))}
              placeholder="http://localhost:5050"
              className="fa-input"
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>
              Photon Geocoder URL {envOsm.photonUrl ? `(.env: ${envOsm.photonUrl})` : ''}
            </label>
            <input
              type="url"
              value={osmSettings.photonUrl}
              onChange={e => setOsmSettings(s => ({ ...s, photonUrl: e.target.value }))}
              placeholder="http://localhost:2322"
              className="fa-input"
            />
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--fa-text-muted)', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={osmSettings.allowPublicFallback}
              onChange={e => setOsmSettings(s => ({ ...s, allowPublicFallback: e.target.checked }))}
            />
            <span>Allow public OSM fallback (for dev/testing before self-hosting)</span>
          </label>
          <div style={{ fontWeight: 600, fontSize: 12, marginTop: 4 }}>Saved Starting Address Presets</div>
          {osmSettings.presets.map((p, idx) => (
            <div key={idx} style={{ display: 'grid', gridTemplateColumns: '95px 1fr', gap: 8 }}>
              <input
                type="text"
                value={p.label}
                onChange={e => setOsmSettings(s => ({ ...s, presets: s.presets.map((x, i) => i === idx ? { ...x, label: e.target.value } : x) }))}
                className="fa-input"
                placeholder="Label"
              />
              <input
                type="text"
                value={p.address}
                onChange={e => setOsmSettings(s => ({ ...s, presets: s.presets.map((x, i) => i === idx ? { ...x, address: e.target.value } : x) }))}
                className="fa-input"
                placeholder="e.g. 100 Main St, Richmond, VA"
              />
            </div>
          ))}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="fa-btn fa-btn-sm" onClick={() => setSettingsOpen(false)}>Close</button>
            <button type="submit" className="fa-btn fa-btn-primary fa-btn-sm" disabled={Boolean(busy)}>Save OSM Settings</button>
          </div>
        </form>
      )}

      {/* POINT-TO-POINT TRIP LOGGER */}
      <form onSubmit={handleSaveTrip} className="fa-glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 11 }}>
        <div style={{ fontWeight: 700, fontSize: 15, display: 'flex', alignItems: 'center', gap: 7 }}>
          <MapPinIcon size={16} />
          <span>Log Point-to-Point Trip</span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <div>
            <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Link to Job (auto-fills dest)</label>
            <select value={selectedJobId} onChange={e => handleSelectJob(e.target.value)} className="fa-input">
              <option value="">General Business Trip</option>
              {activeJobs.map(j => <option key={j.id} value={j.id}>{j.title}</option>)}
            </select>
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>Date</label>
            <input type="date" value={date} onChange={e => setDate(e.target.value)} className="fa-input" />
          </div>
        </div>

        {/* Starting Address + Quick Presets */}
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
                  setMsg(null);
                  try {
                    const loc = await locateCurrentAddress(sdk, osmSettings);
                    setStartAddr(loc.label);
                    setStartSuggestions([]);
                    setMsg({ kind: 'ok', text: `Located: ${loc.label}` });
                  } catch (err: any) {
                    setMsg({ kind: 'err', text: err?.message || 'Could not get current location' });
                  } finally {
                    setBusy(null);
                  }
                }}
              >
                <MapPinIcon size={11} />
                <span>My Location</span>
              </button>
              {osmSettings.presets.filter(p => p.address.trim()).map((p, i) => (
                <button key={i} type="button" className="fa-chip" style={{ padding: '2px 8px', fontSize: 11 }} onClick={() => setStartAddr(p.address)}>
                  {p.label}
                </button>
              ))}
              {lastDest && (
                <button type="button" className="fa-chip" style={{ padding: '2px 8px', fontSize: 11 }} onClick={() => setStartAddr(lastDest)}>
                  Last Job
                </button>
              )}
            </div>
          </div>
          <input
            type="text"
            value={startAddr}
            onChange={e => { setStartAddr(e.target.value); void runAutocomplete(e.target.value, 'start'); }}
            placeholder="Starting address (e.g. Richmond, VA)"
            className="fa-input"
            required
          />
          {startSuggestions.length > 0 && (
            <div style={{ marginTop: 4, borderRadius: 12, overflow: 'hidden', border: '1px solid var(--fa-border)', background: 'var(--fa-glass-strong-bg)' }}>
              {startSuggestions.map((s, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => { setStartAddr(s.label); setStartSuggestions([]); }}
                  style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 12px', fontSize: 12, background: 'transparent', border: 'none', borderBottom: '1px solid var(--fa-border)', color: 'var(--fa-text)', cursor: 'pointer' }}
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Destination Address */}
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
            <label style={{ fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)' }}>Destination Address</label>
            <button
              type="button"
              className="fa-chip"
              disabled={Boolean(busy)}
              style={{ padding: '2px 8px', fontSize: 11, color: 'var(--fa-accent)' }}
              onClick={async () => {
                setBusy('Locating approx. position…');
                setMsg(null);
                try {
                  const loc = await locateCurrentAddress(sdk, osmSettings);
                  setDestAddr(loc.label);
                  setDestSuggestions([]);
                  setMsg({ kind: 'ok', text: `Located: ${loc.label}` });
                } catch (err: any) {
                  setMsg({ kind: 'err', text: err?.message || 'Could not get current location' });
                } finally {
                  setBusy(null);
                }
              }}
            >
              <MapPinIcon size={11} />
              <span>My Location</span>
            </button>
          </div>
          <input
            type="text"
            value={destAddr}
            onChange={e => { setDestAddr(e.target.value); void runAutocomplete(e.target.value, 'dest'); }}
            placeholder="Customer address (auto-filled from Job)"
            className="fa-input"
            required
          />
          {destSuggestions.length > 0 && (
            <div style={{ marginTop: 4, borderRadius: 12, overflow: 'hidden', border: '1px solid var(--fa-border)', background: 'var(--fa-glass-strong-bg)' }}>
              {destSuggestions.map((s, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => { setDestAddr(s.label); setDestSuggestions([]); }}
                  style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 12px', fontSize: 12, background: 'transparent', border: 'none', borderBottom: '1px solid var(--fa-border)', color: 'var(--fa-text)', cursor: 'pointer' }}
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <button type="button" className="fa-btn fa-btn-sm" disabled={Boolean(busy)} onClick={handleCalculateDistance}>
          <NavigationIcon size={14} />
          <span>Calculate Road Distance (OSM)</span>
        </button>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, alignItems: 'end' }}>
          <div>
            <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fa-text-muted)', marginBottom: 4 }}>One-Way Miles</label>
            <input type="number" step="0.1" min="0.1" value={oneWayMiles} onChange={e => setOneWayMiles(e.target.value)} placeholder="14.2" className="fa-input" required />
          </div>
          <label className="fa-btn fa-btn-sm" style={{ justifyContent: 'flex-start', padding: '10px 12px', cursor: 'pointer' }}>
            <input type="checkbox" checked={roundTrip} onChange={e => setRoundTrip(e.target.checked)} />
            <span>Round-Trip ({oneWayMiles ? `${(Number(oneWayMiles) * (roundTrip ? 2 : 1)).toFixed(1)} mi` : '×2'})</span>
          </label>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: vehicles.length > 0 ? '1fr 1fr' : '1fr', gap: 10 }}>
          <input type="text" value={purpose} onChange={e => setPurpose(e.target.value)} placeholder="Business purpose (e.g. Mobile brake job)" className="fa-input" />
          {vehicles.length > 0 && (
            <select value={vehicleId} onChange={e => setVehicleId(e.target.value)} className="fa-input">
              {vehicles.map(v => <option key={v.id} value={v.id}>{v.data.name}</option>)}
            </select>
          )}
        </div>

        <button type="submit" className="fa-btn fa-btn-primary" disabled={Boolean(busy)}>
          <PlusIcon size={15} />
          <span>Save Trip to Mileage Log</span>
        </button>
      </form>

      {/* TRIP HISTORY */}
      {trips.length > 0 && (
        <div className="fa-glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontWeight: 700, fontSize: 14 }}>Logged Trips ({trips.length})</div>
          {trips.slice(0, 25).map(t => (
            <div key={t.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--fa-border)', fontSize: 13, gap: 10 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {t.data.purpose}
                </div>
                <div style={{ fontSize: 11, color: 'var(--fa-text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {t.data.date} · {t.data.startAddress} → {t.data.destAddress} {t.data.roundTrip ? '(RT)' : ''}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, shrink: 0 } as any}>
                <span style={{ fontWeight: 800, color: 'var(--fa-accent)' }}>{t.data.miles.toFixed(1)} mi</span>
                <button type="button" onClick={async () => { await sdk.records.remove(t.id); await loadData(); }} style={{ background: 'none', border: 'none', color: 'var(--fa-text-soft)', cursor: 'pointer' }}>
                  <TrashIcon size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
