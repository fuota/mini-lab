import { z } from "zod";

// ---------------------------------------------------------------------------
// Geometry + drawing vocabulary
// ---------------------------------------------------------------------------

export const VecSchema = z.object({ x: z.number().finite(), y: z.number().finite() });
export type Vec = z.infer<typeof VecSchema>;

const finite = z.number().finite();

export const CoreCommandSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("polygon"),
    points: z.array(VecSchema).min(3),
    fill: z.string().optional(),
    id: z.string().min(1),
  }),
  z.object({
    kind: z.literal("polyline"),
    points: z.array(VecSchema).min(2),
    closed: z.boolean().optional(),
    dashed: z.boolean().optional(),
    id: z.string().min(1),
  }),
  z.object({
    kind: z.literal("rect"),
    center: VecSchema,
    w: finite,
    h: finite,
    rotation: finite,
    id: z.string().min(1),
  }),
  z.object({
    kind: z.literal("circle"),
    center: VecSchema,
    r: finite,
    id: z.string().min(1),
  }),
  z.object({
    kind: z.literal("arrow"),
    from: VecSchema,
    to: VecSchema,
    color: z.string().optional(),
    label: z.string().optional(),
    id: z.string().min(1),
  }),
  z.object({
    kind: z.literal("line"),
    from: VecSchema,
    to: VecSchema,
    dashed: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("angleArc"),
    at: VecSchema,
    startDeg: finite,
    endDeg: finite,
    label: z.string().optional(),
  }),
  z.object({
    kind: z.literal("text"),
    at: VecSchema,
    content: z.string(),
  }),
]);
export type CoreCommand = z.infer<typeof CoreCommandSchema>;
export const CoreCommandsSchema = z.array(CoreCommandSchema);

/** `render` may call a primitive; the app expands it to core commands before drawing (Task 18). */
export const UseCommandSchema = z.object({
  kind: z.literal("use"),
  primitive: z.string().min(1),
  args: z.record(z.string(), z.unknown()),
  id: z.string().min(1),
});
export type UseCommand = z.infer<typeof UseCommandSchema>;

/** What generated `render` may emit: core commands plus `use`. */
export const DrawCommandSchema = z.union([CoreCommandSchema, UseCommandSchema]);
export type DrawCommand = z.infer<typeof DrawCommandSchema>;
export const DrawCommandsSchema = z.array(DrawCommandSchema);

// ---------------------------------------------------------------------------
// Primitives: geometry-only macros that expand to core commands
// ---------------------------------------------------------------------------

export const ArgSpecSchema = z.object({
  name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "must be a valid identifier"),
  type: z.enum(["number", "vec", "string", "boolean"]),
  description: z.string().default(""),
  default: z.unknown().optional(),
});
export type ArgSpec = z.infer<typeof ArgSpecSchema>;

export const PrimitiveDefSchema = z.object({
  name: z.string().regex(/^[a-z][a-z0-9_]*$/, "snake_case"),
  description: z.string().min(1),
  args: z.array(ArgSpecSchema),
  /** (args) => Record<string, Vec>  attach points, declared separately from the geometry */
  anchorsSrc: z.string().min(1),
  /** (args) => CoreCommand[]  pure geometry, no physics, never `use`. */
  expandSrc: z.string().min(1),
});
export type PrimitiveDef = z.infer<typeof PrimitiveDefSchema>;

// ---------------------------------------------------------------------------
// Params
// ---------------------------------------------------------------------------

/** Params are time-free. Time lives only in the Trajectory from simulate(). */
export const ParamSpecSchema = z
  .object({
    name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "must be a valid identifier"),
    label: z.string().min(1),
    min: finite,
    max: finite,
    default: finite,
    step: finite.positive().optional(),
    unit: z.string(), // "" for dimensionless
  })
  .refine((p) => p.min < p.max, { message: "min must be < max" })
  .refine((p) => p.default >= p.min && p.default <= p.max, {
    message: "default must lie within [min, max]",
  });
export type ParamSpec = z.infer<typeof ParamSpecSchema>;

export type Params = Record<string, number>;

/** Output of solve(): named numbers (and nested vectors) that render/formulas read. */
export type Derived = Record<string, unknown>;

// ---------------------------------------------------------------------------
// Steps, views, formulas
// ---------------------------------------------------------------------------

/** scene = physical picture; fbd = forces from one point; components = fbd + decomposed axes. */
export const ViewSchema = z.enum(["scene", "fbd", "components"]);
export type View = z.infer<typeof ViewSchema>;

export const StepSchema = z.object({
  id: z.string().min(1),
  goal: z.string().min(1),
  view: ViewSchema,
  depends_on: z.array(z.string()),
});
export type Step = z.infer<typeof StepSchema>;

export const StepFormulaSchema = z.object({
  stepId: z.string().min(1),
  latex: z.string().min(1),
  forces: z.array(z.string()).default([]),
});
export type StepFormula = z.infer<typeof StepFormulaSchema>;
export const StepFormulasSchema = z.array(StepFormulaSchema);

// ---------------------------------------------------------------------------
// Trajectory (play mode)
// ---------------------------------------------------------------------------

export const TrajectorySchema = z
  .object({
    moves: z.boolean(),
    /** Required when `moves` is false: "Nothing happens, and here is why". */
    reason: z.string().optional(),
    duration: finite.nonnegative(),
    /** Sample spacing in seconds. Sample i is at t = i·dt. */
    dt: finite.positive(),
    /** Named series over time, e.g. x, v, theta, omega. All the same length. */
    signals: z.record(z.string(), z.array(finite)),
    events: z.array(z.object({ t: finite.nonnegative(), name: z.string().min(1) })).optional(),
    /** Shown under the animation in Play mode: that the motion was capped ("first 5 periods; it repeats") or what regime this is. */
    note: z.string().max(300).optional(),
  })
  .superRefine((t, ctx) => {
    const names = Object.keys(t.signals);
    if (names.length === 0) ctx.addIssue({ code: "custom", message: "signals must have at least one series" });
    const lens = new Set(names.map((n) => t.signals[n]!.length));
    if (lens.size > 1) ctx.addIssue({ code: "custom", message: "all signals must have the same length" });
    if (names.some((n) => t.signals[n]!.length === 0)) ctx.addIssue({ code: "custom", message: "signals must be non-empty" });
    if (!t.moves && !t.reason) ctx.addIssue({ code: "custom", message: "reason is required when moves is false" });
  });
export type Trajectory = z.infer<typeof TrajectorySchema>;

/** Trajectory sampled at time t (linear interpolation): signal name -> value. Undefined in Explain mode. */
export type State = Record<string, number>;

// ---------------------------------------------------------------------------
// Quantities: what the diagram shows, and which derived value carries it
// ---------------------------------------------------------------------------

export const QuantityDeclSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  derivedKey: z.string().min(1),
  kind: z.enum(["vector", "scalar", "curve", "point"]),
  unit: z.string(),
});
export type QuantityDecl = z.infer<typeof QuantityDeclSchema>;

// ---------------------------------------------------------------------------
// Module-declared checks (Tier 2). Written by a separate LLM call that never sees solve/render.
// ---------------------------------------------------------------------------

const Expect = z.record(z.string(), z.union([z.number().finite(), z.boolean().transform(Number), z.string().trim().min(1)]));

/** A case's params: numbers, or an expression over the DEFAULT params ("2*Math.sqrt(p.mass*p.stiffness)" for critical damping). */
const CaseParams = z.record(z.string(), z.union([z.number().finite(), z.string().trim().min(1)]));

export const ModuleChecksSchema = z.object({
  /** Numbers stated in the problem text. */
  testCases: z.array(z.object({
    name: z.string(), params: CaseParams, expect: Expect,
    /** Relative tolerance (default 1e-3). */
    tol: z.number().positive().optional(),
  })).default([]),
  /** Limiting / equilibrium configurations with known answers. */
  limitingCases: z.array(z.object({
    name: z.string(), params: CaseParams, expect: Expect,
    tol: z.number().positive().optional(),
  })).default([]),
  /** The trajectory must START here: sample 0 of each named signal (the problem's initial conditions). */
  initialConditions: z.array(z.object({
    name: z.string(), params: CaseParams.default({}),
    signals: Expect,
    /** Relative tolerance (default 1e-6). */
    tol: z.number().positive().optional(),
  })).default([]),
  derivatives: z.array(z.object({
    name: z.string(), of: z.string().min(1), signal: z.string().min(1).optional(),
    equals: z.union([z.number().finite(), z.string().trim().min(1)]).optional(),
    /** signal = factor x d(of)/dt: a number or an expression over the params ("p.string_length" for v = L dtheta/dt). Default 1. */
    factor: z.union([z.number().finite(), z.string().trim().min(1)]).default(1),
    /** Fraction of the signal's range (default 1e-3; absorbs the central difference's truncation error). */
    tol: z.number().positive().default(1e-3),
  }).refine((d) => (d.signal === undefined) !== (d.equals === undefined), "give exactly one of signal and equals")).default([]),
  proportionalities: z.array(z.object({
    name: z.string(), param: z.string().min(1), key: z.string().min(1),
    /** 0 states independence: `key` does not change when `param` does (the normal force does not depend on the friction coefficient). */
    exponent: z.number().finite(),
    factor: z.number().finite().gt(0).refine((f) => f !== 1, "factor must not be 1").default(2),
    params: CaseParams.default({}),
    tol: z.number().positive().default(1e-6),
  })).default([]),
  directions: z.array(z.object({
    /** A label for the message when it fails; defaults to the relation itself when the author leaves it out. */
    name: z.string().default(""), a: z.string().min(1), b: z.string().min(1),
    relation: z.enum(["parallel", "antiparallel", "perpendicular", "toward", "away"]),
    /** Which view to read the arrows in. Left out, the first view that draws every arrow the relation names (the author cannot know which view a module draws its arrows in). */
    view: ViewSchema.optional(),
    params: CaseParams.default({}),
    tolDeg: z.number().positive().max(45).default(10),
  })).default([]),
  analytic: z.array(z.object({
    name: z.string(), signal: z.string().min(1), src: z.string().min(1),
    tol: z.number().positive().default(1e-6),
  })).default([]),
  invariants: z.array(z.object({
    name: z.string(), description: z.string().default(""), src: z.string().min(1),
    tol: z.number().positive().default(1e-6),
  })).default([]),
});
export type ModuleChecks = z.infer<typeof ModuleChecksSchema>;

// ---------------------------------------------------------------------------
// ProblemModule — the bundle the LLM emits
// ---------------------------------------------------------------------------

export const ProblemModuleSchema = z.object({
  kind: z.string().min(1), // "inclined_plane", "pulley", "projectile"
  params: z.array(ParamSpecSchema).min(1),
  /** (p: Params) => Derived */
  solveSrc: z.string().min(1),
  /** (p: Params, derived: Derived, view: View, state?: State) => DrawCommand[] */
  renderSrc: z.string().min(1),
  /** (p: Params, derived: Derived) => StepFormula[] */
  formulasSrc: z.string().min(1),
  /** (p: Params, derived: Derived) => Trajectory */
  simulateSrc: z.string().min(1).optional(),
  steps: z.array(StepSchema).min(1),
  /** Every quantity the diagram shows. */
  quantities: z.array(QuantityDeclSchema).default([]),
  /** Names of the PrimitiveDefs render uses via `use`. */
  primitives: z.array(z.string()).default([]),
  freeBody: z.enum(["point", "extended"]).default("point"),
  checks: ModuleChecksSchema.default({ testCases: [], limitingCases: [], invariants: [], initialConditions: [], derivatives: [], proportionalities: [], directions: [], analytic: [] }),
});
export type ProblemModule = z.infer<typeof ProblemModuleSchema>;

/** Cross-field checks Zod object shape can't express. Returns a list of problems. */
export function checkModuleIntegrity(m: ProblemModule): string[] {
  const issues: string[] = [];
  const dup = (xs: string[]) => xs.filter((x, i) => xs.indexOf(x) !== i);

  for (const d of dup(m.params.map((p) => p.name))) issues.push(`duplicate param name: ${d}`);
  for (const d of dup(m.steps.map((s) => s.id))) issues.push(`duplicate step id: ${d}`);
  for (const d of dup(m.quantities.map((q) => q.id))) issues.push(`duplicate quantity id: ${d}`);
  for (const c of [...m.checks.testCases, ...m.checks.limitingCases]) {
    for (const k of Object.keys(c.params)) if (!m.params.some((p) => p.name === k)) issues.push(`check "${c.name}" sets unknown param: ${k}`);
  }

  const known = new Set([...m.params.map((p) => p.name), ...m.steps.map((s) => s.id)]);
  for (const s of m.steps) {
    for (const dep of s.depends_on) {
      if (!known.has(dep)) issues.push(`step ${s.id} depends_on unknown name: ${dep}`);
    }
  }
  return issues;
}

/** Signatures of the generated functions, for the sandbox and validator. */
export type SolveFn = (p: Params) => Derived;
export type RenderFn = (p: Params, derived: Derived, view: View, state?: State) => DrawCommand[];
export type FormulasFn = (p: Params, derived: Derived) => StepFormula[];
export type AnchorsFn = (args: Record<string, unknown>) => Record<string, Vec>;
export type ExpandFn = (args: Record<string, unknown>) => CoreCommand[];
/** `opts.dt`, when given, is the sample/integration step to use (the validator halves it to test convergence). */
export type SimulateOpts = { dt?: number };
export type SimulateFn = (p: Params, derived: Derived, opts?: SimulateOpts) => Trajectory;

/** Default param values, for starting a module. */
export function defaultParams(m: Pick<ProblemModule, "params">): Params {
  return Object.fromEntries(m.params.map((p) => [p.name, p.default]));
}
