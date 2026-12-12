import React, { useEffect, useMemo, useState } from 'react';
import { JOB_STAGES, type JobInvoiceSummary, type JobStage, type JobTimerRecord, type JobView } from '../types';
import { formatElapsedClock, getElapsedMs } from '../lib/timer';
import { CheckIcon, ClockIcon, NavigationIcon, WrenchIcon } from './Icons';

interface Props {
  jobs: JobView[];
  stages: Record<string, JobStage>;
  timers?: Record<string, JobTimerRecord>;
  payments?: Record<string, JobInvoiceSummary>;
  loading: boolean;
  onRefresh: () => void;
  onSelectJob: (job: JobView) => void;
}

export default function JobsView({ jobs, stages, timers = {}, payments = {}, loading, onRefresh, onSelectJob }: Props) {
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState<'all' | JobStage>('all');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const anyRunning = useMemo(() => Object.values(timers).some(t => t?.status === 'running'), [timers]);

  useEffect(() => {
    if (!anyRunning) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [anyRunning]);

  const clientJobs = useMemo(() => {
    return jobs
      .filter(j => !j.is_archived && !j.locked && (j.mode === 'budget' || j.ledger_type === 'client_job'))
      .filter(j => {
        const st = stages[j.id] || 'scheduled';
        if (stageFilter !== 'all' && st !== stageFilter) return false;
        if (!search.trim()) return true;
        const q = search.toLowerCase();
        const v = j.intake?.vehicle;
        const multiFields = (j.intake?.vehicles || []).flatMap(mv => [mv.make, mv.model, mv.vin, mv.licensePlate]);
        return [j.title, j.client_name, j.client_address, v?.make, v?.model, v?.vin, j.intake?.fields?.license_plate, ...multiFields]
          .some(f => String(f || '').toLowerCase().includes(q));
      });
  }, [jobs, stages, stageFilter, search]);

  const stageMeta = (id: JobStage) => JOB_STAGES.find(s => s.id === id) || JOB_STAGES[0];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingTop: 14 }}>
      {/* Search + Refresh */}
      <div style={{ display: 'flex', gap: 8 }}>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search jobs, customer, VIN, plate…"
          className="fa-input"
          style={{ flex: 1 }}
        />
        <button type="button" className="fa-btn fa-btn-sm" onClick={onRefresh} disabled={loading}>
          {loading ? '…' : 'Refresh'}
        </button>
      </div>

      {/* Stage Filter Chips */}
      <div className="fa-scroll-row">
        <button
          type="button"
          className="fa-chip"
          data-active={stageFilter === 'all'}
          onClick={() => setStageFilter('all')}
        >
          All ({jobs.filter(j => !j.is_archived && !j.locked && j.mode === 'budget').length})
        </button>
        {JOB_STAGES.map(s => (
          <button
            key={s.id}
            type="button"
            className="fa-chip"
            data-active={stageFilter === s.id}
            onClick={() => setStageFilter(s.id)}
          >
            <span style={{ width: 7, height: 7, borderRadius: 99, background: stageFilter === s.id ? '#fff' : s.color }} />
            {s.label}
          </button>
        ))}
      </div>

      {/* Job Cards */}
      {loading && clientJobs.length === 0 ? (
        <div className="fa-glass" style={{ padding: 28, textAlign: 'center', color: 'var(--fa-text-muted)', fontSize: 14 }}>
          Loading jobs from GlassExpense…
        </div>
      ) : clientJobs.length === 0 ? (
        <div className="fa-glass" style={{ padding: 32, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
          <div style={{ width: 48, height: 48, borderRadius: 16, background: 'var(--fa-accent-soft)', color: 'var(--fa-accent)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <WrenchIcon size={22} />
          </div>
          <div style={{ fontWeight: 700, fontSize: 16 }}>No active jobs match</div>
          <div style={{ fontSize: 13, color: 'var(--fa-text-muted)', maxWidth: 320 }}>
            New customer bookings from your website or Jobs created in GlassExpense will appear here automatically.
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {clientJobs.map(job => {
            const st = stageMeta(stages[job.id] || 'scheduled');
            const v = job.intake?.vehicle;
            const multiCount = job.intake?.vehicles?.length || 0;
            const primaryVeh = job.intake?.vehicles?.[0] || v;
            const baseSummary = [primaryVeh?.year, primaryVeh?.make, primaryVeh?.model, primaryVeh?.engine].filter(Boolean).join(' ');
            const vehicleSummary = multiCount > 1
              ? `${baseSummary || 'Vehicle 1'} + ${multiCount - 1} more`
              : baseSummary;
            const plate = job.intake?.vehicles?.[0]?.licensePlate || job.intake?.fields?.license_plate;
            const odo = job.intake?.vehicles?.[0]?.mileage || job.intake?.fields?.mileage;
            const mapsUrl = job.client_address
              ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(job.client_address)}`
              : null;

            return (
              <div
                key={job.id}
                className="fa-glass"
                onClick={() => onSelectJob(job)}
                style={{ padding: 16, cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 10 }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 16, lineHeight: 1.25 }}>{job.title}</div>
                    {vehicleSummary && (
                      <div style={{ fontSize: 13, color: 'var(--fa-accent)', fontWeight: 600, marginTop: 3 }}>
                        {vehicleSummary}
                      </div>
                    )}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 5 }}>
                    <span style={{
                      display: 'inline-flex', alignItems: 'center', gap: 5,
                      padding: '4px 10px', borderRadius: 999, fontSize: 11, fontWeight: 700,
                      background: `${st.color}1f`, color: st.color, whiteSpace: 'nowrap',
                    }}>
                      <span style={{ width: 6, height: 6, borderRadius: 99, background: st.color }} />
                      {st.label}
                    </span>
                    {payments[job.id]?.fullyPaid && (
                      <span style={{
                        display: 'inline-flex', alignItems: 'center', gap: 4,
                        padding: '2px 8px', borderRadius: 999, fontSize: 10, fontWeight: 800,
                        background: 'var(--fa-success-soft)', color: 'var(--fa-success)', whiteSpace: 'nowrap',
                      }}>
                        <CheckIcon size={10} />
                        PAID
                      </span>
                    )}
                    {timers[job.id]?.status === 'running' && (
                      <span style={{
                        display: 'inline-flex', alignItems: 'center', gap: 4,
                        padding: '2px 8px', borderRadius: 999, fontSize: 10, fontWeight: 700,
                        fontFamily: 'ui-monospace, SFMono-Regular, monospace',
                        background: 'rgba(16, 185, 129, 0.14)', color: '#10b981', whiteSpace: 'nowrap',
                      }}>
                        <ClockIcon size={10} />
                        {formatElapsedClock(getElapsedMs(timers[job.id], nowMs))}
                      </span>
                    )}
                  </div>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, fontSize: 12, color: 'var(--fa-text-muted)' }}>
                  {job.client_name && <span>{job.client_name}</span>}
                  {job.start_date && <span>· {job.start_date}</span>}
                  {v?.vin && <span>· VIN …{v.vin.slice(-6)}</span>}
                  {plate && <span>· Plate {plate}</span>}
                  {odo && <span>· {Number(odo).toLocaleString()} mi</span>}
                </div>

                {job.intake?.services && job.intake.services.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                    {job.intake.services.slice(0, 3).map((srv, idx) => (
                      <span key={idx} style={{
                        fontSize: 11, fontWeight: 600, padding: '3px 9px', borderRadius: 8,
                        background: 'var(--fa-surface-subtle)', border: '1px solid var(--fa-border)',
                        color: 'var(--fa-text-muted)',
                      }}>
                        {srv}
                      </span>
                    ))}
                    {job.intake.services.length > 3 && (
                      <span style={{ fontSize: 11, color: 'var(--fa-text-soft)', alignSelf: 'center' }}>
                        +{job.intake.services.length - 3} more
                      </span>
                    )}
                  </div>
                )}

                {job.client_address && (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingTop: 8, borderTop: '1px solid var(--fa-border)' }}>
                    <span style={{ fontSize: 12, color: 'var(--fa-text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {job.client_address}
                    </span>
                    {mapsUrl && (
                      <a
                        href={mapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="fa-btn fa-btn-sm"
                        style={{ textDecoration: 'none', color: 'var(--fa-accent)', shrink: 0 } as any}
                      >
                        <NavigationIcon size={13} />
                        <span>Navigate</span>
                      </a>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
