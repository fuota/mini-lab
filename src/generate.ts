import { z } from "zod";
import { checkPlan, newPrimitiveNames, PlanSchema, primitiveNames, type Plan } from "./plan";
import { primitiveLibrary, type PrimitiveLibrary } from "./primitives";
import { signature } from "./primitives/signature";
import type { EarlierVersion } from "./mutate";
import { type KnownKind, transcribeSystem, transcribeUser, checksSystem, checksUser, moduleSystem, moduleUser, planSystem, planUser, withFeedback, type Feedback } from "./prompts";
import {
  ModuleChecksSchema, PrimitiveDefSchema, ProblemModuleSchema, checkModuleIntegrity,
  type ModuleChecks, type PrimitiveDef, type ProblemModule,
} from "./types";

export type LlmImage = { mediaType: string; data: string };
export type Llm = (req: { system: string; user: string; maxTokens?: number; images?: LlmImage[] }) => Promise<{ text: string; provider: string; model: string; stop: string }>;

export type Stage = "transcribe" | "plan" | "module" | "checks";

/** One LLM call, kept verbatim: Task 23 logs every attempt, including the failures. */
export type CallRecord = {
  stage: Stage;
  system: string;
  user: string;
  text: string;
  provider: string;
  model: string;
  stop: string;
  ms: number;
};

export type GenerationResult = {
  problem: string;
  plan: Plan;
  module: ProblemModule;
  /** Only primitives that are NEW (not already in the library). Not yet validated: Tier P is run by the caller. */
  primitiveDefs: PrimitiveDef[];
  /** Library primitives the module reuses (the primitive reuse rate counts these). */
  reused: string[];
  /** Things worth logging that did not stop generation (e.g. the model redefined a library primitive). */
  notes: string[];
  calls: CallRecord[];
};

/** Why a stage failed, with the model's raw output, so the retry loop can feed `issues` back. */
export class GenerationError extends Error {
  override name = "GenerationError";
  constructor(
    public readonly stage: Stage,
    /** malformed = not JSON / truncated; schema = JSON of the wrong shape; contract = parses but breaks the plan. */
    public readonly kind: "malformed" | "schema" | "contract",
    public readonly issues: string[],
    public readonly calls: CallRecord[],
    public readonly raw: string,
  ) {
    super(`${stage} stage failed (${kind}): ${issues.slice(0, 4).join("; ")}${issues.length > 4 ? ` … and ${issues.length - 4} more` : ""}`);
  }
}

const ModuleStageSchema = z.object({
  solveSrc: z.string().min(1),
  renderSrc: z.string().min(1),
  formulasSrc: z.string().min(1),
  simulateSrc: z.string().min(1).optional(),
  primitiveDefs: z.array(PrimitiveDefSchema).default([]),
});

const MAX_TOKENS = { transcribe: 2500, plan: 4000, module: 16000, checks: 6000 } as const;

const zodIssues = (e: z.ZodError) => e.issues.slice(0, 12).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);

/** Parse a model reply as one JSON object. A reply cut off by the token limit is reported as such. */
function parseJson(call: CallRecord, calls: CallRecord[]): unknown {
  if (/length|max_tokens/i.test(call.stop)) {
    throw new GenerationError(call.stage, "malformed", [`output was cut off by the token limit (stop=${call.stop}); ask for less code or fewer comments`], calls, call.text);
  }
  const stripped = call.text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    const v = JSON.parse(stripped);
    if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Error("expected one JSON object");
    return v;
  } catch (e) {
    throw new GenerationError(call.stage, "malformed", [`not valid JSON: ${(e as Error).message}`], calls, call.text);
  }
}

async function callStage(llm: Llm, stage: Stage, system: string, user: string, calls: CallRecord[], images?: LlmImage[]): Promise<CallRecord> {
  const t = Date.now();
  const r = await llm({ system, user, maxTokens: MAX_TOKENS[stage], images });
  const rec: CallRecord = { stage, system, user, text: r.text, provider: r.provider, model: r.model, stop: r.stop, ms: Date.now() - t };
  calls.push(rec);
  return rec;
}

export function checkChecksAgainstPlan(checks: ModuleChecks, plan: Plan): string[] {
  const out: string[] = [];
  const params = new Set(plan.params.map((p) => p.name));
  const derived = new Set(plan.derived.map((d) => d.key));
  const signals = new Set(plan.signals.map((s) => s.name));
  const badExpr = (name: string, what: string, v: string) => {
    for (const hit of v.matchAll(/(?<![\w$.])p\.([A-Za-z_]\w*)/g)) if (!params.has(hit[1]!)) out.push(`"${name}" expression for ${what} reads p.${hit[1]}, which is not a plan param`);
    try { new Function("p", `return (${v});`); } // compiled, never called: a syntax error here would otherwise break the whole validation run
    catch (e) { out.push(`"${name}" expression for ${what} is not valid JavaScript: ${(e as Error).message}`); }
    if (/(?<![\w$.])(derived|d)\.\w/.test(v)) out.push(`"${name}" expression for ${what} reads derived values: compute it from the params alone`);
    if (/\b(Infinity|NaN)\b/.test(v)) out.push(`"${name}" expression for ${what} is not a finite number (Infinity / NaN): leave out a value that is unbounded or undefined instead of testing it`);
  };
  for (const c of [...checks.testCases, ...checks.limitingCases]) {
    for (const k of Object.keys(c.params)) if (!params.has(k)) out.push(`"${c.name}" sets unknown param "${k}"`);
    for (const k of Object.keys(c.expect)) if (!derived.has(k)) out.push(`"${c.name}" expects unknown derived key "${k}"`);
    for (const [k, v] of Object.entries(c.params)) {
      const spec = plan.params.find((p) => p.name === k);
      if (typeof v === "string") { badExpr(c.name, `param ${k}`, v); continue; }
      if (spec && (v < spec.min || v > spec.max)) out.push(`"${c.name}" sets ${k} = ${v} outside its range [${spec.min}, ${spec.max}]`);
    }
    for (const [k, v] of Object.entries(c.expect)) if (typeof v === "string") badExpr(c.name, k, v);
  }
  for (const ic of checks.initialConditions) {
    for (const [k, v] of Object.entries(ic.signals)) if (typeof v === "string") badExpr(ic.name, k, v);
    for (const [k, v] of Object.entries(ic.params)) if (typeof v === "string") badExpr(ic.name, `param ${k}`, v);
    for (const k of Object.keys(ic.params)) if (!params.has(k)) out.push(`"${ic.name}" sets unknown param "${k}"`);
    for (const k of Object.keys(ic.signals)) if (!signals.has(k)) out.push(`"${ic.name}" names unknown signal "${k}"`);
  }
  for (const d of checks.derivatives) {
    for (const k of [d.of, d.signal]) if (k !== undefined && !signals.has(k)) out.push(`"${d.name}" names unknown signal "${k}"`);
    if (d.signal && typeof d.factor === "string") badExpr(d.name, "factor", d.factor);
    if (typeof d.equals === "string") badExpr(d.name, "equals", d.equals);
  }
  for (const pr of checks.proportionalities) {
    if (!params.has(pr.param)) out.push(`"${pr.name}" scales unknown param "${pr.param}"`);
    if (!derived.has(pr.key)) out.push(`"${pr.name}" names unknown derived key "${pr.key}"`);
    for (const [k, v] of Object.entries(pr.params)) {
      if (!params.has(k)) out.push(`"${pr.name}" sets unknown param "${k}"`);
      if (typeof v === "string") badExpr(pr.name, `param ${k}`, v);
    }
  }
  const arrowIds = new Set(plan.quantities.filter((q) => q.kind === "vector").map((q) => q.id));
  for (const d of checks.directions) {
    for (const side of [d.a, d.b]) {
      if (side === "down") continue;
      if (side === "motion") { if (!plan.dynamic) out.push(`"${d.name}" uses "motion" but the problem is static (dynamic: false): nothing moves`); continue; }
      if (!arrowIds.has(side)) out.push(`"${d.name}" names "${side}", which is not a vector quantity id of the plan (the arrows are: ${[...arrowIds].join(", ") || "none"}); a direction side is one of those ids, "down" or "motion"`);
    }
    if (d.a === d.b) out.push(`"${d.name}" relates "${d.a}" to itself`);
    for (const [k, v] of Object.entries(d.params)) {
      if (!params.has(k)) out.push(`"${d.name}" sets unknown param "${k}"`);
      if (typeof v === "string") badExpr(d.name, `param ${k}`, v);
    }
  }
  for (const a of checks.analytic) if (!signals.has(a.signal)) out.push(`"${a.name}" names unknown signal "${a.signal}"`);
  for (const inv of checks.invariants) {
    if (/\btraj\.dt\b|\bdt\b/.test(inv.src)) out.push(`invariant "${inv.name}" uses the time step dt: it differentiates or integrates sampled signals, which is only accurate to about 1e-4 to 1e-2. Use the plan's signals one sample at a time, or declare the law under "derivatives" (a constant law such as a = -g or a constant velocity is {"of": "<signal>", "equals": "<expression over p>"}, e.g. "-p.g" or "0")`);
  }
  if (!plan.dynamic && (checks.initialConditions.length || checks.derivatives.length || checks.analytic.length)) {
    out.push("the problem is static (dynamic: false) but dynamic-only checks were declared");
  }
  return out;
}

export type ModuleStage = z.infer<typeof ModuleStageSchema>;

const TranscriptSchema = z.object({ problem: z.string().min(1), figure: z.string().default(""), unclear: z.array(z.string()).default([]) });

export async function transcribeStage(images: LlmImage[], o: { llm: Llm; calls: CallRecord[] }): Promise<{ text: string; unclear: string[] }> {
  if (!images.length) throw new GenerationError("transcribe", "schema", ["no image given"], o.calls, "");
  const call = await callStage(o.llm, "transcribe", transcribeSystem(), transcribeUser(), o.calls, images);
  const parsed = TranscriptSchema.safeParse(parseJson(call, o.calls));
  if (!parsed.success) throw new GenerationError("transcribe", "schema", zodIssues(parsed.error), o.calls, call.text);
  const { problem, figure, unclear } = parsed.data;
  return { text: figure.trim() ? `${problem.trim()}\n\nFigure: ${figure.trim()}` : problem.trim(), unclear };
}

/** Stage 1. Throws GenerationError (malformed | schema | contract). */
export async function planStage(problem: string, o: { llm: Llm; library: PrimitiveLibrary; calls: CallRecord[]; feedback?: Feedback; kinds?: KnownKind[]; earlier?: EarlierVersion }): Promise<Plan> {
  const call = await callStage(o.llm, "plan", planSystem(o.library, o.kinds), withFeedback(planUser(problem, o.earlier), o.feedback), o.calls);
  return readPlan(call, { ...o, problem });
}

function readPlan(call: CallRecord, o: { library: PrimitiveLibrary; calls: CallRecord[]; problem?: string }): Plan {
  const parsed = PlanSchema.safeParse(parseJson(call, o.calls));
  if (!parsed.success) throw new GenerationError("plan", "schema", zodIssues(parsed.error), o.calls, call.text);
  const issues = checkPlan(parsed.data, o.library, o.problem);
  if (issues.length) throw new GenerationError("plan", "contract", issues, o.calls, call.text);
  return parsed.data;
}

export function checkSourceAgainstPlan(src: Pick<ModuleStage, "solveSrc" | "renderSrc" | "formulasSrc" | "simulateSrc">, plan: Plan): string[] {
  const params = new Set(plan.params.map((p) => p.name));
  const derived = new Set(plan.derived.map((d) => d.key));
  const out: string[] = [];
  for (const field of ["solveSrc", "renderSrc", "formulasSrc", "simulateSrc"] as const) {
    const code = src[field];
    if (!code) continue;
    const m = /^\s*(?:function\s*\w*\s*)?\(\s*(\w+)\s*(?:,\s*(\w+))?/.exec(code);
    if (!m) { out.push(`${field} is not a function expression "(p, derived, ...) => ..."`); continue; }
    const scan = (name: string | undefined, allowed: Set<string>, what: string) => {
      if (!name) return;
      const seen = new Set<string>();
      for (const hit of code.matchAll(new RegExp(`(?<![\\w$.])${name}\\.([A-Za-z_]\\w*)(?!\\w*\\s*\\()`, "g"))) {
        const key = hit[1]!;
        if (!allowed.has(key) && !seen.has(key)) { seen.add(key); out.push(`${field} reads ${name}.${key}, which is not a plan ${what}`); }
      }
    };
    scan(m[1], params, "param");
    if (field !== "solveSrc") scan(m[2], derived, "derived key");
  }
  // A `use` of a primitive the plan does not list is not registered with the runtime: it would only fail later as "no such function: expand:<name>".
  const planned = new Set(primitiveNames(plan));
  const used = new Set<string>();
  for (const hit of (src.renderSrc ?? "").matchAll(/\bprimitive\s*:\s*(['"`])([\w-]+)\1/g)) used.add(hit[2]!);
  for (const name of used) {
    if (!planned.has(name)) out.push(`renderSrc uses primitive "${name}" but the plan lists no such primitive: the plan is fixed, so draw that part with core commands (polygon, polyline, rect, circle, line, text) instead, or use only the primitives the plan's components name`);
  }
  return out;
}

/** Stage 2. Throws GenerationError. `primitiveDefs` in the result are the NEW ones, not yet Tier-P checked. */
export async function moduleStage(problem: string, plan: Plan, o: { llm: Llm; library: PrimitiveLibrary; calls: CallRecord[]; feedback?: Feedback }): Promise<{ mod: ModuleStage; primitiveDefs: PrimitiveDef[]; notes: string[] }> {
  const call = await callStage(o.llm, "module", moduleSystem(o.library), withFeedback(moduleUser(problem, JSON.stringify(plan, null, 2)), o.feedback), o.calls);
  return readModule(call, plan, o);
}

function readModule(call: CallRecord, plan: Plan, o: { library: PrimitiveLibrary; calls: CallRecord[] }) {
  const library = o.library;
  const notes: string[] = [];
  const parsed = ModuleStageSchema.safeParse(parseJson(call, o.calls));
  if (!parsed.success) throw new GenerationError("module", "schema", zodIssues(parsed.error), o.calls, call.text);
  const mod = parsed.data;

  const modIssues: string[] = [];
  if (plan.dynamic && !mod.simulateSrc) modIssues.push("the plan is dynamic but simulateSrc is missing");
  if (!plan.dynamic && mod.simulateSrc) modIssues.push("the plan is static but simulateSrc was given");
  modIssues.push(...checkSourceAgainstPlan(mod, plan));

  const wanted = new Set(newPrimitiveNames(plan));
  const primitiveDefs: PrimitiveDef[] = [];
  for (const def of mod.primitiveDefs) {
    const existing = library[def.name];
    if (existing) {
      if (signature(existing) === signature(def)) { notes.push(`model redefined library primitive "${def.name}" with the same signature; the library version is used`); continue; }
      modIssues.push(`primitive "${def.name}" already exists in the library as ${signature(existing)}; reuse it or pick another name`);
    } else if (!wanted.has(def.name)) {
      modIssues.push(`defines primitive "${def.name}" that the plan does not list as new: the plan is fixed, so delete that definition and draw the part with core commands, or reuse a library primitive the plan's components name`);
    } else if (primitiveDefs.some((d) => d.name === def.name)) {
      modIssues.push(`primitive "${def.name}" is defined twice`);
    } else primitiveDefs.push(def);
  }
  for (const name of wanted) if (!primitiveDefs.some((d) => d.name === name)) modIssues.push(`the plan lists new primitive "${name}" but no definition was given`);
  if (modIssues.length) throw new GenerationError("module", "contract", modIssues, o.calls, call.text);
  return { mod, primitiveDefs, notes };
}

/** Stage 3. Never sees stage 2's code. Feedback here may only carry contract issues, never module source. */
export async function checksStage(problem: string, plan: Plan, o: { llm: Llm; calls: CallRecord[]; feedback?: Feedback }): Promise<ModuleChecks> {
  const call = await callStage(o.llm, "checks", checksSystem(), withFeedback(checksUser(problem, JSON.stringify(plan, null, 2)), o.feedback), o.calls);
  return readChecks(call, plan, o);
}

function readChecks(call: CallRecord, plan: Plan, o: { calls: CallRecord[] }): ModuleChecks {
  const parsed = ModuleChecksSchema.safeParse(parseJson(call, o.calls));
  if (!parsed.success) throw new GenerationError("checks", "schema", zodIssues(parsed.error), o.calls, call.text);
  const issues = checkChecksAgainstPlan(parsed.data, plan);
  if (issues.length) throw new GenerationError("checks", "contract", issues, o.calls, call.text);
  return parsed.data;
}

/** Plan + module stage + checks -> one ProblemModule. Throws GenerationError on a schema or integrity problem. */
export function assembleModule(plan: Plan, mod: ModuleStage, checks: ModuleChecks, calls: CallRecord[] = []): ProblemModule {
  const assembled = ProblemModuleSchema.safeParse({
    kind: plan.kind,
    params: plan.params,
    solveSrc: mod.solveSrc,
    renderSrc: mod.renderSrc,
    formulasSrc: mod.formulasSrc,
    simulateSrc: mod.simulateSrc,
    steps: plan.steps,
    quantities: plan.quantities,
    freeBody: plan.freeBody,
    primitives: primitiveNames(plan),
    checks,
  });
  if (!assembled.success) throw new GenerationError("module", "schema", zodIssues(assembled.error), calls, "");
  const integrity = checkModuleIntegrity(assembled.data);
  if (integrity.length) throw new GenerationError("module", "contract", integrity, calls, "");
  return assembled.data;
}

/** One pass: no validation, no retry (see pipeline.ts for the loop). */
export async function generate(problem: string, opts: { llm: Llm; library?: PrimitiveLibrary }): Promise<GenerationResult> {
  const library = opts.library ?? primitiveLibrary;
  const calls: CallRecord[] = [];
  const plan = await planStage(problem, { llm: opts.llm, library, calls });

  // stages 2 and 3 are independent given the plan, so they run in parallel; both calls are made before either is read
  const planText = JSON.stringify(plan, null, 2);
  const [moduleRes, checksRes] = await Promise.allSettled([
    callStage(opts.llm, "module", moduleSystem(library), moduleUser(problem, planText), calls),
    callStage(opts.llm, "checks", checksSystem(), checksUser(problem, planText), calls),
  ]);
  if (moduleRes.status === "rejected") throw moduleRes.reason;
  if (checksRes.status === "rejected") throw checksRes.reason;

  const { mod, primitiveDefs, notes } = readModule(moduleRes.value, plan, { library, calls });
  const checks = readChecks(checksRes.value, plan, { calls });
  const module = assembleModule(plan, mod, checks, calls);
  const reused = primitiveNames(plan).filter((n) => library[n]);
  return { problem, plan, module, primitiveDefs, reused, notes, calls };
}
