import { z } from "zod";
import type { ParamSpec, Params, ProblemModule } from "./types";

/** A step of the walkthrough the student is on: its durable id and what it is for. */
export type StepRef = { id: string; goal: string };
/** What a rebuilt problem should stay compatible with: the earlier walkthrough's step ids and the earlier sliders' names. */
export type EarlierVersion = { steps: StepRef[]; params: { name: string; label: string; unit: string }[] };

export const earlierOf = (cfg: Pick<ConfigSummary, "steps" | "params">): EarlierVersion => ({ steps: cfg.steps, params: cfg.params.map(({ name, label, unit }) => ({ name, label, unit })) });


export const MAX_MESSAGE_CHARS = 500;

// ---- what the model is shown ------------------------------------------------------------------------------

export const ConfigSummarySchema = z.object({
  kind: z.string().max(80),
  params: z.array(z.object({
    name: z.string().min(1).max(60), label: z.string().max(120), unit: z.string().max(20),
    min: z.number().finite(), max: z.number().finite(), value: z.number().finite(),
  })).min(1).max(30),
  steps: z.array(z.object({ id: z.string().min(1).max(80), goal: z.string().max(200) })).max(20),
  quantities: z.array(z.string().max(120)).max(30),
});
export type ConfigSummary = z.infer<typeof ConfigSummarySchema>;

/** A small description of the configuration on screen: enough to read an edit against, never the generated code. */
export function summarize(m: Pick<ProblemModule, "kind" | "params" | "steps" | "quantities">, params: Params): ConfigSummary {
  return {
    kind: m.kind,
    params: m.params.map((p) => ({ name: p.name, label: p.label, unit: p.unit ?? "", min: p.min, max: p.max, value: params[p.name] ?? p.default })),
    steps: m.steps.map((s) => ({ id: s.id, goal: s.goal })),
    quantities: m.quantities.map((q) => q.label),
  };
}

// ---- what the model answers -------------------------------------------------------------------------------

export const EditSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("values"),
    set: z.record(z.string(), z.number().finite()).refine((s) => Object.keys(s).length > 0, "set no sliders"),
  }),
  z.object({
    kind: z.literal("structural"),
    /** A few words, for the answer line ("adds friction"). */
    change: z.string().trim().min(3).max(200),
    /** The WHOLE problem statement with the edit applied, readable by someone who has not seen the original. */
    problem: z.string().trim().min(20).max(4000),
  }),
  z.object({ kind: z.literal("unclear"), reply: z.string().trim().min(1).max(600) }),
]);
export type Edit = z.infer<typeof EditSchema>;

export type ParsedEdit = { ok: true; edit: Edit } | { ok: false; issues: string[] };

/** Tolerates code fences and prose around the JSON object; never throws. */
export function parseEdit(text: string): ParsedEdit {
  const s = text.replace(/```(?:json)?/gi, "");
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b <= a) return { ok: false, issues: ["the answer is not a JSON object"] };
  let raw: unknown;
  try { raw = JSON.parse(s.slice(a, b + 1)); } catch (e) { return { ok: false, issues: [`not valid JSON: ${(e as Error).message}`] }; }
  const r = EditSchema.safeParse(raw);
  if (r.success) return { ok: true, edit: r.data };
  return { ok: false, issues: r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`) };
}

export function checkEdit(edit: Edit, cfg: ConfigSummary): string[] {
  if (edit.kind !== "values") return [];
  const names = new Set(cfg.params.map((p) => p.name));
  const issues = Object.keys(edit.set)
    .filter((k) => !names.has(k))
    .map((k) => `"${k}" is not a slider; the sliders are ${[...names].join(", ")}`);
  for (const p of cfg.params) {
    const v = edit.set[p.name];
    if (v === undefined) continue;
    const slack = 1e-9 * Math.max(1, Math.abs(p.max - p.min));
    if (v < p.min - slack || v > p.max + slack) {
      issues.push(`"${p.name}" = ${v} is outside the slider's range ${p.min} to ${p.max}, so the slider cannot show it. This is not a values edit: answer "structural" and rewrite the WHOLE problem with ${p.name} = ${v} (and every other current value), so the lab rebuilds the problem with a range that includes it`);
    }
  }
  return issues;
}

// ---- value edits: applied in the browser, no model --------------------------------------------------------

export type Change = { name: string; label: string; unit: string; from: number; to: number; requested: number; clamped?: "min" | "max" };

const tidy = (v: number) => Number(v.toPrecision(6));

/** Moves sliders to the requested values, clamped into each slider's range. Unknown names are ignored (checkEdit reports them). */
export function applyValueEdit(specs: ParamSpec[], current: Params, set: Record<string, number>): { params: Params; changes: Change[] } {
  const params: Params = { ...current };
  const changes: Change[] = [];
  for (const spec of specs) {
    const want = set[spec.name];
    if (want === undefined || !Number.isFinite(want)) continue;
    const to = tidy(Math.min(spec.max, Math.max(spec.min, want)));
    const from = current[spec.name] ?? spec.default;
    params[spec.name] = to;
    if (to === tidy(from) && to === tidy(want)) continue;
    changes.push({ name: spec.name, label: spec.label, unit: spec.unit ?? "", from, to, requested: want, clamped: want > spec.max ? "max" : want < spec.min ? "min" : undefined });
  }
  return { params, changes };
}

const num = (v: number) => String(tidy(v));

/** The sentence shown after a value edit: only what actually moved. */
export function describeValueEdit(changes: Change[]): string {
  if (!changes.length) return "Nothing to change: the sliders are already at those values.";
  const parts = changes.map((c) => {
    const unit = c.unit ? ` ${c.unit}` : "";
    const base = `${c.label}: ${num(c.from)} → ${num(c.to)}${unit}`;
    return c.clamped ? `${base} (you asked for ${num(c.requested)}; the slider only goes ${c.clamped === "max" ? "up" : "down"} to ${num(c.to)})` : base;
  });
  return `Moved the sliders, nothing was regenerated. ${parts.join("; ")}.`;
}

// ---- structural edits: which step to land on --------------------------------------------------------------

export function survivingSteps(before: Pick<ProblemModule, "steps">, after: Pick<ProblemModule, "steps" | "params">): Set<string> {
  const now = new Set(after.steps.map((s) => s.id));
  const params = new Set(after.params.map((p) => p.name));
  const was = new Set(before.steps.map((s) => s.id));
  const alive = new Set<string>();
  for (const s of before.steps) {
    if (!now.has(s.id)) continue;
    if (s.depends_on.every((d) => (was.has(d) ? alive.has(d) : params.has(d)))) alive.add(s.id);
  }
  return alive;
}

export function landingStep(oldIds: string[], newIds: string[], currentId: string, survives?: ReadonlySet<string>): string {
  const keep = new Set(newIds);
  const ok = (id: string) => keep.has(id) && (survives ? survives.has(id) : true);
  if (ok(currentId)) return currentId;
  const at = oldIds.indexOf(currentId);
  for (let i = at - 1; i >= 0; i--) if (ok(oldIds[i]!)) return oldIds[i]!;
  return newIds[0]!;
}
