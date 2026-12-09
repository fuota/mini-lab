import { describe, expect, it } from "vitest";
import { advance, clampTime, endTime, eventsAt, paceNote, playbackRate, sampleState } from "./playback";
import { fixture, springFixture } from "./modules/fixture";
import { createNodeSandbox } from "./sandbox/node";
import { defaultParams, type Trajectory } from "./types";

const traj = (over: Partial<Trajectory> = {}): Trajectory => ({ moves: true, duration: 4, dt: 1, signals: { x: [0, 10, 20, 15, 5], v: [1, 1, 1, -1, -2] }, ...over });

describe("sampleState", () => {
  it("returns the samples exactly at sample times", () => {
    expect(sampleState(traj(), 0)).toEqual({ x: 0, v: 1 });
    expect(sampleState(traj(), 2)).toEqual({ x: 20, v: 1 });
    expect(sampleState(traj(), 4)).toEqual({ x: 5, v: -2 });
  });
  it("interpolates linearly between samples", () => {
    expect(sampleState(traj(), 0.5)).toEqual({ x: 5, v: 1 });
    expect(sampleState(traj(), 2.75)).toEqual({ x: 16.25, v: -0.5 });
  });
  it("clamps before the start and after the end, and survives NaN", () => {
    expect(sampleState(traj(), -3)).toEqual({ x: 0, v: 1 });
    expect(sampleState(traj(), 99)).toEqual({ x: 5, v: -2 });
    expect(sampleState(traj(), NaN)).toEqual({ x: 0, v: 1 });
  });
  it("uses dt, not the sample index", () => {
    expect(sampleState(traj({ dt: 0.5 }), 0.25)).toEqual({ x: 5, v: 1 });
  });
  it("a body that does not move is its first sample at every time", () => {
    const still = traj({ moves: false, reason: "at rest", duration: 0, dt: 1, signals: { x: [3], v: [0] } });
    expect(sampleState(still, 0)).toEqual({ x: 3, v: 0 });
    expect(sampleState(still, 50)).toEqual({ x: 3, v: 0 });
    expect(endTime(still)).toBe(0);
  });
  it("a single moving sample does not divide by zero", () => {
    expect(sampleState(traj({ signals: { x: [7] } }), 5)).toEqual({ x: 7 });
  });
});

describe("endTime / events / advance", () => {
  it("the end is the last sample's time", () => {
    expect(endTime(traj())).toBe(4);
    expect(endTime(traj({ dt: 0.25 }))).toBe(1);
  });
  it("events are reached once the clock passes them", () => {
    const t = traj({ events: [{ t: 1, name: "hit" }, { t: 3, name: "stop" }] });
    expect(eventsAt(t, 0).map((e) => e.reached)).toEqual([false, false]);
    expect(eventsAt(t, 1).map((e) => e.reached)).toEqual([true, false]);
    expect(eventsAt(t, 4).map((e) => e.reached)).toEqual([true, true]);
    expect(eventsAt(traj(), 1)).toEqual([]);
  });
  it("advance scales by rate and speed, stops at the end, never goes backwards", () => {
    expect(advance(1, 0.5, 2, 1, 10)).toEqual({ time: 2, done: false });
    expect(advance(1, 0.5, 2, 0.5, 10)).toEqual({ time: 1.5, done: false });
    expect(advance(9.5, 1, 1, 1, 10)).toEqual({ time: 10, done: true });
    expect(advance(3, -1, 1, 1, 10)).toEqual({ time: 3, done: false });
  });
});

describe("clampTime", () => {
  it("clamps into [0, end]", () => {
    expect(clampTime(-1, 4)).toBe(0);
    expect(clampTime(NaN, 4)).toBe(0);
    expect(clampTime(2, 4)).toBe(2);
    expect(clampTime(9, 4)).toBe(4);
  });
  it("a value a float-rounding hair below the end is the end (a range input returns 15 digits)", () => {
    expect(clampTime(Number("1.30291438879829"), 1.3029143887982921)).toBe(1.3029143887982921);
    expect(clampTime(1.3, 1.3029143887982921)).toBe(1.3);
  });
});

describe("playbackRate: every motion takes 4 to 15 seconds, and says when it is not real time", () => {
  const lasting = (T: number) => traj({ dt: T / 4 });
  it("4 to 15 s of motion plays in real time with no note", () => {
    for (const T of [4, 9, 15]) expect(playbackRate(lasting(T))).toEqual({ rate: 1 });
  });
  it("a short motion is slowed to 4 s and says so", () => {
    const r = playbackRate(lasting(0.8));
    expect(r.rate).toBeCloseTo(0.2, 9);
    expect(r.note).toMatch(/5\.0× slower than real time \(the motion lasts 800 ms\)/);
  });
  it("a long motion is sped up to 15 s and says so", () => {
    const r = playbackRate(lasting(60));
    expect(r.rate).toBeCloseTo(4, 9);
    expect(r.note).toMatch(/4\.0× faster than real time \(the motion lasts 60\.0 s\)/);
  });
  it("a body that does not move has no rate to speak of", () => {
    expect(playbackRate(traj({ moves: false, reason: "r", duration: 0, signals: { x: [0] } }))).toEqual({ rate: 1 });
  });
});

describe("paceNote: the sentence follows the speed the student picked, so control and note never disagree", () => {
  const slide = traj({ duration: 1.3, dt: 0.013, signals: { x: Array.from({ length: 101 }, (_, i) => i) } }); // 1.3 s of motion, shown over 4 s
  it("at 1x it is the motion's own note", () => {
    expect(paceNote(slide, 1)).toBe(playbackRate(slide).note);
    expect(paceNote(slide, 1)).toMatch(/3\.1× slower than real time \(the motion lasts 1\.30 s\)/);
  });
  it("at 2x the pace is twice as fast, and it says so", () => {
    expect(paceNote(slide, 2)).toMatch(/1\.5× slower than real time/);
    expect(paceNote(slide, 0.25)).toMatch(/12× slower than real time/);
  });
  it("a motion shown at exactly real time says so, and a body that does not move has no pace", () => {
    const real = traj({ duration: 5, dt: 1, signals: { x: [0, 1, 2, 3, 4, 5] } });
    expect(paceNote(real, 1)).toMatch(/^Shown in real time/);
    expect(paceNote(real, 2)).toMatch(/2\.0× faster than real time/);
    expect(paceNote(traj({ moves: false, reason: "static" }), 1)).toBeUndefined();
  });
});

describe("the pinned fixtures animate: render(state) actually changes the picture over their trajectory", () => {
  for (const [name, m, over] of [["incline", fixture, { mu: 0.1 }], ["spring", springFixture, {}]] as const) {
    it(name, async () => {
      const rt = createNodeSandbox(m);
      const p = { ...defaultParams(m), ...over };
      const d = await rt.solve(p);
      const t = await rt.simulate!(p, d);
      expect(t.moves).toBe(true);
      const at = async (f: number) => JSON.stringify(await rt.render(p, d, "scene", sampleState(t, endTime(t) * f)));
      expect(new Set([await at(0), await at(0.05), await at(0.3)]).size).toBe(3);
      rt.dispose();
    });
  }
  it("the incline with no state is the starting picture (Explain mode is unchanged by Play)", async () => {
    const rt = createNodeSandbox(fixture);
    const p = { ...defaultParams(fixture), mu: 0.1 };
    const d = await rt.solve(p);
    const t = await rt.simulate!(p, d);
    expect(JSON.stringify(await rt.render(p, d, "scene"))).toBe(JSON.stringify(await rt.render(p, d, "scene", sampleState(t, 0))));
    rt.dispose();
  });
});
