import type { State, Trajectory } from "./types";


const sampleCount = (t: Trajectory) => Math.max(...Object.values(t.signals).map((s) => s.length));

/** Simulated time of the last sample. For a body that does not move this is 0. */
export const endTime = (t: Trajectory): number => (t.moves ? (sampleCount(t) - 1) * t.dt : 0);

export function sampleState(t: Trajectory, time: number): State {
  const out: State = {};
  const last = sampleCount(t) - 1;
  const x = t.moves && Number.isFinite(time) ? Math.min(Math.max(time / t.dt, 0), last) : 0;
  const i = Math.min(Math.floor(x), Math.max(last - 1, 0));
  const f = last > 0 ? x - i : 0;
  for (const [name, s] of Object.entries(t.signals)) {
    const a = s[i]!, b = s[Math.min(i + 1, s.length - 1)]!;
    out[name] = a + (b - a) * f;
  }
  return out;
}

export const eventsAt = (t: Trajectory, time: number): { t: number; name: string; reached: boolean }[] =>
  (t.events ?? []).map((e) => ({ ...e, reached: time + 1e-9 >= e.t }));

/** How long the whole motion takes to play at 1x, in seconds of wall-clock time. */
export const MIN_WALL_SECONDS = 4;
export const MAX_WALL_SECONDS = 15;

export function playbackRate(t: Trajectory): { rate: number; note?: string } {
  const T = endTime(t);
  if (!(T > 0)) return { rate: 1 };
  const wall = Math.min(Math.max(T, MIN_WALL_SECONDS), MAX_WALL_SECONDS);
  const rate = T / wall;
  if (Math.abs(rate - 1) < 1e-9) return { rate: 1 };
  return { rate, note: describeRate(rate, T) };
}

/** "Shown 3.1x slower than real time (the motion lasts 1.30 s)." for a pace of `rate` simulated seconds per wall-clock second. */
export function describeRate(rate: number, duration: number): string {
  const x = rate < 1 ? `${(1 / rate).toPrecision(2)}× slower` : `${rate.toPrecision(2)}× faster`;
  return `Shown ${x} than real time (the motion lasts ${fmtSeconds(duration)}).`;
}

export function paceNote(t: Trajectory, speed: number): string | undefined {
  const T = endTime(t);
  if (!(T > 0)) return undefined;
  const rate = playbackRate(t).rate * speed;
  return Math.abs(rate - 1) < 1e-9 ? `Shown in real time (the motion lasts ${fmtSeconds(T)}).` : describeRate(rate, T);
}

export function fmtSeconds(s: number): string {
  if (s === 0) return "0 s";
  if (s >= 100) return `${s.toFixed(0)} s`;
  if (s >= 1) return `${s.toPrecision(3)} s`;
  return `${(s * 1000).toPrecision(3)} ms`;
}

export const clampTime = (time: number, end: number): number => (!(time > 0) ? 0 : time >= end * (1 - 1e-9) ? end : time);

export const SPEEDS = [0.25, 0.5, 1, 2] as const;

/** Advance the clock by `wallSeconds` of real time. `done` when it reaches the end (it stops there; it does not loop). */
export function advance(time: number, wallSeconds: number, rate: number, speed: number, end: number): { time: number; done: boolean } {
  const next = time + Math.max(0, wallSeconds) * rate * speed;
  return next >= end ? { time: end, done: true } : { time: next, done: false };
}
