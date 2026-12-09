import { z } from "zod";
import type { PrimitiveLibrary } from "./primitives";
import {
  CoreCommandsSchema, DrawCommandsSchema, type DrawCommand, StepFormulasSchema, TrajectorySchema,
  type Derived, type CoreCommand, type FormulasFn, type Params, type ProblemModule,
  type RenderFn, type SimulateFn, type SimulateOpts, type SolveFn, type State, type StepFormula, type Trajectory, type View,
} from "./types";

export type Runtime = {
  solve(p: Params): Derived;
  render(p: Params, d: Derived, view: View, state?: State): CoreCommand[];
  formulas(p: Params, d: Derived): StepFormula[];
  simulate?(p: Params, d: Derived, opts?: SimulateOpts): Trajectory;
  /** Module-declared invariant i: residual that must be ≈ 0 (Tier 2). */
  invariant?(i: number, p: Params, d: Derived, traj?: Trajectory): number;
  analytic?(i: number, p: Params, d: Derived, times: number[]): number[] | null;
  /** Value of an expression-valued expectation (group "test" | "limit", case i, derived key). */
  expectation?(group: ExpectGroup, i: number, key: string, p: Params): number;
};

export type ExpectGroup = "test" | "limit" | "init" | "testp" | "limitp" | "initp" | "derf" | "propp" | "dirp";
export const expectName = (group: ExpectGroup, i: number, key: string) => `expect:${group}:${i}:${key}`;

export type AsyncRuntime = {
  solve(p: Params): Promise<Derived>;
  render(p: Params, d: Derived, view: View, state?: State): Promise<CoreCommand[]>;
  formulas(p: Params, d: Derived): Promise<StepFormula[]>;
  simulate?(p: Params, d: Derived, opts?: SimulateOpts): Promise<Trajectory>;
  /** Evaluate module-declared invariant i (Tier 2). Result is schema-checked to be a finite number. */
  invariant(i: number, p: Params, d: Derived, traj?: Trajectory): Promise<number>;
  /** Module-declared closed form for one signal at the given sample times; null = not applicable here. */
  analytic(i: number, p: Params, d: Derived, times: number[]): Promise<number[] | null>;
  /** Evaluate an expression-valued expectation of a testCase/limitingCase (a boolean counts as 0 or 1). */
  expectation(group: ExpectGroup, i: number, key: string, p: Params): Promise<number>;
  dispose(): void;
};

// ---------------------------------------------------------------------------
// Errors. The validator maps these onto the failure taxonomy.
// ---------------------------------------------------------------------------

/** Generated code threw. */
export class GeneratedCodeError extends Error {
  override name = "GeneratedCodeError";
}
/** A call exceeded its time budget (e.g. an infinite loop). The sandbox was killed and restarted. */
export class SandboxTimeout extends Error {
  override name = "SandboxTimeout";
}
/** Code ran but returned something that fails its schema. */
export class MalformedOutputError extends Error {
  override name = "MalformedOutputError";
}

const DerivedSchema = z.record(z.string(), z.unknown());

function check<T>(schema: z.ZodType<T>, what: string, value: unknown): T {
  const r = schema.safeParse(value);
  if (r.success) return r.data;
  const first = r.error.issues[0];
  throw new MalformedOutputError(
    `${what} returned malformed output: ${first ? `${first.path.join(".") || "(root)"}: ${first.message}` : "invalid"}`,
  );
}

export type RawCall = (fn: string, args: unknown[]) => Promise<unknown>;

async function expandUses(call: RawCall, library: PrimitiveLibrary, commands: DrawCommand[]): Promise<CoreCommand[]> {
  const out: CoreCommand[] = [];
  for (const c of commands) {
    if (c.kind !== "use") { out.push(c); continue; }
    if (!library[c.primitive]) throw new MalformedOutputError(`render() uses unknown primitive "${c.primitive}"`);
    const expanded = check(CoreCommandsSchema, `primitive "${c.primitive}" expansion`, await call(`expand:${c.primitive}`, [c.args]));
    for (const e of expanded) out.push("id" in e ? { ...e, id: `${c.id}/${e.id}` } : e);
  }
  return out;
}

export const MAX_RENDER_COMMANDS = 2000;
export const MAX_RENDER_POINTS = 10_000;

function checkRenderSize(cmds: { kind: string; points?: unknown[] }[], what: string): void {
  let points = 0;
  for (const c of cmds) points += Array.isArray(c.points) ? c.points.length : c.kind === "arrow" || c.kind === "line" ? 2 : 1;
  if (cmds.length > MAX_RENDER_COMMANDS || points > MAX_RENDER_POINTS) {
    throw new MalformedOutputError(`${what} returned ${cmds.length} drawing commands with ${points} points (limits: ${MAX_RENDER_COMMANDS} commands, ${MAX_RENDER_POINTS} points). Sample a plotted curve at a FIXED count of a few hundred points that does not grow with the params, and draw repeated elements (fringes, field lines) from a fixed number of them.`);
  }
}

/** Wrap a raw sandbox call in schema validation. Shared by every sandbox backend. */
export function makeAsyncRuntime(call: RawCall, hasSimulate: boolean, dispose: () => void, library: PrimitiveLibrary = {}): AsyncRuntime {
  const InvariantSchema = z.number().finite();
  const AnalyticSchema = z.array(z.number().finite()).nullable();
  return {
    solve: async (p) => check(DerivedSchema, "solve()", await call("solve", [p])),
    render: async (p, d, view, state) => {
      const raw = check(DrawCommandsSchema, "render()", await call("render", state ? [p, d, view, state] : [p, d, view]));
      checkRenderSize(raw as never, "render()");
      const expanded = await expandUses(call, library, raw);
      checkRenderSize(expanded as never, "render() after expanding its primitives");
      return expanded;
    },
    formulas: async (p, d) => check(StepFormulasSchema, "formulas()", await call("formulas", [p, d])),
    simulate: hasSimulate
      ? async (p, d, opts) => check(TrajectorySchema, "simulate()", await call("simulate", opts ? [p, d, opts] : [p, d]))
      : undefined,
    invariant: async (i, p, d, traj) =>
      check(InvariantSchema, `invariant ${i}`, await call(`invariant${i}`, traj ? [p, d, traj] : [p, d])),
    analytic: async (i, p, d, times) => check(AnalyticSchema, `analytic ${i}`, await call(`analytic${i}`, [p, d, times])),
    expectation: async (group, i, key, p) => {
      const raw = await call(expectName(group, i, key), [p]);
      if (raw === null || raw === undefined) throw new MalformedOutputError(`expectation ${group}[${i}].${key} is not a finite number (Infinity, NaN or no value)`);
      const v = check(z.union([z.number().finite(), z.boolean()]), `expectation ${group}[${i}].${key}`, raw);
      return Number(v);
    },
    dispose,
  };
}

export function sourcesOf(m: ProblemModule, library: PrimitiveLibrary = {}): Record<string, string> {
  const s: Record<string, string> = { solve: m.solveSrc, render: m.renderSrc, formulas: m.formulasSrc };
  if (m.simulateSrc) s.simulate = m.simulateSrc;
  m.checks.invariants.forEach((inv, i) => { s[`invariant${i}`] = inv.src; });
  m.checks.analytic.forEach((a, i) => { s[`analytic${i}`] = a.src; });
  const exprs = (group: ExpectGroup, cases: { expect: Record<string, number | string> }[]) =>
    cases.forEach((c, i) => { for (const [k, v] of Object.entries(c.expect)) if (typeof v === "string") s[expectName(group, i, k)] = `(p) => (${v})`; });
  exprs("test", m.checks.testCases);
  exprs("limit", m.checks.limitingCases);
  const pexprs = (group: ExpectGroup, cases: { params: Record<string, number | string> }[]) =>
    cases.forEach((c, i) => { for (const [k, v] of Object.entries(c.params)) if (typeof v === "string") s[expectName(group, i, k)] = `(p) => (${v})`; });
  pexprs("testp", m.checks.testCases);
  pexprs("limitp", m.checks.limitingCases);
  pexprs("initp", m.checks.initialConditions);
  pexprs("propp", m.checks.proportionalities);
  pexprs("dirp", m.checks.directions);
  m.checks.derivatives.forEach((d, i) => {
    if (typeof d.factor === "string") s[expectName("derf", i, "factor")] = `(p) => (${d.factor})`;
    if (typeof d.equals === "string") s[expectName("derf", i, "equals")] = `(p) => (${d.equals})`;
  });
  m.checks.initialConditions.forEach((ic, i) => { for (const [k, v] of Object.entries(ic.signals)) if (typeof v === "string") s[expectName("init", i, k)] = `(p) => (${v})`; });
  for (const name of m.primitives) {
    const def = library[name];
    if (def) { s[`expand:${name}`] = def.expandSrc; s[`anchors:${name}`] = def.anchorsSrc; }
  }
  return s;
}

// ---------------------------------------------------------------------------
// In-process runtime (trusted fixture + tests only)
// ---------------------------------------------------------------------------

const compile = <T>(src: string): T => new Function(`"use strict"; return (${src});`)() as T;

export function loadRuntime(m: ProblemModule): Runtime {
  const solve = compile<SolveFn>(m.solveSrc);
  const render = compile<RenderFn>(m.renderSrc);
  const formulas = compile<FormulasFn>(m.formulasSrc);
  const simulate = m.simulateSrc ? compile<SimulateFn>(m.simulateSrc) : undefined;
  const analytics = m.checks.analytic.map((a) => compile<(p: Params, d: Derived, times: number[]) => number[] | null>(a.src));
  const invariants = m.checks.invariants.map((inv) => compile<(p: Params, d: Derived, t?: Trajectory) => number>(inv.src));
  const sources = sourcesOf(m);

  return {
    solve,
    render: (p, d, view, state) => CoreCommandsSchema.parse(render(p, d, view, state)),
    formulas: (p, d) => StepFormulasSchema.parse(formulas(p, d)),
    simulate: simulate && ((p, d, opts) => TrajectorySchema.parse(simulate(p, d, opts))),
    invariant: (i, p, d, t) => invariants[i]!(p, d, t),
    analytic: (i, p, d, times) => analytics[i]!(p, d, times),
    expectation: (group, i, key, p) => Number(compile<(p: Params) => number | boolean>(sources[expectName(group, i, key)]!)(p)),
  };
}

/** Adapt the in-process runtime to the async interface (trusted modules only). */
export function asAsync(rt: Runtime): AsyncRuntime {
  return {
    solve: async (p) => rt.solve(p),
    render: async (p, d, v, st) => rt.render(p, d, v, st),
    formulas: async (p, d) => rt.formulas(p, d),
    simulate: rt.simulate && (async (p, d, o) => rt.simulate!(p, d, o)),
    invariant: async (i, p, d, t) => rt.invariant!(i, p, d, t),
    analytic: async (i, p, d, times) => rt.analytic!(i, p, d, times),
    expectation: async (g, i, k, p) => rt.expectation!(g, i, k, p),
    dispose: () => {},
  };
}
