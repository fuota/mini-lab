import type { ProblemModule } from "./types";
import type { Category, Tier, ValidationReport } from "./validate";

export type Src = "solveSrc" | "renderSrc" | "formulasSrc";
export type Mutation = {
  name: string;
  src: Src;
  from: string | RegExp;
  to: string;
  /** Check id that must fail. */
  catches: string;
  category: Category;
  timeoutMs?: number;
  excludeFromEscapeRate?: true;
};

export const MUTATIONS: Mutation[] = [
  // ---- physics ----
  { name: "normal uses sin instead of cos", src: "solveSrc", from: "const normal = weight * cos;", to: "const normal = weight * sin;", catches: "physics.textbook", category: "physics" },
  { name: "division by μ → Infinity/NaN at μ=0", src: "solveSrc", from: "acceleration = g * (sin - p.mu * cos);", to: "acceleration = g * (sin - p.mu * cos) / p.mu;", catches: "physics.finite", category: "physics" },
  { name: "acceleration depends on mass only above 10 kg", src: "solveSrc", from: "acceleration = g * (sin - p.mu * cos);", to: "acceleration = g * (sin - p.mu * cos) * (p.m > 10 ? 0.9 : 1);", catches: "physics.limiting-cases", category: "physics" },
  { name: "components no longer recombine to weight", src: "solveSrc", from: "const gravityParallel = weight * sin;", to: "const gravityParallel = weight * sin * 0.9;", catches: "physics.dimensional", category: "physics" },
  { name: "static friction wrongly uses μN", src: "solveSrc", from: "friction = gravityParallel;", to: "friction = maxStaticFriction;", catches: "physics.textbook", category: "physics" },
  { name: "friction arrow points down the slope (the Phase 1 bug)", src: "renderSrc", from: "frictionDir = { x: cos, y: sin };", to: "frictionDir = { x: -cos, y: -sin };", catches: "geometry.force-directions", category: "physics" },
  { name: "gravity parallel component points up the slope (round-3 bug)", src: "renderSrc", from: "const parallelDir = { x: -cos, y: -sin };", to: "const parallelDir = { x: cos, y: sin };", catches: "geometry.force-directions", category: "physics" },

  // ---- aimed at Tier 2 (the declared checks) ----
  { name: "friction term dropped from the acceleration", src: "solveSrc", from: "acceleration = g * (sin - p.mu * cos);", to: "acceleration = g * sin;", catches: "checks.invariants", category: "dynamics" },
  // ---- scaling laws (proportionalities) ----
  { name: "weight grows as m² (identical at the 5 kg default)", src: "solveSrc", from: "const weight = p.m * g;", to: "const weight = p.m * p.m / 5 * g;", catches: "checks.proportionalities", category: "physics", excludeFromEscapeRate: true },
  // ---- play mode: render(state) (Task 28) ----
  { name: "render ignores state (Play mode would show a still picture)", src: "renderSrc", from: "const blockOffset = state && typeof state.s === 'number' ? 38 - 18 * Math.min(1, state.s / 2) : 38;", to: "const blockOffset = 38;", catches: "dynamics.render-state", category: "dynamics", excludeFromEscapeRate: true },
  { name: "block slides off the picture late in the run", src: "renderSrc", from: "38 - 18 * Math.min(1, state.s / 2)", to: "38 - 90 * Math.min(1, state.s / 2)", catches: "dynamics.render-state", category: "dynamics", excludeFromEscapeRate: true },
  { name: "an element id depends on state", src: "renderSrc", from: "rotation: d.theta, id: 'block' }", to: "rotation: d.theta, id: state ? 'block-moving' : 'block' }", catches: "dynamics.render-state", category: "dynamics", excludeFromEscapeRate: true },
  { name: "frictionless limit keeps a residual friction", src: "solveSrc", from: "friction = maxStaticFriction;", to: "friction = maxStaticFriction + (p.mu === 0 ? 1 : 0);", catches: "checks.limiting-cases", category: "physics" },
  { name: "wrong only at the problem's own numbers (5 kg, 30°)", src: "solveSrc", from: "const normal = weight * cos;", to: "const normal = weight * cos * (p.m === 5 && p.theta === 30 ? 0.98 : 1);", catches: "checks.test-cases", category: "physics" },

  // ---- how the picture is drawn (directions, the free-body view, the readout block) ----
  { name: "the block slides UP the slope in Play (the arrows say it is pushed down)", src: "renderSrc", from: "38 - 18 * Math.min(1, state.s / 2)", to: "38 + 18 * Math.min(1, state.s / 2)", catches: "checks.directions", category: "physics", excludeFromEscapeRate: true },
  { name: "the weight arrow points up", src: "renderSrc", from: "const gravityDir = { x: 0, y: -1 };", to: "const gravityDir = { x: 0, y: 1 };", catches: "checks.directions", category: "physics", excludeFromEscapeRate: true },
  { name: "a block of parameter readouts is printed on the picture", src: "renderSrc", from: "return commands; }", to: "['m = 5.0 kg', 'mu = 0.30', 'theta = 30.0', 'mg sin = 24.5 N', 'a = 2.4 m/s'].forEach((t, i) => commands.push({ kind: 'text', at: { x: 72, y: 90 - 5 * i }, content: t })); return commands; }", catches: "presentation.readout-block", category: "geometry", excludeFromEscapeRate: true },
  { name: "the free-body view is just the scene again", src: "renderSrc", from: "(p, d, view, state) => {", to: "(p, d, view, state) => { if (view !== 'components') view = 'scene';", catches: "geometry.free-body", category: "geometry", excludeFromEscapeRate: true },
  { name: "friction starts away from the body's point in the free-body view", src: "renderSrc", from: "else if (view === 'fbd') { origin = { x: 50, y: 50 }; normalOrigin = origin; frictionOrigin = origin; }", to: "else if (view === 'fbd') { origin = { x: 50, y: 50 }; normalOrigin = origin; frictionOrigin = { x: 66, y: 40 }; }", catches: "geometry.free-body", category: "geometry", excludeFromEscapeRate: true },

  { name: "the angle is labelled twice (on its arc and again as text)", src: "renderSrc", from: "label: `θ = ${d.theta}°` });", to: "label: 'θ' }); commands.push({ kind: 'text', at: { x: 50, y: 12 }, content: `θ = ${d.theta}°` });", catches: "presentation.duplicate-label", category: "geometry", excludeFromEscapeRate: true },

  { name: "a formula line writes theta as a word (unreadable in math mode)", src: "formulasSrc", from: "\\\\theta = ${d.theta.toFixed(1)}^", to: "theta = ${d.theta.toFixed(1)}^", catches: "formulas.readable", category: "malformed", excludeFromEscapeRate: true },

  // ---- geometry ----
  { name: "normal arrow not perpendicular to the surface", src: "renderSrc", from: "const normalDir = { x: -sin, y: cos };", to: "const normalDir = { x: -cos, y: sin };", catches: "geometry.normal-perpendicular", category: "geometry" },
  { name: "friction arrow length is not linear in force", src: "renderSrc", from: "const frictionLen = d.friction * arrowScale;", to: "const frictionLen = Math.sqrt(d.friction) * 3;", catches: "geometry.linear-scaling", category: "geometry" },
  { name: "unbounded arrow scale (the original defect, at 0.6 for the 8 kg range)", src: "renderSrc", from: "const arrowScale = d.weight > 0 ? (12 + 20 * Math.min(1, d.weight / (50 * 9.81))) / d.weight : 0;", to: "const arrowScale = 0.6;", catches: "geometry.bounds", category: "geometry" },
  { name: "element id depends on the angle", src: "renderSrc", from: "id: 'force-gravity' }", to: "id: `force-gravity-${Math.round(d.theta)}` }", catches: "geometry.stable-ids", category: "geometry" },

  // ---- consistency ----
  { name: "normal label shows the weight", src: "renderSrc", from: "`N = ${d.normal.toFixed(2)} N`", to: "`N = ${d.weight.toFixed(2)} N`", catches: "consistency.label-values", category: "inconsistency" },
  { name: "friction formula drops its force id", src: "formulasSrc", from: "forces: ['force-friction']", to: "forces: []", catches: "consistency.drawn-vs-formulas", category: "inconsistency" },
  { name: "friction formula prints the normal force's number", src: "formulasSrc", from: /d\.friction\.toFixed\(2\)/g, to: "d.normal.toFixed(2)", catches: "consistency.formula-values", category: "inconsistency" },
  { name: "friction arrow stays visible at μ=0 (condition not removed)", src: "renderSrc", from: "const frictionLen = d.friction * arrowScale;", to: "const frictionLen = Math.max(d.friction * arrowScale, 3);", catches: "consistency.condition-removal", category: "inconsistency" },

  { name: "friction arrow id renamed (drawn but never declared in quantities)", src: "renderSrc", from: "id: 'force-friction' }", to: "id: 'force-friction-arrow' }", catches: "consistency.quantities-declared", category: "inconsistency" },

  // ---- malformed ----
  { name: "NaN arrow coordinate", src: "renderSrc", from: "y: origin.y + gravityDir.y * gravityLen }", to: "y: origin.y + gravityDir.y * Math.sqrt(-1) }", catches: "malformed.smoke", category: "malformed" },
  { name: "render returns a string, not DrawCommand[]", src: "renderSrc", from: "return commands; }", to: "return 'oops'; }", catches: "malformed.smoke", category: "malformed" },
  { name: "solve throws", src: "solveSrc", from: "const g = 9.81;", to: "const g = p.nope.x;", catches: "malformed.smoke", category: "malformed" },
  { name: "solve never returns (infinite loop)", src: "solveSrc", from: "const g = 9.81;", to: "const g = 9.81; while (true) {}", catches: "malformed.smoke", category: "malformed", timeoutMs: 200 },
];

export const withoutDirections = (m: ProblemModule): ProblemModule => ({ ...m, checks: { ...m.checks, directions: [] } });

export function mutate(m: ProblemModule, mu: Mutation): ProblemModule {
  const before = m[mu.src];
  const after = before.replace(mu.from as never, mu.to);
  if (after === before) throw new Error(`mutation "${mu.name}" did not apply (pattern not found) — the test would pass for the wrong reason`);
  return { ...m, [mu.src]: after };
}


/** Tiers that reported at least one failure. */
export const tiersThatCaught = (r: ValidationReport): Set<Tier> => new Set(r.failures.map((f) => f.tier));
