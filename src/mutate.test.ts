import { describe, expect, it } from "vitest";
import { fixture } from "./modules/fixture";
import { applyValueEdit, checkEdit, describeValueEdit, earlierOf, landingStep, parseEdit, summarize, survivingSteps } from "./mutate";
import { editSystem, editUser, planUser } from "./prompts";
import { defaultParams } from "./types";

const cfg = summarize(fixture, defaultParams(fixture));
const PROBLEM = "A 5 kg block rests on a rough incline at 30 degrees with friction coefficient 0.3. Find the forces.";

describe("summarize", () => {
  it("lists every slider with its range and current value, and no generated code", () => {
    expect(cfg.params.map((p) => p.name)).toEqual(fixture.params.map((p) => p.name));
    expect(cfg.params.find((p) => p.name === "theta")).toMatchObject({ min: 0, max: 80, value: 30, unit: "°" });
    for (const src of [fixture.solveSrc, fixture.renderSrc, fixture.formulasSrc]) expect(JSON.stringify(cfg)).not.toContain(src.slice(0, 40));
  });
  it("shows the slider's CURRENT value, not the default", () => {
    expect(summarize(fixture, { ...defaultParams(fixture), theta: 55 }).params.find((p) => p.name === "theta")!.value).toBe(55);
  });
});

describe("parseEdit", () => {
  it("reads the three kinds, through code fences and surrounding prose", () => {
    expect(parseEdit('```json\n{"kind":"values","set":{"theta":40}}\n```')).toEqual({ ok: true, edit: { kind: "values", set: { theta: 40 } } });
    expect(parseEdit('Sure! {"kind":"unclear","reply":"I can change sliders."} Hope that helps')).toMatchObject({ ok: true, edit: { kind: "unclear" } });
    const s = parseEdit(JSON.stringify({ kind: "structural", change: "adds a spring", problem: "A 5 kg block on a 30 degree incline is attached to a spring. Find the extension." }));
    expect(s).toMatchObject({ ok: true, edit: { kind: "structural", change: "adds a spring" } });
  });
  it("rejects what is not an edit, with a reason, and never throws", () => {
    for (const bad of ["", "no json here", "{broken", '{"kind":"values","set":{}}', '{"kind":"values","set":{"theta":"40"}}', '{"kind":"structural","change":"x","problem":"short"}', '{"kind":"delete everything"}']) {
      const r = parseEdit(bad);
      expect(r.ok, bad).toBe(false);
      if (!r.ok) expect(r.issues.length).toBeGreaterThan(0);
    }
  });
});

describe("checkEdit", () => {
  it("flags a slider that does not exist and names the ones that do", () => {
    const issues = checkEdit({ kind: "values", set: { angle: 40 } }, cfg);
    expect(issues.join()).toContain('"angle" is not a slider');
    expect(issues.join()).toContain("theta");
    expect(checkEdit({ kind: "values", set: { theta: 40 } }, cfg)).toEqual([]);
    expect(checkEdit({ kind: "unclear", reply: "x" }, cfg)).toEqual([]);
  });

  it("a value outside the slider's range is not a values edit: the slider cannot show it, so the answer must be structural", () => {
    const theta = cfg.params.find((p) => p.name === "theta")!;
    const issues = checkEdit({ kind: "values", set: { theta: 90 } }, cfg);
    expect(theta.max).toBeLessThan(90);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toContain(`outside the slider's range ${theta.min} to ${theta.max}`);
    expect(issues[0]).toContain('answer "structural"');
    expect(checkEdit({ kind: "values", set: { theta: theta.max } }, cfg)).toEqual([]); // the end of the range is inside it
    expect(checkEdit({ kind: "values", set: { theta: theta.min - 1 } }, cfg)).toHaveLength(1);
    expect(checkEdit({ kind: "structural", change: "widens the angle range", problem: "A 5 kg block on a 90 degree incline. Find the normal force." }, cfg)).toEqual([]);
  });
});

describe("applyValueEdit", () => {
  const cur = defaultParams(fixture);
  it("sets the requested values and reports exactly what moved", () => {
    const { params, changes } = applyValueEdit(fixture.params, cur, { theta: 40, m: 8 });
    expect(params).toMatchObject({ theta: 40, m: 8, mu: 0.3 });
    expect(changes.map((c) => [c.name, c.from, c.to])).toEqual([["m", 5, 8], ["theta", 30, 40]]);
    expect(describeValueEdit(changes)).toMatch(/^Moved the sliders, nothing was regenerated\./);
  });
  it("clamps into the slider's range and says so", () => {
    const { params, changes } = applyValueEdit(fixture.params, cur, { theta: 95, mu: -2 });
    expect(params).toMatchObject({ theta: 80, mu: 0 });
    expect(changes.find((c) => c.name === "theta")).toMatchObject({ to: 80, requested: 95, clamped: "max" });
    expect(describeValueEdit(changes)).toContain("you asked for 95");
  });
  it("does not touch sliders it was not asked about, and ignores unknown names", () => {
    const { params, changes } = applyValueEdit(fixture.params, cur, { nope: 3 });
    expect(params).toEqual(cur);
    expect(changes).toEqual([]);
    expect(describeValueEdit(changes)).toContain("already at those values");
  });
  it("a value equal to the current one is not reported as a change", () => {
    expect(applyValueEdit(fixture.params, cur, { theta: 30 }).changes).toEqual([]);
  });
});

describe("landingStep: the student keeps their place", () => {
  const old = ["setup", "weight", "normal", "friction", "net"];
  it("stays on the current step when it survives, wherever it moved", () => {
    expect(landingStep(old, ["setup", "weight", "spring", "normal", "friction", "net"], "friction")).toBe("friction");
  });
  it("falls back to the nearest EARLIER surviving step, not to step 1", () => {
    expect(landingStep(old, ["setup", "weight", "net"], "friction")).toBe("weight");
    expect(landingStep(old, ["setup", "net"], "friction")).toBe("setup");
  });
  it("falls back to the first step only when nothing earlier survives", () => {
    expect(landingStep(old, ["a", "b"], "friction")).toBe("a");
    expect(landingStep(old, ["a", "b"], "setup")).toBe("a");
  });
});

describe("survivingSteps: depends_on says what a change invalidates", () => {
  const step = (id: string, depends_on: string[] = []) => ({ id, goal: id, view: "scene" as const, depends_on });
  const before = { steps: [step("setup", ["m", "theta"]), step("weight", ["m"]), step("friction", ["mu", "weight"]), step("net", ["friction"])] };
  const params = (...names: string[]) => names.map((name) => ({ name }) as never);
  const after = (ids: string[], ps: string[]) => ({ steps: ids.map((id) => step(id)), params: params(...ps) });

  it("everything survives an edit that adds things", () => {
    expect([...survivingSteps(before, after(["setup", "weight", "spring", "friction", "net"], ["m", "theta", "mu", "k"]))]).toEqual(["setup", "weight", "friction", "net"]);
  });
  it("a step whose id is gone does not survive, and neither does what was built on it", () => {
    const alive = survivingSteps(before, after(["setup", "weight", "net"], ["m", "theta", "mu"]));
    expect([...alive]).toEqual(["setup", "weight"]); // 'friction' is gone; 'net' depended on it
  });
  it("a step that depends on a param the edit removed does not survive, even though its id is still there", () => {
    const alive = survivingSteps(before, after(["setup", "weight", "friction", "net"], ["m", "theta"])); // mu removed
    expect(alive.has("friction")).toBe(false);
    expect(alive.has("net")).toBe(false);
    expect(alive.has("weight")).toBe(true);
  });
  it("the module's own step order is not assumed: a step with no depends_on always survives if its id does", () => {
    expect(survivingSteps({ steps: [step("a"), step("b")] }, after(["b"], [])).has("b")).toBe(true);
  });

  it("landingStep uses the survivors: an invalidated current step lands on the nearest earlier valid one", () => {
    const ids = before.steps.map((s) => s.id);
    const alive = survivingSteps(before, after(["setup", "weight", "friction", "net"], ["m", "theta"]));
    expect(landingStep(ids, ids, "friction", alive)).toBe("weight");
    expect(landingStep(ids, ids, "net", alive)).toBe("weight");
    expect(landingStep(ids, ids, "weight", alive)).toBe("weight");
    expect(landingStep(ids, ids, "friction")).toBe("friction"); // without survivors the id alone decides
  });
});

describe("edit prompt", () => {
  it("shows the problem, every slider with range and value, and the request; and tells the model to prefer values", () => {
    const u = editUser(PROBLEM, cfg, "make the angle 40 degrees");
    expect(u).toContain(PROBLEM);
    expect(u).toContain("theta");
    expect(u).toContain("range 0 to 80, now 30");
    expect(u).toContain("make the angle 40 degrees");
    expect(editSystem()).toMatch(/Choose "values" whenever sliders can do it/);
    expect(editSystem()).toMatch(/Do not solve it/);
  });
  it("the configuration carries step ids (the plan keeps them) and the prompt shows the goals", () => {
    expect(cfg.steps[0]).toEqual({ id: "setup", goal: fixture.steps[0]!.goal });
    expect(editUser(PROBLEM, cfg, "x")).toContain(fixture.steps[2]!.goal);
  });
  it("carries the previous answer and what was wrong when asked again", () => {
    expect(editUser(PROBLEM, cfg, "x", { previous: '{"kind":"values"}', issues: '"angle" is not a slider' })).toContain('"angle" is not a slider');
  });
});

describe("planUser: the plan keeps the step ids and param names that still apply (Task 29)", () => {
  it("is just the problem when there is no earlier version", () => {
    expect(planUser(PROBLEM)).toBe(`Problem:\n${PROBLEM}`);
    expect(planUser(PROBLEM, { steps: [], params: [] })).toBe(`Problem:\n${PROBLEM}`);
  });
  it("lists the earlier steps and sliders and says to reuse their names verbatim", () => {
    const u = planUser(PROBLEM, { steps: [{ id: "normal-force", goal: "Find N" }, { id: "friction", goal: "Find f" }], params: [{ name: "theta", label: "Incline angle", unit: "°" }] });
    expect(u).toContain("- normal-force: Find N");
    expect(u).toContain("- friction: Find f");
    expect(u).toContain("- theta: Incline angle [°]");
    expect(u).toMatch(/reuse that earlier id VERBATIM/);
    expect(u).toMatch(/reuse the earlier name VERBATIM/);
    expect(u).toMatch(/Never rename a step or param that survives/);
  });
  it("earlierOf takes the ids, the goals and the slider names from a configuration", () => {
    const e = earlierOf(cfg);
    expect(e.steps.map((x) => x.id)).toEqual(fixture.steps.map((x) => x.id));
    expect(e.params).toEqual([{ name: "m", label: "Mass", unit: "kg" }, { name: "theta", label: "Incline angle", unit: "°" }, { name: "mu", label: "Friction coefficient", unit: "" }]);
  });
});
