import { describe, expect, it } from "vitest";
import mainRaw from "./problems.json";
import raw from "./heldout.json";
import { BenchmarkSchema, ROLES, UNIT_NAMES, evalFormula } from "./schema";

const held = BenchmarkSchema.parse(raw);
const main = BenchmarkSchema.parse(mainRaw);
const { problems, constants } = held;

describe("held-out set structure", () => {
  it("has a routine and a twist problem for each of the 20 units", () => {
    expect(problems.length).toBe(40);
    for (let u = 1; u <= 20; u++) {
      const roles = problems.filter((p) => p.unit === u).map((p) => p.role).sort();
      expect(roles, `unit ${u} ${UNIT_NAMES[u]}`).toEqual(["routine", "twist"]);
    }
    for (const p of problems) expect(ROLES).toContain(p.role);
  });

  it("uses the main benchmark's constants unchanged", () => {
    expect(constants).toEqual(main.constants);
  });

  it("shares no id and no text with the main benchmark", () => {
    const ids = new Set(main.problems.map((p) => p.id));
    const texts = new Set(main.problems.map((p) => p.text));
    expect(new Set(problems.map((p) => p.id)).size).toBe(problems.length);
    for (const p of problems) {
      expect(ids.has(p.id), p.id).toBe(false);
      expect(texts.has(p.text), p.id).toBe(false);
    }
  });
});

describe("held-out answers are verified", () => {
  for (const p of problems) {
    it(`${p.id}: every stated answer matches its formula`, () => {
      for (const a of p.answers) {
        const got = evalFormula(a.formula, p.givens, constants);
        expect(Number.isFinite(got), `${a.name} formula is not finite`).toBe(true);
        expect(Math.abs(got - a.value), `${a.name}: formula gives ${got}, stated ${a.value}`).toBeLessThanOrEqual(1e-3 * Math.abs(got) + 1e-12);
      }
    });
  }
});

describe("held-out texts are fair inputs", () => {
  it("no text contains its own answer (3 significant figures, values with 3+ digits)", () => {
    for (const p of problems) {
      for (const a of p.answers) {
        const s = String(Number(a.value.toPrecision(3)));
        if (s.replace(/[^0-9]/g, "").length < 3) continue;
        expect(p.text.includes(s), `${p.id}: text contains the answer ${a.name} = ${s}`).toBe(false);
      }
    }
  });

  it("each text asks for something, states numbers and never names the system's vocabulary", () => {
    for (const p of problems) {
      expect(p.text, p.id).toMatch(/\b(Find|Show|Draw|Determine|Calculate)\b/i);
      expect(/\d/.test(p.text), p.id).toBe(true);
      expect(p.text, p.id).not.toMatch(/primitive|drawcommand|polyline|simulate\(|render\(/i);
      expect(p.text, p.id).not.toMatch(/\b(previous|earlier|as before|problem above)\b/i);
    }
  });
});
