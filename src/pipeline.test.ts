import { describe, expect, it } from "vitest";
import { checkSourceAgainstPlan, type Llm } from "./generate";
import { springFixture as fx } from "./modules/fixture";
import { feedbackFor, generateValidated } from "./pipeline";

const PROBLEM = "A 0.5 kg block on a frictionless surface is attached to a wall by a spring (k = 200 N/m), pulled 0.10 m and released. Find the period.";

const derivedKeys = [
  ["m", "mass"], ["k", "stiffness"], ["A", "amplitude"], ["b", "damping"], ["g", "gravity"], ["omega0", "angular frequency"],
  ["period", "period"], ["springForce", "spring force"], ["weight", "weight"], ["normal", "normal force"],
  ["maxSpeed", "max speed"], ["energy", "energy"], ["zeta", "damping ratio"],
].map(([key, description]) => ({ key, description, unit: "", type: "number" as const }));

const goodPlan = () => ({
  kind: "spring_mass", summary: "spring-mass oscillator", dynamic: true,
  components: [
    { name: "wall", description: "", primitive: null, isNew: false },
    { name: "spring", description: "", primitive: "spring", isNew: false },
    { name: "block", description: "", primitive: null, isNew: false },
  ],
  params: fx.params,
  derived: [...derivedKeys, { key: "regime", description: "damping regime", unit: "", type: "string" as const }],
  signals: [{ name: "x", description: "displacement", unit: "m" }, { name: "v", description: "velocity", unit: "m/s" }],
  quantities: fx.quantities, steps: fx.steps,
});
const goodModule = () => ({ solveSrc: fx.solveSrc, renderSrc: fx.renderSrc, formulasSrc: fx.formulasSrc, simulateSrc: fx.simulateSrc, primitiveDefs: [] as unknown[] });
// solve returns a wrong omega0 (physics error the problem's own test case catches)
const badModule = () => ({ ...goodModule(), solveSrc: fx.solveSrc.replace("Math.sqrt(k / m)", "Math.sqrt(k * m)") });

type Stage = "plan" | "module" | "checks";
/** Each stage replays its own queue of replies; the last one repeats. Every request is recorded. */
function scripted(q: Record<Stage, unknown[]>) {
  const used: Record<Stage, number> = { plan: 0, module: 0, checks: 0 };
  const requests: { stage: Stage; user: string }[] = [];
  const llm: Llm = async (req) => {
    const stage: Stage = req.system.includes("PLAN for an interactive") ? "plan" : req.system.includes("write the code") ? "module" : "checks";
    requests.push({ stage, user: req.user });
    const list = q[stage];
    const body = list[Math.min(used[stage]++, list.length - 1)];
    return { text: typeof body === "string" ? body : JSON.stringify(body), provider: "fake", model: "fake-1", stop: "stop" };
  };
  return { llm, requests, count: (s: Stage) => requests.filter((r) => r.stage === s).length };
}
const good = () => ({ plan: [goodPlan()], module: [goodModule()], checks: [fx.checks] });

describe("generateValidated: the loop", () => {
  it("passes on the first attempt when everything is right", async () => {
    const s = scripted(good());
    const r = await generateValidated(PROBLEM, { llm: s.llm });
    expect(r.ok).toBe(true);
    expect(r.attemptsToValid).toBe(1);
    expect(r.attempts).toHaveLength(1);
    expect(r.disputed).toEqual([]);
    expect(r.reused).toEqual(["spring"]);
    expect(s.requests).toHaveLength(3);
  });

  it("re-asks a failed plan with its own answer and the reasons, then continues", async () => {
    const broken = { ...goodPlan(), quantities: fx.quantities.map((q, i) => (i === 0 ? { ...q, derivedKey: "nope" } : q)) };
    const s = scripted({ ...good(), plan: [broken, goodPlan()] });
    const r = await generateValidated(PROBLEM, { llm: s.llm });
    expect(r.ok).toBe(true);
    expect(r.attemptsToValid).toBe(2);
    expect(r.attempts[0]!.outcomes[0]).toMatchObject({ kind: "stage-failed", stage: "plan", errorKind: "contract" });
    const retry = s.requests.filter((x) => x.stage === "plan")[1]!.user;
    expect(retry).toContain("Your previous answer");
    expect(retry).toContain("nope");
  });

  it("keeps good module code when only the checks reply is bad", async () => {
    const s = scripted({ ...good(), checks: ["not json {", fx.checks] });
    const r = await generateValidated(PROBLEM, { llm: s.llm });
    expect(r.ok).toBe(true);
    expect(r.attemptsToValid).toBe(2);
    expect(s.count("module")).toBe(1);
    expect(s.count("checks")).toBe(2);
    expect(r.attempts[1]!.stagesRun).toEqual(["checks"]);
  });

  it("feeds validator failures to a regenerated module, keeps the checks, and never leaks code to the checks stage", async () => {
    const s = scripted({ ...good(), module: [badModule(), goodModule()] });
    const r = await generateValidated(PROBLEM, { llm: s.llm });
    expect(r.ok).toBe(true);
    expect(r.attemptsToValid).toBe(2);
    expect(s.count("checks")).toBe(1);
    const first = r.attempts[0]!.outcomes.at(-1)!;
    expect(first.kind).toBe("validation-failed");
    const retry = s.requests.filter((x) => x.stage === "module")[1]!.user;
    expect(retry).toContain("Your previous answer");
    expect(retry).toMatch(/omega|angular frequency/i);
    for (const x of s.requests.filter((x) => x.stage === "checks")) expect(x.user).not.toContain("solveSrc");
  });

  it("catches a derived key the plan never declared by static scan, before running anything", async () => {
    const typo = { ...goodModule(), formulasSrc: fx.formulasSrc.replace("derived.springForce", "derived.springForse") };
    const s = scripted({ ...good(), module: [typo, goodModule()] });
    const r = await generateValidated(PROBLEM, { llm: s.llm });
    expect(r.ok).toBe(true);
    expect(r.attempts[0]!.outcomes[0]).toMatchObject({ kind: "stage-failed", stage: "module", errorKind: "contract" });
    expect(JSON.stringify(r.attempts[0]!.outcomes[0])).toContain("springForse");
  });

  it("marks a Tier 2 check that fails twice, with the module otherwise clean, as disputed (not a module failure)", async () => {
    const wrongLimit = { ...fx.checks, limitingCases: [...fx.checks.limitingCases, { name: "author mistake", params: { A: 0 }, expect: { omega0: 1 } }] };
    const s = scripted({ ...good(), checks: [wrongLimit] });
    const r = await generateValidated(PROBLEM, { llm: s.llm });
    expect(r.ok).toBe(true);
    expect(r.attemptsToValid).toBe(2);
    expect(r.disputed).toContain("checks.limiting-cases");
    expect(r.module!.checks.limitingCases).toEqual([]);
    expect(r.module!.checks.testCases.length).toBeGreaterThan(0); // the problem's own cases stay
    expect(s.count("module")).toBe(2); // regenerated once before the dispute was declared
  });

  it("lenient (the app): a Tier 2 check the model wrote is dropped on its FIRST failure and listed; the problem's own cases still fail the run", async () => {
    const wrongLimit = { ...fx.checks, limitingCases: [...fx.checks.limitingCases, { name: "author mistake", params: { A: 0 }, expect: { omega0: 1 } }] };
    const strict = await generateValidated(PROBLEM, { llm: scripted({ ...good(), checks: [wrongLimit] }).llm });
    const lenient = await generateValidated(PROBLEM, { llm: scripted({ ...good(), checks: [wrongLimit] }).llm, lenient: true });
    expect(strict.attemptsToValid).toBe(2); // strict: a check must fail twice before it is dropped
    expect(lenient.ok).toBe(true);
    expect(lenient.attemptsToValid).toBe(1); // lenient: dropped at once, and still reported
    expect(lenient.disputed).toContain("checks.limiting-cases");
    expect(lenient.module!.checks.testCases.length).toBeGreaterThan(0);
    const s = scripted({ ...good(), module: [badModule()] });
    const bad = await generateValidated(PROBLEM, { llm: s.llm, lenient: true, maxAttempts: 2 });
    expect(bad.ok).toBe(false); // a module that fails the problem's own numbers is not waved through
    expect(bad.disputed).toEqual([]);
  });

  it("a WRONG direction rule that fails correct modules twice is disputed, not fatal (the 'friction is perpendicular to the weight' case)", async () => {
    // The spring fixture's weight arrow points down and its spring-force arrow points along x: they ARE perpendicular, so this rule holds.
    // The wrong rule below says the spring force is parallel to "down", which no correct module can satisfy.
    const wrong = { ...fx.checks, directions: [{ name: "author mistake: the spring force points down", a: "force-spring", b: "down", relation: "parallel" as const, params: {}, tolDeg: 10 }] };
    const s = scripted({ ...good(), checks: [wrong] });
    const r = await generateValidated(PROBLEM, { llm: s.llm });
    expect(r.ok).toBe(true);
    expect(r.attemptsToValid).toBe(2); // failed once (not enough to call it disputed), then again
    expect(r.disputed).toEqual(["checks.directions"]);
    expect(r.module!.checks.directions).toEqual([]);
    expect(r.module!.checks.testCases.length).toBeGreaterThan(0);
  });

  it("a direction rule that fails once is NOT dropped: the module is regenerated, and a module that fixes the picture passes with the rule kept", async () => {
    const rule = { name: "the weight points down", a: "force-gravity", b: "down", relation: "parallel" as const, params: {}, tolDeg: 10 };
    // first module draws the weight arrow pointing UP; the second is the pinned (correct) one
    const upside = { ...goodModule(), renderSrc: `(p, d, v, s) => (${fx.renderSrc})(p, d, v, s).map((c) => c.kind === "arrow" && c.id === "force-gravity" ? { ...c, to: { x: c.from.x, y: 2 * c.from.y - c.to.y } } : c)` };
    const s = scripted({ ...good(), module: [upside, goodModule()], checks: [{ ...fx.checks, directions: [rule] }] });
    const r = await generateValidated(PROBLEM, { llm: s.llm });
    expect(r.ok).toBe(true);
    expect(r.disputed).toEqual([]);
    expect(r.module!.checks.directions).toHaveLength(1);
    expect(r.attemptsToValid).toBe(2);
  });

  it("counts a check as failed earlier even when Tier 1 trouble came in between", async () => {
    const wrongLimit = { ...fx.checks, limitingCases: [...fx.checks.limitingCases, { name: "author mistake", params: { A: 0 }, expect: { omega0: 1 } }] };
    const extraArrow = { ...goodModule(), renderSrc: `(p, d, v, s) => { const c = (${fx.renderSrc})(p, d, v, s); c.push({ kind: "arrow", from: { x: 50, y: 50 }, to: { x: 60, y: 50 }, id: "extra" }); return c; }` };
    const s = scripted({ ...good(), module: [extraArrow, goodModule()], checks: [wrongLimit] });
    const r = await generateValidated(PROBLEM, { llm: s.llm });
    expect(r.ok).toBe(true);
    expect(r.attemptsToValid).toBe(2);
    expect(r.disputed).toContain("checks.limiting-cases");
    // the model is told what to DO about an undeclared arrow, not only what is wrong
    expect(s.requests.filter((x) => x.stage === "module")[1]!.user).toContain("HOW TO FIX");
  });

  it("never disputes the problem's own test cases: a module that fails them fails the run", async () => {
    const s = scripted({ ...good(), module: [badModule()] });
    const r = await generateValidated(PROBLEM, { llm: s.llm, maxAttempts: 3 });
    expect(r.ok).toBe(false);
    expect(r.attemptsToValid).toBeNull();
    expect(r.attempts).toHaveLength(3);
    expect(r.disputed).toEqual([]);
  });

  it("logs every attempt with its calls, and stops at maxAttempts when a stage never recovers", async () => {
    const s = scripted({ ...good(), plan: ["garbage"] });
    const r = await generateValidated(PROBLEM, { llm: s.llm, maxAttempts: 2 });
    expect(r.ok).toBe(false);
    expect(r.attempts.map((a) => a.calls.length)).toEqual([1, 1]);
    expect(r.attempts[1]!.outcomes[0]).toMatchObject({ kind: "stage-failed", stage: "plan", errorKind: "malformed" });
  });
});

describe("checkSourceAgainstPlan", () => {
  const plan = goodPlan() as never;
  const src = (over: Partial<Record<"solveSrc" | "renderSrc" | "formulasSrc" | "simulateSrc", string>> = {}) => ({ solveSrc: fx.solveSrc, renderSrc: fx.renderSrc, formulasSrc: fx.formulasSrc, simulateSrc: fx.simulateSrc, ...over });

  it("accepts the pinned fixture", () => expect(checkSourceAgainstPlan(src(), plan)).toEqual([]));
  it("flags an unknown param and an unknown derived key, naming the field", () => {
    const out = checkSourceAgainstPlan(src({ solveSrc: "(p) => ({ omega0: Math.sqrt(p.kk / p.m) })", renderSrc: "(p, d) => [{ x: d.zzz }]" }), plan);
    expect(out).toEqual(expect.arrayContaining([expect.stringContaining("solveSrc reads p.kk"), expect.stringContaining("renderSrc reads d.zzz")]));
  });
  it("uses the function's own parameter names and ignores method calls", () => {
    const out = checkSourceAgainstPlan(src({ formulasSrc: "(par, der) => [der.period.toFixed(2), par.m.toString(), der.omega0]" }), plan);
    expect(out).toEqual([]);
  });
});
