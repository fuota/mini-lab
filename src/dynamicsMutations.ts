import type { ProblemModule } from "./types";
import { springFixture } from "./modules/fixture";

export const RK4_SIM = `(p, d, opts) => {
  const T = d.period, dt = (opts && opts.dt) || T / 200;
  if (p.A === 0) return { moves: false, reason: 'at equilibrium', duration: 0, dt: 1, signals: { x: [0], v: [0] } };
  const n = Math.round(5 * T / dt) + 1, m = p.m, k = p.k, b = p.b;
  const acc = (x, v) => (-k * x - b * v) / m;
  let x = p.A, v = 0; const xs = [x], vs = [v];
  for (let i = 1; i < n; i++) {
    const k1x = v, k1v = acc(x, v);
    const k2x = v + 0.5 * dt * k1v, k2v = acc(x + 0.5 * dt * k1x, v + 0.5 * dt * k1v);
    const k3x = v + 0.5 * dt * k2v, k3v = acc(x + 0.5 * dt * k2x, v + 0.5 * dt * k2v);
    const k4x = v + dt * k3v, k4v = acc(x + dt * k3x, v + dt * k3v);
    x += dt / 6 * (k1x + 2 * k2x + 2 * k3x + k4x); v += dt / 6 * (k1v + 2 * k2v + 2 * k3v + k4v);
    xs.push(x); vs.push(v);
  }
  return { moves: true, duration: (n - 1) * dt, dt, signals: { x: xs, v: vs } };
}`;

export const rk4Module: ProblemModule = { ...springFixture, simulateSrc: RK4_SIM };

export type DynMutation = {
  name: string;
  from: string | RegExp;
  to: string;
  /** Check id that must fail. */
  catches: string;
};

export const DYN_MUTATIONS: DynMutation[] = [
  // ---- integration error ----
  { name: "explicit Euler instead of RK4 (energy drifts)", from: /let x = p\.A[\s\S]*?xs\.push\(x\); vs\.push\(v\);\n  \}/, to: "let x = p.A, v = 0; const xs = [x], vs = [v];\n  for (let i = 1; i < n; i++) { const a = acc(x, v); x += dt * v; v += dt * a; xs.push(x); vs.push(v); }", catches: "dynamics.dt-refinement" },
  { name: "unstable step (dt = T/2 by default)", from: "T / 200", to: "T / 2", catches: "dynamics.dt-refinement" },
  // ---- wrong physics in the integrator ----
  { name: "sign error in the spring force (x grows exponentially)", from: "(-k * x - b * v) / m", to: "(k * x - b * v) / m", catches: "checks.analytic" },
  { name: "negative damping (energy grows when b > 0)", from: "(-k * x - b * v) / m", to: "(-k * x + b * v) / m", catches: "checks.invariants" },
  { name: "damping term dropped", from: "(-k * x - b * v) / m", to: "(-k * x) / m", catches: "checks.analytic" },
  { name: "mass ignored in the acceleration", from: "(-k * x - b * v) / m", to: "(-k * x - b * v)", catches: "checks.analytic" },
  // ---- initial conditions ----
  { name: "starts from x = 0 instead of x = A", from: "let x = p.A, v = 0;", to: "let x = 0, v = p.A * d.omega0;", catches: "checks.initial-conditions" },
  { name: "starts with a push (v(0) ≠ 0)", from: "let x = p.A, v = 0;", to: "let x = p.A, v = 1;", catches: "checks.initial-conditions" },
  // ---- output integrity ----
  { name: "a spike in the middle of the run", from: "xs.push(x); vs.push(v);\n  }", to: "xs.push(i === 400 ? 3 * x : x); vs.push(v);\n  }", catches: "dynamics.continuity" },
  { name: "reported velocity has the wrong sign", from: "xs.push(x); vs.push(v);", to: "xs.push(x); vs.push(-v);", catches: "checks.derivatives" },
  { name: "reported velocity is off by a factor 2", from: "xs.push(x); vs.push(v);", to: "xs.push(x); vs.push(2 * v);", catches: "checks.derivatives" },
  { name: "non-deterministic (random noise on x)", from: "xs.push(x); vs.push(v);", to: "xs.push(x + 1e-4 * Math.random()); vs.push(v);", catches: "dynamics.deterministic" },
  { name: "duration does not match the samples", from: "duration: (n - 1) * dt", to: "duration: 2 * (n - 1) * dt", catches: "dynamics.timebase" },
  { name: "event reported after the end of the run", from: "signals: { x: xs, v: vs } };\n}", to: "signals: { x: xs, v: vs }, events: [{ t: 99 * (n - 1) * dt, name: 'never' }] };\n}", catches: "dynamics.timebase" },
];

export function mutateSim(base: ProblemModule, mu: DynMutation): ProblemModule {
  const before = base.simulateSrc!;
  const after = before.replace(mu.from as never, (() => mu.to) as never);
  if (after === before) throw new Error(`dynamics mutation "${mu.name}" did not apply (pattern not found)`);
  return { ...base, simulateSrc: after };
}
