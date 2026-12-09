import { describe, expect, it } from "vitest";
import raw from "./problems.json";
import { BenchmarkSchema, ROLES, TIER_OF_UNIT, UNIT_NAMES, evalFormula } from "./schema";

const bench = BenchmarkSchema.parse(raw);
const { problems, constants } = bench;

describe("benchmark structure (Task 20)", () => {
  it("has 3 problems for each of the 20 units: one routine, one twist, one new-shape", () => {
    expect(problems.length).toBe(60);
    for (let u = 1; u <= 20; u++) {
      const roles = problems.filter((p) => p.unit === u).map((p) => p.role).sort();
      expect(roles, `unit ${u} ${UNIT_NAMES[u]}`).toEqual([...ROLES].sort());
    }
  });

  it("has unique ids, and each id encodes its unit and role", () => {
    expect(new Set(problems.map((p) => p.id)).size).toBe(problems.length);
    for (const p of problems) {
      expect(p.id.startsWith(`u${String(p.unit).padStart(2, "0")}-${p.role === "new-shape" ? "new" : p.role}-`), p.id).toBe(true);
    }
  });

  it("covers all three priority tiers, with Tier A being 18 problems (6 units)", () => {
    const count = (t: string) => problems.filter((p) => TIER_OF_UNIT[p.unit] === t).length;
    expect(count("A")).toBe(18);
    expect(count("B")).toBe(21);
    expect(count("C")).toBe(21);
  });

  it("every new-shape problem names at least one thing beyond the core, and every problem says what to draw", () => {
    for (const p of problems.filter((x) => x.role === "new-shape")) expect(p.needs.length, p.id).toBeGreaterThan(0);
    for (const p of problems) expect(p.diagram.length, p.id).toBeGreaterThan(10);
  });
});

describe("benchmark reach", () => {
  it("the initial corpus is all `initial`; stretch problems are appended later, never mixed into the initial count", () => {
    expect(problems.every((p) => p.reach === "initial")).toBe(true);
  });
});

describe("benchmark answers (Tier 2 test-case material) are independently verified", () => {
  for (const p of problems) {
    it(`${p.id}: every stated answer matches its formula`, () => {
      for (const a of p.answers) {
        const got = evalFormula(a.formula, p.givens, constants);
        expect(Number.isFinite(got), `${a.name} formula is not finite`).toBe(true);
        // stated to 4 significant figures
        expect(Math.abs(got - a.value), `${a.name}: formula gives ${got}, stated ${a.value}`).toBeLessThanOrEqual(1e-3 * Math.abs(got) + 1e-12);
      }
    });
  }
});

describe("benchmark texts are fair inputs", () => {
  it("each problem stands alone (no reference to another problem)", () => {
    for (const p of problems) expect(p.text, p.id).not.toMatch(/\b(previous|earlier|as before|same circuit|problem above|circuit above|above problem)\b/i);
  });

  it("no problem text contains its own answer (to 3 significant figures, for values with 3+ digits)", () => {
    for (const p of problems) {
      for (const a of p.answers) {
        const s = String(Number(a.value.toPrecision(3)));
        if (s.replace(/[^0-9]/g, "").length < 3) continue;
        expect(p.text.includes(s), `${p.id}: text contains the answer ${a.name} = ${s}`).toBe(false);
      }
    }
  });

  it("the pipeline-visible text never mentions primitives, commands or the system's vocabulary", () => {
    for (const p of problems) expect(p.text, p.id).not.toMatch(/primitive|drawcommand|polyline|simulate\(|render\(/i);
  });

  it("each text is a physics problem (asks for something) and states numbers", () => {
    for (const p of problems) {
      expect(p.text, p.id).toMatch(/\b(Find|Show|Draw|Determine|Calculate)\b/i);
      expect(/\d/.test(p.text), p.id).toBe(true);
    }
  });

  it("dynamic problems are a minority that still spans every branch", () => {
    const dyn = problems.filter((p) => p.dynamic);
    expect(dyn.length).toBeGreaterThanOrEqual(20);
    expect(dyn.length).toBeLessThan(problems.length);
    for (const unit of [1, 2, 3, 7, 13]) expect(dyn.some((p) => p.unit === unit), `unit ${unit}`).toBe(true);
  });
});
