import { describe, expect, it } from "vitest";
import { currentForces, ghostForces } from "./reveal";
import { arrowLabels, findItems, givenChip, resultLine, shortSymbol, splitGoal, stepLines, stepState, tidy } from "./walk";
import { fixture, springFixture } from "./modules/fixture";
import type { CoreCommand, StepFormula } from "./types";

describe("splitGoal: a goal sentence becomes a title and the rest of it, saying nothing twice", () => {
  it("cuts at a colon", () => expect(splitGoal("Understand the physical setup: a block on a rough incline with angle θ.")).toEqual({ title: "Understand the physical setup", detail: "A block on a rough incline with angle θ." }));
  it("keeps a short sentence whole", () => expect(splitGoal("Find the weight.")).toEqual({ title: "Find the weight", detail: undefined }));
  it("cuts a long one before a qualifier word and says the rest underneath", () => {
    expect(splitGoal("Identify the weight force W = mg acting vertically downward.")).toEqual({ title: "Identify the weight force W = mg", detail: "Acting vertically downward." });
    expect(splitGoal("Find the net force along the incline and the resulting acceleration.")).toEqual({ title: "Find the net force", detail: "Along the incline and the resulting acceleration." });
  });
  it("never cuts inside a bracket", () => {
    const { title } = splitGoal("Write m x'' = -kx (plus -b x' when damped) and find omega_0 = sqrt(k/m).");
    expect(title).toBe("Write m x'' = -kx (plus -b x' when damped)");
  });
  it("a long goal with nowhere to cut ends in an ellipsis and keeps the whole sentence as its detail", () => {
    const g = "Consideringeverythingabout theblock'smotion overall without anybreakpoint wordsatallinhere";
    const r = splitGoal(g);
    expect(r.title.endsWith("…")).toBe(true);
    expect(r.title.length).toBeLessThanOrEqual(46);
    expect(r.detail).toBe(g);
  });
  it("every step of both pinned problems gets a title that fits on a line", () => {
    for (const m of [fixture, springFixture]) for (const s of m.steps) {
      const { title } = splitGoal(s.goal);
      expect(title.length, s.goal).toBeGreaterThan(3);
      expect(title.length, s.goal).toBeLessThanOrEqual(48);
    }
  });
});

describe("shortSymbol: every Find chip is a short symbol, the full name goes in a tooltip", () => {
  it("the force names of an incline problem", () => {
    const sym = (l: string) => shortSymbol(l);
    expect(["Weight", "Normal force", "Friction", "Net force", "Tension"].map(sym)).toEqual(["W", "N", "f", "F_net", "T"]);
    expect(sym("Weight component along slope")).toBe("W∥");
    expect(sym("Weight component into surface")).toBe("W⊥");
  });
  it("an unknown quantity takes the symbol of its arrow's label when that is short, else its first letter", () => {
    expect(shortSymbol("Spin rate", "ω")).toBe("ω");
    expect(shortSymbol("Spin rate", "a very long label")).toBe("S");
    expect(shortSymbol("Period")).toBe("P");
  });
  it("no chip of either pinned problem is a phrase", () => {
    for (const m of [fixture, springFixture]) for (const q of m.quantities) expect(shortSymbol(q.label).length, q.label).toBeLessThanOrEqual(5);
  });
});

describe("what the walkthrough shows is read off the module", () => {
  const formulas: StepFormula[] = [
    { stepId: "a", latex: "W = mg", forces: [] },
    { stepId: "b", latex: "W = mg = 49 \\text{ N}", forces: ["w"] },
    { stepId: "b", latex: "N = 42", forces: ["n"] },
    { stepId: "c", latex: "f = 12", forces: ["f"] },
  ];
  const order = ["a", "b", "c"];
  it("a step's lines and result (its last line)", () => {
    expect(stepLines(formulas, "b")).toHaveLength(2);
    expect(resultLine(formulas, "b")!.latex).toBe("N = 42");
    expect(resultLine(formulas, "none")).toBeUndefined();
  });
  it("given chips use the symbol, the value and the unit: 5 kg, 30°, 0.3", () => {
    const p = (name: string, unit: string) => ({ name, label: name, min: 0, max: 1, default: 0, unit });
    expect(givenChip(p("m", "kg"), 5)).toBe("m = 5 kg");
    expect(givenChip(p("theta", "°"), 30)).toBe("θ = 30°");
    expect(givenChip(p("mu", ""), 0.30000000000000004)).toBe("μ = 0.3");
    expect(tidy(0.1 + 0.2)).toBe(0.3);
  });
  it("Find lists what some step works out, in the order it is worked out, with the arrow's symbol and value", () => {
    const quantities = [
      { id: "f", label: "Friction", derivedKey: "f", kind: "vector" as const, unit: "N" },
      { id: "w", label: "Weight", derivedKey: "w", kind: "vector" as const, unit: "N" },
      { id: "x", label: "Never solved", derivedKey: "x", kind: "scalar" as const, unit: "" },
    ];
    const arrow = (id: string, label: string): CoreCommand => ({ kind: "arrow", from: { x: 0, y: 0 }, to: { x: 1, y: 1 }, id, label });
    const labels = arrowLabels([arrow("w", "W = 49.05 N")], [arrow("f", "f = 12.74 N"), arrow("w", "other")]);
    expect(labels.get("w")).toBe("W = 49.05 N"); // the first drawing wins
    const items = findItems(quantities, formulas, order, labels);
    expect(items.map((i) => [i.id, i.name, i.full, i.at, i.value])).toEqual([["w", "W", "Weight", 1, "49.05 N"], ["f", "f", "Friction", 2, "12.74 N"]]);
  });
  it("without a drawn label the quantity's own name stands in and there is no value", () => {
    const [it] = findItems([{ id: "w", label: "Weight", derivedKey: "w", kind: "vector", unit: "N" }], formulas, order, new Map());
    expect(it).toMatchObject({ name: "W", full: "Weight", value: undefined });
  });
  it("a step is done once the student is past it", () => {
    expect([0, 1, 2].map((i) => stepState(i, 1))).toEqual(["done", "current", "todo"]);
  });
  it("the force a step introduces is the highlighted one; later ones are ghosts; earlier ones are neither", () => {
    expect(currentForces(formulas, order, "b")).toEqual(new Set(["w", "n"]));
    expect(ghostForces(formulas, order, "b")).toEqual(new Set(["f"]));
    expect(currentForces(formulas, order, "c")).toEqual(new Set(["f"]));
    expect(ghostForces(formulas, order, "c").size).toBe(0);
    expect(currentForces(formulas, order, "a").size).toBe(0);
  });
});
