import { describe, expect, it } from "vitest";
import { contentExtent, fitBox, samplePoints } from "./fit";
import type { CoreCommand } from "./types";

const arrow = (x0: number, y0: number, x1: number, y1: number, label?: string): CoreCommand => ({ kind: "arrow", from: { x: x0, y: y0 }, to: { x: x1, y: y1 }, id: `a${x0}${y1}`, ...(label ? { label } : {}) });

describe("fitting a picture to its canvas", () => {
  it("content in the middle of the world zooms to a square around it, inside the world", () => {
    const e = contentExtent([arrow(50, 50, 50, 20), { kind: "line", from: { x: 22, y: 50 }, to: { x: 78, y: 50 } }, { kind: "line", from: { x: 50, y: 22 }, to: { x: 50, y: 78 } }])!;
    const box = fitBox(e)!;
    expect(box.w).toBe(box.h);
    expect(box.w).toBeLessThan(88);
    expect(box.w).toBeGreaterThan(56); // holds the 56-unit axes
    expect(box.x).toBeGreaterThanOrEqual(0); expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.w).toBeLessThanOrEqual(100 + 1e-9); expect(box.y + box.h).toBeLessThanOrEqual(100 + 1e-9);
    expect(box.x).toBeLessThanOrEqual(22); expect(box.x + box.w).toBeGreaterThanOrEqual(78);
  });
  it("world y is up and SVG y is down: a drawing low in the world is high in the SVG box", () => {
    const box = fitBox({ x0: 40, y0: 10, x1: 60, y1: 30 })!;
    expect(box.y + box.h / 2).toBeCloseTo(100 - 20, 6);
  });
  it("a label's text counts as content (it is wider than its anchor)", () => {
    const bare = contentExtent([arrow(50, 50, 80, 50)])!;
    const labelled = contentExtent([arrow(50, 50, 80, 50, "N = 42.48 N")])!;
    expect(labelled.x1).toBeGreaterThan(bare.x1 + 10);
  });
  it("content that already fills the canvas is not zoomed; nothing drawn gives no box; tiny content is not blown up", () => {
    expect(fitBox({ x0: 3, y0: 3, x1: 97, y1: 97 })).toBeUndefined();
    expect(fitBox(null)).toBeUndefined();
    expect(fitBox({ x0: 49, y0: 49, x1: 51, y1: 51 })!.w).toBeGreaterThanOrEqual(36);
  });
  it("a drawing at the edge of the world stays inside it", () => {
    const box = fitBox({ x0: 60, y0: 60, x1: 98, y1: 98 }, 0.2)!;
    expect(box.x + box.w).toBeLessThanOrEqual(100 + 1e-9);
    expect(box.y).toBeGreaterThanOrEqual(-1e-9);
  });
  it("the slider settings sampled are the corners of the ranges plus the defaults", () => {
    const ps = [{ name: "m", label: "m", min: 0, max: 50, default: 5, unit: "kg" }, { name: "t", label: "t", min: 0, max: 80, default: 30, unit: "°" }];
    const pts = samplePoints(ps);
    expect(pts).toHaveLength(1 + 4);
    expect(pts[0]).toEqual({ m: 5, t: 30 });
    expect(pts).toContainEqual({ m: 50, t: 80 });
    expect(pts).toContainEqual({ m: 0, t: 0 });
    const many = samplePoints(Array.from({ length: 6 }, (_, i) => ({ name: `p${i}`, label: "p", min: 0, max: 1, default: 0.5, unit: "" })));
    expect(many).toHaveLength(1 + 12);
  });
});
