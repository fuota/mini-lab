import { describe, expect, it } from "vitest";
import { createNodeSandbox } from "./sandbox/node";
import { ProblemModuleSchema, type ProblemModule } from "./types";
import { validateModule } from "./validate";


type Over = { formulas?: string; simulate?: string; render?: string; steps?: ProblemModule["steps"]; quantities?: ProblemModule["quantities"]; checks?: object; freeBody?: "point" | "extended"; dynamic?: boolean };

/** A sliding body on a slope drawn by `render`: the module's own physics is a plain number, the checks are about the drawing. */
function mod(o: Over = {}): ProblemModule {
  return ProblemModuleSchema.parse({
    kind: "presentation_probe",
    params: [{ name: "s", label: "s", min: 1, max: 4, default: 2, unit: "" }],
    solveSrc: "(p) => ({ w: 10 * p.s, n: 8 * p.s, f: 3 * p.s })",
    renderSrc: o.render ?? FBD_RENDER,
    formulasSrc: o.formulas ?? `(p, d) => [{ stepId: "w", latex: "W = " + d.w.toFixed(2), forces: ["w"] }, { stepId: "n", latex: "N = " + d.n.toFixed(2), forces: ["n"] }, { stepId: "f", latex: "f = " + d.f.toFixed(2), forces: ["f"] }]`,
    ...(o.simulate ? { simulateSrc: o.simulate } : o.dynamic ? { simulateSrc: `(p, d, opts) => ({ moves: true, duration: 1, dt: 0.1, signals: { x: Array.from({ length: 11 }, (_, i) => i * 0.1) } })` } : {}),
    steps: o.steps ?? [{ id: "w", goal: "weight", view: "scene", depends_on: [] }, { id: "n", goal: "normal", view: "fbd", depends_on: [] }, { id: "f", goal: "friction", view: "fbd", depends_on: [] }],
    quantities: o.quantities ?? [
      { id: "w", label: "W", derivedKey: "w", kind: "vector", unit: "N" },
      { id: "n", label: "N", derivedKey: "n", kind: "vector", unit: "N" },
      { id: "f", label: "f", derivedKey: "f", kind: "vector", unit: "N" },
    ],
    freeBody: o.freeBody,
    checks: o.checks,
  });
}

/** scene: a body with arrows around it and a ground line; fbd and components: just the one point with all arrows from it. */
const FBD_RENDER = `(p, d, view, state) => {
  const k = 24 / d.w;
  const here = view === "scene" ? { x: 40, y: 40 } : { x: 50, y: 50 };
  const out = [];
  if (view === "scene") out.push({ kind: "line", from: { x: 5, y: 30 }, to: { x: 95, y: 30 } }, { kind: "rect", center: here, w: 6, h: 6, rotation: 0, id: "block" });
  out.push({ kind: "arrow", from: here, to: { x: here.x, y: here.y - d.w * k }, label: "W = " + d.w.toFixed(1) + " N", id: "w" });
  out.push({ kind: "arrow", from: here, to: { x: here.x, y: here.y + d.n * k }, label: "N = " + d.n.toFixed(1) + " N", id: "n" });
  out.push({ kind: "arrow", from: here, to: { x: here.x + d.f * k, y: here.y }, label: "f = " + d.f.toFixed(1) + " N", id: "f" });
  return out;
}`;

const run = async (m: ProblemModule, lenient = false) => validateModule(m, createNodeSandbox(m, { timeoutMs: 8000 }), { tiers: [1, 2], lenient });
const check = async (m: ProblemModule, id: string) => {
  const rep = await run(m);
  const r = rep.results.find((x) => x.id === id);
  if (!r) throw new Error(`check ${id} did not run; the module failed earlier: ${rep.failures.map((f) => `${f.id}: ${f.problems.join("; ")}`).join(" | ")}`);
  return r;
};

describe("geometry.free-body: several forces get a free-body diagram of their own", () => {
  it("accepts a scene plus a free-body view whose forces all start at one point", async () => {
    expect((await check(mod(), "geometry.free-body")).problems).toEqual([]);
  });

  it("rejects forces drawn with no step using the free-body view (the 80° rebuild: every step was 'scene')", async () => {
    const scenes = mod({ steps: [{ id: "w", goal: "weight", view: "scene", depends_on: [] }, { id: "n", goal: "normal", view: "scene", depends_on: [] }, { id: "f", goal: "friction", view: "scene", depends_on: [] }] });
    const r = await check(scenes, "geometry.free-body");
    expect(r.ok).toBe(false);
    expect(r.problems.join()).toContain('no step uses the "fbd" view');
  });

  it("rejects an fbd step whose picture is the scene again (the view argument was ignored)", async () => {
    const same = mod({ render: `(p, d, view) => { const here = { x: 40, y: 40 }; return [{ kind: "rect", center: here, w: 6, h: 6, rotation: 0, id: "block" }, { kind: "arrow", from: here, to: { x: 40, y: 30 }, label: "W = " + d.w.toFixed(1) + " N", id: "w" }, { kind: "arrow", from: here, to: { x: 40, y: 50 }, label: "N = " + d.n.toFixed(1) + " N", id: "n" }, { kind: "arrow", from: here, to: { x: 52, y: 40 }, label: "f = " + d.f.toFixed(1) + " N", id: "f" }]; }` });
    const r = await check(same, "geometry.free-body");
    expect(r.problems.join()).toContain("identical to the scene view");
  });

  it("rejects force arrows that start at different points in the free-body view, unless the body is declared extended", async () => {
    const spread = `(p, d, view) => {
      const k = 24 / d.w, tail = (x, y) => view === "scene" ? { x, y } : { x: x + 10, y: y + 10 };
      return [{ kind: "arrow", from: tail(40, 40), to: { x: 40 + (view === "scene" ? 0 : 10), y: 20 + (view === "scene" ? 0 : 10) }, label: "W = " + d.w.toFixed(1) + " N", id: "w" },
        { kind: "arrow", from: tail(60, 40), to: { x: 60 + (view === "scene" ? 0 : 10), y: 60 + (view === "scene" ? 0 : 10) }, label: "N = " + d.n.toFixed(1) + " N", id: "n" },
        { kind: "arrow", from: tail(50, 50), to: { x: 70 + (view === "scene" ? 0 : 10), y: 50 + (view === "scene" ? 0 : 10) }, label: "f = " + d.f.toFixed(1) + " N", id: "f" }];
    }`;
    expect((await check(mod({ render: spread }), "geometry.free-body")).problems.join()).toContain("start at different points");
    expect((await check(mod({ render: spread, freeBody: "extended" }), "geometry.free-body")).problems).toEqual([]);
  });

  it("does not apply to a problem with fewer than two forces", async () => {
    const one = mod({ quantities: [{ id: "w", label: "W", derivedKey: "w", kind: "vector", unit: "N" }], steps: [{ id: "w", goal: "weight", view: "scene", depends_on: [] }] });
    expect((await check(one, "geometry.free-body")).problems).toEqual([]);
  });
});

describe("presentation.readout-block: the picture is not a parameter dump", () => {
  const withText = (lines: string[], dx = 0) => `(p, d, view) => { const out = JSON.parse(JSON.stringify(${JSON.stringify([])})); return (${FBD_RENDER})(p, d, view).concat(${JSON.stringify(lines)}.map((t, i) => ({ kind: "text", at: { x: 70 + i * ${dx}, y: 90 - 5 * i }, content: t }))); }`;
  it("rejects four or more 'name = value' lines in one column", async () => {
    const r = await check(mod({ render: withText(["m = 5.0 kg", "μ = 0.30", "θ = 30.0°", "a = 2.35 m/s²"]) }), "presentation.readout-block");
    expect(r.ok).toBe(false);
    expect(r.problems.join()).toContain("stacked in one column");
  });
  it("accepts three such lines, and axis tick numbers stacked in a column", async () => {
    expect((await check(mod({ render: withText(["m = 5.0 kg", "μ = 0.30", "θ = 30.0°"]) }), "presentation.readout-block")).problems).toEqual([]);
    expect((await check(mod({ render: withText(["0", "5", "10", "15", "20"]) }), "presentation.readout-block")).problems).toEqual([]);
  });
  it("accepts the same lines spread over different places (labels next to what they label)", async () => {
    expect((await check(mod({ render: withText(["R1 = 4 Ω", "R2 = 8 Ω", "R3 = 6 Ω", "R4 = 2 Ω"], 12) }), "presentation.readout-block")).problems).toEqual([]);
  });
});

describe("checks.directions: relations that hold however the picture is oriented", () => {
  // A block that moves along (dirx, diry) as the signal grows, with an arrow along that direction and a friction arrow against it.
  const sliding = (dirx: number, diry: number) => `(p, d, view, state) => {
    const s = state && typeof state.x === "number" ? state.x * 20 : 0;
    const c = { x: 50 + ${dirx} * s, y: 50 + ${diry} * s };
    return [{ kind: "rect", center: c, w: 5, h: 5, rotation: 0, id: "block" },
      { kind: "arrow", from: c, to: { x: c.x + ${dirx} * 12, y: c.y + ${diry} * 12 }, label: "W = " + d.w.toFixed(1) + " N", id: "w" },
      { kind: "arrow", from: c, to: { x: c.x - ${dirx} * 8, y: c.y - ${diry} * 8 }, label: "f = " + d.f.toFixed(1) + " N", id: "f" },
      { kind: "arrow", from: c, to: { x: c.x + 3, y: c.y }, label: "N = " + d.n.toFixed(1) + " N", id: "n" }];
  }`;
  const onlyForces = [{ id: "w", label: "W", derivedKey: "w", kind: "vector" as const, unit: "N" }, { id: "n", label: "N", derivedKey: "n", kind: "vector" as const, unit: "N" }, { id: "f", label: "f", derivedKey: "f", kind: "vector" as const, unit: "N" }];
  const steps = [{ id: "w", goal: "weight", view: "scene" as const, depends_on: [] }, { id: "n", goal: "normal", view: "scene" as const, depends_on: [] }, { id: "f", goal: "friction", view: "scene" as const, depends_on: [] }];
  const dirs = (...d: object[]) => ({ directions: d });
  const m = (dirx: number, diry: number, relations: object[]) => mod({ render: sliding(dirx, diry), dynamic: true, steps, quantities: onlyForces, checks: dirs(...relations) });
  const downhill = [{ name: "slides down", a: "motion", b: "down", relation: "toward" }, { name: "friction opposes the motion", a: "f", b: "motion", relation: "antiparallel" }, { name: "the arrow along the motion", a: "w", b: "motion", relation: "parallel" }];

  it("accepts a block moving down a slope that rises to the right, and one that rises to the left (orientation does not matter)", async () => {
    for (const [dx, dy] of [[-0.866, -0.5], [0.866, -0.5]] as const) expect((await check(m(dx, dy, downhill), "checks.directions")).problems).toEqual([]);
  });

  it("rejects a block that moves UP when the problem says it slides down (the generated 'pushed down' module)", async () => {
    const r = await check(m(0.866, 0.5, [downhill[0]!]), "checks.directions");
    expect(r.ok).toBe(false);
    expect(r.problems.join()).toContain("slides down");
  });

  it("rejects a friction arrow that points along the motion, and a velocity arrow that does not", async () => {
    const wrong = mod({ render: `(p, d, view, state) => { const s = state && typeof state.x === "number" ? state.x * 20 : 0; const c = { x: 50 - 0.866 * s, y: 50 - 0.5 * s };
      return [{ kind: "rect", center: c, w: 5, h: 5, rotation: 0, id: "block" }, { kind: "arrow", from: c, to: { x: c.x - 10, y: c.y - 6 }, label: "W = " + d.w.toFixed(1) + " N", id: "w" },
        { kind: "arrow", from: c, to: { x: c.x - 8, y: c.y - 5 }, label: "f = " + d.f.toFixed(1) + " N", id: "f" }, { kind: "arrow", from: c, to: { x: c.x + 3, y: c.y }, label: "N = " + d.n.toFixed(1) + " N", id: "n" }]; }`,
      dynamic: true, steps, quantities: onlyForces, checks: dirs({ name: "friction opposes the motion", a: "f", b: "motion", relation: "antiparallel" }, { name: "weight arrow points down", a: "w", b: "down", relation: "parallel" }) });
    const r = await check(wrong, "checks.directions");
    expect(r.problems.join("\n")).toContain("friction opposes the motion");
    expect(r.problems.join("\n")).toContain("weight arrow points down");
  });

  it("finds a relation's arrows in whichever view draws them, unless the declaration names a view", async () => {
    // arrows exist only in the free-body view (the scene draws just the body), as in the spring fixture
    const fbdOnly = mod({ render: `(p, d, view) => view === "scene" ? [{ kind: "rect", center: { x: 50, y: 50 }, w: 6, h: 6, rotation: 0, id: "block" }] : [{ kind: "arrow", from: { x: 50, y: 50 }, to: { x: 50, y: 40 }, label: "W = " + d.w.toFixed(1) + " N", id: "w" }, { kind: "arrow", from: { x: 50, y: 50 }, to: { x: 50, y: 60 }, label: "N = " + d.n.toFixed(1) + " N", id: "n" }, { kind: "arrow", from: { x: 50, y: 50 }, to: { x: 58, y: 50 }, label: "f = " + d.f.toFixed(1) + " N", id: "f" }]`, steps, quantities: onlyForces,
      checks: dirs({ name: "weight down", a: "w", b: "down", relation: "parallel" }) });
    expect((await check(fbdOnly, "checks.directions")).problems).toEqual([]);
    const pinned = mod({ ...{ render: fbdOnly.renderSrc }, steps, quantities: onlyForces, checks: dirs({ name: "weight down in the scene", a: "w", b: "down", relation: "parallel", view: "scene" }) });
    expect((await check(pinned, "checks.directions")).problems.join()).toContain('no arrow "w" in the scene view');
  });

  it("reports an arrow that is not drawn, and skips what cannot be wrong (a zero-length arrow, a body that does not move)", async () => {
    expect((await check(mod({ checks: dirs({ name: "x", a: "ghost", b: "down", relation: "parallel" }) }), "checks.directions")).problems.join()).toContain('no arrow "ghost"');
    const zero = mod({ render: `(p, d, view) => [{ kind: "arrow", from: { x: 50, y: 50 }, to: { x: 50, y: 50 }, label: "W = 0.0 N", id: "w" }, { kind: "arrow", from: { x: 50, y: 50 }, to: { x: 60, y: 50 }, label: "N = " + d.n.toFixed(1) + " N", id: "n" }, { kind: "arrow", from: { x: 50, y: 50 }, to: { x: 50, y: 40 }, label: "f = " + d.f.toFixed(1) + " N", id: "f" }]`, checks: dirs({ name: "weight down", a: "w", b: "down", relation: "parallel" }, { name: "moves", a: "motion", b: "down", relation: "toward" }), steps, quantities: onlyForces });
    expect((await check(zero, "checks.directions")).problems).toEqual([]);
  });
});


describe("geometry.bounds says by how much and which way, worst case first", () => {
  it("names the largest overshoot with its direction and size, so a model can fix it in one step", async () => {
    // the weight arrow ends 8.5 units below the bottom edge at every param value
    const low = mod({ render: `(p, d, view) => { const k = 24 / d.w; const here = { x: 50, y: 15.5 };
      return [{ kind: "arrow", from: here, to: { x: here.x, y: here.y - 24 }, label: "W = " + d.w.toFixed(1) + " N", id: "w" },
        { kind: "arrow", from: here, to: { x: here.x, y: here.y + 8 }, label: "N = " + d.n.toFixed(1) + " N", id: "n" },
        { kind: "arrow", from: here, to: { x: here.x + 6, y: here.y }, label: "f = " + d.f.toFixed(1) + " N", id: "f" }]; }` });
    const r = (await run(low)).results.find((x) => x.id === "geometry.bounds")!;
    expect(r.ok).toBe(false);
    expect(r.problems[0]).toMatch(/^LARGEST OVERSHOOT: arrow w ends 8\.5 below the bottom edge/);
    expect(r.problems.join("\n")).toContain("(8.5 below the bottom edge)");
  });
});


describe("dynamics.render-state: the message names what is probably wrong, not only that the picture is still", () => {
  const sim = `(p, d, opts) => ({ moves: true, duration: 1, dt: 0.1, signals: { x: Array.from({ length: 11 }, (_, i) => i * 0.1) } })`;
  const forces = [{ id: "w", label: "W", derivedKey: "w", kind: "vector" as const, unit: "N" }];
  const steps = [{ id: "w", goal: "weight", view: "scene" as const, depends_on: [] }];
  // the body's centre is clamped into [30,70]; its natural position is below 30, so the clamp holds it still for every state
  const clamped = `(p, d, view, state) => { const s = state && typeof state.x === "number" ? state.x : 0; const cy = Math.min(70, Math.max(30, 22 + 3 * s)); return [{ kind: "rect", center: { x: 50, y: cy }, w: 6, h: 6, rotation: 0, id: "block" }, { kind: "arrow", from: { x: 50, y: cy }, to: { x: 50, y: cy - 10 }, label: "W = " + d.w.toFixed(1) + " N", id: "w" }]; }`;
  it("lists the clamp first among the likely causes, with how much the signals changed", async () => {
    const m = mod({ render: clamped, simulate: sim, steps, quantities: forces });
    const r = (await run(m)).results.find((x) => x.id === "dynamics.render-state")!;
    expect(r.ok).toBe(false);
    expect(r.problems[0]).toContain("x: 0 → 1");
    expect(r.problems[0]).toMatch(/Common causes, most likely first: the moving body's position is clamped/);
    expect(r.problems[0]).toContain("moves:false with a reason");
  });
});


describe("checks.proportionalities: exponent 0 states independence", () => {
  const prop = (exponent: number) => mod({ checks: { proportionalities: [{ name: "n does not depend on s", param: "s", key: "n", exponent }] } });
  it("passes when the key really does not depend on the param, and fails when it does", async () => {
    // solve returns n = 8 * p.s: it DOES depend on s, so independence must fail and exponent 1 must pass
    const dependent = (await run(prop(0))).results.find((x) => x.id === "checks.proportionalities")!;
    expect(dependent.ok).toBe(false);
    expect(dependent.problems.join()).toContain("should not depend on s");
    expect((await run(prop(1))).results.find((x) => x.id === "checks.proportionalities")!.problems).toEqual([]);
    const flat = ProblemModuleSchema.parse({ ...prop(0), solveSrc: "(p) => ({ w: 10 * p.s, n: 8, f: 3 * p.s })" });
    expect((await run(flat)).results.find((x) => x.id === "checks.proportionalities")!.problems).toEqual([]);
  });
});


describe("presentation.duplicate-label: one label per thing", () => {
  const arcWith = (arcLabel: string, extra: string) => `(p, d, view) => { const out = (${FBD_RENDER})(p, d, view); out.push({ kind: "angleArc", at: { x: 20, y: 20 }, startDeg: 0, endDeg: 30, label: ${JSON.stringify(arcLabel)} }); ${extra} return out; }`;
  const dup = (m: ProblemModule) => run(m).then((r) => r.results.find((x) => x.id === "presentation.duplicate-label")!);
  it("rejects a bare symbol on the arc with the same symbol and its value as text (the doubled θ)", async () => {
    const r = await dup(mod({ render: arcWith("θ", `out.push({ kind: "text", at: { x: 40, y: 12 }, content: "θ = 30.00°" });`) }));
    expect(r.ok).toBe(false);
    expect(r.problems[0]).toContain('labelled twice: "θ" on its arc and "θ = 30.00°" as text');
  });
  it("accepts the value on the arc alone, and axis names that merely share a letter with a labelled quantity", async () => {
    expect((await dup(mod({ render: arcWith("θ = 30.00°", "") }))).problems).toEqual([]);
    // a bare "x" axis name next to a valued "x = 3 m" is not a duplicate; only an angle arc's bare symbol is checked
    expect((await dup(mod({ render: `(p, d, view) => (${FBD_RENDER})(p, d, view).concat([{ kind: "text", at: { x: 90, y: 50 }, content: "x" }, { kind: "text", at: { x: 60, y: 80 }, content: "x = 3 m" }])` }))).problems).toEqual([]);
  });
  it("rejects the same text drawn twice", async () => {
    const r = await dup(mod({ render: `(p, d, view) => (${FBD_RENDER})(p, d, view).concat([{ kind: "text", at: { x: 10, y: 90 }, content: "v0 = 2 m/s" }, { kind: "text", at: { x: 60, y: 90 }, content: "v0 = 2 m/s" }])` }));
    expect(r.problems.join()).toContain('"v0 = 2 m/s" is drawn more than once');
  });
});


describe("formulas.readable: a formula line is KaTeX, not prose", () => {
  const withFormulas = (lines: string[]) => mod({ formulas: `(p, d) => [${lines.map((l, i) => `{ stepId: ${JSON.stringify(["w", "n", "f"][i] ?? "w")}, latex: ${JSON.stringify(l)}, forces: [${i < 3 ? JSON.stringify(["w", "n", "f"][i]) : ""}] }`).join(", ")}]` });
  const read = (m: ProblemModule) => run(m).then((r) => r.results.find((x) => x.id === "formulas.readable")!);
  it("rejects a sentence written as math, a Greek name, and an unbraced subscript (the unreadable panel)", async () => {
    const r = await read(withFormulas(["Take positive direction down the incline. theta = 0.82 rad", "W = 49.00", "N = W_perpendicular = 42.40"]));
    expect(r.ok).toBe(false);
    const text = r.problems.join("\n");
    expect(text).toContain("Take positive direction");
    expect(text).toContain("\\theta not theta");
    expect(text).toContain("W_perpendicular");
  });
  it("rejects a paragraph even when it is written as \\text", async () => {
    const para = "\\text{With constant acceleration the block keeps speeding up while it slides down the incline because the net force along the incline stays the same all the way}";
    expect((await read(withFormulas([para, "N = 42.40", "f = 12.70"]))).problems.join()).toContain("paragraph");
  });
  it("accepts proper LaTeX with a few words of text", async () => {
    const r = await read(withFormulas(["W = mg = 49.00\\, \\text{N}", "N = mg \\cos\\theta = 42.40\\, \\text{N}", "F_{\\text{net}} = W_{\\parallel} - f \\;(\\text{sliding})"]));
    expect(r.problems).toEqual([]);
  });
});


describe("lenient mode (the interactive app): scenery may leave the picture, what carries information may not", () => {
  const bounds = (m: ProblemModule, lenient: boolean) => run(m, lenient).then((r) => r.results.find((x) => x.id === "geometry.bounds")!);
  const scene = (extra: string) => `(p, d, view) => (${FBD_RENDER})(p, d, view).concat(${extra})`;
  it("a ramp or ground line running off the edge passes lenient and fails strict", async () => {
    const m = mod({ render: scene(`[{ kind: "polygon", points: [{ x: 20, y: 20 }, { x: 160, y: 20 }, { x: 160, y: 120 }], id: "ramp" }, { kind: "line", from: { x: -30, y: 30 }, to: { x: 130, y: 30 } }]`) });
    expect((await bounds(m, false)).ok).toBe(false);
    expect((await bounds(m, true)).problems).toEqual([]);
  });
  it("an arrow, a label or the body outside the picture still fails lenient, beyond the 3-unit margin", async () => {
    const arrowAt = (y: number) => mod({ render: `(p, d, view) => { const here = { x: 50, y: 50 }; return [{ kind: "arrow", from: here, to: { x: 50, y: ${y} }, label: "W = " + d.w.toFixed(1) + " N", id: "w" }, { kind: "arrow", from: here, to: { x: 50, y: 60 }, label: "N = " + d.n.toFixed(1) + " N", id: "n" }, { kind: "arrow", from: here, to: { x: 58, y: 50 }, label: "f = " + d.f.toFixed(1) + " N", id: "f" }]; }` });
    expect((await bounds(arrowAt(-2), true)).problems).toEqual([]); // 2 below the edge: inside the margin
    expect((await bounds(arrowAt(-2), false)).ok).toBe(false); // strict has no margin
    expect((await bounds(arrowAt(-9), true)).ok).toBe(false); // 9 below: a cut-off arrow
    const body = mod({ render: scene(`[{ kind: "rect", center: { x: 50, y: -20 }, w: 6, h: 6, rotation: 0, id: "block" }]`) });
    expect((await bounds(body, true)).ok).toBe(false);
  });
});


describe("lenient mode: Play must visibly move at the defaults, not at every extreme of every slider", () => {
  const sim = `(p, d, opts) => ({ moves: true, duration: 1, dt: 0.1, signals: { x: Array.from({ length: 11 }, (_, i) => i * 0.1) } })`;
  const forces = [{ id: "w", label: "W", derivedKey: "w", kind: "vector" as const, unit: "N" }];
  const steps = [{ id: "w", goal: "weight", view: "scene" as const, depends_on: [] }];
  // the body moves with state, except at the smallest value of the slider, where the drawn travel is zero
  const render = `(p, d, view, state) => { const s = state && typeof state.x === "number" ? state.x : 0; const cy = p.s === 1 ? 40 : 40 + 10 * s; return [{ kind: "rect", center: { x: 50, y: cy }, w: 6, h: 6, rotation: 0, id: "block" }, { kind: "arrow", from: { x: 50, y: cy }, to: { x: 50, y: cy - 10 }, label: "W = " + d.w.toFixed(1) + " N", id: "w" }]; }`;
  it("passes lenient (it moves at the default) and fails strict (it does not at one extreme)", async () => {
    const m = mod({ render, simulate: sim, steps, quantities: forces });
    const find = (lenient: boolean) => run(m, lenient).then((r) => r.results.find((x) => x.id === "dynamics.render-state")!);
    expect((await find(false)).ok).toBe(false);
    expect((await find(true)).problems).toEqual([]);
  });
  it("a render that ignores state fails even lenient, because the defaults are checked", async () => {
    const still = mod({ render: `(p, d) => [{ kind: "rect", center: { x: 50, y: 40 }, w: 6, h: 6, rotation: 0, id: "block" }, { kind: "arrow", from: { x: 50, y: 40 }, to: { x: 50, y: 30 }, label: "W = " + d.w.toFixed(1) + " N", id: "w" }]`, simulate: sim, steps, quantities: forces });
    expect((await run(still, true)).results.find((x) => x.id === "dynamics.render-state")!.ok).toBe(false);
  });
});
