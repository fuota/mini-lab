import { describe, expect, it } from "vitest";
import { DYN_MUTATIONS, mutateSim, rk4Module } from "./dynamicsMutations";
import { fixture, springFixture } from "./modules/fixture";
import { createNodeSandbox } from "./sandbox/node";
import { ProblemModuleSchema } from "./types";
import { validateModule } from "./validate";

const T = 20000;
const run = (m: typeof rk4Module) => validateModule(m, createNodeSandbox(m, { timeoutMs: T }));
const DYN_IDS = ["dynamics.timebase", "dynamics.continuity", "dynamics.deterministic", "dynamics.dt-refinement"];

describe("Task 19: dynamics checks accept correct trajectories", () => {
  it("the RK4 baseline passes everything, and dt-refinement really ran (not skipped)", async () => {
    const r = await run(rk4Module);
    expect(r.failures.map((f) => `${f.id}: ${f.problems.join("; ")}`)).toEqual([]);
    const refine = r.results.find((x) => x.id === "dynamics.dt-refinement")!;
    expect(refine.ok).toBe(true);
    expect(refine.note).toBeUndefined();
  });

  it("both pinned fixtures pass; their closed-form simulate is reported as not refinable, not as converged", async () => {
    for (const m of [fixture, springFixture]) {
      const r = await run(m);
      expect(r.failures.map((f) => `${f.id}: ${f.problems.join("; ")}`), m.kind).toEqual([]);
      for (const id of DYN_IDS) expect(r.results.some((x) => x.id === id), `${m.kind} ${id}`).toBe(true);
      expect(r.results.find((x) => x.id === "dynamics.dt-refinement")!.note).toMatch(/ignores opts\.dt/);
    }
  });

  it("the Tier 2 dynamics checks ran on both fixtures", async () => {
    for (const m of [fixture, springFixture]) {
      const ids = (await run(m)).results.filter((x) => x.tier === 2).map((x) => x.id);
      for (const id of ["checks.initial-conditions", "checks.derivatives", "checks.analytic", "checks.invariants"]) expect(ids, m.kind).toContain(id);
    }
  });

  it("a module without simulate skips the dynamics checks cleanly", async () => {
    const noSim = { ...fixture, simulateSrc: undefined, checks: { ...fixture.checks, initialConditions: [], derivatives: [], analytic: [] } };
    const r = await run(noSim);
    expect(r.ok).toBe(true);
  });
});

describe("Task 19: each corrupted integrator is caught by the check aimed at it", () => {
  for (const mu of DYN_MUTATIONS) {
    it(`${mu.name}  →  ${mu.catches}`, async () => {
      const bad = mutateSim(rk4Module, mu);
      const r = await run(bad);
      expect(r.ok, "a corrupted integrator must not pass").toBe(false);
      expect(r.failures.map((f) => f.id), `failed: ${r.failures.map((f) => f.id).join(", ")}`).toContain(mu.catches);
      expect(r.failures.find((f) => f.id === mu.catches)!.category).toBe("dynamics");
    });
  }

  it("every dynamics check is exercised by at least one corruption", async () => {
    const covered = new Set(DYN_MUTATIONS.map((m) => m.catches));
    for (const id of [...DYN_IDS, "checks.initial-conditions", "checks.derivatives", "checks.analytic"]) expect(covered.has(id), id).toBe(true);
  });

  it("taxonomy has a dynamics bucket", async () => {
    const r = await run(mutateSim(rk4Module, DYN_MUTATIONS[0]!));
    expect(r.taxonomy.dynamics).toBeGreaterThanOrEqual(1);
  });
});

describe("derivatives: factor", () => {
  const withDeriv = (factor: number | string) => ({ ...springFixture, checks: { ...springFixture.checks, derivatives: [{ name: "v from x", of: "x", signal: "v", tol: 1e-3, factor }] } });
  const problems = async (m: typeof springFixture) => (await run(m)).results.find((x) => x.id === "checks.derivatives")!.problems.join(" | ");

  it("factor 1 (number or expression) accepts v = dx/dt; a wrong factor is caught and named in the message", async () => {
    expect(await problems(withDeriv(1))).toBe("");
    expect(await problems(withDeriv("2 / 2"))).toBe("");
    expect(await problems(withDeriv(2))).toMatch(/2\.000 x d\(x\)\/dt/);
  });

  it("an expression that cannot be evaluated is reported as such", async () => {
    expect(await problems(withDeriv("p.nope.x"))).toContain("factor expression");
  });
});

describe("derivatives: equals (a constant law, no finite differences in the author's hands)", () => {
  const withEq = (equals: number | string) => ({ ...fixture, checks: { ...fixture.checks, derivatives: [{ name: "acceleration", of: "v", equals, factor: 1, tol: 1e-3 }] } });
  const problems = async (m: typeof fixture) => (await run(m as never)).results.find((x) => x.id === "checks.derivatives")!.problems.join(" | ");

  it("accepts d(v)/dt = g (sin θ − μ cos θ) on the incline, wherever the block slides", async () => {
    expect(await problems(withEq("9.81 * (Math.sin(p.theta * Math.PI / 180) - p.mu * Math.cos(p.theta * Math.PI / 180))") as never)).toBe("");
  });
  it("fails a wrong law and says what the rate actually is", async () => {
    expect(await problems(withEq("9.81 * Math.sin(p.theta * Math.PI / 180)") as never)).toMatch(/d\(v\)\/dt is [\d.]+, not [\d.]+: off by/);
  });
  it("an expression that cannot be evaluated is reported", async () => {
    expect(await problems(withEq("p.nope.x") as never)).toContain("equals expression");
  });
  it("the schema wants exactly one of signal and equals", async () => {
    const { ModuleChecksSchema } = await import("./types");
    expect(ModuleChecksSchema.safeParse({ derivatives: [{ name: "x", of: "v" }] }).success).toBe(false);
    expect(ModuleChecksSchema.safeParse({ derivatives: [{ name: "x", of: "v", signal: "a", equals: 1 }] }).success).toBe(false);
    expect(ModuleChecksSchema.safeParse({ derivatives: [{ name: "x", of: "v", equals: "-p.g" }] }).success).toBe(true);
  });
});

describe("derivatives: robustness found by the 2026-11-17 sweep", () => {
  /** A small self-contained module (one param, 4 grid points) whose simulate we control; only checks.derivatives is looked at. */
  const withSim = (simulateSrc: string, derivatives: object[]) => ProblemModuleSchema.parse({
    kind: "derivative_probe",
    params: [{ name: "s", label: "s", min: 1, max: 4, default: 2, unit: "" }],
    solveSrc: "(p) => ({ force: 10 * p.s })",
    renderSrc: `(p, d) => [{ kind: "arrow", from: { x: 30, y: 50 }, to: { x: 54, y: 50 }, label: "F = " + d.force.toFixed(1), id: "f" }]`,
    formulasSrc: `(p, d) => [{ stepId: "a", latex: "F = " + d.force.toFixed(2), forces: ["f"] }]`,
    simulateSrc,
    steps: [{ id: "a", goal: "force", view: "fbd", depends_on: [] }],
    quantities: [{ id: "f", label: "F", derivedKey: "force", kind: "vector", unit: "N" }],
    checks: { derivatives },
  });
  const derivs = async (m: ReturnType<typeof withSim>) => (await run(m as never)).results.find((x) => x.id === "checks.derivatives")!.problems.join(" | ");

  it("a constant signal with float noise satisfies d/dt = 0 (the noise is not a violation)", async () => {
    const m = withSim("(p) => { const n = 400, dt = 0.01, x = [], v = []; for (let i = 0; i < n; i++) { x.push(i * dt); v.push(101 + (i % 2) * 1e-13); } return { moves: true, duration: (n - 1) * dt, dt, signals: { x, v } }; }",
      [{ name: "constant velocity", of: "v", equals: 0, factor: 1, tol: 0.001 }]);
    expect(await derivs(m)).toBe("");
  });
  it("but a signal that really changes is still caught by equals: 0", async () => {
    const m = withSim("(p) => { const n = 400, dt = 0.01, x = [], v = []; for (let i = 0; i < n; i++) { x.push(i * dt); v.push(101 + 0.5 * i * dt); } return { moves: true, duration: (n - 1) * dt, dt, signals: { x, v } }; }",
      [{ name: "constant velocity", of: "v", equals: 0, factor: 1, tol: 0.001 }]);
    expect(await derivs(m)).toMatch(/d\(v\)\/dt is 0\.5/);
  });
  it("a constant law is not failed by g = 9.8 against 9.81 (0.1%)", async () => {
    const m = withSim("(p) => { const n = 400, dt = 0.01, x = [], v = []; for (let i = 0; i < n; i++) { x.push(0); v.push(-9.8 * i * dt); } return { moves: true, duration: (n - 1) * dt, dt, signals: { x, v } }; }",
      [{ name: "a = -g", of: "v", equals: -9.81, factor: 1, tol: 0.001 }]);
    expect(await derivs(m)).toBe("");
  });
  it("a module that returns a huge signal gets an ordinary report, not a call-stack overflow", async () => {
    const m = withSim("(p) => { const n = 150000, dt = 1e-5, x = [], v = []; for (let i = 0; i < n; i++) { x.push(i * dt); v.push(1); } return { moves: true, duration: (n - 1) * dt, dt, signals: { x, v } }; }",
      [{ name: "v is dx/dt", of: "x", signal: "v", factor: 1, tol: 0.001 }]);
    const r = await run(m as never);
    expect(JSON.stringify(r.results.map((x) => x.problems))).not.toMatch(/call stack/);
    expect(r.results.find((x) => x.id === "dynamics.timebase")!.ok).toBe(false); // the real defect is reported by the check meant for it
  });
});
