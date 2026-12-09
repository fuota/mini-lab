import { describe, expect, it } from "vitest";
import { fixture } from "./index";
import { checkModuleIntegrity, defaultParams, type Derived, type Params, type SolveFn } from "../../types";

// Trusted fixture, evaluated in-process for the Phase 0 exit check only.
// The app runtime runs generated code in the sandboxed iframe (Phase 2).
const solve = new Function(`return (${fixture.solveSrc})`)() as SolveFn;
const num = (d: Derived, k: string) => d[k] as number;

describe("fixture: schema", () => {
  it("passes integrity checks", () => expect(checkModuleIntegrity(fixture)).toEqual([]));
});

describe("fixture: solve() textbook case (5 kg, 30°, μ=0.3)", () => {
  const d = solve(defaultParams(fixture));
  it("normal = mg cosθ ≈ 42.48 N", () => expect(num(d, "normal")).toBeCloseTo(42.4785, 3));
  it("friction = μN ≈ 12.74 N", () => expect(num(d, "friction")).toBeCloseTo(12.7436, 3));
  it("acceleration = g(sinθ − μcosθ) ≈ 2.356 m/s²", () => expect(num(d, "acceleration")).toBeCloseTo(2.3563, 3));
  it("slides", () => expect(d.slides).toBe(true));
});

describe("fixture: solve() limiting cases", () => {
  const base = defaultParams(fixture);
  const at = (o: Params) => solve({ ...base, ...o });

  it("θ=0: N=mg, no acceleration, no friction needed", () => {
    const d = at({ theta: 0 });
    expect(num(d, "normal")).toBeCloseTo(5 * 9.81, 6);
    expect(num(d, "acceleration")).toBe(0);
    expect(num(d, "friction")).toBeCloseTo(0, 6);
  });
  it("μ=0: a = g sinθ", () => expect(num(at({ mu: 0 }), "acceleration")).toBeCloseTo(9.81 * Math.sin(Math.PI / 6), 6));
  it("tanθ ≤ μ: static, friction balances gravity along slope", () => {
    const d = at({ theta: 10, mu: 0.5 });
    expect(d.slides).toBe(false);
    expect(num(d, "acceleration")).toBe(0);
    expect(num(d, "friction")).toBeCloseTo(5 * 9.81 * Math.sin((10 * Math.PI) / 180), 6);
  });
  it("acceleration is independent of mass", () =>
    expect(num(at({ m: 20 }), "acceleration")).toBeCloseTo(num(at({ m: 0.5 }), "acceleration"), 9));
  it("no NaN/Infinity over the full param range", () => {
    const [m, th, mu] = ["m", "theta", "mu"].map((n) => fixture.params.find((p) => p.name === n)!);
    for (const mm of [m!.min, m!.max])
      for (const t of [th!.min, 45, th!.max])
        for (const u of [mu!.min, 0.5, mu!.max])
          for (const v of Object.values(at({ m: mm, theta: t, mu: u })))
            if (typeof v === "number") expect(Number.isFinite(v)).toBe(true);
  });
});
