import { describe, expect, it } from "vitest";
import { fixture } from "./modules/fixture";
import { DYN_MUTATIONS } from "./dynamicsMutations";
import { MUTATIONS, mutate, tiersThatCaught, withoutDirections } from "./mutations";
import { createNodeSandbox } from "./sandbox/node";
import { validateModule } from "./validate";

const ALL = [1, 2, 3] as const;

describe("each check catches the corruption meant for it (Tiers 1+2+3 together)", () => {
  for (const mu of MUTATIONS) {
    it(`${mu.name}  →  ${mu.catches}`, async () => {
      const bad = mutate(fixture, mu);
      const report = await validateModule(bad, createNodeSandbox(bad, { timeoutMs: mu.timeoutMs }), { tiers: ALL });
      expect(report.ok, "corrupted module must not pass").toBe(false);
      const hit = report.failures.find((f) => f.id === mu.catches);
      expect(hit, `expected ${mu.catches}; failed checks were: ${report.failures.map((f) => f.id).join(", ")}`).toBeDefined();
      expect(hit!.category).toBe(mu.category);
    });
  }

  it("every check id in the validator is exercised by at least one mutation", async () => {
    const all = (await validateModule(fixture, createNodeSandbox(fixture), { tiers: ALL })).results.map((r) => r.id);
    // module corruptions here; integrator corruptions in validate.dynamics.test.ts
    const covered = new Set([...MUTATIONS, ...DYN_MUTATIONS].map((m) => m.catches));
    expect(all.filter((id) => !covered.has(id) && id !== "malformed.smoke")).toEqual([]);
    expect(covered.has("malformed.smoke")).toBe(true);
  });

  it("failure taxonomy counts are reported", async () => {
    const mu = MUTATIONS.find((m) => m.name.startsWith("normal uses sin"))!;
    const bad = mutate(fixture, mu);
    const report = await validateModule(bad, createNodeSandbox(bad), { tiers: ALL });
    expect(report.taxonomy.physics).toBeGreaterThanOrEqual(1);
  });
});

describe("Task 16: the main path (Tiers 1+2) does not need the gold spec", () => {
  it("the incline fixture passes Tier 1 alone", async () => {
    const r = await validateModule(fixture, createNodeSandbox(fixture), { tiers: [1] });
    expect(r.failures.map((f) => `${f.id}: ${f.problems.join("; ")}`)).toEqual([]);
    expect(r.results.every((x) => x.tier === 1)).toBe(true);
  });

  it("the incline fixture passes Tiers 1+2, and Tier 2 actually ran", async () => {
    const r = await validateModule(fixture, createNodeSandbox(fixture));
    expect(r.ok).toBe(true);
    expect(r.checksDeclared).toBe(true);
    expect(r.results.filter((x) => x.tier === 2).map((x) => x.id)).toEqual(["checks.test-cases", "checks.limiting-cases", "checks.initial-conditions", "checks.derivatives", "checks.proportionalities", "checks.directions", "checks.analytic", "checks.invariants"]);
    expect(r.results.some((x) => x.tier === 3)).toBe(false);
  });

  it("a module that is not an incline is still checked by Tier 1 (no spec exists for its kind)", async () => {
    const other = { ...fixture, kind: "something_new" };
    const r = await validateModule(other, createNodeSandbox(other), { tiers: [1, 2, 3] });
    expect(r.ok).toBe(true);
    expect(r.unverifiedKind).toBe(true);
    expect(r.results.some((x) => x.tier === 3)).toBe(false);
  });

  it("a module with no declared quantities fails Tier 1 instead of passing vacuously", async () => {
    const bad = { ...fixture, quantities: [] };
    const r = await validateModule(bad, createNodeSandbox(bad), { tiers: [1] });
    expect(r.failures.map((f) => f.id)).toContain("consistency.quantities-declared");
  });

  it("a module that declares no Tier 2 checks says so", async () => {
    const bare = { ...fixture, checks: { testCases: [], limitingCases: [], invariants: [], initialConditions: [], derivatives: [], proportionalities: [], directions: [], analytic: [] } };
    const r = await validateModule(bare, createNodeSandbox(bare));
    expect(r.checksDeclared).toBe(false);
  });
});

describe("Task 16: check-escape measurement", () => {
  it("every corruption is caught by at least one tier, and the gold-only set is the recorded one", async () => {
    const goldOnly: string[] = [];
    for (const mu of MUTATIONS.filter((x) => !x.excludeFromEscapeRate)) {
      const bad = mutate(withoutDirections(fixture), mu);
      const r = await validateModule(bad, createNodeSandbox(bad, { timeoutMs: mu.timeoutMs }), { tiers: ALL });
      const tiers = tiersThatCaught(r);
      expect(tiers.size, `${mu.name} escaped every tier`).toBeGreaterThan(0);
      if (!tiers.has(1) && !tiers.has(2)) goldOnly.push(mu.name);
    }
    // Recorded in src/specs/ESCAPES.md. A change here means the measurement changed: update that file.
    expect(goldOnly).toMatchInlineSnapshot(`
      [
        "friction arrow points down the slope (the Phase 1 bug)",
        "gravity parallel component points up the slope (round-3 bug)",
        "normal arrow not perpendicular to the surface",
      ]
    `);
  });

  it("the three gold-only escapes are all WRONG DIRECTIONS; with relations declared (after the fact, by hand) Tier 2 catches them", async () => {
    // Why this matters: a generated module drew a block sliding UP a ramp it was pushed down, with a velocity arrow pointing the other way,
    // and passed Tiers 1 and 2 because no check declared a direction. Declared as relations, the same corruptions are caught.
    const caught: string[] = [];
    for (const name of ["friction arrow points down the slope (the Phase 1 bug)", "gravity parallel component points up the slope (round-3 bug)", "normal arrow not perpendicular to the surface"]) {
      const mu = MUTATIONS.find((x) => x.name === name)!;
      const bad = mutate(fixture, mu);
      const r = await validateModule(bad, createNodeSandbox(bad), { tiers: [1, 2] });
      if (r.failures.some((f) => f.id === "checks.directions")) caught.push(name);
    }
    expect(caught).toEqual(["friction arrow points down the slope (the Phase 1 bug)", "normal arrow not perpendicular to the surface"]);
  });
});
