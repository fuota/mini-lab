import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Draw, assignColors, forceColor, greekLetters, sceneFill, semanticColor } from "./draw";
import type { CoreCommand } from "./types";

const arrow = (id: string, color?: string, label?: string): CoreCommand => ({ kind: "arrow", from: { x: 50, y: 50 }, to: { x: 60, y: 60 }, id, ...(color ? { color } : {}), ...(label ? { label } : {}) });
const stroke = (svg: string, id: string) => new RegExp(`data-id="${id}" style="stroke:(var\\(--[a-z-]+\\))`).exec(svg)?.[1];

describe("arrow colours are the app's decision", () => {
  it("a module that draws every arrow in black still gets the weight, normal and friction colours", () => {
    const svg = renderToStaticMarkup(<Draw commands={["weight_arrow", "normal_arrow", "friction_arrow", "net_arrow"].map((id) => arrow(id, "black", "x = 1.0 N"))} />);
    expect(stroke(svg, "weight_arrow")).toBe("var(--f-weight)");
    expect(stroke(svg, "normal_arrow")).toBe("var(--f-normal)");
    expect(stroke(svg, "friction_arrow")).toBe("var(--f-friction)");
    expect(stroke(svg, "net_arrow")).toBeDefined();
    expect(svg).not.toMatch(/black/);
  });

  it("no colour given and nothing recognisable: still a palette colour, and the same one every time", () => {
    const a = renderToStaticMarkup(<Draw commands={[arrow("mystery-force")]} />);
    const b = renderToStaticMarkup(<Draw commands={[arrow("mystery-force")]} />);
    expect(stroke(a, "mystery-force")).toMatch(/^var\(--f-/);
    expect(stroke(a, "mystery-force")).toBe(stroke(b, "mystery-force"));
  });

  it("a palette colour a module names is honoured; components are told apart from the weight they come from", () => {
    expect(forceColor("anything", undefined, "blue").stroke).toBe("var(--f-normal)");
    expect(semanticColor("force-gravity-parallel")).toBe("purple");
    expect(semanticColor("force-gravity-perp")).toBe("orange");
    expect(semanticColor("force-gravity")).toBe("red");
    expect(semanticColor("a", "mg sinθ = 24.5 N")).toBe("purple");
    expect(semanticColor("a", "N = 42.5 N")).toBe("blue");
    expect(semanticColor("tension")).toBeUndefined();
  });

  it("two arrows in one picture never share a colour (net force and friction were both green)", () => {
    const ids = ["weight_arrow", "normal_arrow", "friction_arrow", "net_arrow", "velocity_arrow", "applied_arrow"];
    const colours = assignColors(ids.map((id) => ({ id, color: "black" })));
    expect(new Set([...colours.values()].map((c) => c.stroke)).size).toBe(ids.length);
    expect(colours.get("net_arrow")!.stroke).toBe("var(--f-net)");
    // and the same picture gets the same colours every time
    expect([...assignColors(ids.map((id) => ({ id }))).values()].map((c) => c.stroke)).toEqual([...colours.values()].map((c) => c.stroke));
  });

  it("label text uses the darker text variant, never the arrow colour itself", () => {
    const svg = renderToStaticMarkup(<Draw commands={[arrow("weight_arrow", "red", "W = 49.05 N")]} />);
    expect(svg).toContain("fill:var(--f-weight-text)");
  });
});


describe("the arrow a step introduces is drawn heavier and in", () => {
  const cmds = [arrow("weight_arrow", "red", "W = 49.05 N"), arrow("normal_arrow", "blue", "N = 42.48 N")];
  it("a focused arrow is thicker, carries data-current, has a bold label; the others are unchanged", () => {
    const svg = renderToStaticMarkup(<Draw commands={cmds} focus={new Set(["weight_arrow"])} />);
    const g = (id: string) => new RegExp(`<g data-id="${id}"[^>]*>.*?</g>`).exec(svg)![0];
    expect(g("weight_arrow")).toContain('data-current="true"');
    expect(g("weight_arrow")).toContain('pathLength="1"');
    expect(g("weight_arrow")).toContain('font-weight="700"');
    expect(g("normal_arrow")).not.toContain("data-current");
    const width = (id: string) => Number(/stroke-width="([\d.]+)"/.exec(g(id))![1]);
    expect(width("weight_arrow")).toBeGreaterThan(width("normal_arrow") * 1.5);
  });
  it("a ghost is never also highlighted", () => {
    const svg = renderToStaticMarkup(<Draw commands={cmds} ghost={new Set(["weight_arrow"])} focus={new Set(["weight_arrow"])} />);
    expect(svg).not.toContain("data-current");
  });
});

describe("scenery is never painted dark", () => {
  it("replaces a black, near-black or missing fill with the neutral and keeps a light one", () => {
    for (const dark of [undefined, "black", "#000", "#000000", "#222", "#333333", "rgb(20, 20, 20)"]) expect(sceneFill(dark), String(dark)).toBe("var(--surface-sunken)");
    for (const light of ["#e0e0e0", "#eee", "#f5d99b", "#dcdcdc", "rgb(230, 230, 230)"]) expect(sceneFill(light), light).toBe(light);
  });
});


describe("diagram labels show Greek letters, not their names", () => {
  it("replaces whole words only", () => {
    expect(greekLetters("theta = 30°")).toBe("θ = 30°");
    expect(greekLetters("mu_k = 0.3")).toBe("μ_k = 0.3");
    expect(greekLetters("W = 49.05 N")).toBe("W = 49.05 N");
    expect(greekLetters("number of turns, alphabetical")).toBe("number of turns, alphabetical");
  });
});


describe("showValues: the vectors without their numbers", () => {
  const cmds = (): CoreCommand[] => [
    arrow("weight_arrow", "red", "W = 49.05 N"),
    arrow("normal_arrow", "blue", "N = 42.48 N"),
    { kind: "text", at: { x: 80, y: 90 }, content: "a_parallel = 2.36 m/s²" },
    { kind: "text", at: { x: 90, y: 50 }, content: "x" },
    { kind: "angleArc", at: { x: 20, y: 20 }, startDeg: 0, endDeg: 30, label: "θ = 30°" },
  ];
  // the drawn text only: the SVG's text alternative (aria-label) keeps the numbers for screen readers on purpose
  const drawn = (svg: string) => [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]!);
  it("drops arrow labels and 'name = value' text, keeps the arrows, an axis name and the angle's label", () => {
    const off = renderToStaticMarkup(<Draw commands={cmds()} showValues={false} />);
    expect(drawn(off)).toEqual(expect.arrayContaining(["x", "θ = 30°"]));
    expect(drawn(off)).not.toContain("W = 49.05 N");
    expect(drawn(off)).not.toContain("N = 42.48 N");
    expect(drawn(off).join()).not.toContain("a_parallel");
    expect(off).toContain('data-id="weight_arrow"');
    expect(off).toContain('data-id="normal_arrow"');
    expect(off).toContain('aria-label="Diagram. W = 49.05 N'); // still described to a screen reader
  });
  it("shows everything by default", () => {
    const on = renderToStaticMarkup(<Draw commands={cmds()} />);
    for (const t of ["W = 49.05 N", "N = 42.48 N", "a_parallel = 2.36 m/s²"]) expect(drawn(on)).toContain(t);
  });
});
