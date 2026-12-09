import { z } from "zod";
import type { PrimitiveLibrary } from "./primitives";
import { signature } from "./primitives/signature";
import { ParamSpecSchema, QuantityDeclSchema, StepSchema } from "./types";

const ident = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "must be a valid identifier");

export const PlanSchema = z.object({
  /** snake_case problem family, e.g. "inclined_plane", "spring_mass", "series_circuit". */
  kind: z.string().regex(/^[a-z][a-z0-9_]*$/, "snake_case"),
  summary: z.string().min(1),
  /** True when the system evolves in time and play mode needs a `simulate`. */
  dynamic: z.boolean(),
  components: z.array(z.object({
    name: z.string().min(1),
    description: z.string(),
    primitive: z.string().regex(/^[a-z][a-z0-9_]*$/).nullable(),
    isNew: z.boolean(),
  })).min(1),
  params: z.array(ParamSpecSchema).min(1),
  /** Every key solve() returns. The problem's requested answers must each have one. */
  derived: z.array(z.object({
    key: ident,
    description: z.string().min(1),
    unit: z.string(),
    type: z.enum(["number", "boolean", "string"]).default("number"),
  })).min(1),
  /** Time series simulate() returns (empty iff not dynamic). */
  signals: z.array(z.object({ name: ident, description: z.string().min(1), unit: z.string() })).default([]),
  /** What the diagram shows and which derived value each carries. */
  quantities: z.array(QuantityDeclSchema).default([]),
  steps: z.array(StepSchema).min(1),
  /** "extended" only for a rigid body whose forces act at different points (ladder, beam, lever); see ProblemModule.freeBody. */
  freeBody: z.enum(["point", "extended"]).default("point"),
});
export type Plan = z.infer<typeof PlanSchema>;

/** Cross-field problems the schema cannot express. Empty = consistent. Fed back to the model on failure. */
/** Phrases that say a body is already moving. Narrow on purpose: wider words ("falls on", "dropped into", "accelerated through") are also used by static problems. */
const STATES_MOTION = /\binitial (speed|velocity)\b|\binitially moving\b/i;

export function checkPlan(plan: Plan, library: PrimitiveLibrary, problem?: string): string[] {
  const out: string[] = [];
  const dup = (xs: string[]) => [...new Set(xs.filter((x, i) => xs.indexOf(x) !== i))];

  for (const d of dup(plan.params.map((p) => p.name))) out.push(`duplicate param name: ${d}`);
  for (const d of dup(plan.derived.map((x) => x.key))) out.push(`duplicate derived key: ${d}`);
  for (const d of dup(plan.signals.map((x) => x.name))) out.push(`duplicate signal name: ${d}`);
  for (const d of dup(plan.steps.map((s) => s.id))) out.push(`duplicate step id: ${d}`);
  for (const d of dup(plan.quantities.map((q) => q.id))) out.push(`duplicate quantity id: ${d}`);

  const known = new Set([...plan.params.map((p) => p.name), ...plan.steps.map((s) => s.id)]);
  for (const s of plan.steps) for (const dep of s.depends_on) if (!known.has(dep)) out.push(`step ${s.id} depends_on unknown name: ${dep} (depends_on takes only param names [${plan.params.map((p) => p.name).join(", ")}] and ids of EARLIER steps; a derived value is not a dependency)`);

  const derived = new Map(plan.derived.map((x) => [x.key, x]));
  for (const q of plan.quantities) {
    const d = derived.get(q.derivedKey);
    if (!d) out.push(`quantity "${q.id}" uses derivedKey "${q.derivedKey}" which is not in derived`);
    else if (d.type !== "number") out.push(`quantity "${q.id}" uses derived "${q.derivedKey}" which is a ${d.type}, not a number`);
  }

  // Several forces on a body are drawn as a free-body diagram: its own step with the "fbd" view (and "components" when a force is resolved).
  const forces = plan.quantities.filter((q) => q.kind === "vector" && q.unit === "N");
  if (forces.length >= 2 && !plan.steps.some((s) => s.view === "fbd")) {
    out.push(`the plan has ${forces.length} force vectors (${forces.map((q) => q.id).join(", ")}) but no step uses the "fbd" view. Steps that name or find a force use view "fbd" (the first step is the "scene"), and steps that resolve a force into components or sum the forces use "components"`);
  }

  // The problem gives an angle in degrees, so its slider is in degrees: radians would show the student "0.523599 rad" for a 30 degree incline.
  if (problem && /°|\bdegrees?\b/i.test(problem)) {
    const rad = plan.params.filter((q) => /^(rad|radians?)$/i.test(q.unit.trim()));
    if (rad.length) out.push(`the problem gives its angle in degrees, but ${rad.map((q) => `param "${q.name}"`).join(" and ")} has unit "${rad[0]!.unit}". Params use the problem's units: make it a param in degrees (unit "°", the problem's number as its default, for example 30) and let solve() convert to radians inside`);
  }

  // The problem says the body is moving, so a student must be able to watch it: Play exists only when the plan is dynamic.
  const said = problem ? STATES_MOTION.exec(problem)?.[0] : undefined;
  if (said && !plan.dynamic) out.push(`the problem says "${said}", so something moves, but dynamic is false and Play mode would not exist. Set "dynamic": true, declare the signals simulate returns (the position along the motion and the speed), and keep the starting speed as a param`);

  if (plan.dynamic && plan.signals.length === 0) out.push("dynamic is true but no signals are declared");
  if (!plan.dynamic && plan.signals.length > 0) out.push("signals are declared but dynamic is false");

  for (const c of plan.components) {
    if (c.primitive === null) {
      if (c.isNew) out.push(`component "${c.name}" is marked new but has no primitive name`);
      continue;
    }
    const inLib = !!library[c.primitive];
    if (c.isNew && inLib) out.push(`component "${c.name}": primitive "${c.primitive}" already exists in the library (${signature(library[c.primitive]!)}); reuse it (isNew: false)`);
    if (!c.isNew && !inLib) out.push(`component "${c.name}": primitive "${c.primitive}" is not in the library; mark it new or pick one from the catalogue`);
  }
  return out;
}

/** Names of every primitive the render will `use`: library reuses and new ones. */
export const primitiveNames = (plan: Plan): string[] => [...new Set(plan.components.flatMap((c) => (c.primitive ? [c.primitive] : [])))];
export const newPrimitiveNames = (plan: Plan): string[] => [...new Set(plan.components.filter((c) => c.isNew && c.primitive).map((c) => c.primitive!))];
