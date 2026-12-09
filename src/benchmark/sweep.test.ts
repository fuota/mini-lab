import { describe, expect, it } from "vitest";
import { group, resultsMarkdown, type SweepRow } from "./sweep";

const base: SweepRow = { id: "u02-routine-incline", unit: 2, role: "routine", sample: 1, ok: true, attempts: 1, attemptsToValid: 1, answersFound: 3, answersTotal: 3, disputed: [], failedCategories: {}, newPrimitives: [], reusedPrimitives: [], seconds: 20, promptHash: "abc12345", model: "m", ts: "T" };
const rows: SweepRow[] = [
  base,
  { ...base, id: "u02-twist-x", role: "twist", attempts: 3, attemptsToValid: 3, answersFound: 2, answersTotal: 3, disputed: ["checks.analytic"], failedCategories: { geometry: 1, malformed: 1 } },
  { ...base, id: "u02-new-y", role: "new-shape", ok: false, attempts: 4, attemptsToValid: null, answersFound: 0, answersTotal: 0, failedCategories: { inconsistency: 4 }, finalFailure: "validation failed: consistency.label-values" },
  { ...base, id: "u13-routine-z", unit: 13, newPrimitives: ["resistor"], reusedPrimitives: ["spring"] },
];

describe("sweep aggregation", () => {
  it("counts passes, first-attempt passes, mean attempts over passes, answers over passes, disputes and categories", () => {
    const g = group(rows.filter((r) => r.unit === 2));
    expect(g).toMatchObject({ runs: 3, passed: 2, firstAttempt: 1, meanAttempts: 2, answersFound: 5, answersTotal: 6, disputedRuns: 1 });
    expect(g.categories).toEqual({ geometry: 1, malformed: 1, inconsistency: 4 });
  });
  it("an empty group is zeros, not NaN", () => {
    expect(group([])).toMatchObject({ runs: 0, passed: 0, meanAttempts: null, answersTotal: 0 });
  });
  it("the markdown names units and tiers, lists every failed run with its reason, and records the prompt version", () => {
    const md = resultsMarkdown(rows, { date: "2026-11-16", maxAttempts: 4 });
    expect(md).toContain("| 2. Newton's laws (A) | 2/3 (67%) |");
    expect(md).toContain("| 13. DC circuits (A) | 1/1 (100%) |");
    expect(md).toContain("| Tier A | 3/4 (75%) |");
    expect(md).toContain("- `u02-new-y` (sample 1): validation failed: consistency.label-values");
    expect(md).toContain("prompt version abc12345");
    expect(md).toContain("resistor");
    expect(md).not.toContain("NaN");
  });
});
