import { useEffect, useRef, useState } from "react";
import { advance, clampTime, endTime, eventsAt, paceNote, playbackRate, sampleState } from "./playback";
import type { AsyncRuntime } from "./runtime";
import type { CoreCommand, Params, Trajectory } from "./types";

export type Playback = {
  status: "off" | "loading" | "ready" | "error";
  error: string | null;
  /** The scene at the current time (the last good one while a new simulation is computing). */
  commands: CoreCommand[] | null;
  traj: Trajectory | null;
  time: number;
  end: number;
  playing: boolean;
  speed: number;
  /** Set when the motion is shown slower or faster than real time. */
  rateNote?: string;
  events: { t: number; name: string; reached: boolean }[];
  play(): void;
  pause(): void;
  restart(): void;
  seek(time: number): void;
  setSpeed(speed: number): void;
};

/** How long a slider must rest before the simulation is re-run, so a drag does not queue dozens of simulations. */
const DEBOUNCE_MS = 60;
/** A frame longer than this (tab was hidden) does not make the animation jump. */
const MAX_FRAME_SECONDS = 0.25;

export function usePlayback(rt: AsyncRuntime | null, params: Params, enabled: boolean): Playback {
  const [traj, setTraj] = useState<Trajectory | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const [commands, setCommands] = useState<CoreCommand[] | null>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlayingState] = useState(false);
  const [speed, setSpeedState] = useState(1);

  // The loop reads these, not state, so it never restarts on a render.
  const trajRef = useRef<Trajectory | null>(null);
  const derivedRef = useRef<Record<string, unknown>>({});
  const paramsRef = useRef<Params>(params);
  const rateRef = useRef(1);
  const tRef = useRef(0);
  const playingRef = useRef(false);
  const speedRef = useRef(1);
  const renderedRef = useRef<number>(NaN);
  const token = useRef(0);

  const setPlaying = (v: boolean) => { playingRef.current = v; setPlayingState(v); };
  const setT = (t: number) => { tRef.current = t; setTime(t); };

  // 1. (Re)simulate whenever the params or the sandbox change.
  useEffect(() => {
    if (!enabled || !rt) return;
    const mine = ++token.current;
    setStatus("loading");
    const timer = setTimeout(async () => {
      try {
        if (!rt.simulate) throw new Error("this problem has no motion to play");
        const derived = await rt.solve(params);
        const next = await rt.simulate(params, derived);
        if (mine !== token.current) return;
        derivedRef.current = derived;
        paramsRef.current = params;
        trajRef.current = next;
        rateRef.current = playbackRate(next).rate;
        renderedRef.current = NaN; // draw the first frame of this trajectory
        setT(0);
        setTraj(next);
        setPlaying(next.moves && endTime(next) > 0);
        setError(null);
        setStatus("ready");
      } catch (e) {
        if (mine !== token.current) return;
        setError((e as Error).message);
        setStatus("error");
      }
    }, DEBOUNCE_MS);
    return () => { clearTimeout(timer); token.current++; };
  }, [rt, params, enabled]);

  // 2. The frame loop.
  useEffect(() => {
    if (!enabled || !rt) return;
    let alive = true;
    let busy = false;
    let last = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      if (!alive) return;
      const wall = Math.min((now - last) / 1000, MAX_FRAME_SECONDS);
      last = now;
      const tr = trajRef.current;
      if (tr) {
        if (playingRef.current) {
          const a = advance(tRef.current, wall, rateRef.current, speedRef.current, endTime(tr));
          setT(a.time);
          if (a.done) setPlaying(false);
        }
        if (!busy && renderedRef.current !== tRef.current) {
          busy = true;
          const t = tRef.current;
          rt.render(paramsRef.current, derivedRef.current, "scene", sampleState(tr, t))
            .then((cmds) => { if (alive && trajRef.current === tr) { setCommands(cmds); setError(null); } })
            .catch((e: Error) => { if (alive) { setError(e.message); setStatus("error"); } })
            .finally(() => { renderedRef.current = t; busy = false; }); // also on error: no retry storm
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { alive = false; cancelAnimationFrame(raf); };
  }, [rt, enabled]);

  // Leaving Play mode forgets the trajectory (params may differ when it is entered again).
  useEffect(() => {
    if (enabled) return;
    token.current++;
    trajRef.current = null;
    setTraj(null);
    setCommands(null);
    setPlaying(false);
    setT(0);
    setStatus("loading");
    setError(null);
  }, [enabled]);

  const end = traj ? endTime(traj) : 0;
  const rateNote = traj ? paceNote(traj, speed) : undefined;
  return {
    status: enabled ? status : "off", error, commands, traj, time, end, playing, speed, rateNote,
    events: traj ? eventsAt(traj, time) : [],
    play: () => {
      if (!trajRef.current || !(endTime(trajRef.current) > 0)) return;
      if (tRef.current >= endTime(trajRef.current)) setT(0);
      setPlaying(true);
    },
    pause: () => setPlaying(false),
    restart: () => { const t = trajRef.current; if (!t) return; setT(0); setPlaying(t.moves && endTime(t) > 0); },
    seek: (to: number) => { const t = trajRef.current; if (!t) return; setPlaying(false); setT(clampTime(to, endTime(t))); },
    setSpeed: (s: number) => { speedRef.current = s; setSpeedState(s); },
  };
}
