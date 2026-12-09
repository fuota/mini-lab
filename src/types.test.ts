import { describe, expect, it } from "vitest";
import { fixture } from "./modules/fixture";
import { loadRuntime } from "./runtime";
import {
  CoreCommandSchema, DrawCommandSchema, ModuleChecksSchema, PrimitiveDefSchema, ProblemModuleSchema,
  QuantityDeclSchema, TrajectorySchema, checkModuleIntegrity, defaultParams,
} from "./types";

const P = { x: 0, y: 0 };

describe("Task 15: drawing vocabulary", () => {
  it("polyline is a core command; needs >= 2 points", () => {
    expect(CoreCommandSchema.safeParse({ kind: "polyline", points: [P, { x: 1, y: 1 }], id: "w" }).success).toBe(true);
    expect(CoreCommandSchema.safeParse({ kind: "polyline", points: [P], id: "w" }).success).toBe(false);
    expect(CoreCommandSchema.safeParse({ kind: "polyline", points: [P, { x: NaN, y: 1 }], id: "w" }).success).toBe(false);
  });
  it("`use` is a DrawCommand but never a core command", () => {
    const use = { kind: "use", primitive: "spring", args: { from: P }, id: "k" };
    expect(DrawCommandSchema.safeParse(use).success).toBe(true);
    expect(CoreCommandSchema.safeParse(use).success).toBe(false);
  });
});

describe("Task 15: PrimitiveDef", () => {
  const ok = { name: "spring", description: "coil", args: [{ name: "coils", type: "number" }], anchorsSrc: "(a) => ({})", expandSrc: "(a) => []" };
  it("accepts a well-formed def and rejects bad names / empty source", () => {
    expect(PrimitiveDefSchema.safeParse(ok).success).toBe(true);
    expect(PrimitiveDefSchema.safeParse({ ...ok, name: "Spring!" }).success).toBe(false);
    expect(PrimitiveDefSchema.safeParse({ ...ok, expandSrc: "" }).success).toBe(false);
    expect(PrimitiveDefSchema.safeParse({ ...ok, args: [{ name: "1bad", type: "number" }] }).success).toBe(false);
  });
});

describe("Task 15: Trajectory (signals)", () => {
  const t = { moves: true, duration: 1, dt: 0.5, signals: { x: [0, 1, 2], v: [1, 1, 1] } };
  it("accepts equal-length signals, optional events", () => {
    expect(TrajectorySchema.safeParse(t).success).toBe(true);
    expect(TrajectorySchema.safeParse({ ...t, events: [{ t: 1, name: "bottom" }] }).success).toBe(true);
  });
  it("rejects ragged, empty, or missing signals and non-positive dt", () => {
    expect(TrajectorySchema.safeParse({ ...t, signals: { x: [0, 1], v: [1] } }).success).toBe(false);
    expect(TrajectorySchema.safeParse({ ...t, signals: {} }).success).toBe(false);
    expect(TrajectorySchema.safeParse({ ...t, signals: { x: [] } }).success).toBe(false);
    expect(TrajectorySchema.safeParse({ ...t, dt: 0 }).success).toBe(false);
    expect(TrajectorySchema.safeParse({ ...t, signals: { x: [0, NaN, 1] } }).success).toBe(false);
  });
  it("a body that does not move must say why", () => {
    expect(TrajectorySchema.safeParse({ ...t, moves: false }).success).toBe(false);
    expect(TrajectorySchema.safeParse({ ...t, moves: false, reason: "balanced" }).success).toBe(true);
  });
});

describe("Task 15: quantities and checks", () => {
  it("QuantityDecl kinds are vector | scalar | curve | point", () => {
    const q = { id: "a", label: "A", derivedKey: "a", unit: "N" };
    for (const kind of ["vector", "scalar", "curve", "point"]) expect(QuantityDeclSchema.safeParse({ ...q, kind }).success).toBe(true);
    expect(QuantityDeclSchema.safeParse({ ...q, kind: "tensor" }).success).toBe(false);
  });
  it("ModuleChecks defaults to empty lists", () => {
    expect(ModuleChecksSchema.parse({})).toEqual({ testCases: [], limitingCases: [], invariants: [], initialConditions: [], derivatives: [], proportionalities: [], directions: [], analytic: [] });
  });
  it("integrity flags checks that set unknown params and duplicate quantity ids", () => {
    const bad = ProblemModuleSchema.parse({
      ...fixture,
      quantities: [...fixture.quantities, fixture.quantities[0]],
      checks: { ...fixture.checks, testCases: [{ name: "x", params: { nope: 1 }, expect: { normal: 1 } }] },
    });
    const issues = checkModuleIntegrity(bad);
    expect(issues.some((i) => i.includes("duplicate quantity id"))).toBe(true);
    expect(issues.some((i) => i.includes("unknown param: nope"))).toBe(true);
  });
});

describe("Task 15: migrated incline fixture", () => {
  const rt = loadRuntime(fixture);
  it("has no integrity issues and declares quantities that exist in derived and in render", () => {
    expect(checkModuleIntegrity(fixture)).toEqual([]);
    const p = defaultParams(fixture);
    const d = rt.solve(p);
    const ids = new Set(rt.render(p, d, "components").map((c) => ("id" in c ? c.id : "")));
    for (const q of fixture.quantities) {
      expect(typeof d[q.derivedKey], q.derivedKey).toBe("number");
      expect(ids.has(q.id), q.id).toBe(true);
    }
  });
  it("simulate returns signals that start at rest and match s = ½at²", () => {
    const p = { ...defaultParams(fixture), m: 5, theta: 30, mu: 0.3 };
    const d = rt.solve(p);
    const tr = rt.simulate!(p, d);
    expect(tr.moves).toBe(true);
    expect(tr.signals.s![0]).toBe(0);
    expect(tr.signals.v![0]).toBe(0);
    const a = d.acceleration as number;
    tr.signals.s!.forEach((s, i) => expect(s).toBeCloseTo(0.5 * a * (i * tr.dt) ** 2, 9));
    expect(tr.signals.s!.at(-1)).toBeCloseTo(2, 9); // 2 m slope
    expect(tr.events).toEqual([{ t: tr.duration, name: "reaches bottom" }]);
  });
  it("a static block gives a reason, not motion", () => {
    const p = { ...defaultParams(fixture), theta: 20, mu: 0.5 };
    const tr = rt.simulate!(p, rt.solve(p));
    expect(tr.moves).toBe(false);
    expect(tr.reason).toMatch(/does not slide/);
  });
  it("hand-declared checks hold on the fixture", () => {
    for (const c of [...fixture.checks.testCases, ...fixture.checks.limitingCases]) {
      const p = { ...defaultParams(fixture), ...(c.params as Record<string, number>) };
      const d = rt.solve(p);
      for (const [k, want] of Object.entries(c.expect)) {
        expect(d[k] as number, `${c.name}: ${k}`).toBeCloseTo(want as number, 2);
      }
    }
    for (const inv of fixture.checks.invariants) {
      const f = new Function(`return (${inv.src})`)();
      for (const p of [{ m: 5, theta: 30, mu: 0.3 }, { m: 2, theta: 20, mu: 0.5 }, { m: 9, theta: 60, mu: 0.1 }]) {
        expect(Math.abs(f(p, rt.solve(p)))).toBeLessThanOrEqual(inv.tol);
      }
    }
  });
});
