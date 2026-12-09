import { describe, expect, it } from "vitest";
import { createNodeSandbox } from "./sandbox/node";
import { ProblemModuleSchema, type ProblemModule } from "./types";
import { validateModule } from "./validate";

/** A tiny static module with two vector kinds (force in N, velocity in m/s) whose arrows we control. */
function mod(over: { solve?: string; render?: string; quantities?: ProblemModule["quantities"]; checks?: object } = {}): ProblemModule {
  return ProblemModuleSchema.parse({
    kind: "scale_probe",
    params: [{ name: "s", label: "s", min: 1, max: 4, default: 2, unit: "" }],
    solveSrc: over.solve ?? "(p) => ({ force: 10 * p.s, speed: 3 * p.s })",
    renderSrc: over.render ?? `(p, d) => {
      const kf = 24 / d.force, kv = 24 / d.speed;
      return [
        { kind: "arrow", from: { x: 30, y: 50 }, to: { x: 30 + d.force * kf, y: 50 }, label: "F = " + d.force.toFixed(1), id: "f" },
        { kind: "arrow", from: { x: 30, y: 70 }, to: { x: 30 + d.speed * kv, y: 70 }, label: "v = " + d.speed.toFixed(1), id: "v" },
      ];
    }`,
    formulasSrc: `(p, d) => [{ stepId: "a", latex: "F = " + d.force.toFixed(2), forces: ["f"] }, { stepId: "b", latex: "v = " + d.speed.toFixed(2), forces: ["v"] }]`,
    steps: [{ id: "a", goal: "force", view: "fbd", depends_on: [] }, { id: "b", goal: "speed", view: "fbd", depends_on: [] }],
    quantities: over.quantities ?? [
      { id: "f", label: "F", derivedKey: "force", kind: "vector", unit: "N" },
      { id: "v", label: "v", derivedKey: "speed", kind: "vector", unit: "m/s" },
    ],
    checks: over.checks,
  });
}
const scaling = async (m: ProblemModule) => (await validateModule(m, createNodeSandbox(m, { timeoutMs: 8000 }))).results.find((r) => r.id === "geometry.linear-scaling")!;

describe("geometry.linear-scaling: one scale per kind of vector", () => {
  it("accepts a force arrow and a velocity arrow with different scales", async () => {
    const r = await scaling(mod());
    expect(r.problems).toEqual([]);
  });

  it("still rejects two arrows of the SAME unit with different scales", async () => {
    const m = mod({
      quantities: [{ id: "f", label: "F", derivedKey: "force", kind: "vector", unit: "N" }, { id: "v", label: "G", derivedKey: "speed", kind: "vector", unit: "N" }],
    });
    expect((await scaling(m)).problems.join()).toContain("length/magnitude");
  });

  it("treats a 1e-17 N force as a force, not a zero, so atomic-scale problems are checkable", async () => {
    const m = mod({
      solve: "(p) => ({ force: 3.2e-17 * p.s, speed: 3 * p.s })",
      render: `(p, d) => [
        { kind: "arrow", from: { x: 30, y: 50 }, to: { x: 30 + 24, y: 50 }, label: "F = " + d.force, id: "f" },
        { kind: "arrow", from: { x: 30, y: 70 }, to: { x: 30 + 24, y: 70 }, label: "v = " + d.speed.toFixed(1), id: "v" },
      ]`,
    });
    expect((await scaling(m)).problems).toEqual([]);
  });

  it("a magnitude that is zero relative to its kind must have a zero-length arrow", async () => {
    const m = mod({
      solve: "(p) => ({ force: p.s === 1 ? 0 : 10 * p.s, speed: 3 * p.s })",
      render: `(p, d) => [
        { kind: "arrow", from: { x: 30, y: 50 }, to: { x: 54, y: 50 }, label: "F = " + d.force.toFixed(1), id: "f" },
        { kind: "arrow", from: { x: 30, y: 70 }, to: { x: 30 + 24, y: 70 }, label: "v = " + d.speed.toFixed(1), id: "v" },
      ]`,
    });
    expect((await scaling(m)).problems.join()).toContain("has length");
  });

  it("a boolean derived value matches an expectation of 0 or 1", async () => {
    const m = mod({
      solve: "(p) => ({ force: 10 * p.s, speed: 3 * p.s, flag: p.s > 3 })",
      checks: { testCases: [{ name: "low s is false", params: { s: 1 }, expect: { flag: 0 } }, { name: "high s is true", params: { s: 4 }, expect: { flag: 1 } }] },
    });
    const r = (await validateModule(m, createNodeSandbox(m, { timeoutMs: 8000 }))).results.find((x) => x.id === "checks.test-cases")!;
    expect(r.problems).toEqual([]);
  });
});

describe("checks: expression-valued expectations", () => {
  const run = async (m: ProblemModule, id = "checks.test-cases") => (await validateModule(m, createNodeSandbox(m, { timeoutMs: 8000 }))).results.find((r) => r.id === id)!;

  it("evaluates the expression in the sandbox, so the arithmetic is the machine's", async () => {
    const m = mod({ checks: { testCases: [{ name: "force from s", params: { s: 3 }, expect: { force: "10 * p.s", speed: "3 * p.s" } }] } });
    expect((await run(m)).problems).toEqual([]);
  });

  it("a wrong formula fails and the message shows both the value and the formula", async () => {
    const m = mod({ checks: { testCases: [{ name: "bad formula", params: { s: 3 }, expect: { force: "20 * p.s" } }] } });
    expect((await run(m)).problems.join()).toMatch(/force = 30, expected 60 \(from 20 \* p\.s\)/);
  });

  it("an expression that cannot be evaluated is reported as such, not as a module failure of the number", async () => {
    const m = mod({ checks: { testCases: [{ name: "broken", params: { s: 3 }, expect: { force: "p.nope.x" } }] } });
    expect((await run(m)).problems.join()).toContain("could not be evaluated");
  });

  it("a case's params may be expressions over the default params, and a bad one is reported", async () => {
    const m = mod({ checks: { limitingCases: [{ name: "double the default", params: { s: "2 * p.s" }, expect: { force: "10 * p.s" } }] } });
    expect((await run(m, "checks.limiting-cases")).problems).toEqual([]);
    const bad = mod({ checks: { limitingCases: [{ name: "regime", params: { s: "p.nope.x" }, expect: { force: 1 } }] } });
    expect((await run(bad, "checks.limiting-cases")).problems.join()).toContain("param expression could not be evaluated");
  });

  it("a non-finite expectation is reported as not finite, not as malformed output", async () => {
    const m = mod({ checks: { limitingCases: [{ name: "never stops", params: { s: 3 }, expect: { force: "Infinity" } }] } });
    const msg = (await run(m, "checks.limiting-cases")).problems.join();
    expect(msg).toContain("not a finite number");
    expect(msg).not.toContain("Invalid input");
  });

  it("limiting cases take expressions too, and a boolean expectation counts as 0 or 1", async () => {
    const m = mod({
      solve: "(p) => ({ force: 10 * p.s, speed: 3 * p.s, big: p.s > 3 })",
      checks: { limitingCases: [{ name: "scales", params: { s: 4 }, expect: { force: "10 * p.s", big: true } }] },
    });
    expect((await run(m, "checks.limiting-cases")).problems).toEqual([]);
  });

  it("the plan check rejects expressions that read an unknown param or any derived value", async () => {
    const { checkChecksAgainstPlan } = await import("./generate");
    const { springPlan } = await import("./testLlm");
    const { ModuleChecksSchema } = await import("./types");
    const plan = springPlan() as never;
    const bad = ModuleChecksSchema.parse({ testCases: [{ name: "x", params: {}, expect: { period: "2 * Math.PI * Math.sqrt(p.mass / p.k)", omega0: "d.omega0 + 1" } }] });
    const issues = checkChecksAgainstPlan(bad, plan).join("\n");
    expect(issues).toContain("reads p.mass, which is not a plan param");
    expect(issues).toContain("reads derived values");
    const syntax = ModuleChecksSchema.parse({ testCases: [{ name: "s", params: {}, expect: { period: "p.m +* 2" } }] });
    expect(checkChecksAgainstPlan(syntax, plan).join()).toContain("is not valid JavaScript");
    const good = ModuleChecksSchema.parse({ testCases: [{ name: "x", params: {}, expect: { period: "2 * Math.PI * Math.sqrt(p.m / p.k)" } }] });
    expect(checkChecksAgainstPlan(good, plan)).toEqual([]);
  });
});

describe("checks: proportionalities", () => {
  const run = async (m: ProblemModule) => (await validateModule(m, createNodeSandbox(m, { timeoutMs: 8000 }))).results.find((r) => r.id === "checks.proportionalities")!;

  it("accepts a true scaling law, with an exponent other than 1 and a negative one", async () => {
    const m = mod({
      solve: "(p) => ({ force: 10 * p.s, speed: 3 * p.s, area: p.s * p.s, inv: 1 / p.s })",
      checks: { proportionalities: [
        { name: "force ~ s", param: "s", key: "force", exponent: 1 },
        { name: "area ~ s^2", param: "s", key: "area", exponent: 2 },
        { name: "inv ~ s^-1", param: "s", key: "inv", exponent: -1, factor: 1.5 },
      ] },
    });
    expect((await run(m)).problems).toEqual([]);
  });

  it("fails a law that does not hold, and the message gives both ratios", async () => {
    const m = mod({ checks: { proportionalities: [{ name: "force ~ s^2", param: "s", key: "force", exponent: 2 }] } });
    expect((await run(m)).problems.join()).toMatch(/force is not proportional to s\^2.*ratio 2\.00000, expected 4\.00000/);
  });

  it("scales DOWN when scaling up would leave the range", async () => {
    const m = mod({ checks: { proportionalities: [{ name: "from the top", param: "s", key: "force", exponent: 1, params: { s: 5 } }] } });
    expect((await run(m)).problems).toEqual([]);
  });

  it("reports an author error as a problem rather than passing silently: zero base value, nothing to scale inside the range", async () => {
    const zero = mod({ solve: "(p) => ({ force: 10 * p.s, speed: 3 * p.s, zilch: 0 })", checks: { proportionalities: [{ name: "zero", param: "s", key: "zilch", exponent: 1 }] } });
    expect((await run(zero)).problems.join()).toContain("is 0 in the base configuration");
    const nowhere = mod({ checks: { proportionalities: [{ name: "too big", param: "s", key: "force", exponent: 1, factor: 100 }] } });
    expect((await run(nowhere)).problems.join()).toContain("either way");
  });

  it("a base configuration may be an expression over the default params", async () => {
    const m = mod({ checks: { proportionalities: [{ name: "expr base", param: "s", key: "force", exponent: 1, params: { s: "p.s / 2" } }] } });
    expect((await run(m)).problems).toEqual([]);
  });
});

describe("render size: a drawing that grows with a param is rejected early, with the remedy", () => {
  const big = (n: number) => mod({ render: `(p, d) => {
      const pts = []; for (let i = 0; i < ${n}; i++) pts.push({ x: 10 + (80 * i) / ${n}, y: 50 + 10 * Math.sin(i / 7) });
      return [
        { kind: "polyline", points: pts, id: "curve" },
        { kind: "arrow", from: { x: 30, y: 20 }, to: { x: 54, y: 20 }, label: "F = " + d.force.toFixed(1), id: "f" },
        { kind: "arrow", from: { x: 30, y: 30 }, to: { x: 54, y: 30 }, label: "v = " + d.speed.toFixed(1), id: "v" },
      ];
    }` });
  const smoke = async (m: ProblemModule) => (await validateModule(m, createNodeSandbox(m, { timeoutMs: 8000 }))).results.find((r) => r.id === "malformed.smoke")!;

  it("a few hundred points is fine", async () => {
    expect((await smoke(big(500))).ok).toBe(true);
  });
  it("tens of thousands of points fail the smoke check, naming the limit and what to do", async () => {
    const r = await smoke(big(20000));
    expect(r.ok).toBe(false);
    expect(r.problems.join()).toMatch(/20004 points \(limits: 2000 commands, 10000 points\).*FIXED count/);
  });
});
