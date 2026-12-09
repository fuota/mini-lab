import {
  assembleModule, checksStage, GenerationError, moduleStage, planStage,
  type CallRecord, type Llm, type ModuleStage, type Stage,
} from "./generate";
import type { EarlierVersion } from "./mutate";
import type { Plan } from "./plan";
import { makeLibrary, primitiveLibrary, type PrimitiveLibrary } from "./primitives";
import { formatPrimitiveFailures, validatePrimitive } from "./primitives/validate";
import type { Feedback, KnownKind } from "./prompts";
import type { AsyncRuntime } from "./runtime";
import { createNodeSandbox } from "./sandbox/node";
import { defaultParams, type ModuleChecks, type PrimitiveDef, type ProblemModule } from "./types";
import { formatFailures, validateModule, type Category, type ValidationReport } from "./validate";


export type AttemptOutcome =
  | { kind: "stage-failed"; stage: Stage; errorKind: GenerationError["kind"]; issues: string[]; category: Category }
  | { kind: "primitive-failed"; names: string[]; text: string; category: "primitive" }
  | { kind: "conformance-failed"; issues: string[]; category: Category }
  | { kind: "validation-failed"; failedIds: string[]; text: string; taxonomy: Record<Category, number>; category: Category }
  | { kind: "cache-hit"; key: string }
  /** A cached module matched the plan's kind and param shape but failed validation with this problem's values. */
  | { kind: "cache-rejected"; key: string; failedIds: string[] }
  | { kind: "passed"; disputed: string[] };

/** One loop iteration, kept whole for the attempt log (Task 23 persists these). */
export type Attempt = { n: number; stagesRun: Stage[]; outcomes: AttemptOutcome[]; calls: CallRecord[] };

export type PipelineResult = {
  ok: boolean;
  problem: string;
  plan?: Plan;
  module?: ProblemModule;
  /** Tier-P-accepted new primitives of the final module. */
  primitiveDefs: PrimitiveDef[];
  reused: string[];
  report?: ValidationReport;
  /** Tier 2 checks dropped as disputed (check ids such as "checks.limiting-cases"). */
  disputed: string[];
  attempts: Attempt[];
  attemptsToValid: number | null;
  /** Set when a cached module was reused (key = kind + param shape); no module or checks call was made. */
  cacheHit?: string;
};

/** Lookup into the module cache (Task 24): given the new problem's plan, a candidate module with that problem's param defaults, or nothing. */
export type ModuleCache = {
  /** Families already cached, shown to the plan stage so it reuses their names. */
  kinds(): KnownKind[];
  lookup(plan: Plan): { key: string; module: ProblemModule; primitiveDefs: PrimitiveDef[] } | undefined;
};

export type PipelineOptions = {
  llm: Llm;
  library?: PrimitiveLibrary;
  maxAttempts?: number;
  /** Reuse a validated module for the same problem kind and param shape instead of generating one. */
  cache?: ModuleCache;
  /** A chat edit rebuilds a problem the student is partway through: the plan keeps the step ids and param names that still apply (Task 29). */
  earlier?: EarlierVersion;
  lenient?: boolean;
  /** Human-readable progress ("attempt 2 of 4: writing the module and the checks"), for a UI. Never throws into the loop. */
  onProgress?: (message: string) => void;
  /** Test hook: build the runtime used for validation. Default: the Node vm sandbox. */
  makeRuntime?: (m: ProblemModule, library: PrimitiveLibrary) => AsyncRuntime;
};

/** Which `checks` array a check id reads, so a disputed check can be dropped. Test cases are never disputable. */
const DISPUTABLE: Record<string, keyof ModuleChecks> = {
  "checks.limiting-cases": "limitingCases",
  "checks.initial-conditions": "initialConditions",
  "checks.derivatives": "derivatives",
  "checks.analytic": "analytic",
  "checks.invariants": "invariants",
  "checks.proportionalities": "proportionalities",
  "checks.directions": "directions",
  "physics.limiting-cases": "limitingCases",
};

/** One actionable sentence per failure the model tends to misread (the validator text says what is wrong, not what to do). */
const HINTS: Record<string, string> = {
  "consistency.quantities-declared": "You cannot add quantities in this stage (the plan is fixed). Delete that arrow from renderSrc, or draw it as a line/text; draw arrows only for the plan's vector quantities.",
  "consistency.drawn-vs-formulas": "Either list the quantity id in the \"forces\" of the one formulas step that computes it (only plan vector quantities), or do not draw it as an arrow.",
  "consistency.label-values": "Each arrow label's last number must equal the derived value of its quantity (derivedKey), at every param value, not a value taken from state.",
  "geometry.linear-scaling": "For each unit group: mx = Math.max(the DERIVED magnitude of every arrow you actually draw with that unit, at the current params); k = mx > 0 ? 24 / mx : 0; arrow length = its derived magnitude * k. mx must contain only drawn arrows (not a final value, an asymptote, a peak over time, or another speed that has no arrow), and the length must never be capped or clamped, so the longest drawn arrow is 24 units (at least 12). A unit with one arrow is therefore 24 long whenever its magnitude is nonzero.",
  "dynamics.continuity": "A jump between the first samples of a closed-form or integrated signal usually means dt is too coarse for the fastest rate in the param ranges (heavy damping, a stiff spring, a large omega), not wrong physics. Choose dt <= 0.05 / (largest rate over the ranges, e.g. |r2| of an overdamped system), derive the duration from the slowest rate, and keep duration / dt <= 20000. A failing \"derivatives\" check next to it usually has the same cause.",
  "dynamics.render-state": "In Play mode render gets state = { <plan signal>: its value at time t }. Draw every moving part from state (the body at state.x or state.s, an angle from state.theta), and when state is undefined draw the starting position, so Explain mode still works. Keep the same element ids at every state and every coordinate inside [0,100] for the whole motion. Do NOT clamp a MOVING body's centre with Math.min/Math.max: at an extreme of a param range (a shallow tilt) the clamp holds it at one edge for every state and the picture never changes. Map the whole travel linearly onto the visible part of the scenery, and scale the scenery so that part lies inside [30,70]. A body at rest at these params (friction holds it, equilibrium) is simulate's job: return moves:false with a reason, never a tiny motion that physics forbids.",
  "presentation.readout-block": "Delete the stacked 'name = value' text lines from renderSrc. Numbers that are not attached to a drawn thing (mass, coefficient, angle, acceleration) are shown ONLY in the formulas. Keep labels on arrows, the angle's own label on its arc, axis names and part names.",
  "formulas.readable": "In formulasSrc write each latex line as an equation: words inside \\text{...}, \\theta and \\mu as commands, \\sin and \\cos, braced subscripts F_{\\text{net}}, and at most a few words per line (no sentences). The explanation belongs in the step goal.",
  "presentation.duplicate-label": "Label each thing once: the angle's arc carries its value as its own label (\"θ = 30°\"), and the separate text that repeats it is deleted.",
  "geometry.free-body": "Branch on the view argument. 'scene' draws the physical picture. 'fbd' draws NO scenery: only a small body shape or dot at (50,50), every force arrow starting at exactly (50,50), two dashed axes through it with names. 'components' is the same with the axes rotated along and across the surface plus the component arrows from the same point. The plan must also give the force-naming steps the view 'fbd'.",
  "checks.directions": "A direction check compares the drawn arrows or the drawn body's motion with a physical rule that the checks author wrote without seeing your code. Fix the DRAWING, not the rule: gravity is -y, friction acts against the motion, a velocity arrow points the way the body moves, and a body that slides down a surface must move down it in render(..., state) (use the sign of the unit vector along the surface on purpose).",
  "geometry.bounds": "Read LARGEST OVERSHOOT: it names the arrow or shape, the view, the param values and by how much (\"8.5 below the bottom edge\"). Raise, lower or shift the body by MORE than that, and size the scenery from the param's max (not its default). As the last step clamp the body's centre into [30,70] in both x and y, and draw the arrows from the clamped centre. Check the min and the max of every param, the validator tests them all.",
};

export const feedbackFor = (r: ValidationReport): string =>
  formatFailures(r) + (() => {
    const hints = [...new Set(r.failures.map((f) => HINTS[f.id]).filter(Boolean))];
    return hints.length ? `\n\nHOW TO FIX:\n${hints.map((h) => `- ${h}`).join("\n")}` : "";
  })();

const stageCategory = (_kind: GenerationError["kind"]): Category => "malformed";

/** Runtime conformance: solve returns the plan's derived keys and simulate its signals, at the default params. */
async function runtimeConformance(m: ProblemModule, plan: Plan, rt: AsyncRuntime): Promise<string[]> {
  const out: string[] = [];
  let derived: Record<string, unknown>;
  try { derived = await rt.solve(defaultParams(m)); } catch { return out; } // the smoke check reports a throwing solve
  for (const d of plan.derived) if (!(d.key in derived)) out.push(`solve() does not return the plan's derived key "${d.key}"`);
  if (plan.dynamic && rt.simulate) {
    try {
      const t = await rt.simulate(defaultParams(m), derived as never);
      if (t.moves) for (const s of plan.signals) if (!(s.name in t.signals)) out.push(`simulate() does not return the plan's signal "${s.name}"`);
    } catch { /* reported by the smoke check */ }
  }
  return out;
}

const defaultRuntime = (m: ProblemModule, library: PrimitiveLibrary) => createNodeSandbox(m, { library, timeoutMs: 8000 });

export async function generateValidated(problem: string, opts: PipelineOptions): Promise<PipelineResult> {
  const baseLibrary = opts.library ?? primitiveLibrary;
  const maxAttempts = opts.maxAttempts ?? 4;
  const makeRuntime = opts.makeRuntime ?? defaultRuntime;
  const attempts: Attempt[] = [];

  let plan: Plan | undefined;
  let mod: { mod: ModuleStage; primitiveDefs: PrimitiveDef[]; notes: string[] } | undefined;
  let checks: ModuleChecks | undefined;
  let cacheTried = false;
  let planFb: Feedback | undefined, modFb: Feedback | undefined, chkFb: Feedback | undefined;
  const everFailed = new Set<string>(); // check ids that failed in an EARLIER attempt (Tier 1 trouble in between does not reset it)

  const fb = (e: GenerationError): Feedback => ({ previous: e.raw, issues: e.issues.map((i) => `- ${i}`).join("\n") });
  const result = (extra: Partial<PipelineResult>): PipelineResult => ({
    ok: false, problem, plan, primitiveDefs: [], reused: [], disputed: [], attempts, attemptsToValid: null, ...extra,
  });

  for (let n = 1; n <= maxAttempts; n++) {
    const calls: CallRecord[] = [];
    const stagesRun: Stage[] = [];
    const say = (m: string) => { try { opts.onProgress?.(`attempt ${n} of ${maxAttempts}: ${m}`); } catch { /* a broken listener must not break generation */ } };
    const outcomes: AttemptOutcome[] = [];
    const record = () => attempts.push({ n, stagesRun, outcomes, calls });
    const stageFailed = (e: GenerationError) => outcomes.push({ kind: "stage-failed", stage: e.stage, errorKind: e.kind, issues: e.issues, category: stageCategory(e.kind) });

    // ---- plan ----
    if (!plan) {
      stagesRun.push("plan");
      say("planning the problem");
      try { plan = await planStage(problem, { llm: opts.llm, library: baseLibrary, calls, feedback: planFb, kinds: opts.cache?.kinds(), earlier: opts.earlier }); planFb = undefined; }
      catch (e) { if (!(e instanceof GenerationError)) throw e; planFb = fb(e); stageFailed(e); record(); continue; }
    }
    const thePlan = plan;

    // ---- module cache: same kind + param shape -> reuse, but only after it validates with this problem's values ----
    if (opts.cache && !cacheTried) {
      cacheTried = true;
      const hit = opts.cache.lookup(thePlan);
      if (hit) {
        say("found a cached module for this kind of problem, checking it");
        const lib = makeLibrary([...Object.values(baseLibrary), ...hit.primitiveDefs]);
        const rep = await validateModule(hit.module, makeRuntime(hit.module, lib), { library: lib, lenient: opts.lenient });
        if (rep.ok) {
          outcomes.push({ kind: "cache-hit", key: hit.key });
          record();
          return result({ ok: true, plan: thePlan, module: hit.module, primitiveDefs: hit.primitiveDefs, reused: Object.keys(baseLibrary).filter((k) => hit.module.primitives.includes(k)), report: rep, attemptsToValid: n, cacheHit: hit.key });
        }
        outcomes.push({ kind: "cache-rejected", key: hit.key, failedIds: rep.failures.map((f) => f.id) });
      }
    }

    // ---- module and checks, in parallel, only what is missing ----
    const jobs: Promise<void>[] = [];
    if (!mod || !checks) say(`writing the ${[!mod && "module", !checks && "checks"].filter(Boolean).join(" and the ")}`);
    if (!mod) {
      stagesRun.push("module");
      jobs.push(moduleStage(problem, thePlan, { llm: opts.llm, library: baseLibrary, calls, feedback: modFb }).then(
        (r) => { mod = r; modFb = undefined; },
        (e) => { if (!(e instanceof GenerationError)) throw e; modFb = fb(e); stageFailed(e); },
      ));
    }
    if (!checks) {
      stagesRun.push("checks");
      jobs.push(checksStage(problem, thePlan, { llm: opts.llm, calls, feedback: chkFb }).then(
        (r) => { checks = r; chkFb = undefined; },
        (e) => { if (!(e instanceof GenerationError)) throw e; chkFb = fb(e); stageFailed(e); },
      ));
    }
    await Promise.all(jobs);
    if (!mod || !checks) { record(); continue; }

    say("validating");
    // ---- Tier P on new primitives ----
    const accepted: PrimitiveDef[] = [];
    const bad: string[] = [];
    let primText = "";
    for (const def of mod.primitiveDefs) {
      const pr = await validatePrimitive(def);
      if (pr.ok) accepted.push(def); else { bad.push(def.name); primText += `primitive "${def.name}" failed its own checks:\n${formatPrimitiveFailures(pr)}\n`; }
    }
    if (bad.length) {
      outcomes.push({ kind: "primitive-failed", names: bad, text: primText, category: "primitive" });
      modFb = { previous: JSON.stringify(mod.mod), issues: primText };
      mod = undefined;
      record(); continue;
    }

    // ---- assemble + validate ----
    const library = makeLibrary([...Object.values(baseLibrary), ...accepted]);
    let module: ProblemModule;
    try { module = assembleModule(thePlan, mod.mod, checks, calls); }
    catch (e) {
      if (!(e instanceof GenerationError)) throw e;
      modFb = { previous: JSON.stringify(mod.mod), issues: e.issues.map((i) => `- ${i}`).join("\n") };
      mod = undefined; stageFailed(e); record(); continue;
    }

    let rt = makeRuntime(module, library);
    const conf = await runtimeConformance(module, thePlan, rt);
    if (conf.length) {
      outcomes.push({ kind: "conformance-failed", issues: conf, category: "malformed" });
      modFb = { previous: JSON.stringify(mod.mod), issues: conf.map((i) => `- ${i}`).join("\n") };
      mod = undefined; record(); continue;
    }

    let report = await validateModule(module, rt, { library, lenient: opts.lenient });
    let disputed: string[] = [];
    if (!report.ok) {
      // Tier 2 failures that repeat with Tier 1 and the test cases clean are disputed, not module failures.
      const failedIds = report.failures.map((f) => f.id);
      const hardFail = report.failures.some((f) => f.tier === 1 || f.id === "checks.test-cases" || f.id === "physics.textbook" || !DISPUTABLE[f.id]);
      if (!hardFail && failedIds.every((id) => opts.lenient || everFailed.has(id))) {
        const trimmed: ModuleChecks = { ...module.checks };
        for (const id of failedIds) (trimmed as Record<string, unknown>)[DISPUTABLE[id]!] = [];
        const m2: ProblemModule = { ...module, checks: trimmed };
        const rt2 = makeRuntime(m2, library);
        const r2 = await validateModule(m2, rt2, { library, lenient: opts.lenient });
        if (r2.ok) { module = m2; report = r2; disputed = failedIds; rt = rt2; }
      }
      for (const id of failedIds) everFailed.add(id);
    }

    if (report.ok) {
      outcomes.push({ kind: "passed", disputed });
      record();
      return result({
        ok: true, plan: thePlan, module, primitiveDefs: accepted, reused: Object.keys(baseLibrary).filter((k) => module.primitives.includes(k)),
        report, disputed, attemptsToValid: n,
      });
    }

    const top = (Object.entries(report.taxonomy) as [Category, number][]).sort((a, b) => b[1] - a[1])[0]![0];
    outcomes.push({ kind: "validation-failed", failedIds: report.failures.map((f) => f.id), text: formatFailures(report), taxonomy: report.taxonomy, category: top });
    // the module is regenerated with the validator's findings; the checks (a separate author) are kept
    modFb = { previous: JSON.stringify(mod.mod), issues: feedbackFor(report) };
    mod = undefined;
    record();
  }
  return result({});
}
