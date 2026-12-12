import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { injectLiquidGlassStyles } from './styles';
import {
  JOB_STAGES,
  type AppRecordView, type GeAddonSdk, type JobInvoiceSummary, type JobStage, type JobStatusRecord,
  type JobTimerRecord, type JobView, type MileageTripRecord, type ServiceVehicleRecord,
} from './types';
import JobsView from './components/JobsView';
import JobWorkspace from './components/JobWorkspace';
import QuickScanView from './components/QuickScanView';
import TripsView from './components/TripsView';
import FleetView from './components/FleetView';
import { MapPinIcon, MoonIcon, ScanIcon, SunIcon, TruckIcon, WrenchIcon } from './components/Icons';

type Tab = 'jobs' | 'scan' | 'trips' | 'fleet';

const THEME_KEY = 'ge_auto_theme';

/**
 * Registers GE-Automotive hooks inside GlassExpense Core:
 *  1. Injects an "Automotive Field Summary" panel into GE's Job Detail page.
 *  2. Registers a Tax Data Provider so logged business mileage trips automatically
 *     roll up into GE's Schedule C Tax Center (standard mileage & per-vehicle stats).
 */
export function register(
  _sdk: GeAddonSdk,
  hooks: {
    registerJobTab: (tab: any) => void;
    registerTaxProvider: (provider: (taxYear: number, sdk: GeAddonSdk) => Promise<any>) => void;
  },
) {
  hooks.registerJobTab({
    id: 'automotive-field',
    label: 'GE Automotive',
    match: (job: JobView) => job.mode === 'budget',
    render: ({ job }: { job: JobView }) => {
      const v = job.intake?.vehicle;
      const plate = job.intake?.fields?.license_plate;
      const odo = job.intake?.fields?.mileage;
      const summary = [v?.year, v?.make, v?.model, v?.engine].filter(Boolean).join(' ');
      return (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div style={{ fontSize: 13, color: '#cbd5e1' }}>
            <div style={{ fontWeight: 600, color: '#ffffff' }}>{summary || 'Vehicle details not scanned yet'}</div>
            <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2 }}>
              {[v?.vin && `VIN: ${v.vin}`, plate && `Plate: ${plate}`, odo && `Odometer: ${Number(odo).toLocaleString()} mi`].filter(Boolean).join(' · ') || 'Open GE Auto to scan VIN/plate, capture photos, and log parts/labor.'}
            </div>
          </div>
          <a
            href="/apps/automotive"
            style={{
              padding: '7px 13px', borderRadius: 10, background: 'linear-gradient(135deg, #0a66ff, #0284c7)',
              color: '#fff', fontSize: 12, fontWeight: 600, textDecoration: 'none',
            }}
          >
            Open in GE Auto
          </a>
        </div>
      );
    },
  });

  hooks.registerTaxProvider(async (taxYear: number, taxSdk: GeAddonSdk) => {
    const yearPrefix = `${taxYear}-`;
    const [tripRecs, vehicleRecs] = await Promise.all([
      taxSdk.records.list<MileageTripRecord>('user', taxSdk.user.id, 'mileage_trip'),
      taxSdk.records.list<ServiceVehicleRecord>('user', taxSdk.user.id, 'service_vehicle'),
    ]);
    const yearTrips = tripRecs.filter(t => String(t.data.date || '').startsWith(yearPrefix));
    const businessMiles = Math.round(yearTrips.reduce((sum, t) => sum + (Number(t.data.miles) || 0), 0) * 10) / 10;

    const milesByVehicle = new Map<string, number>();
    for (const t of yearTrips) {
      const vid = t.data.vehicleId || 'default';
      milesByVehicle.set(vid, (milesByVehicle.get(vid) || 0) + (Number(t.data.miles) || 0));
    }

    const vehicles = vehicleRecs.map(v => ({
      id: v.id,
      name: v.data.name,
      businessMiles: Math.round((milesByVehicle.get(v.id) || 0) * 10) / 10,
      businessUsePct: v.data.businessUsePct ?? 100,
      linkedJobId: v.data.linkedLedgerId ?? null,
    }));

    return { businessMiles, vehicles };
  });
}

export function App({ sdk }: { sdk: GeAddonSdk }) {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });
  const [tab, setTab] = useState<Tab>('jobs');
  const [jobs, setJobs] = useState<JobView[]>([]);
  const [stages, setStages] = useState<Record<string, JobStage>>({});
  const [timers, setTimers] = useState<Record<string, JobTimerRecord>>({});
  const [payments, setPayments] = useState<Record<string, JobInvoiceSummary>>({});
  const [vehicles, setVehicles] = useState<AppRecordView<ServiceVehicleRecord>[]>([]);
  const [selectedJob, setSelectedJob] = useState<JobView | null>(null);
  const [tripPrefillJob, setTripPrefillJob] = useState<JobView | null>(null);
  const [loading, setLoading] = useState(true);
  const [addonIconError, setAddonIconError] = useState(false);

  useEffect(() => {
    injectLiquidGlassStyles();
  }, []);

  useEffect(() => {
    try { localStorage.setItem(THEME_KEY, theme); } catch { /* ignore */ }
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#050914' : '#e7effb');
  }, [theme]);

  const loadFleet = async () => {
    try {
      const list = await sdk.records.list<ServiceVehicleRecord>('user', sdk.user.id, 'service_vehicle');
      setVehicles(list);
    } catch { /* ignore */ }
  };

  const loadJobs = async () => {
    setLoading(true);
    try {
      const list = await sdk.jobs.list();
      setJobs(list);
      const stageMap: Record<string, JobStage> = {};
      const timerMap: Record<string, JobTimerRecord> = {};
      const paymentMap: Record<string, JobInvoiceSummary> = {};
      await Promise.all(
        list.filter(j => !j.is_archived && !j.locked && j.mode === 'budget').slice(0, 30).map(async (j) => {
          try {
            const [recs, tRecs, pSum] = await Promise.all([
              sdk.records.list<JobStatusRecord>('job', j.id, 'job_status'),
              sdk.records.list<JobTimerRecord>('job', j.id, 'job_timer'),
              sdk.jobs.getInvoiceSummary ? sdk.jobs.getInvoiceSummary(j.id).catch(() => null) : Promise.resolve(null),
            ]);
            if (recs[0]?.data?.stage && JOB_STAGES.some(s => s.id === recs[0].data.stage)) {
              stageMap[j.id] = recs[0].data.stage;
            }
            if (tRecs[0]?.data) {
              timerMap[j.id] = tRecs[0].data;
            }
            if (pSum) {
              paymentMap[j.id] = pSum;
            }
          } catch { /* default scheduled */ }
        }),
      );
      setStages(stageMap);
      setTimers(timerMap);
      setPayments(paymentMap);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadJobs();
    void loadFleet();
    // Publish current-year business mileage declaratively to GlassExpense Tax Center
    (async () => {
      try {
        const yr = new Date().getFullYear();
        const [tripRecs, vehRecs] = await Promise.all([
          sdk.records.list<MileageTripRecord>('user', sdk.user.id, 'mileage_trip'),
          sdk.records.list<ServiceVehicleRecord>('user', sdk.user.id, 'service_vehicle'),
        ]);
        const yearTrips = tripRecs.filter(t => String(t.data.date || '').startsWith(`${yr}-`));
        const businessMiles = Math.round(yearTrips.reduce((s, t) => s + (Number(t.data.miles) || 0), 0) * 10) / 10;
        const byVeh = new Map<string, number>();
        for (const t of yearTrips) {
          const vid = t.data.vehicleId || 'default';
          byVeh.set(vid, (byVeh.get(vid) || 0) + (Number(t.data.miles) || 0));
        }
        await sdk.tax?.setContribution(yr, {
          businessMiles,
          vehicles: vehRecs.map(v => ({
            id: v.id,
            name: v.data.name,
            businessMiles: Math.round((byVeh.get(v.id) || 0) * 10) / 10,
            businessUsePct: v.data.businessUsePct ?? 100,
            linkedJobId: v.data.linkedLedgerId ?? null,
          })),
        });
      } catch { /* non-blocking */ }
    })();
  }, []);

  return (
    <div className="fa-root" data-theme={theme}>
      {/* Frosted Liquid Glass Header */}
      <header className="fa-header">
        <div className="fa-container" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {sdk.host?.addonIconUrl && !addonIconError ? (
              <img
                src={sdk.host.addonIconUrl}
                alt="GE Auto"
                onError={() => setAddonIconError(true)}
                style={{
                  width: 36, height: 36, borderRadius: 10, display: 'block', objectFit: 'cover',
                  boxShadow: '0 6px 16px -4px rgba(10, 102, 255, 0.35)',
                }}
              />
            ) : (
              <div
                style={{
                  width: 36, height: 36, borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: 'linear-gradient(135deg, #0a66ff, #0284c7)', color: '#ffffff',
                  boxShadow: '0 6px 16px -4px rgba(10, 102, 255, 0.35)',
                }}
              >
                <WrenchIcon size={18} />
              </div>
            )}
            <div>
              <div style={{ fontWeight: 800, fontSize: 15, letterSpacing: '-0.02em', lineHeight: 1.1 }}>GE Auto</div>
              <div style={{ fontSize: 11, color: 'var(--fa-text-soft)', fontWeight: 500 }}>{sdk.user.username}</div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className="fa-btn fa-btn-sm"
              onClick={() => setTheme(t => (t === 'light' ? 'dark' : 'light'))}
              title={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
              style={{ padding: '7px 10px' }}
            >
              {theme === 'light' ? <MoonIcon size={15} /> : <SunIcon size={15} />}
            </button>
            <a
              href={sdk.host?.homeUrl || '/dashboard'}
              className="fa-btn fa-btn-sm"
              title={`Back to ${sdk.host?.name || 'GlassExpense'}`}
              aria-label={`Back to ${sdk.host?.name || 'GlassExpense'}`}
              style={{ textDecoration: 'none', padding: '5px 8px' }}
            >
              <img
                src={sdk.host?.iconUrl || '/icon-192.png'}
                alt="GlassExpense"
                style={{ width: 20, height: 20, borderRadius: 6, display: 'block' }}
              />
            </a>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="fa-container">
        {selectedJob ? (
          <JobWorkspace
            key={selectedJob.id}
            sdk={sdk}
            job={selectedJob}
            vehicles={vehicles}
            initialStage={stages[selectedJob.id] || 'scheduled'}
            onBack={() => setSelectedJob(null)}
            onStageChanged={(jobId, next) => setStages(prev => ({ ...prev, [jobId]: next }))}
            onTimerChanged={(jobId, next) => setTimers(prev => ({ ...prev, [jobId]: next }))}
            onPaymentChanged={(jobId, next) => setPayments(prev => ({ ...prev, [jobId]: next }))}
            onJobUpdated={(updated) => {
              setSelectedJob(updated);
              setJobs(prev => prev.map(j => (j.id === updated.id ? updated : j)));
            }}
          />
        ) : tab === 'jobs' ? (
          <JobsView
            jobs={jobs}
            stages={stages}
            timers={timers}
            payments={payments}
            loading={loading}
            onRefresh={() => void loadJobs()}
            onSelectJob={(j) => setSelectedJob(j)}
          />
        ) : tab === 'scan' ? (
          <QuickScanView sdk={sdk} jobs={jobs} onAttached={() => void loadJobs()} />
        ) : tab === 'trips' ? (
          <TripsView
            sdk={sdk}
            jobs={jobs}
            vehicles={vehicles}
            prefillJob={tripPrefillJob}
            onClearPrefill={() => setTripPrefillJob(null)}
          />
        ) : (
          <FleetView
            sdk={sdk}
            jobs={jobs}
            vehicles={vehicles}
            onReloadFleet={loadFleet}
            onReloadJobs={loadJobs}
          />
        )}
      </main>

      {/* Floating Liquid Glass Bottom Dock */}
      <div className="fa-dock-wrap">
        <nav className="fa-dock" aria-label="Primary Navigation">
          <button type="button" className="fa-dock-btn" data-active={tab === 'jobs' && !selectedJob} onClick={() => { setSelectedJob(null); setTab('jobs'); }}>
            <WrenchIcon size={18} />
            <span>Jobs</span>
          </button>
          <button type="button" className="fa-dock-btn" data-active={tab === 'scan' && !selectedJob} onClick={() => { setSelectedJob(null); setTab('scan'); }}>
            <ScanIcon size={18} />
            <span>Scan</span>
          </button>
          <button type="button" className="fa-dock-btn" data-active={tab === 'trips' && !selectedJob} onClick={() => { setSelectedJob(null); setTab('trips'); }}>
            <MapPinIcon size={18} />
            <span>Trips</span>
          </button>
          <button type="button" className="fa-dock-btn" data-active={tab === 'fleet' && !selectedJob} onClick={() => { setSelectedJob(null); setTab('fleet'); }}>
            <TruckIcon size={18} />
            <span>Fleet</span>
          </button>
        </nav>
      </div>
    </div>
  );
}

/** Sandboxed v2 entrypoint: mounts GE-Automotive inside GlassExpense's opaque-origin iframe. */
export function mount(container: HTMLElement, props: { sdk: GeAddonSdk }) {
  const root = createRoot(container);
  root.render(React.createElement(App, { sdk: props.sdk }));
  return () => root.unmount();
}
