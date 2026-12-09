import {
  GeneratedCodeError, MalformedOutputError, SandboxTimeout, type AsyncRuntime, type ExpectGroup,
} from "./runtime";
import { latexProblems } from "./latex";
import { primitiveLibrary, type PrimitiveLibrary } from "./primitives";
import { specFor, type KindSpec } from "./specs";
import {
  ProblemModuleSchema, ViewSchema, checkModuleIntegrity, defaultParams,
  type Derived, type CoreCommand, type Params, type ProblemModule, type SimulateOpts, type Trajectory, type View,
} from "./types";

export type Category = "malformed" | "physics" | "geometry" | "inconsistency" | "dynamics";
export type Tier = 1 | 2 | 3;
/** The main path (generation, the app): Tiers 1 and 2. Add 3 only when evaluating. */
export const MAIN_TIERS: readonly Tier[] = [1, 2];

export type CheckResult = {
  id: string;
  category: Category;
  tier: Tier;
  ok: boolean;
  /** Human-readable problems, capped. Empty when ok. */
  problems: string[];
  /** Set when the check passed only because it could not apply (e.g. simulate ignores opts.dt). */
  note?: string;
};

export type ValidationReport = {
  ok: boolean;
  kind: string;
  /** Tiers that were run. */
  tiers: readonly Tier[];
  /** True when Tier 3 was requested but no gold spec exists for this kind. */
  unverifiedKind: boolean;
  /** False when the module declares no Tier 2 checks, so Tier 2 verified nothing. */
  checksDeclared: boolean;
  results: CheckResult[];
  failures: CheckResult[];
  /** Failure counts by taxonomy category. */
  taxonomy: Record<Category, number>;
};

const VIEWS = ViewSchema.options as readonly View[];
const MAX_PROBLEMS = 6;
const WORLD = { min: 0, max: 100 };

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
const num = (v: unknown) => (typeof v === "number" ? v : NaN);

/** Corner/mid/default grid over the full declared param range. */
export function paramGrid(m: ProblemModule): Params[] {
  const axes = m.params.map((s) => ({
    name: s.name,
    values: [...new Set([s.min, (s.min + s.max) / 2, s.max, s.default])],
  }));
  let grid: Params[] = [{}];
  for (const ax of axes) grid = grid.flatMap((g) => ax.values.map((v) => ({ ...g, [ax.name]: v })));
  return grid;
}

/** Spec params may name only some params; the rest take their defaults. */
const withDefaults = (m: ProblemModule, over: Params): Params => ({ ...defaultParams(m), ...over });

const arrows = (cmds: CoreCommand[]) =>
  cmds.filter((c): c is Extract<CoreCommand, { kind: "arrow" }> => c.kind === "arrow");
const arrowLen = (a: { from: { x: number; y: number }; to: { x: number; y: number } }) =>
  Math.hypot(a.to.x - a.from.x, a.to.y - a.from.y);

export function commandPoints(c: CoreCommand): { x: number; y: number }[] {
  switch (c.kind) {
    case "polygon": case "polyline": return c.points;
    case "rect": return [c.center];
    case "circle": return [c.center];
    case "arrow": case "line": return [c.from, c.to];
    case "angleArc": return [c.at];
    case "text": return [c.at];
  }
}

/** How far a point is outside the picture, in words a module author can act on ("8.5 below the bottom edge"); empty when inside. */
function outBy(pt: { x: number; y: number }): string {
  const parts: string[] = [];
  if (pt.y < WORLD.min) parts.push(`${(WORLD.min - pt.y).toFixed(1)} below the bottom edge`);
  if (pt.y > WORLD.max) parts.push(`${(pt.y - WORLD.max).toFixed(1)} above the top edge`);
  if (pt.x < WORLD.min) parts.push(`${(WORLD.min - pt.x).toFixed(1)} left of the left edge`);
  if (pt.x > WORLD.max) parts.push(`${(pt.x - WORLD.max).toFixed(1)} right of the right edge`);
  return parts.join(" and ");
}
const LENIENT_MARGIN = 3;
const mustFit = (c: Ctx, cmd: CoreCommand) => !c.lenient || cmd.kind === "arrow" || cmd.kind === "text" || cmd.kind === "angleArc" || cmd.kind === "rect" || cmd.kind === "circle";
const isOutside = (c: Ctx, cmd: CoreCommand, pt: { x: number; y: number }) => {
  const m = c.lenient ? LENIENT_MARGIN : 0;
  return mustFit(c, cmd) && (pt.x < WORLD.min - m || pt.x > WORLD.max + m || pt.y < WORLD.min - m || pt.y > WORLD.max + m);
};
const overshoot = (pt: { x: number; y: number }) => Math.max(WORLD.min - pt.y, pt.y - WORLD.max, WORLD.min - pt.x, pt.x - WORLD.max, 0);

const numbersIn = (s: string) => (s.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);

type Vec2 = { x: number; y: number };
const vlen = (v: Vec2) => Math.hypot(v.x, v.y);
const dot = (u: Vec2, v: Vec2) => u.x * v.x + u.y * v.y;
/** The angle between two non-zero vectors, in degrees (0 to 180). */
const angleBetween = (u: Vec2, v: Vec2) => (Math.acos(Math.max(-1, Math.min(1, dot(u, v) / (vlen(u) * vlen(v))))) * 180) / Math.PI;

/** The middle of a drawn body (not an arrow, line, label or arc): the centre of a rect or circle, the mean of a polygon or polyline's points. */
function bodyCentre(cmd: CoreCommand): Vec2 | undefined {
  switch (cmd.kind) {
    case "rect": case "circle": return cmd.center;
    case "polygon": case "polyline": return { x: cmd.points.reduce((t, q) => t + q.x, 0) / cmd.points.length, y: cmd.points.reduce((t, q) => t + q.y, 0) / cmd.points.length };
    default: return undefined;
  }
}

/** Lines of text shaped like a readout ("m = 5.0 kg", "μ = 0.30"). */
const READOUT = /^[^=\n]{1,16}=\s*-?\d/;
/** This many readout lines in one column is a parameter dump, not a label. */
const READOUT_LINES = 4;

/** Vector quantities that are forces: unit "N". A free-body diagram only exists when there are at least two. */
const forceQuantities = (c: Ctx) => c.m.quantities.filter((q) => q.kind === "vector" && q.unit === "N");

type Relation = "parallel" | "antiparallel" | "perpendicular" | "toward" | "away";
const relationHolds = (rel: Relation, angle: number, tol: number) =>
  rel === "parallel" ? angle <= tol : rel === "antiparallel" ? angle >= 180 - tol : rel === "perpendicular" ? Math.abs(angle - 90) <= tol : rel === "toward" ? angle < 90 : angle > 90;

/** Non-finite or missing: NaN, ±Infinity, null (JSON loses NaN), undefined, or a non-primitive. */
function badValues(d: Derived): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(d)) {
    if (typeof v === "number") { if (!Number.isFinite(v)) out.push(`${k} = ${v}`); }
    else if (typeof v === "boolean" || typeof v === "string") continue;
    else out.push(`${k} = ${String(v)}`);
  }
  return out;
}

function cap(problems: string[]): string[] {
  return problems.length <= MAX_PROBLEMS ? problems : [...problems.slice(0, MAX_PROBLEMS), `… and ${problems.length - MAX_PROBLEMS} more`];
}

// ---------------------------------------------------------------------------
// checks. Each returns a list of problems; throwing means the code itself misbehaved.
// ---------------------------------------------------------------------------

type Ctx = { m: ProblemModule; rt: AsyncRuntime; spec?: KindSpec; grid: Params[]; notes: Map<string, string>; lenient: boolean };
/** `category` may depend on the module: an invariant is a dynamics error when the module evolves in time. */
type Check = { id: string; category: Category | ((c: Ctx) => Category); tier: Tier; run(c: Ctx): Promise<string[]> };

const vectors = (c: Ctx) => c.m.quantities.filter((q) => q.kind === "vector");

const solveAt = (c: Ctx, p: Params) => c.rt.solve(p);

/** One render per (params, view). */
async function renderAt(c: Ctx, p: Params, view: View) {
  const d = await c.rt.solve(p);
  return { d, cmds: await c.rt.render(p, d, view) };
}

const MAX_SAMPLES = 20000;
/** Relative tolerance for dt-refinement: how much halving the step may change a signal, as a fraction of its range. */
const DT_TOL = 1e-3;
/** Reduce without spreading: `Math.max(...a)` overflows the call stack once a module returns a very long signal. */
const maxOf = (a: number[]) => { let m = -Infinity; for (const x of a) if (x > m) m = x; return m; };
const minOf = (a: number[]) => { let m = Infinity; for (const x of a) if (x < m) m = x; return m; };
const maxAbs = (a: number[]) => { let m = 0; for (const x of a) { const v = Math.abs(x); if (v > m) m = v; } return m; };
const signalLength = (t: { signals: Record<string, number[]> }) => Math.max(...Object.values(t.signals).map((s) => s.length));

/** simulate(p) memoised per (params, opts) within one validation run; undefined if the module has no simulate. */
const trajCache = new WeakMap<Ctx, Map<string, Trajectory>>();
async function trajAt(c: Ctx, p: Params, opts?: SimulateOpts): Promise<Trajectory | undefined> {
  if (!c.rt.simulate) return undefined;
  let m = trajCache.get(c);
  if (!m) trajCache.set(c, (m = new Map()));
  const key = JSON.stringify([p, opts ?? null]);
  let t = m.get(key);
  if (!t) m.set(key, (t = await c.rt.simulate(p, await solveAt(c, p), opts)));
  return t;
}

type Expectation = { name: string; params: Record<string, number | string>; expect: Record<string, number | string>; tol?: number };

/** Resolve a case's params: numbers pass through, expression strings are evaluated over the default params in the sandbox. */
async function resolveParams(c: Ctx, group: "test" | "limit" | "init" | "prop" | "dir", i: number, raw: Record<string, number | string>): Promise<Params> {
  const base = defaultParams(c.m), out: Params = {};
  for (const [k, v] of Object.entries(raw)) out[k] = typeof v === "number" ? v : await c.rt.expectation(`${group}p` as ExpectGroup, i, k, base);
  return out;
}

async function runExpectations(c: Ctx, cases: Expectation[], group: "test" | "limit"): Promise<string[]> {
  const out: string[] = [];
  for (const [i, t] of cases.entries()) {
    let full: Params;
    try { full = withDefaults(c.m, await resolveParams(c, group, i, t.params)); }
    catch (e) { out.push(`${t.name}: a param expression could not be evaluated: ${describeError(e)}`); continue; }
    const d = await solveAt(c, full);
    for (const [k, expected] of Object.entries(t.expect)) {
      let want: number;
      if (typeof expected === "number") want = expected;
      else {
        try { want = await c.rt.expectation(group, i, k, full); }
        catch (e) { out.push(`${t.name}: the expression for ${k} ("${expected}") could not be evaluated: ${describeError(e)}`); continue; }
      }
      const raw = d[k];
      const got = typeof raw === "boolean" ? Number(raw) : raw; // a boolean derived value is 0 or 1 to an expectation
      if (typeof got !== "number") { out.push(`${t.name}: derived.${k} is ${String(got)}, expected ${want}`); continue; }
      if (!near(got, want, (t.tol ?? 1e-3) * Math.max(1, Math.abs(want)))) out.push(`${t.name}: ${k} = ${got}, expected ${want}${typeof expected === "string" ? ` (from ${expected})` : ""}`);
    }
  }
  return out;
}

const CHECKS: Check[] = [
  // ---------------- physics (Task 9) ----------------
  {
    id: "physics.finite",
    category: "physics",
    tier: 1,
    async run(c) {
      const out: string[] = [];
      for (const p of c.grid) {
        const d = await solveAt(c, p);
        const bad = badValues(d);
        if (bad.length) {
          // Report the root cause; don't feed a poisoned `derived` to simulate and mislabel it.
          out.push(`solve(${JSON.stringify(p)}) → ${bad.join(", ")}`);
          continue;
        }
        if (c.rt.simulate) {
          const t = await c.rt.simulate(p, d); // schema already rejects NaN/Infinity
          if (!t.moves && !t.reason) out.push(`simulate(${JSON.stringify(p)}) is static but gives no reason`);
        }
      }
      return out;
    },
  },
  {
    id: "physics.textbook",
    category: "physics",
    tier: 3,
    async run(c) {
      const out: string[] = [];
      for (const t of c.spec!.textbook) {
        const p = withDefaults(c.m, t.params);
        const d = await solveAt(c, p);
        for (const [k, want] of Object.entries(t.expect)) {
          const got = d[k];
          const ok = typeof want === "boolean" ? got === want : near(num(got), want, t.tol ?? 1e-3);
          if (!ok) out.push(`${t.name}: ${k} = ${String(got)}, expected ${want}`);
        }
      }
      return out;
    },
  },
  {
    id: "physics.limiting-cases",
    category: "physics",
    tier: 3,
    async run(c) {
      const out: string[] = [];
      for (const l of c.spec!.limits) {
        const p = withDefaults(c.m, l.params);
        const why = l.check(await solveAt(c, p), p);
        if (why) out.push(`${l.name}: ${why}`);
      }
      for (const s of c.spec!.scaling) {
        const a = withDefaults(c.m, s.a), b = withDefaults(c.m, s.b);
        const why = s.check(await solveAt(c, a), await solveAt(c, b));
        if (why) out.push(`${s.name}: ${why}`);
      }
      return out;
    },
  },
  {
    id: "physics.dimensional",
    category: "physics",
    tier: 3,
    async run(c) {
      const out: string[] = [];
      for (const p of c.grid) for (const why of c.spec!.dimensional(await solveAt(c, p), p)) out.push(`${JSON.stringify(p)}: ${why}`);
      return out;
    },
  },

  // ---------------- geometry (Task 10) ----------------
  {
    id: "geometry.bounds",
    category: "geometry",
    tier: 1,
    async run(c) {
      const out: string[] = [];
      // The single worst case first (the list below is capped and the worst can be hidden in "... and 250 more"), with its direction and size.
      let worst: { amount: number; text: string } | undefined;
      for (const p of c.grid) for (const v of VIEWS) {
        const { cmds } = await renderAt(c, p, v);
        for (const cmd of cmds) {
          let off: { x: number; y: number } | undefined;
          for (const pt of commandPoints(cmd)) {
            if (isOutside(c, cmd, pt)) { if (!off || overshoot(pt) > overshoot(off)) off = pt; }
          }
          if (!off) continue;
          const name = `${cmd.kind}${"id" in cmd ? ` ${cmd.id}` : ""}`;
          out.push(`${v} @ ${JSON.stringify(p)}: ${name} at (${off.x.toFixed(1)}, ${off.y.toFixed(1)}) is outside the ${WORLD.max}×${WORLD.max} viewBox (${outBy(off)})`);
          if (!worst || overshoot(off) > worst.amount) worst = { amount: overshoot(off), text: `${name} ends ${outBy(off)} in the ${v} view @ ${JSON.stringify(p)}` };
        }
      }
      return worst ? [`LARGEST OVERSHOOT: ${worst.text}. Fix the layout so this fits with margin at the extremes of the param ranges, not only at the default`, ...out] : out;
    },
  },
  {
    id: "geometry.stable-ids",
    category: "geometry",
    tier: 1,
    async run(c) {
      const out: string[] = [];
      for (const v of VIEWS) {
        let reference: string | null = null;
        for (const p of c.grid) {
          const { cmds } = await renderAt(c, p, v);
          const ids = cmds.flatMap((x) => ("id" in x ? [x.id] : []));
          const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
          if (dup.length) out.push(`${v}: duplicate ids ${[...new Set(dup)].join(", ")}`);
          const key = [...ids].sort().join("|");
          if (reference === null) reference = key;
          else if (key !== reference) { out.push(`${v}: element ids change with params (at ${JSON.stringify(p)})`); break; }
        }
      }
      return out;
    },
  },
  {
    id: "presentation.readout-block",
    category: "geometry",
    tier: 1,
    async run(c) {
      // The diagram shows labels attached to what they label (an arrow, an angle, a part). A column of "name = value" lines in a corner is a
      // parameter dump: the numbers belong in the formulas, and the picture becomes unreadable.
      const out: string[] = [];
      const p = defaultParams(c.m);
      for (const v of VIEWS) {
        const { cmds } = await renderAt(c, p, v);
        const lines = cmds.filter((x): x is Extract<CoreCommand, { kind: "text" }> => x.kind === "text" && READOUT.test(x.content.trim()));
        const columns: Extract<CoreCommand, { kind: "text" }>[][] = [];
        for (const t of [...lines].sort((a, b) => a.at.x - b.at.x)) {
          const col = columns.find((g) => Math.abs(g[0]!.at.x - t.at.x) <= 1.5);
          if (col) col.push(t); else columns.push([t]);
        }
        for (const col of columns) if (col.length >= READOUT_LINES) {
          out.push(`${v}: ${col.length} lines of "name = value" text are stacked in one column (${col.slice(0, 3).map((t) => `"${t.content}"`).join(", ")}…). The diagram shows only labels attached to what they label; numbers that are not attached to a drawn thing belong in the formulas. Remove these lines, and do not declare a quantity just to print a given value (mass, coefficient, angle)`);
        }
      }
      return out;
    },
  },
  {
    id: "formulas.readable",
    category: "malformed",
    tier: 1,
    async run(c) {
      // A formula line is KaTeX, not prose. A sentence written as math loses its spaces and italicises its letters ("Takepositivedirection..."),
      // "theta" stays a word, and "W_perpendicular" becomes W_p erpendicular. The panel repairs what it can, but a model should write it right.
      const out: string[] = [];
      const seen = new Set<string>();
      const step = Math.max(1, Math.floor(c.grid.length / 8));
      for (let i = 0; i < c.grid.length; i += step) {
        const p = c.grid[i]!;
        for (const f of await c.rt.formulas(p, await solveAt(c, p))) {
          const skeleton = f.latex.replace(/-?\d+(?:\.\d+)?/g, "#");
          if (seen.has(skeleton)) continue;
          seen.add(skeleton);
          const problems = latexProblems(f.latex);
          if (problems.length) out.push(`step ${f.stepId}: "${f.latex.length > 90 ? f.latex.slice(0, 89) + "…" : f.latex}": ${problems.join("; ")}`);
        }
      }
      return out;
    },
  },
  {
    id: "presentation.duplicate-label",
    category: "geometry",
    tier: 1,
    async run(c) {
      // One label per thing. A bare symbol on an angle's arc ("θ") next to a text that says "θ = 30.00°" labels the angle twice, and two texts
      // with the same content say one thing twice.
      const out: string[] = [];
      const p = defaultParams(c.m);
      for (const v of VIEWS) {
        const { cmds } = await renderAt(c, p, v);
        const texts = cmds.flatMap((x) => (x.kind === "text" ? [x.content.trim()] : x.kind === "arrow" && x.label ? [x.label.trim()] : x.kind === "angleArc" && x.label ? [x.label.trim()] : []));
        for (const arc of cmds) {
          if (arc.kind !== "angleArc" || !arc.label) continue;
          const bare = arc.label.trim();
          if (/[\d=]/.test(bare)) continue;
          const twin = texts.find((t) => t !== bare && new RegExp(`^${bare.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*=`).test(t));
          if (twin) out.push(`${v}: the angle is labelled twice: "${bare}" on its arc and "${twin}" as text. Label it once, on the arc, with its value (label "${twin}"), and delete the separate text`);
        }
        const same = cmds.flatMap((x) => (x.kind === "text" ? [x.content.trim()] : [])).filter((t, i, a) => t && a.indexOf(t) !== i);
        for (const t of new Set(same)) out.push(`${v}: the text "${t}" is drawn more than once`);
      }
      return out;
    },
  },
  {
    id: "geometry.free-body",
    category: "geometry",
    tier: 1,
    async run(c) {
      // Several forces on a body means a free-body diagram: its own step, a picture of its own (not the scene again), and every force
      // starting at the one point that stands for the body. The same shape for every force problem, so a student learns it once.
      const forces = forceQuantities(c);
      if (forces.length < 2) return [];
      const out: string[] = [];
      const used = (v: View) => c.m.steps.some((s) => s.view === v);
      if (!used("fbd")) out.push(`${forces.length} force vectors (${forces.map((q) => q.id).join(", ")}) are drawn but no step uses the "fbd" view: give the steps that find or name a force the view "fbd" and draw a free-body diagram for it`);
      const p = defaultParams(c.m);
      const scene = JSON.stringify((await renderAt(c, p, "scene")).cmds);
      for (const v of ["fbd", "components"] as const) {
        if (!used(v)) continue;
        const { cmds } = await renderAt(c, p, v);
        if (JSON.stringify(cmds) === scene) { out.push(`${v}: the picture is identical to the scene view. A step that uses "${v}" needs its own drawing: ${v === "fbd" ? "only the body as a small shape at one point, the force arrows all starting there, and two dashed axes" : "the free-body diagram with axes along and across the surface and the component arrows"}`); continue; }
        if (c.m.freeBody === "extended") continue;
        const tails = forces.flatMap((q) => arrows(cmds).filter((a) => a.id === q.id));
        if (tails.length < 2) continue;
        const far = tails.filter((a) => Math.hypot(a.from.x - tails[0]!.from.x, a.from.y - tails[0]!.from.y) > 1.5);
        if (far.length) out.push(`${v}: the force arrows start at different points (${tails.map((a) => `${a.id} (${a.from.x.toFixed(0)}, ${a.from.y.toFixed(0)})`).join(", ")}). In a free-body view every force starts at the body's one point; if the body is a rigid extended object whose forces act at different places, the plan must say freeBody "extended"`);
      }
      return out;
    },
  },
  {
    id: "geometry.normal-perpendicular",
    category: "geometry",
    tier: 3,
    async run(c) {
      const sn = c.spec!.surfaceNormal;
      if (!sn) return [];
      const out: string[] = [];
      for (const deg of sn.anglesDeg) {
        const p = withDefaults(c.m, { [sn.angleParam]: deg });
        const s = (sn.surfaceDeg(p) * Math.PI) / 180;
        const surface = { x: Math.cos(s), y: Math.sin(s) };
        for (const v of VIEWS) {
          const a = arrows((await renderAt(c, p, v)).cmds).find((x) => x.id === sn.arrowId);
          if (!a) { out.push(`${v}: no arrow "${sn.arrowId}" at ${sn.angleParam}=${deg}°`); continue; }
          const dx = a.to.x - a.from.x, dy = a.to.y - a.from.y, len = Math.hypot(dx, dy);
          if (len < 1e-9) { out.push(`${v}: ${sn.arrowId} has zero length at ${deg}°`); continue; }
          const cosToSurface = (dx * surface.x + dy * surface.y) / len;
          if (Math.abs(cosToSurface) > 1e-6) out.push(`${v}: ${sn.arrowId} is not perpendicular to the surface at ${deg}° (cos to surface = ${cosToSurface.toFixed(4)})`);
          else if (-dx * surface.y + dy * surface.x <= 0) out.push(`${v}: ${sn.arrowId} points into the surface at ${deg}°`);
        }
      }
      return out;
    },
  },
  {
    id: "geometry.force-directions",
    category: "physics",
    tier: 3,
    async run(c) {
      // A force drawn pointing the wrong way is a physics error that survives every numeric check.
      const out: string[] = [];
      const seen = new Set<string>();
      for (const p of c.grid) for (const v of VIEWS) {
        const { d, cmds } = await renderAt(c, p, v);
        for (const dir of c.spec!.directions) {
          const a = arrows(cmds).find((x) => x.id === dir.arrowId);
          const f = c.spec!.forces.find((x) => x.arrowId === dir.arrowId);
          if (!a || (f && num(d[f.derivedKey]) < 1e-6)) continue;
          const dx = a.to.x - a.from.x, dy = a.to.y - a.from.y, len = Math.hypot(dx, dy);
          if (len < 1e-9) continue;
          const want = dir.unit(p);
          if (Math.hypot(dx / len - want.x, dy / len - want.y) > 1e-6) {
            const key = `${v}|${dir.arrowId}`;
            if (seen.has(key)) continue;
            seen.add(key);
            out.push(`${v}: ${dir.arrowId} points (${(dx / len).toFixed(3)}, ${(dy / len).toFixed(3)}), expected (${want.x.toFixed(3)}, ${want.y.toFixed(3)}) @ ${JSON.stringify(p)}`);
          }
        }
      }
      return out;
    },
  },
  {
    id: "geometry.linear-scaling",
    category: "geometry",
    tier: 1,
    async run(c) {
      // Arrow length / magnitude must be one constant across the vectors of one KIND (same unit: all forces, all
      // velocities, ...) and across views; kinds with different units have independent scales, so a velocity arrow
      // and a force arrow can share a diagram. The longest arrow of each kind must stay readable (>= 12 units
      // whenever it has any magnitude). "Zero" is relative to the largest magnitude of the same kind (<= 1e-9 of it),
      // never absolute: a 3e-17 N force between two ions is a force, not a zero.
      const out: string[] = [];
      for (const p of c.grid) {
        const frames = [];
        for (const v of VIEWS) frames.push({ v, ...(await renderAt(c, p, v)) });
        const groupMax = new Map<string, number>();
        for (const f of vectors(c)) {
          const mag = Math.abs(num(frames[0]!.d[f.derivedKey]));
          if (Number.isFinite(mag)) groupMax.set(f.unit, Math.max(groupMax.get(f.unit) ?? 0, mag));
        }
        const scale = new Map<string, number>();
        const longest = new Map<string, number>();
        for (const { v, d, cmds } of frames) {
          for (const f of vectors(c)) {
            const a = arrows(cmds).find((x) => x.id === f.id);
            const mag = Math.abs(num(d[f.derivedKey]));
            if (!a || !Number.isFinite(mag)) continue;
            const len = arrowLen(a);
            if (mag <= 1e-9 * (groupMax.get(f.unit) ?? 0)) {
              if (len > 1e-6) out.push(`${v}: ${f.id} has length ${len.toFixed(2)} but magnitude ${mag} @ ${JSON.stringify(p)}`);
              continue;
            }
            longest.set(f.unit, Math.max(longest.get(f.unit) ?? 0, len));
            const k = len / mag;
            const have = scale.get(f.unit);
            if (have === undefined) scale.set(f.unit, k);
            else if (!near(k, have, have * 1e-6)) {
              out.push(`${v}: ${f.id} length/magnitude = ${k.toFixed(5)}, expected ${have.toFixed(5)} (the scale of the other ${f.unit || "dimensionless"} vectors) @ ${JSON.stringify(p)}`);
            }
          }
        }
        for (const [unit, len] of longest) {
          if (len > 0 && len < 12 - 1e-6) out.push(`longest ${unit || "dimensionless"} arrow is only ${len.toFixed(1)} units @ ${JSON.stringify(p)}; too small to read`);
        }
      }
      return out;
    },
  },


  // ---------------- dynamics (Task 19). Tier 1 is generic: it needs no declaration, only `simulate`. ----------------
  {
    id: "dynamics.timebase",
    category: "dynamics",
    tier: 1,
    async run(c) {
      // The signals, dt and duration must agree, and playback must stay a sane size.
      const out: string[] = [];
      for (const p of c.grid) {
        const t = await trajAt(c, p);
        if (!t) return [];
        const n = signalLength(t);
        if (n > MAX_SAMPLES) out.push(`${n} samples > ${MAX_SAMPLES} @ ${JSON.stringify(p)}`);
        if (t.moves && Math.abs(n - (Math.round(t.duration / t.dt) + 1)) > 1) {
          out.push(`${n} samples but duration ${t.duration} / dt ${t.dt} implies ${Math.round(t.duration / t.dt) + 1} @ ${JSON.stringify(p)}`);
        }
        for (const e of t.events ?? []) {
          if (e.t > t.duration + t.dt) out.push(`event "${e.name}" at t=${e.t} is after the end (${t.duration}) @ ${JSON.stringify(p)}`);
        }
      }
      return out;
    },
  },
  {
    id: "dynamics.continuity",
    category: "dynamics",
    tier: 1,
    async run(c) {
      // No spikes or jumps: the second difference of every signal stays small against its range.
      // Discontinuities are legitimate only at declared events (a collision changes v instantly).
      const out: string[] = [];
      for (const p of c.grid) {
        const t = await trajAt(c, p);
        if (!t || !t.moves) continue;
        const eventIdx = (t.events ?? []).map((e) => Math.round(e.t / t.dt));
        for (const [name, s] of Object.entries(t.signals)) {
          const range = maxOf(s) - minOf(s);
          if (range < 1e-12) continue;
          for (let i = 1; i < s.length - 1; i++) {
            if (eventIdx.some((e) => Math.abs(i - e) <= 1)) continue;
            const second = Math.abs(s[i + 1]! - 2 * s[i]! + s[i - 1]!);
            if (second > 0.5 * range) { out.push(`${name} jumps at sample ${i} (t=${(i * t.dt).toPrecision(3)}): second difference ${second.toPrecision(3)} vs range ${range.toPrecision(3)} @ ${JSON.stringify(p)}`); break; }
          }
        }
      }
      return out;
    },
  },
  {
    id: "dynamics.render-state",
    category: "dynamics",
    tier: 1,
    async run(c) {
      // Play mode draws the scene at states sampled from the trajectory ({ signal: value at t }). Across those states the
      // picture must stay valid (the same ids as without state, every point inside the viewBox) and it must actually
      // move: a render that ignores `state` would make Play mode show a still picture while the numbers change.
      const out: string[] = [];
      for (const p of c.grid) {
        const t = await trajAt(c, p);
        if (!t || !t.moves) continue;
        const d = await solveAt(c, p);
        const idKey = (cmds: CoreCommand[]) => cmds.flatMap((x) => ("id" in x ? [x.id] : [])).sort().join("|");
        const reference = idKey(await c.rt.render(p, d, "scene"));
        const n = signalLength(t);
        const at = [...new Set([0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(f * (n - 1))))];
        const pictures = new Set<string>();
        let varies = false;
        let bad = false;
        for (const i of at) {
          const state = Object.fromEntries(Object.entries(t.signals).map(([k, s]) => [k, s[i]!]));
          const cmds = await c.rt.render(p, d, "scene", state);
          pictures.add(JSON.stringify(cmds));
          const where = `@ ${JSON.stringify(p)}, t=${(i * t.dt).toPrecision(3)}`;
          if (idKey(cmds) !== reference) { out.push(`element ids change with state ${where}`); bad = true; break; }
          const offs = cmds.flatMap((cmd) => commandPoints(cmd).map((pt) => ({ cmd, pt }))).filter(({ cmd, pt }) => isOutside(c, cmd, pt));
          const off = offs.sort((a, b) => overshoot(b.pt) - overshoot(a.pt))[0];
          if (off) { out.push(`${off.cmd.kind}${"id" in off.cmd ? ` ${off.cmd.id}` : ""} at (${off.pt.x.toFixed(1)}, ${off.pt.y.toFixed(1)}) leaves the ${WORLD.max}×${WORLD.max} viewBox (${outBy(off.pt)}) ${where}`); bad = true; break; }
        }
        for (const s of Object.values(t.signals)) if (at.some((i) => Math.abs(s[i]! - s[at[0]!]!) > 1e-12)) varies = true;
        // lenient: a body that barely moves at an extreme of a slider range (a shallow tilt, a lot of friction) need not visibly move; at the defaults it must
        const atDefaults = JSON.stringify(p) === JSON.stringify(defaultParams(c.m));
        if (!bad && varies && pictures.size === 1 && (!c.lenient || atDefaults)) {
          const f = (x: number) => Number(x.toPrecision(3));
          const change = Object.entries(t.signals).map(([k, sig]) => `${k}: ${f(sig[0]!)} → ${f(sig[sig.length - 1]!)}`).join(", ");
          out.push(`the picture does not change while the signals do (${change} over ${f((n - 1) * t.dt)} s, ${n} samples) @ ${JSON.stringify(p)}. Common causes, most likely first: the moving body's position is clamped (Math.min/Math.max) so it sits at the same edge for every state; the travel is scaled so small that the drawn position never changes; render reads a different name than the plan's signals (${Object.keys(t.signals).join(", ")}); or simulate reports motion for a body that cannot move at these params (then it must return moves:false with a reason)`);
        }
        if (out.length >= MAX_PROBLEMS) break;
      }
      return out;
    },
  },
  {
    id: "dynamics.deterministic",
    category: "dynamics",
    tier: 1,
    async run(c) {
      const out: string[] = [];
      for (const p of c.grid) {
        const a = await trajAt(c, p);
        if (!a) return [];
        const d = await solveAt(c, p);
        if (JSON.stringify(a) !== JSON.stringify(await c.rt.simulate!(p, d))) { out.push(`simulate gives different output on a second call @ ${JSON.stringify(p)}`); break; }
      }
      return out;
    },
  },
  {
    id: "dynamics.dt-refinement",
    category: "dynamics",
    tier: 1,
    async run(c) {
      // Re-run with half the step; the coarse run must agree with the fine one at the shared times.
      // A closed-form simulate that ignores opts.dt cannot be refined: that is noted, not passed silently.
      const out: string[] = [];
      let refinable = 0, tried = 0;
      for (const p of c.grid) {
        const coarse = await trajAt(c, p);
        if (!coarse || !coarse.moves) continue;
        tried++;
        const fine = await trajAt(c, p, { dt: coarse.dt / 2 });
        if (!fine || Math.abs(fine.dt - coarse.dt / 2) > 1e-9 * coarse.dt) continue; // ignored opts.dt
        refinable++;
        for (const [name, s] of Object.entries(coarse.signals)) {
          const f = fine.signals[name];
          if (!f) { out.push(`signal "${name}" disappears when dt is halved @ ${JSON.stringify(p)}`); break; }
          const scale = Math.max(1e-12, maxAbs(f));
          let worst = 0, at = 0;
          for (let i = 0; i < s.length && 2 * i < f.length; i++) {
            const e = Math.abs(s[i]! - f[2 * i]!) / scale;
            if (e > worst) { worst = e; at = i; }
          }
          if (worst > DT_TOL) { out.push(`${name}: halving dt changes it by ${(worst * 100).toFixed(2)}% of its range (at t=${(at * coarse.dt).toPrecision(3)}) @ ${JSON.stringify(p)}`); break; }
        }
      }
      if (tried > 0 && refinable === 0) c.notes.set("dynamics.dt-refinement", "simulate ignores opts.dt (closed form?), so convergence was not tested");
      return out;
    },
  },

  // ---------------- consistency (Task 11, generic since Task 16) ----------------
  {
    id: "consistency.quantities-declared",
    category: "inconsistency",
    tier: 1,
    async run(c) {
      // `quantities` is the map every other consistency check reads, so it must match what is drawn.
      const out: string[] = [];
      const p = defaultParams(c.m);
      const d = await solveAt(c, p);
      const declared = new Map(c.m.quantities.map((q) => [q.id, q]));
      const drawn = new Set<string>();
      for (const v of VIEWS) for (const a of arrows(await c.rt.render(p, d, v))) drawn.add(a.id);
      for (const id of drawn) if (!declared.has(id)) out.push(`arrow "${id}" is drawn but not declared in quantities`);
      for (const q of c.m.quantities) {
        if (typeof d[q.derivedKey] !== "number") out.push(`quantity "${q.id}": derived.${q.derivedKey} is not a number`);
        if (q.kind === "vector" && !drawn.has(q.id)) out.push(`quantity "${q.id}" is declared but never drawn`);
      }
      return out;
    },
  },
  {
    id: "consistency.drawn-vs-formulas",
    category: "inconsistency",
    tier: 1,
    async run(c) {
      const p = defaultParams(c.m);
      const d = await solveAt(c, p);
      const drawn = new Set<string>();
      for (const v of VIEWS) for (const a of arrows(await c.rt.render(p, d, v))) drawn.add(a.id);
      const formulas = await c.rt.formulas(p, d);
      const inFormulas = new Set(formulas.flatMap((f) => f.forces));
      const out: string[] = [];
      for (const id of drawn) if (!inFormulas.has(id)) out.push(`"${id}" is drawn but appears in no formula`);
      for (const id of inFormulas) if (!drawn.has(id)) out.push(`"${id}" is in the formulas but is never drawn`);
      const steps = new Set(c.m.steps.map((s) => s.id));
      for (const f of formulas) if (!steps.has(f.stepId)) out.push(`formula references unknown step "${f.stepId}"`);
      return out;
    },
  },
  {
    id: "consistency.label-values",
    category: "inconsistency",
    tier: 1,
    async run(c) {
      const out: string[] = [];
      for (const p of c.grid) for (const v of VIEWS) {
        const { d, cmds } = await renderAt(c, p, v);
        for (const q of vectors(c)) {
          const a = arrows(cmds).find((x) => x.id === q.id);
          if (!a) continue;
          if (!a.label) { out.push(`${v}: ${q.id} has no value label`); continue; }
          const shown = numbersIn(a.label).at(-1);
          const want = num(d[q.derivedKey]);
          if (shown === undefined || !near(shown, want, 0.051)) {
            out.push(`${v}: ${q.id} label "${a.label}" ≠ derived.${q.derivedKey} = ${want.toFixed(3)} @ ${JSON.stringify(p)}`);
          }
        }
      }
      return out;
    },
  },
  {
    id: "consistency.formula-values",
    category: "inconsistency",
    tier: 1,
    async run(c) {
      const out: string[] = [];
      for (const p of c.grid) {
        const d = await solveAt(c, p);
        for (const f of await c.rt.formulas(p, d)) {
          const nums = numbersIn(f.latex);
          for (const id of f.forces) {
            const q = c.m.quantities.find((x) => x.id === id);
            if (!q) continue; // undeclared: reported by consistency.quantities-declared
            const want = num(d[q.derivedKey]);
            if (!nums.some((n) => near(n, want, 0.0051))) {
              out.push(`step ${f.stepId}: formula for ${id} does not show derived.${q.derivedKey} = ${want.toFixed(2)} (has ${nums.join(", ") || "no numbers"}) @ ${JSON.stringify(p)}`);
            }
          }
        }
      }
      return out;
    },
  },
  {
    id: "consistency.condition-removal",
    category: "inconsistency",
    tier: 1,
    async run(c) {
      // Drive each param that can be zero to zero. Any vector whose derived value becomes 0 must
      // vanish from BOTH diagram and equations. No per-kind knowledge: solve() says what vanished.
      const out: string[] = [];
      for (const spec of c.m.params) {
        if (!(spec.min <= 0 && spec.max >= 0)) continue;
        const p = { ...defaultParams(c.m), [spec.name]: 0 };
        const d = await solveAt(c, p);
        for (const q of vectors(c)) {
          if (!near(num(d[q.derivedKey]), 0, 1e-9)) continue;
          const tag = `${spec.name}→0`;
          for (const v of VIEWS) {
            const a = arrows(await c.rt.render(p, d, v)).find((x) => x.id === q.id);
            if (!a) continue; // not drawn in this view: consistent
            if (arrowLen(a) > 1e-6) out.push(`${tag}: diagram (${v}) still draws ${q.id} with length ${arrowLen(a).toFixed(2)}`);
            const shown = numbersIn(a.label ?? "").at(-1);
            if (a.label && shown !== undefined && !near(shown, 0, 0.051)) out.push(`${tag}: diagram (${v}) label "${a.label}" is not 0`);
          }
          for (const f of await c.rt.formulas(p, d)) {
            if (!f.forces.includes(q.id)) continue;
            if (!numbersIn(f.latex).some((n) => near(n, 0, 0.0051))) out.push(`${tag}: equation for ${q.id} does not show 0 (${f.latex})`);
          }
        }
      }
      return out;
    },
  },

  // ---------------- Tier 2: declared by the module (from the problem text) ----------------
  {
    id: "checks.test-cases",
    category: "physics",
    tier: 2,
    async run(c) { return runExpectations(c, c.m.checks.testCases, "test"); },
  },
  {
    id: "checks.limiting-cases",
    category: "physics",
    tier: 2,
    async run(c) { return runExpectations(c, c.m.checks.limitingCases, "limit"); },
  },
  {
    id: "checks.initial-conditions",
    category: "dynamics",
    tier: 2,
    async run(c) {
      const out: string[] = [];
      for (const [i, ic] of c.m.checks.initialConditions.entries()) {
        let p: Params;
        try { p = withDefaults(c.m, await resolveParams(c, "init", i, ic.params)); }
        catch (e) { out.push(`${ic.name}: a param expression could not be evaluated: ${describeError(e)}`); continue; }
        const t = await trajAt(c, p);
        if (!t) return ["module declares initial conditions but has no simulate()"];
        for (const [name, spec] of Object.entries(ic.signals)) {
          let want: number;
          if (typeof spec === "number") want = spec;
          else {
            try { want = await c.rt.expectation("init", i, name, p); }
            catch (e) { out.push(`${ic.name}: the expression for ${name} ("${spec}") could not be evaluated: ${describeError(e)}`); continue; }
          }
          const got = t.signals[name]?.[0];
          if (got === undefined) { out.push(`${ic.name}: no signal "${name}" (have ${Object.keys(t.signals).join(", ")})`); continue; }
          if (!near(got, want, (ic.tol ?? 1e-6) * Math.max(1, Math.abs(want)))) out.push(`${ic.name}: ${name}(0) = ${got}, expected ${want}`);
        }
      }
      return out;
    },
  },
  {
    id: "checks.derivatives",
    category: "dynamics",
    tier: 2,
    async run(c) {
      // Declared kinematics, at every interior sample (4th-order central difference; skipping next to declared events):
      //  - signal = factor x d(of)/dt  ("v is dx/dt"), within `tol` x the signal's range; or
      //  - d(of)/dt = equals (a constant law: a = -g, a constant velocity), within `tol` x max(|equals|, the average rate of `of`).
      const out: string[] = [];
      for (const [di, dv] of c.m.checks.derivatives.entries()) {
        for (const p of c.grid) {
          const t = await trajAt(c, p);
          if (!t) return ["module declares a derivative relation but has no simulate()"];
          if (!t.moves) continue;
          const of = t.signals[dv.of], sig = dv.signal ? t.signals[dv.signal] : undefined;
          if (!of || (dv.signal && !sig)) { out.push(`${dv.name}: no signal "${!of ? dv.of : dv.signal}" (have ${Object.keys(t.signals).join(", ")})`); break; }
          let factor = 1;
          if (dv.signal) {
            if (typeof dv.factor === "number") factor = dv.factor;
            else {
              try { factor = await c.rt.expectation("derf", di, "factor", p); }
              catch (e) { out.push(`${dv.name}: the factor expression ("${dv.factor}") could not be evaluated: ${describeError(e)}`); break; }
            }
          }
          let equals = 0;
          if (!dv.signal) {
            if (typeof dv.equals === "number") equals = dv.equals;
            else {
              try { equals = await c.rt.expectation("derf", di, "equals", p); }
              catch (e) { out.push(`${dv.name}: the equals expression ("${dv.equals}") could not be evaluated: ${describeError(e)}`); break; }
            }
          }
          const duration = Math.max((of.length - 1) * t.dt, 1e-12);
          // For `equals`, what "close" means is relative to the rate itself, or to how fast `of` moves on average, with a floor from the
          // signal's size (a constant signal of magnitude M differentiates to float noise of about M x 1e-6 / duration).
          const scale = sig ? Math.max(1e-12, maxAbs(sig)) : Math.max(Math.abs(equals), (maxOf(of) - minOf(of)) / duration, maxAbs(of) * 1e-6 / duration, 1e-9);
          // A constant law is compared more loosely than a declared kinematic relation: g = 9.8 against 9.81 is already 0.1%.
          const tol = sig ? dv.tol : Math.max(dv.tol, 5e-3);
          const eventIdx = (t.events ?? []).map((e) => Math.round(e.t / t.dt));
          let worst = 0, at = 0, lastD = 0;
          for (let i = 2; i < of.length - 2; i++) {
            if (eventIdx.some((e) => Math.abs(i - e) <= 2)) continue;
            // 4th-order central difference: truncation error ~ dt^4, so a fast-decaying signal is not mistaken for a wrong velocity.
            const d = (-of[i + 2]! + 8 * of[i + 1]! - 8 * of[i - 1]! + of[i - 2]!) / (12 * t.dt);
            const e = (sig ? Math.abs(factor * d - sig[i]!) : Math.abs(d - equals)) / scale;
            if (e > worst) { worst = e; at = i; lastD = d; }
          }
          if (worst > tol) {
            const what = sig ? `${dv.signal} is not ${factor === 1 ? "" : `${factor.toPrecision(4)} x `}d(${dv.of})/dt` : `d(${dv.of})/dt is ${lastD.toPrecision(4)}, not ${equals.toPrecision(4)}`;
            out.push(`${dv.name}: ${what}: off by ${(worst * 100).toFixed(2)}% at t=${(at * t.dt).toPrecision(3)} @ ${JSON.stringify(p)}`);
            break;
          }
        }
      }
      return out;
    },
  },
  {
    id: "checks.proportionalities",
    category: "physics",
    tier: 2,
    async run(c) {
      // `key` must scale as param^exponent when only that param is scaled. The validator does the scaling, so the author cannot
      // apply it twice. Scaled up by `factor` when that stays inside the param's range, otherwise down.
      const out: string[] = [];
      for (const [i, pr] of c.m.checks.proportionalities.entries()) {
        const spec = c.m.params.find((x) => x.name === pr.param);
        if (!spec) { out.push(`${pr.name}: there is no param "${pr.param}"`); continue; }
        let base: Params;
        try { base = withDefaults(c.m, await resolveParams(c, "prop", i, pr.params)); }
        catch (e) { out.push(`${pr.name}: a param expression could not be evaluated: ${describeError(e)}`); continue; }
        const x0 = base[pr.param]!;
        if (x0 === 0) { out.push(`${pr.name}: ${pr.param} is 0 in the base configuration, so it cannot be scaled`); continue; }
        const up = x0 * pr.factor <= spec.max && x0 * pr.factor >= spec.min;
        const down = x0 / pr.factor <= spec.max && x0 / pr.factor >= spec.min;
        if (!up && !down) { out.push(`${pr.name}: scaling ${pr.param} = ${x0} by ${pr.factor} leaves its range [${spec.min}, ${spec.max}] either way; give a base configuration inside the range`); continue; }
        const x1 = up ? x0 * pr.factor : x0 / pr.factor;
        const y0 = (await solveAt(c, base))[pr.key], y1 = (await solveAt(c, { ...base, [pr.param]: x1 }))[pr.key];
        if (typeof y0 !== "number" || typeof y1 !== "number" || !Number.isFinite(y0) || !Number.isFinite(y1)) { out.push(`${pr.name}: derived.${pr.key} is not a finite number (${String(y0)}, ${String(y1)})`); continue; }
        if (pr.exponent === 0) {
          // independence: the key must not move when the param does
          if (!near(y1, y0, pr.tol * Math.max(1, Math.abs(y0)))) out.push(`${pr.name}: ${pr.key} should not depend on ${pr.param}, but scaling ${pr.param} ${x0} → ${x1} changed it ${y0} → ${y1}`);
          continue;
        }
        if (y0 === 0) { out.push(`${pr.name}: derived.${pr.key} is 0 in the base configuration, so a ratio cannot be taken`); continue; }
        const ratio = y1 / y0;
        const want = Math.pow(x1 / x0, pr.exponent);
        if (!near(ratio, want, pr.tol * Math.abs(want))) out.push(`${pr.name}: ${pr.key} is not proportional to ${pr.param}^${pr.exponent}: scaling ${pr.param} ${x0} → ${x1} changed ${pr.key} ${y0} → ${y1} (ratio ${ratio.toPrecision(6)}, expected ${want.toPrecision(6)})`);
      }
      return out;
    },
  },
  {
    id: "checks.directions",
    category: "physics",
    tier: 2,
    async run(c) {
      // Directions written as relations, so they hold however the module orients its drawing: "the weight points down", "friction is
      // opposite to the motion", "the block moves toward down". An arrow that is not drawn, or has no length, cannot be wrong: skipped.
      const out: string[] = [];
      for (const [i, d0] of c.m.checks.directions.entries()) {
        const dr = { ...d0, name: d0.name || `${d0.a} ${d0.relation} ${d0.b}` };
        let full: Params;
        try { full = withDefaults(c.m, await resolveParams(c, "dir", i, dr.params)); }
        catch (e) { out.push(`${dr.name}: a param expression could not be evaluated: ${describeError(e)}`); continue; }
        const d = await solveAt(c, full);
        let motion: Vec2 | string | undefined;
        const motionOf = async (): Promise<Vec2 | string> => {
          if (motion !== undefined) return motion;
          const t = await trajAt(c, full);
          if (!t) return (motion = "the module has no simulate, so nothing moves");
          if (!t.moves) return (motion = "the body does not move at these params");
          const n = signalLength(t);
          const stateAt = (k: number) => Object.fromEntries(Object.entries(t.signals).map(([key, sig]) => [key, sig[k]!]));
          const first = await c.rt.render(full, d, "scene", stateAt(0)), last = await c.rt.render(full, d, "scene", stateAt(n - 1));
          let best: Vec2 | undefined, bestLen = 1e-6;
          for (const a of first) {
            if (!("id" in a) || a.kind === "arrow") continue;
            const b = last.find((x) => "id" in x && x.id === a.id);
            const ca = bodyCentre(a), cb = b && bodyCentre(b);
            if (!ca || !cb) continue;
            const step = { x: cb.x - ca.x, y: cb.y - ca.y };
            if (vlen(step) > bestLen) { best = step; bestLen = vlen(step); }
          }
          return (motion = best ?? "nothing drawn moves between the first and the last state");
        };
        // The view the arrows are read in: the one the declaration names, else the first view that draws every arrow it mentions.
        const arrowNames = [dr.a, dr.b].filter((n) => n !== "down" && n !== "motion");
        let view: View = dr.view ?? "scene";
        let missingArrow: string | undefined;
        if (arrowNames.length) {
          const candidates = dr.view ? [dr.view] : VIEWS;
          const found: View[] = [];
          const drawnAnywhere = new Set<string>();
          for (const v of candidates) {
            const drawn = new Set(arrows((await renderAt(c, full, v)).cmds).map((x) => x.id));
            drawn.forEach((id) => drawnAnywhere.add(id));
            if (arrowNames.every((n) => drawn.has(n))) found.push(v);
          }
          if (found.length) view = found[0]!;
          else {
            const absent = arrowNames.find((n) => !drawnAnywhere.has(n));
            missingArrow = absent ? `there is no arrow "${absent}" in ${dr.view ? `the ${dr.view} view` : "any view"}` : `the arrows ${arrowNames.join(" and ")} are never drawn in the same view`;
          }
        }
        if (missingArrow) { out.push(`${dr.name}: ${missingArrow}`); continue; }
        const side = async (name: string): Promise<Vec2 | string> => {
          if (name === "down") return { x: 0, y: -1 };
          if (name === "motion") return motionOf();
          const a = arrows((await renderAt(c, full, view)).cmds).find((x) => x.id === name)!;
          const v = { x: a.to.x - a.from.x, y: a.to.y - a.from.y };
          return vlen(v) < 1e-9 ? "length 0" : v;
        };
        const [va, vb] = [await side(dr.a), await side(dr.b)];
        // A zero-length arrow or a body that does not move at these params cannot be wrong.
        if (typeof va === "string" || typeof vb === "string") continue;
        const angle = angleBetween(va, vb);
        if (!relationHolds(dr.relation, angle, dr.tolDeg)) out.push(`${dr.name}: "${dr.a}" should be ${dr.relation} to "${dr.b}" but the angle between them is ${angle.toFixed(0)}° (${dr.a} points ${((Math.atan2(va.y, va.x) * 180) / Math.PI).toFixed(0)}°, ${dr.b} ${((Math.atan2(vb.y, vb.x) * 180) / Math.PI).toFixed(0)}°, measured from +x with y up) @ ${JSON.stringify(full)}`);
      }
      return out;
    },
  },
  {
    id: "checks.analytic",
    category: "dynamics",
    tier: 2,
    async run(c) {
      // Compare the simulated signal with the declared closed form at EVERY sample.
      const out: string[] = [];
      for (const [i, an] of c.m.checks.analytic.entries()) {
        for (const p of c.grid) {
          const t = await trajAt(c, p);
          if (!t) return ["module declares an analytic solution but has no simulate()"];
          const sim = t.signals[an.signal];
          if (!sim) { out.push(`${an.name}: no signal "${an.signal}" (have ${Object.keys(t.signals).join(", ")})`); break; }
          const ref = await c.rt.analytic(i, p, await solveAt(c, p), sim.map((_, k) => k * t.dt));
          if (!ref) continue; // does not apply at these params
          if (ref.length !== sim.length) { out.push(`${an.name}: closed form returned ${ref.length} values for ${sim.length} samples`); break; }
          const scale = Math.max(1e-12, maxAbs(ref));
          let worst = 0, at = 0;
          sim.forEach((s, k) => { const e = Math.abs(s - ref[k]!) / scale; if (e > worst) { worst = e; at = k; } });
          if (worst > an.tol) { out.push(`${an.name}: ${an.signal} deviates by ${worst.toExponential(2)} of its range (> ${an.tol}) at t=${(at * t.dt).toPrecision(3)} @ ${JSON.stringify(p)}`); break; }
        }
      }
      return out;
    },
  },
  {
    id: "checks.invariants",
    category: (c) => (c.rt.simulate ? "dynamics" : "physics"),
    tier: 2,
    async run(c) {
      const out: string[] = [];
      for (const [i, inv] of c.m.checks.invariants.entries()) {
        for (const p of c.grid) {
          const d = await solveAt(c, p);
          const traj = c.rt.simulate ? await c.rt.simulate(p, d) : undefined;
          const r = await c.rt.invariant(i, p, d, traj);
          if (Math.abs(r) > inv.tol) { out.push(`${inv.name}: residual ${r.toExponential(2)} > ${inv.tol} @ ${JSON.stringify(p)}`); break; }
        }
      }
      return out;
    },
  },
];

// ---------------------------------------------------------------------------
// smoke: does the module execute and satisfy its own schema at all?
// ---------------------------------------------------------------------------

async function smoke(m: ProblemModule, rt: AsyncRuntime, library: PrimitiveLibrary): Promise<string[]> {
  const out: string[] = [];
  const parsed = ProblemModuleSchema.safeParse(m);
  if (!parsed.success) return parsed.error.issues.slice(0, MAX_PROBLEMS).map((i) => `module schema: ${i.path.join(".")}: ${i.message}`);
  out.push(...checkModuleIntegrity(m));
  for (const name of m.primitives) if (!library[name]) out.push(`module lists primitive "${name}" that is not in the library`);
  const p = defaultParams(m);
  const d = await rt.solve(p);
  for (const v of VIEWS) await rt.render(p, d, v);
  await rt.formulas(p, d);
  if (rt.simulate) await rt.simulate(p, d);
  return out;
}

const describeError = (e: unknown): string => {
  if (e instanceof SandboxTimeout) return `timeout: ${e.message}`;
  if (e instanceof MalformedOutputError) return e.message;
  if (e instanceof GeneratedCodeError) return `generated code threw: ${e.message}`;
  return `unexpected error: ${(e as Error)?.message ?? String(e)}`;
};

// ---------------------------------------------------------------------------

export async function validateModule(
  m: ProblemModule,
  rt: AsyncRuntime,
  opts: { tiers?: readonly Tier[]; library?: PrimitiveLibrary; lenient?: boolean } = {},
): Promise<ValidationReport> {
  const tiers = opts.tiers ?? MAIN_TIERS;
  const spec = tiers.includes(3) ? specFor(m.kind) : undefined;
  const results: CheckResult[] = [];
  const smokeResult = (problems: string[]): CheckResult => ({ id: "malformed.smoke", category: "malformed", tier: 1, ok: problems.length === 0, problems: cap(problems) });

  // 1. Does it run and parse? If not, nothing else is meaningful.
  try {
    results.push(smokeResult(await smoke(m, rt, opts.library ?? primitiveLibrary)));
  } catch (e) {
    results.push(smokeResult([describeError(e)]));
  }

  if (results[0]!.ok) {
    const ctx: Ctx = { m, rt, spec, grid: paramGrid(m), notes: new Map(), lenient: opts.lenient === true };
    for (const check of CHECKS) {
      if (!tiers.includes(check.tier)) continue;
      if (check.tier === 3 && !spec) continue;
      try {
        const problems = await check.run(ctx);
        results.push({ id: check.id, category: typeof check.category === "function" ? check.category(ctx) : check.category, tier: check.tier, ok: problems.length === 0, problems: cap(problems), note: ctx.notes.get(check.id) });
      } catch (e) {
        // A throw mid-check (timeout, schema break at a param value, …) is malformed output.
        results.push({ id: check.id, category: "malformed", tier: check.tier, ok: false, problems: [describeError(e)] });
      }
    }
  }

  const failures = results.filter((r) => !r.ok);
  const taxonomy: Record<Category, number> = { malformed: 0, physics: 0, geometry: 0, inconsistency: 0, dynamics: 0 };
  for (const f of failures) taxonomy[f.category]++;
  const checksDeclared = m.checks.testCases.length + m.checks.limitingCases.length + m.checks.invariants.length + m.checks.proportionalities.length + m.checks.directions.length > 0;
  return {
    ok: failures.length === 0, kind: m.kind, tiers, unverifiedKind: tiers.includes(3) && !spec,
    checksDeclared, results, failures, taxonomy,
  };
}

/** One-line-per-failure summary, used for logs and (Phase 4) for feeding errors back to the model. */
export function formatFailures(r: ValidationReport): string {
  return r.failures.map((f) => `[${f.category}] ${f.id} (tier ${f.tier})\n  - ${f.problems.join("\n  - ")}`).join("\n");
}
