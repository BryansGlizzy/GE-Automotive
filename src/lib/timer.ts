import type { JobStage, JobTimerRecord, TimerRoundingIncrement } from '../types';

export const DEFAULT_TIMER_INCREMENT: TimerRoundingIncrement = 0.25;

export function createEmptyTimer(now: Date = new Date(), roundingIncrement: TimerRoundingIncrement = DEFAULT_TIMER_INCREMENT): JobTimerRecord {
  return {
    status: 'idle',
    startedAt: null,
    accumulatedMs: 0,
    segments: [],
    roundingIncrement,
    updated_at: now.toISOString(),
  };
}

/** Total elapsed milliseconds, including the currently active segment when running. */
export function getElapsedMs(timer: JobTimerRecord | null | undefined, nowMs: number = Date.now()): number {
  if (!timer) return 0;
  const base = Number.isFinite(timer.accumulatedMs) ? Math.max(0, timer.accumulatedMs) : 0;
  if (timer.status === 'running' && timer.startedAt) {
    const startMs = Date.parse(timer.startedAt);
    if (Number.isFinite(startMs) && nowMs > startMs) {
      return base + (nowMs - startMs);
    }
  }
  return base;
}

/** Formats milliseconds as compact `HH:MM:SS` (or `MM:SS` under 1 hour). */
export function formatElapsedClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

/** Formats milliseconds in human-readable form like `1h 24m` or `12m`. */
export function formatElapsedHuman(ms: number): string {
  const totalMin = Math.max(0, Math.round(ms / 60_000));
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hrs === 0) return totalMin === 0 && ms > 0 ? '<1m' : `${mins}m`;
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}

/**
 * Computes billable hours from elapsed ms rounded to `increment` (default 0.25 hr / 15-min standard).
 * Any non-zero tracked duration rounds up to at least one increment (e.g. 0.25 hr minimum).
 */
export function computeBillableHours(ms: number, increment: TimerRoundingIncrement = DEFAULT_TIMER_INCREMENT): number {
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  const rawHours = ms / 3_600_000;
  const rounded = Math.round(rawHours / increment) * increment;
  const clamped = Math.max(increment, rounded);
  return Math.round(clamped * 100) / 100;
}

/** Starts (or resumes) the timer. If already running, returns the existing timer unchanged. */
export function startTimer(timer: JobTimerRecord | null | undefined, now: Date = new Date()): JobTimerRecord {
  const base = timer ? { ...timer } : createEmptyTimer(now);
  if (base.status === 'running' && base.startedAt) return base;
  return {
    ...base,
    status: 'running',
    startedAt: now.toISOString(),
    appliedToLabor: false,
    updated_at: now.toISOString(),
  };
}

/** Pauses a running timer and records the completed segment. */
export function pauseTimer(timer: JobTimerRecord | null | undefined, stage: JobStage, now: Date = new Date()): JobTimerRecord {
  const base = timer ? { ...timer } : createEmptyTimer(now);
  if (base.status !== 'running' || !base.startedAt) return base;
  const nowMs = now.getTime();
  const total = getElapsedMs(base, nowMs);
  const segments = [
    ...(Array.isArray(base.segments) ? base.segments : []),
    { startedAt: base.startedAt, endedAt: now.toISOString(), stage },
  ].slice(-100);
  return {
    ...base,
    status: 'paused',
    startedAt: null,
    accumulatedMs: total,
    segments,
    updated_at: now.toISOString(),
  };
}

/** Stops the timer upon job completion and computes rounded billable hours for auto-filling Labor Hours. */
export function stopTimerForCompletion(timer: JobTimerRecord | null | undefined, stage: JobStage, now: Date = new Date()): { timer: JobTimerRecord; billableHours: number; totalMs: number } {
  const base = timer ? { ...timer } : createEmptyTimer(now);
  const nowMs = now.getTime();
  const totalMs = getElapsedMs(base, nowMs);
  const segments = base.status === 'running' && base.startedAt
    ? [
        ...(Array.isArray(base.segments) ? base.segments : []),
        { startedAt: base.startedAt, endedAt: now.toISOString(), stage },
      ].slice(-100)
    : [...(Array.isArray(base.segments) ? base.segments : [])];
  const increment = base.roundingIncrement ?? DEFAULT_TIMER_INCREMENT;
  const billableHours = computeBillableHours(totalMs, increment);
  return {
    timer: {
      ...base,
      status: 'stopped',
      startedAt: null,
      accumulatedMs: totalMs,
      segments,
      lastCompletedHours: billableHours > 0 ? billableHours : base.lastCompletedHours,
      appliedToLabor: billableHours > 0 ? false : base.appliedToLabor,
      updated_at: now.toISOString(),
    },
    billableHours,
    totalMs,
  };
}

export function resetTimer(now: Date = new Date(), roundingIncrement: TimerRoundingIncrement = DEFAULT_TIMER_INCREMENT): JobTimerRecord {
  return createEmptyTimer(now, roundingIncrement);
}
