import { describe, expect, it } from "vitest";
import { GenerationError, generate, type Llm } from "./generate";
import { springFixture as fx } from "./modules/fixture";
import { makeLibrary, primitiveLibrary } from "./primitives";
import { checkPlan } from "./plan";
import { checksSystem, editSystem, libraryCatalog, moduleSystem, planSystem } from "./prompts";
import { createNodeSandbox } from "./sandbox/node";
import { validateModule } from "./validate";

const PROBLEM = "A 0.5 kg block on a frictionless surface is attached to a wall by a spring (k = 200 N/m), pulled 0.10 m and released. Find the period.";

const derivedKeys = [
  ["m", "mass"], ["k", "stiffness"], ["A", "amplitude"], ["b", "damping"], ["g", "gravity"], ["omega0", "angular frequency"],
  ["period", "period"], ["springForce", "spring force"], ["weight", "weight"], ["normal", "normal force"],
  ["maxSpeed", "max speed"], ["energy", "energy"], ["zeta", "damping ratio"],
].map(([key, description]) => ({ key, description, unit: "", type: "number" as const }));

const basePlan = () => ({
  kind: "spring_mass",
  summary: "spring-mass oscillator",
  dynamic: true,
  components: [
    { name: "wall", description: "", primitive: null, isNew: false },
    { name: "spring", description: "", primitive: "spring", isNew: false },
    { name: "block", description: "", primitive: null, isNew: false },
  ],
  params: fx.params,
  derived: [...derivedKeys, { key: "regime", description: "damping regime", unit: "", type: "string" as const }],
  signals: [{ name: "x", description: "displacement, starts at A", unit: "m" }, { name: "v", description: "velocity, starts at 0", unit: "m/s" }],
  quantities: fx.quantities,
  steps: fx.steps,
});
const baseModule = () => ({ solveSrc: fx.solveSrc, renderSrc: fx.renderSrc, formulasSrc: fx.formulasSrc, simulateSrc: fx.simulateSrc, primitiveDefs: [] as unknown[] });
const baseChecks = () => fx.checks;

type Replies = { plan?: unknown; module?: unknown; checks?: unknown; stop?: Partial<Record<"plan" | "module" | "checks", string>> };
/** A scripted LLM: tells the stages apart by their system prompt, returns canned JSON (or a raw string). */
function fakeLlm(over: Replies = {}) {
  const requests: { stage: string; system: string; user: string }[] = [];
  let inflight = 0, maxInflight = 0;
  const llm: Llm = async (req) => {
    const stage = req.system.includes("PLAN for an interactive") ? "plan" : req.system.includes("write the code") ? "module" : "checks";
    requests.push({ stage, system: req.system, user: req.user });
    inflight++; maxInflight = Math.max(maxInflight, inflight);
    await new Promise((r) => setTimeout(r, 5));
    inflight--;
    const body = over[stage as "plan" | "module" | "checks"] ?? { plan: basePlan(), module: baseModule(), checks: baseChecks() }[stage as "plan"];
    return { text: typeof body === "string" ? body : JSON.stringify(body), provider: "fake", model: "fake-1", stop: over.stop?.[stage as "plan"] ?? "stop" };
  };
  return { llm, requests, maxInflight: () => maxInflight };
}
const fail = async (over: Replies, library = primitiveLibrary) => {
  try { await generate(PROBLEM, { llm: fakeLlm(over).llm, library }); } catch (e) { return e as GenerationError; }
  throw new Error("expected generate() to throw");
};

describe("generate: happy path", () => {
  it("returns a module that passes the real validator, reusing the library spring", async () => {
    const r = await generate(PROBLEM, { llm: fakeLlm().llm });
    expect(r.module.kind).toBe("spring_mass");
    expect(r.module.primitives).toEqual(["spring"]);
    expect(r.reused).toEqual(["spring"]);
    expect(r.primitiveDefs).toEqual([]);
    expect(r.calls.map((c) => c.stage).sort()).toEqual(["checks", "module", "plan"]);
    const report = await validateModule(r.module, createNodeSandbox(r.module, { timeoutMs: 8000 }));
    expect(report.failures.map((f) => `${f.id}: ${f.problems.join("; ")}`)).toEqual([]);
    expect(report.checksDeclared).toBe(true);
  });

  it("keeps every call verbatim (system, user, raw text, model, stop, timing) for the attempt log", async () => {
    const r = await generate(PROBLEM, { llm: fakeLlm().llm });
    for (const c of r.calls) {
      expect(c.text.length).toBeGreaterThan(10);
      expect(c.provider).toBe("fake");
      expect(c.stop).toBe("stop");
      expect(c.ms).toBeGreaterThanOrEqual(0);
      expect(c.user).toContain(PROBLEM);
    }
  });

  it("a new primitive is returned for Tier P, and nothing is 'reused', when the library is empty", async () => {
    const lib = makeLibrary([]);
    const plan = basePlan();
    plan.components[1] = { name: "spring", description: "", primitive: "spring", isNew: true };
    const r = await generate(PROBLEM, { llm: fakeLlm({ plan, module: { ...baseModule(), primitiveDefs: [primitiveLibrary.spring] } }).llm, library: lib });
    expect(r.primitiveDefs.map((d) => d.name)).toEqual(["spring"]);
    expect(r.reused).toEqual([]);
  });

  it("a model that redefines a library primitive with the same signature is noted and the library version wins", async () => {
    const r = await generate(PROBLEM, { llm: fakeLlm({ module: { ...baseModule(), primitiveDefs: [primitiveLibrary.spring] } }).llm });
    expect(r.primitiveDefs).toEqual([]);
    expect(r.notes.join(" ")).toMatch(/redefined library primitive "spring"/);
  });
});

describe("generate: stage independence", () => {
  it("the checks call never sees the generated code; the module call never sees the checks", async () => {
    const f = fakeLlm();
    await generate(PROBLEM, { llm: f.llm });
    const checks = f.requests.find((r) => r.stage === "checks")!;
    const mod = f.requests.find((r) => r.stage === "module")!;
    for (const src of [fx.solveSrc, fx.renderSrc, fx.formulasSrc, fx.simulateSrc!]) {
      expect(checks.system + checks.user).not.toContain(src.slice(0, 60));
    }
    expect(checks.system + checks.user).not.toMatch(/solveSrc|renderSrc|Math\.sqrt\(k \/ m\)/);
    expect(mod.system + mod.user).not.toContain(fx.checks.analytic[0]!.src.slice(0, 40));
    // both receive the plan, which is the only shared contract
    expect(checks.user).toContain('"derived"');
    expect(mod.user).toContain('"derived"');
  });

  it("stages 2 and 3 run concurrently", async () => {
    const f = fakeLlm();
    await generate(PROBLEM, { llm: f.llm });
    expect(f.maxInflight()).toBe(2);
  });

  it("the plan and module prompts carry the library catalogue; the checks prompt does not need it", async () => {
    const lib = primitiveLibrary;
    expect(planSystem(lib)).toContain("spring(from:vec, to:vec, coils:number, width:number)");
    expect(moduleSystem(lib)).toContain(libraryCatalog(lib));
    expect(libraryCatalog(makeLibrary([]))).toContain("(empty)");
  });

  it("the prompts tell the model to include 0 in ranges where it is meaningful, and the checks author to stay in range", () => {
    expect(planSystem(primitiveLibrary)).toMatch(/make 0 its minimum/);
    expect(checksSystem()).toMatch(/INSIDE that param's \[min, max\]/);
  });

  it("the prompts state the rules the first real runs broke: forces semantics, vector vs scalar, p vs derived", () => {
    const m = moduleSystem(primitiveLibrary), p = planSystem(primitiveLibrary);
    expect(m).toMatch(/ONLY ids of quantities of kind "vector"/);
    expect(m).toMatch(/never scalars/);
    expect(m).toMatch(/a bare "N" fails/);
    expect(m).toMatch(/kind "scalar": do NOT draw them as vector arrows/);
    expect(m).toMatch(/p versus derived/);
    expect(p).toMatch(/ALL vectors in the problem must be the same physical kind/);
    expect(p).toMatch(/Do not declare scalars as vectors/);
  });

  it("the checks author is told the same value of g as the module (9.8 against 9.81 failed correct modules by 0.1%)", () => {
    expect(moduleSystem(primitiveLibrary)).toContain("g = 9.81");
    expect(checksSystem()).toContain("g = 9.81");
    expect(checksSystem()).toContain("never 9.8");
  });

  it("the plan prompt says an initial speed or a push makes the problem dynamic, so Play exists", () => {
    const plan = planSystem(primitiveLibrary);
    expect(plan).toMatch(/TRUE whenever the problem gives an initial speed/);
    expect(plan).toMatch(/press Play/);
  });

  it("a problem that states an initial speed cannot be planned as static (Play would not exist)", () => {
    const base = { kind: "k", summary: "s", dynamic: false, components: [{ name: "b", description: "", primitive: null, isNew: false }], params: [{ name: "m", label: "m", min: 1, max: 9, default: 5, unit: "kg" }], derived: [{ key: "w", description: "w", unit: "N", type: "number" as const }], signals: [], quantities: [], steps: [{ id: "a", goal: "g", view: "scene" as const, depends_on: [] }], freeBody: "point" as const };
    const lib = primitiveLibrary;
    expect(checkPlan(base, lib, "A block is given an initial speed of 2 m/s down a slope.").join()).toContain("Play mode would not exist");
    expect(checkPlan(base, lib, "A block is pushed so that it is initially moving down a slope.").join()).toContain("initially moving");
    expect(checkPlan({ ...base, dynamic: true, signals: [{ name: "x", description: "x", unit: "m" }] }, lib, "A block with an initial speed of 2 m/s.").join()).not.toContain("Play mode");
    // words that static problems also use do not trigger it
    for (const text of ["A copper piece is dropped into water.", "Light falls on a metal.", "An electron is accelerated through 150 V.", "A block rests on a slope."]) expect(checkPlan(base, lib, text).join(), text).not.toContain("Play mode");
  });

  it("a problem that gives an angle in degrees cannot have its angle param in radians", () => {
    const base = { kind: "k", summary: "s", dynamic: false, components: [{ name: "b", description: "", primitive: null, isNew: false }], params: [{ name: "theta", label: "Incline angle", min: 5, max: 80, default: 30, unit: "°" }], derived: [{ key: "w", description: "w", unit: "N", type: "number" as const }], signals: [], quantities: [], steps: [{ id: "a", goal: "g", view: "scene" as const, depends_on: [] }], freeBody: "point" as const };
    const rad = { ...base, params: [{ name: "theta", label: "Incline angle", min: 0.1, max: 1.4, default: 0.5236, unit: "rad" }] };
    const text = "A block rests on an incline that makes a 30° angle with the horizontal.";
    expect(checkPlan(rad, primitiveLibrary, text).join()).toContain('unit "rad"');
    expect(checkPlan(rad, primitiveLibrary, text).join()).toContain("degrees");
    expect(checkPlan(base, primitiveLibrary, text)).toEqual([]);
    expect(checkPlan(rad, primitiveLibrary, "A pendulum swings through 0.5 rad.").join()).not.toContain("degrees");
  });

  it("the prompts say params use the problem's units and angles show in degrees", () => {
    expect(planSystem(primitiveLibrary)).toContain("UNITS THE PROBLEM USES");
    expect(moduleSystem(primitiveLibrary)).toContain("never 0.52 rad");
    expect(checksSystem()).toContain("PARAMS ARE IN THE PLAN'S UNITS");
  });

  it("the edit reader gives an added motion a stated starting value, and the picture labels each thing once", () => {
    expect(editSystem()).toMatch(/choose a modest round value and STATE it/);
    expect(moduleSystem(primitiveLibrary)).toContain("LABEL EACH THING ONCE");
  });

  it("the module prompt states the validator's rules and names no physics family", () => {
    const s = moduleSystem(primitiveLibrary);
    expect(s).toMatch(/ALL THREE views/);
    expect(s).toMatch(/opts\.dt/);
    expect(s).toMatch(/PRIMITIVE RULES/);
    const words = ["incline", "pendulum", "Atwood", "Snell", "Kirchhoff", "Coulomb"];
    for (const word of words) expect(s, word).not.toContain(word);
    // the plan prompt's only family words are the mixed-domain component examples on one line
    const plan = planSystem(primitiveLibrary).split("\n").filter((l) => !l.includes("(block, incline, spring")).join("\n");
    for (const word of words) expect(plan, word).not.toContain(word);
  });
});

describe("generate: failures are reported at the stage that caused them, with the raw output", () => {
  it("not JSON", async () => {
    const e = await fail({ plan: "Sure! Here is the plan: ..." });
    expect([e.stage, e.kind]).toEqual(["plan", "malformed"]);
    expect(e.raw).toContain("Sure!");
  });

  it("cut off by the token limit", async () => {
    const e = await fail({ module: '{"solveSrc": "(p) => {', stop: { module: "length" } });
    expect([e.stage, e.kind]).toEqual(["module", "malformed"]);
    expect(e.issues[0]).toMatch(/token limit/);
  });

  it("tolerates a code fence", async () => {
    const r = await generate(PROBLEM, { llm: fakeLlm({ plan: "```json\n" + JSON.stringify(basePlan()) + "\n```" }).llm });
    expect(r.plan.kind).toBe("spring_mass");
  });

  it("plan with the wrong shape", async () => {
    const e = await fail({ plan: { ...basePlan(), params: [] } });
    expect([e.stage, e.kind]).toEqual(["plan", "schema"]);
  });

  it("plan whose quantity points at a derived key that does not exist", async () => {
    const p = basePlan();
    p.quantities = [{ ...fx.quantities[0]!, derivedKey: "nope" }, ...fx.quantities.slice(1)];
    const e = await fail({ plan: p });
    expect([e.stage, e.kind]).toEqual(["plan", "contract"]);
    expect(e.issues.join(" ")).toMatch(/derivedKey "nope"/);
  });

  it("plan that reuses a primitive the library does not have, or re-creates one it does", async () => {
    const a = basePlan(); a.components[1] = { name: "rope", description: "", primitive: "rope", isNew: false };
    expect((await fail({ plan: a })).issues.join(" ")).toMatch(/"rope" is not in the library/);
    const b = basePlan(); b.components[1] = { name: "spring", description: "", primitive: "spring", isNew: true };
    expect((await fail({ plan: b })).issues.join(" ")).toMatch(/already exists in the library/);
  });

  it("dynamic plan with no signals, static plan with signals", async () => {
    expect((await fail({ plan: { ...basePlan(), signals: [] } })).issues.join(" ")).toMatch(/no signals/);
    expect((await fail({ plan: { ...basePlan(), dynamic: false } })).issues.join(" ")).toMatch(/dynamic is false/);
  });

  it("module: simulate missing for a dynamic plan; given for a static one", async () => {
    const { simulateSrc: _, ...noSim } = baseModule();
    const e = await fail({ module: noSim });
    expect([e.stage, e.kind]).toEqual(["module", "contract"]);
    expect(e.issues.join(" ")).toMatch(/simulateSrc is missing/);
    const sp = { ...basePlan(), dynamic: false, signals: [] };
    const checks = { ...baseChecks(), initialConditions: [], derivatives: [], analytic: [] };
    expect((await fail({ plan: sp, checks })).issues.join(" ")).toMatch(/plan is static but simulateSrc/);
  });

  it("module: a new primitive is listed in the plan but not defined, or defined but not planned", async () => {
    const lib = makeLibrary([]);
    const planNew = basePlan(); planNew.components[1] = { name: "spring", description: "", primitive: "spring", isNew: true };
    expect((await fail({ plan: planNew }, lib)).issues.join(" ")).toMatch(/lists new primitive "spring" but no definition/);
    const defs = [primitiveLibrary.spring, { ...primitiveLibrary.spring, name: "wiggle" }];
    expect((await fail({ plan: planNew, module: { ...baseModule(), primitiveDefs: defs } }, lib)).issues.join(" ")).toMatch(/"wiggle" that the plan does not list as new/);
  });

  it("module: redefining a library primitive with a different signature is refused", async () => {
    const other = { ...primitiveLibrary.spring!, args: primitiveLibrary.spring!.args.slice(0, 3) };
    const e = await fail({ module: { ...baseModule(), primitiveDefs: [other] } });
    expect(e.issues.join(" ")).toMatch(/already exists in the library as spring\(/);
  });

  it("module: a primitive def with the wrong shape", async () => {
    const e = await fail({ module: { ...baseModule(), primitiveDefs: [{ name: "Bad Name", description: "x", args: [], anchorsSrc: "a", expandSrc: "e" }] } });
    expect([e.stage, e.kind]).toEqual(["module", "schema"]);
  });

  it("checks that use a name the plan never declared are a checks error, not a physics error", async () => {
    const bad = { ...baseChecks(), testCases: [{ name: "t", params: { m: 1 }, expect: { periodd: 1 } }] };
    const e = await fail({ checks: bad });
    expect([e.stage, e.kind]).toEqual(["checks", "contract"]);
    expect(e.issues.join(" ")).toMatch(/unknown derived key "periodd"/);
  });

  it("checks that set a param outside its range, or name an unknown signal, or add dynamic checks to a static problem", async () => {
    const range = { ...baseChecks(), limitingCases: [{ name: "r", params: { m: 100 }, expect: { omega0: 1 } }] };
    expect((await fail({ checks: range })).issues.join(" ")).toMatch(/outside its range/);
    const sig = { ...baseChecks(), derivatives: [{ name: "d", of: "x", signal: "vel", tol: 0.001 }] };
    expect((await fail({ checks: sig })).issues.join(" ")).toMatch(/unknown signal "vel"/);
  });

  it("a failure carries every call made so far, so it can be logged", async () => {
    const e = await fail({ checks: "nope" });
    expect(e.calls.map((c) => c.stage).sort()).toEqual(["checks", "module", "plan"]);
    expect(e).toBeInstanceOf(GenerationError);
  });
});

describe("checkChecksAgainstPlan: finite-difference invariants", () => {
  it("rejects an invariant that uses dt, and accepts one that reads samples one at a time", async () => {
    const { checkChecksAgainstPlan } = await import("./generate");
    const plan = basePlan() as never;
    const inv = (src: string) => ({ ...baseChecks(), invariants: [{ name: "n", description: "", src, tol: 1e-6 }] });
    expect(checkChecksAgainstPlan(inv("(p, d, traj) => { const dt = traj.dt; return (traj.signals.v[1] - traj.signals.v[0]) / dt; }"), plan).join()).toContain("uses the time step");
    const withParams = (params: Record<string, number | string>) => ({ ...baseChecks(), limitingCases: [{ name: "c", params, expect: {} }] });
    expect(checkChecksAgainstPlan(withParams({ k: "2 * Math.sqrt(p.nope)" }), plan).join()).toContain("p.nope");
    expect(checkChecksAgainstPlan(withParams({ k: "over damped" }), plan).join()).toContain("not valid JavaScript");
    const expectInf = { ...baseChecks(), testCases: [{ name: "inf", params: {}, expect: { x: "Infinity" } }] };
    expect(checkChecksAgainstPlan(expectInf as never, plan).join()).toContain("not a finite number");
    const badFactor = { ...baseChecks(), derivatives: [{ name: "d", of: "x", signal: "v", tol: 0.001, factor: "p.nope" }] };
    expect(checkChecksAgainstPlan(badFactor as never, plan).join()).toContain("p.nope");
    expect(checkChecksAgainstPlan(inv("(p, d, traj) => { let w = 0; for (let i = 0; i < traj.signals.x.length; i++) w = Math.max(w, Math.abs(p.k * traj.signals.x[i])); return w; }"), plan)).toEqual([]);
  });
});

describe("checkChecksAgainstPlan: proportionalities and derivative laws", () => {
  it("rejects unknown params and keys, bad expressions, and a law that names an unknown signal; accepts a good one", async () => {
    const { checkChecksAgainstPlan } = await import("./generate");
    const plan = basePlan() as never;
    const withChecks = (extra: object) => ({ ...baseChecks(), ...extra }) as never;
    const prop = (o: object) => withChecks({ proportionalities: [{ name: "p", param: "k", key: "omega0", exponent: 0.5, factor: 2, params: {}, tol: 1e-6, ...o }] });
    expect(checkChecksAgainstPlan(prop({}), plan)).toEqual([]);
    expect(checkChecksAgainstPlan(prop({ param: "nope" }), plan).join()).toContain('unknown param "nope"');
    expect(checkChecksAgainstPlan(prop({ key: "nope" }), plan).join()).toContain('unknown derived key "nope"');
    expect(checkChecksAgainstPlan(prop({ params: { m: "over damped" } }), plan).join()).toContain("not valid JavaScript");
    const eq = (o: object) => withChecks({ derivatives: [{ name: "d", of: "x", equals: "-p.k", factor: 1, tol: 0.001, ...o }] });
    expect(checkChecksAgainstPlan(eq({}), plan)).toEqual([]);
    expect(checkChecksAgainstPlan(eq({ equals: "-p.nope" }), plan).join()).toContain("p.nope");
    expect(checkChecksAgainstPlan(eq({ of: "zz" }), plan).join()).toContain('unknown signal "zz"');
  });
});

describe("checkSourceAgainstPlan: primitives", () => {
  it("rejects a render that uses a primitive the plan does not list, with the remedy, and accepts a planned one", async () => {
    const { checkSourceAgainstPlan } = await import("./generate");
    const plan = basePlan() as never;
    const src = (r: string) => ({ solveSrc: "(p) => ({})", renderSrc: r, formulasSrc: "(p, derived) => []" });
    const bad = checkSourceAgainstPlan(src("(p, derived) => [{ kind: 'use', primitive: 'ac_source', args: {}, id: 'b' }]"), plan);
    expect(bad.join()).toMatch(/uses primitive "ac_source".*core commands/);
    expect(checkSourceAgainstPlan(src("(p, derived) => [{ kind: 'line', from: {x:0,y:0}, to: {x:1,y:1} }]"), plan)).toEqual([]);
  });
});
