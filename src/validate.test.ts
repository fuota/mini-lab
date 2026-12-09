import { describe, expect, it } from "vitest";
import { fixture } from "./modules/fixture";
import { createNodeSandbox } from "./sandbox/node";
import { validateModule } from "./validate";

describe("validator accepts the pinned fixture", () => {
  it("passes every check through the Node sandbox", async () => {
    const rt = createNodeSandbox(fixture);
    const report = await validateModule(fixture, rt);
    expect(report.failures.map((f) => `${f.id}: ${f.problems.join("; ")}`)).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.unverifiedKind).toBe(false);
    expect(report.results.length).toBeGreaterThanOrEqual(12);
  });
});
