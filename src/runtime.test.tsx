import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Draw } from "./draw";
import { fixture } from "./modules/fixture";
import { loadRuntime } from "./runtime";
import { defaultParams } from "./types";
import App from "./App";

const rt = loadRuntime(fixture);
const arrow = (cmds: ReturnType<typeof rt.render>, id: string) =>
  cmds.find((c) => c.kind === "arrow" && c.id === id) as Extract<ReturnType<typeof rt.render>[number], { kind: "arrow" }>;
const p = defaultParams(fixture);

describe("Phase 1 runtime on the fixture", () => {
  for (const step of fixture.steps) {
    it(`step ${step.id} (${step.view}) renders SVG with the three force arrows`, () => {
      const svg = renderToStaticMarkup(<Draw commands={rt.render(p, rt.solve(p), step.view)} />);
      for (const id of ["force-gravity", "force-normal", "force-friction"]) expect(svg).toContain(`data-id="${id}"`);
    });
  }

  it("formulas cover every step id they reference", () => {
    const ids = new Set(fixture.steps.map((s) => s.id));
    for (const f of rt.formulas(p, rt.solve(p))) expect(ids.has(f.stepId)).toBe(true);
  });

  it("diagram label equals the derived value", () => {
    const d = rt.solve(p);
    const arrow = rt.render(p, d, "scene").find((c) => c.kind === "arrow" && c.id === "force-normal");
    expect(arrow && "label" in arrow && arrow.label).toContain((d.normal as number).toFixed(2));
  });

  it("App renders without throwing", () => {
    expect(renderToStaticMarkup(<App />)).toContain("Mini-Lab");
  });
});

import { layoutLabels } from "./labels";

describe("fixes found by eye (regression tests)", () => {
  const at = (o: Record<string, number>) => { const q = { ...p, ...o }; return { q, d: rt.solve(q) }; };

  it("friction arrow points UP the slope, sliding and static", () => {
    for (const o of [{ theta: 30, mu: 0.3 }, { theta: 10, mu: 0.5 }]) {
      const { q, d } = at(o);
      const a = arrow(rt.render(q, d, "fbd"), "force-friction");
      const dir = { x: a.to.x - a.from.x, y: a.to.y - a.from.y };
      const th = (q.theta! * Math.PI) / 180;
      expect(dir.x * Math.cos(th) + dir.y * Math.sin(th)).toBeGreaterThan(0); // component along +up-slope
    }
  });

  it("every printed formula is true: friction line RHS matches its stated expression", () => {
    const { q, d } = at({ theta: 30, mu: 0.3 });
    const line = rt.formulas(q, d).find((f) => f.stepId === "friction")!.latex;
    expect(line).toContain("\\mu N");
    expect(line).toContain((d.friction as number).toFixed(2));
  });

  it("fbd and components views draw axes with labels", () => {
    for (const v of ["fbd", "components"] as const) {
      const cmds = rt.render(p, rt.solve(p), v);
      expect(cmds.filter((c) => c.kind === "line").length).toBeGreaterThanOrEqual(2);
      expect(cmds.filter((c) => c.kind === "text").length).toBeGreaterThanOrEqual(2);
    }
  });

  it("arrows paint above shapes even when generated order is wrong (scene)", () => {
    const svg = renderToStaticMarkup(<Draw commands={rt.render(p, rt.solve(p), "scene")} />);
    expect(svg.indexOf('data-id="incline"')).toBeLessThan(svg.indexOf('data-id="force-gravity"'));
    expect(svg.indexOf('data-id="block"')).toBeLessThan(svg.indexOf('data-id="force-friction"'));
  });

  it("identical-vector labels (N vs mg cosθ) do not overlap", () => {
    const placed = layoutLabels([
      { key: "a", text: "N = 47.3 N", x: 30, y: 30, dirX: -1 },
      { key: "b", text: "mg cosθ = 47.3 N", x: 30, y: 30, dirX: -1 },
    ]);
    const [a, b] = placed as [typeof placed[number], typeof placed[number]];
    expect(Math.abs(a.y - b.y)).toBeGreaterThanOrEqual(a.h * 0.95);
  });
});

import { ghostForces } from "./reveal";
import { LABEL_BOUNDS } from "./labels";

describe("layout over the full param range", () => {
  const spec = (n: string) => fixture.params.find((q) => q.name === n)!;
  const grid = (n: string) => { const s = spec(n); return [s.min, (s.min + s.max) / 2, s.max, s.default]; };
  const views = ["scene", "fbd", "components"] as const;
  const points = (c: ReturnType<typeof rt.render>[number]) =>
    "points" in c ? c.points : "from" in c ? [c.from, c.to] : "center" in c ? [c.center] : "at" in c ? [c.at] : [];

  it("all geometry stays inside the 0–100 viewBox (was a known defect)", () => {
    let bad = 0;
    for (const m of grid("m")) for (const th of grid("theta")) for (const mu of grid("mu")) for (const v of views) {
      const q = { m, theta: th, mu }; const d = rt.solve(q);
      for (const c of rt.render(q, d, v)) for (const pt of points(c)) if (pt.x < 0 || pt.x > 100 || pt.y < 0 || pt.y > 100) bad++;
    }
    expect(bad).toBe(0);
  });

  it("arrow length is linear in force magnitude, one scale for every force and view", () => {
    const len = (a: { from: { x: number; y: number }; to: { x: number; y: number } }) => Math.hypot(a.to.x - a.from.x, a.to.y - a.from.y);
    for (const m of [1, 5, 50]) {
    let scale: number | undefined; // one scale per param point, shared by forces and views
    for (const v of views) {
      const q = { ...p, m, theta: 35, mu: 0.2 }; const d = rt.solve(q);
      const forces: Record<string, number> = { "force-gravity": d.weight as number, "force-normal": d.normal as number, "force-friction": d.friction as number };
      for (const [id, mag] of Object.entries(forces)) {
        const k = len(arrow(rt.render(q, d, v), id)) / mag;
        scale ??= k; expect(k).toBeCloseTo(scale, 9);
      }
    }
    }
  });

  it("weight arrow: 0 at m=0, ≥12 for any m>0, grows with mass, 32 at the 50 kg limit", () => {
    const wlen = (m: number) => {
      const q = { ...p, m, theta: 30, mu: 0.3 }; const d = rt.solve(q);
      const a = arrow(rt.render(q, d, "fbd"), "force-gravity");
      return Math.hypot(a.to.x - a.from.x, a.to.y - a.from.y);
    };
    expect(wlen(0)).toBe(0);
    expect(wlen(0.1)).toBeGreaterThanOrEqual(12);
    expect(wlen(5)).toBeGreaterThan(wlen(0.1));
    expect(wlen(50)).toBeGreaterThan(wlen(5));
    expect(wlen(50)).toBeCloseTo(32, 6);
  });

  it("the largest possible force draws at exactly the padded maximum, never beyond", () => {
    const q = { m: 50, theta: 0, mu: 0 }; const d = rt.solve(q);
    const a = arrow(rt.render(q, d, "fbd"), "force-gravity");
    expect(Math.hypot(a.to.x - a.from.x, a.to.y - a.from.y)).toBeCloseTo(32, 6);
  });

  it("the incline is centred in the scene view", () => {
    for (const th of [10, 30, 60, 80]) {
      const q = { ...p, theta: th }; const poly = rt.render(q, rt.solve(q), "scene").find((c) => c.kind === "polygon")!;
      const xs = "points" in poly ? poly.points.map((v) => v.x) : [], ys = "points" in poly ? poly.points.map((v) => v.y) : [];
      expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(50, 6);
      expect((Math.min(...ys) + Math.max(...ys)) / 2).toBeCloseTo(50, 6);
    }
  });
});

describe("reveal: forces appear when their step computes them", () => {
  const order = fixture.steps.map((s) => s.id);
  const fm = () => rt.formulas(p, rt.solve(p));
  it("setup: every force is a ghost", () =>
    expect(ghostForces(fm(), order, "setup")).toEqual(new Set(["force-gravity", "force-normal", "force-friction", "force-gravity-parallel", "force-gravity-perp"])));
  it("normal-force step: gravity and normal revealed, friction and components still ghosts", () => {
    const g = ghostForces(fm(), order, "normal-force");
    expect(g.has("force-gravity")).toBe(false);
    expect(g.has("force-normal")).toBe(false);
    expect(g.has("force-friction")).toBe(true);
    expect(g.has("force-gravity-parallel")).toBe(true);
  });
  it("resolve-weight step: components revealed, nothing left hidden", () =>
    expect(ghostForces(fm(), order, "resolve-weight").size).toBe(0));
  it("ghost arrows render faint with no value label; revealed ones keep theirs", () => {
    const svg = renderToStaticMarkup(<Draw commands={rt.render(p, rt.solve(p), "fbd")} ghost={new Set(["force-friction"])} />);
    expect(svg).toContain('data-id="force-friction"');
    expect(svg).toContain('data-ghost="true"');
    expect(svg).not.toContain("f = "); // not in the picture, and not in the text alternative either
    expect(svg).toContain("N = ");
  });
});

describe("label clamping", () => {
  it("labels near the edges are pulled inside the canvas", () => {
    const [l, r] = layoutLabels([
      { key: "l", text: "N = 80.1 N", x: 2, y: 50, dirX: -1 },
      { key: "r", text: "mg sinθ = 34.0 N", x: 97, y: 50, dirX: 1 },
    ]) as [ReturnType<typeof layoutLabels>[number], ReturnType<typeof layoutLabels>[number]];
    expect(l.x - l.w).toBeGreaterThanOrEqual(LABEL_BOUNDS.x0 - 1e-9);
    expect(r.x + r.w).toBeLessThanOrEqual(LABEL_BOUNDS.x1 + 1e-9);
  });
});
