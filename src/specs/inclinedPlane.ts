import type { KindSpec } from "./types";

const g = 9.81;
const num = (v: unknown) => (typeof v === "number" ? v : NaN);
const rad = (p: { theta?: number }) => (Number(p.theta) * Math.PI) / 180;
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

export const inclinedPlane: KindSpec = {
  kind: "inclined_plane",

  forces: [
    { arrowId: "force-gravity", derivedKey: "weight" },
    { arrowId: "force-normal", derivedKey: "normal" },
    { arrowId: "force-friction", derivedKey: "friction" },
    { arrowId: "force-gravity-parallel", derivedKey: "gravityParallel" },
    { arrowId: "force-gravity-perp", derivedKey: "gravityPerp" },
  ],

  // Closed-form values worked by hand: N = mg cosθ; sliding: f = μN, a = g(sinθ − μcosθ);
  // static (tanθ ≤ μ): f = mg sinθ, a = 0.
  textbook: [
    { name: "5 kg, 30°, μ=0.3 (slides)", params: { m: 5, theta: 30, mu: 0.3 }, expect: { normal: 42.4785, friction: 12.7436, acceleration: 2.3563, slides: true } },
    { name: "10 kg, 45°, μ=0.5 (slides)", params: { m: 10, theta: 45, mu: 0.5 }, expect: { normal: 69.3672, friction: 34.6836, acceleration: 3.4684, slides: true } },
    { name: "2 kg, 20°, μ=0.5 (static)", params: { m: 2, theta: 20, mu: 0.5 }, expect: { normal: 18.4368, friction: 6.7104, acceleration: 0, slides: false } },
    { name: "8 kg, 60°, μ=0.2 (slides)", params: { m: 8, theta: 60, mu: 0.2 }, expect: { normal: 39.24, friction: 7.848, acceleration: 7.5147, slides: true } },
  ],

  limits: [
    {
      name: "θ=0: N=mg, no acceleration, no friction needed",
      params: { m: 5, theta: 0, mu: 0.3 },
      check: (d, p) =>
        !near(num(d.normal), num(p.m) * g, 1e-3) ? `normal ${d.normal} ≠ mg ${num(p.m) * g}`
        : num(d.acceleration) !== 0 ? `acceleration ${d.acceleration} ≠ 0`
        : !near(num(d.friction), 0, 1e-6) ? `friction ${d.friction} ≠ 0`
        : null,
    },
    {
      name: "μ=0: a = g sinθ, friction = 0",
      params: { m: 5, theta: 30, mu: 0 },
      check: (d) =>
        !near(num(d.acceleration), g * Math.sin(Math.PI / 6), 1e-3) ? `acceleration ${d.acceleration} ≠ g sin30° = ${g * 0.5}`
        : !near(num(d.friction), 0, 1e-6) ? `friction ${d.friction} ≠ 0`
        : null,
    },
    {
      name: "steep + frictionless: a = g sin80°",
      params: { m: 3, theta: 80, mu: 0 },
      check: (d) => (!near(num(d.acceleration), g * Math.sin((80 * Math.PI) / 180), 1e-3) ? `acceleration ${d.acceleration}` : null),
    },
    {
      name: "tanθ ≤ μ: static; friction balances mg sinθ, a=0, slides=false",
      params: { m: 5, theta: 10, mu: 0.5 },
      check: (d, p) =>
        d.slides !== false ? `slides should be false, got ${String(d.slides)}`
        : num(d.acceleration) !== 0 ? `acceleration ${d.acceleration} ≠ 0`
        : !near(num(d.friction), num(p.m) * g * Math.sin((10 * Math.PI) / 180), 1e-3) ? `friction ${d.friction} ≠ mg sinθ`
        : null,
    },
    {
      name: "μ=1 at max angle: still finite and sliding",
      params: { m: 5, theta: 80, mu: 1 },
      check: (d) => (d.slides !== true ? `tan80°>1 so it must slide, got ${String(d.slides)}` : null),
    },
  ],

  scaling: [
    {
      name: "acceleration is independent of mass (0.5 kg vs 20 kg)",
      a: { m: 0.5, theta: 35, mu: 0.25 },
      b: { m: 20, theta: 35, mu: 0.25 },
      check: (a, b) => (!near(num(a.acceleration), num(b.acceleration), 1e-9) ? `${a.acceleration} vs ${b.acceleration}` : null),
    },
    {
      name: "forces scale linearly with mass (m → 40×)",
      a: { m: 0.5, theta: 35, mu: 0.25 },
      b: { m: 20, theta: 35, mu: 0.25 },
      check: (a, b) => {
        for (const k of ["weight", "normal", "friction"]) {
          if (!near(num(b[k]) / num(a[k]), 40, 1e-6)) return `${k}: ratio ${num(b[k]) / num(a[k])} ≠ 40`;
        }
        return null;
      },
    },
  ],

  dimensional(d, p) {
    const out: string[] = [];
    const m = num(p.m);
    if (!near(num(d.weight), m * g, 0.05 * m)) out.push(`weight ${d.weight} is not ≈ m·g (g≈9.81) for m=${m}`);
    if (!(num(d.normal) <= num(d.weight) + 1e-9)) out.push(`normal ${d.normal} exceeds weight ${d.weight}`);
    if (!(num(d.normal) >= -1e-9)) out.push(`normal ${d.normal} is negative`);
    if (!(num(d.friction) <= num(p.mu) * num(d.normal) + 1e-9 || near(num(d.friction), num(d.weight) * Math.sin((num(p.theta) * Math.PI) / 180), 1e-6)))
      out.push(`friction ${d.friction} exceeds μN and is not the static balance`);
    if (d.gravityParallel !== undefined && d.gravityPerp !== undefined) {
      const hyp = Math.hypot(num(d.gravityParallel), num(d.gravityPerp));
      if (!near(hyp, num(d.weight), 1e-6)) out.push(`components (${d.gravityParallel}, ${d.gravityPerp}) do not recombine to weight ${d.weight}`);
    }
    if (num(d.acceleration) < -1e-9 || num(d.acceleration) > g + 1e-9) out.push(`acceleration ${d.acceleration} outside [0, g]`);
    return out;
  },

  surfaceNormal: { arrowId: "force-normal", anglesDeg: [10, 30, 45, 60], surfaceDeg: (p) => Number(p.theta), angleParam: "theta" },

  // Incline rises to the right at θ. Up-slope = (cosθ, sinθ); outward normal = (−sinθ, cosθ).
  directions: [
    { arrowId: "force-gravity", unit: () => ({ x: 0, y: -1 }) },
    { arrowId: "force-normal", unit: (p) => ({ x: -Math.sin(rad(p)), y: Math.cos(rad(p)) }) },
    // friction opposes (the tendency of) sliding, which is down-slope: it points UP-slope, sliding or static
    { arrowId: "force-friction", unit: (p) => ({ x: Math.cos(rad(p)), y: Math.sin(rad(p)) }) },
    // components of gravity: along the slope DOWNWARD, and perpendicular INTO the surface
    { arrowId: "force-gravity-parallel", unit: (p) => ({ x: -Math.cos(rad(p)), y: -Math.sin(rad(p)) }) },
    { arrowId: "force-gravity-perp", unit: (p) => ({ x: Math.sin(rad(p)), y: -Math.cos(rad(p)) }) },
  ],

  zeroCases: [
    { name: "μ=0 removes friction", params: { m: 5, theta: 30, mu: 0 }, arrowId: "force-friction", derivedKey: "friction" },
    { name: "θ=0 removes the parallel component", params: { m: 5, theta: 0, mu: 0.3 }, arrowId: "force-gravity-parallel", derivedKey: "gravityParallel" },
  ],
};
