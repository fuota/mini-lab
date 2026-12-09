import { describe, expect, it } from "vitest";
import { FONT, layoutLabels, segmentHitsBox, type LabelRequest, type Segment } from "./labels";

const box = { x0: 10, y0: 10, x1: 30, y1: 20 };

describe("segmentHitsBox", () => {
  it("is true for a segment crossing the box, inside it, or touching an edge", () => {
    expect(segmentHitsBox({ x0: 0, y0: 15, x1: 40, y1: 15 }, box)).toBe(true);
    expect(segmentHitsBox({ x0: 15, y0: 12, x1: 25, y1: 18 }, box)).toBe(true);
    expect(segmentHitsBox({ x0: 0, y0: 10, x1: 40, y1: 10 }, box)).toBe(true);
  });
  it("is false for a segment that passes beside or past it", () => {
    expect(segmentHitsBox({ x0: 0, y0: 25, x1: 40, y1: 25 }, box)).toBe(false);
    expect(segmentHitsBox({ x0: 31, y0: 0, x1: 31, y1: 40 }, box)).toBe(false);
    expect(segmentHitsBox({ x0: 0, y0: 0, x1: 8, y1: 8 }, box)).toBe(false);
  });
});

describe("layoutLabels keeps labels off the drawing's lines (presentation only)", () => {
  const req: LabelRequest = { key: "w", text: "W = 49.05 N", x: 50, y: 66, dirX: 1 };
  const line = (y: number): Segment => ({ x0: 0, y0: y, x1: 100, y1: y });
  const hits = (placed: { x: number; y: number; w: number }, sg: Segment) =>
    segmentHitsBox(sg, { x0: placed.x, x1: placed.x + placed.w, y0: placed.y - FONT, y1: placed.y + FONT * 0.25 });

  it("is unchanged when there are no lines to avoid", () => {
    const [a] = layoutLabels([req]);
    const [b] = layoutLabels([req], undefined, []);
    expect(b).toEqual(a);
  });

  it("moves a label that sits on a line to the nearest clear spot, and not onto another label", () => {
    const [free] = layoutLabels([req]);
    const [placed] = layoutLabels([req], undefined, [line(free!.y - 1)]);
    expect(hits(placed!, line(free!.y - 1))).toBe(false);
    expect(Math.abs(placed!.y - free!.y)).toBeLessThanOrEqual(FONT * 1.15 * 5 + 1e-9);

    const two = layoutLabels([req, { ...req, key: "n" }], undefined, [line(free!.y - 1)]);
    expect(two[0]!.y).not.toBe(two[1]!.y);
  });

  it("stays inside the canvas even when lines are everywhere", () => {
    const lines = Array.from({ length: 40 }, (_, i) => line(4 + i * 2.4));
    const [p] = layoutLabels([req], undefined, lines);
    expect(p!.y).toBeGreaterThanOrEqual(4);
    expect(p!.y).toBeLessThanOrEqual(99);
  });
});

describe("layoutLabels: font size and remembered positions", () => {
  const r: LabelRequest = { key: "f", text: "f = 12.74 N", x: 50, y: 50, dirX: 1 };
  it("a bigger font makes a wider label", () => {
    expect(layoutLabels([r], undefined, [], { font: 8 })[0]!.w).toBeGreaterThan(layoutLabels([r])[0]!.w);
  });
  it("reports how far a label moved, and takes that spot first next time (no hopping between frames)", () => {
    const line = (y: number): Segment => ({ x0: 0, y0: y, x1: 100, y1: y });
    const first = layoutLabels([r], undefined, [line(49)])[0]!;
    expect(first.dy).not.toBe(0);
    // next frame: the line has moved so that BOTH sides are free; without memory the label would pick the first candidate (the original spot or one line down)
    const free = layoutLabels([r], undefined, [line(5)], { prefer: new Map([["f", first.dy]]) })[0]!;
    expect(free.dy).toBe(first.dy);
    const without = layoutLabels([r], undefined, [line(5)])[0]!;
    expect(without.dy).toBe(0);
  });
  it("forgets a remembered spot that is now blocked", () => {
    const line = (y: number): Segment => ({ x0: 0, y0: y, x1: 100, y1: y });
    const moved = layoutLabels([r], undefined, [line(49)])[0]!;
    const blocked = layoutLabels([r], undefined, [line(moved.y - 1)], { prefer: new Map([["f", moved.dy]]) })[0]!;
    expect(blocked.dy).not.toBe(moved.dy);
  });
});
