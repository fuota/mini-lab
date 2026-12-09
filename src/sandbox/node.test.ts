import { describe, expect, it } from "vitest";
import { fixture } from "../modules/fixture";
import { GeneratedCodeError, SandboxTimeout } from "../runtime";
import { makeLibrary } from "../primitives";
import { createNodeSandbox } from "./node";

const P = { m: 5, theta: 30, mu: 0.3 };
const withSolve = (solveSrc: string) => ({ ...fixture, solveSrc });

describe("Node sandbox (Task 13/14, validator side)", () => {
  it("has no process, require, fs or host globals, even via the constructor-chain escape", async () => {
    const rt = createNodeSandbox(withSolve(
      `(p) => ({ proc: typeof process, req: typeof require, mod: typeof module, g: typeof globalThis.process,
                 esc: [].constructor.constructor("return typeof process")(),
                 esc2: [].constructor.constructor("return typeof require")() })`));
    const d = await rt.solve(P);
    for (const [k, v] of Object.entries(d)) expect(v, k).toBe("undefined");
  });

  it("infinite loop in solve → SandboxTimeout, and the sandbox still works afterwards", async () => {
    const rt = createNodeSandbox(withSolve(`(p) => { if (p.m === 999) { while (true) {} } return (${fixture.solveSrc})(p); }`), { timeoutMs: 200 });
    await expect(rt.solve({ ...P, m: 999 })).rejects.toBeInstanceOf(SandboxTimeout);
    expect(typeof (await rt.solve(P)).normal).toBe("number");
  });

  it("infinite loop in render and formulas also time out", async () => {
    for (const key of ["renderSrc", "formulasSrc"] as const) {
      const rt = createNodeSandbox({ ...fixture, [key]: "() => { for (;;) {} }" }, { timeoutMs: 200 });
      const d = await rt.solve(P);
      const run = key === "renderSrc" ? rt.render(P, d, "scene") : rt.formulas(P, d);
      await expect(run).rejects.toBeInstanceOf(SandboxTimeout);
    }
  });

  it("code that throws → GeneratedCodeError; bad source that fails to parse is reported too", async () => {
    await expect(createNodeSandbox(withSolve("(p) => { throw new Error('boom'); }")).solve(P)).rejects.toBeInstanceOf(GeneratedCodeError);
    await expect(createNodeSandbox(withSolve("(p) => {{{")).solve(P)).rejects.toBeInstanceOf(GeneratedCodeError);
  });

  it("returned commands are schema-validated before anyone draws them", async () => {
    const rt = createNodeSandbox({ ...fixture, renderSrc: "() => [{ kind: 'arrow', from: {x:0,y:0}, to: {x:1,y:1} }]" }); // no id
    await expect(rt.render(P, {}, "scene")).rejects.toMatchObject({ name: "MalformedOutputError" });
  });

  it("matches the in-process runtime exactly on the fixture", async () => {
    const { loadRuntime } = await import("../runtime");
    const direct = loadRuntime(fixture), rt = createNodeSandbox(fixture);
    const d = await rt.solve(P);
    expect(d).toEqual(JSON.parse(JSON.stringify(direct.solve(P))));
    for (const v of ["scene", "fbd", "components"] as const) expect(await rt.render(P, d, v)).toEqual(direct.render(P, d, v));
    expect(await rt.formulas(P, d)).toEqual(direct.formulas(P, d));
    expect(await rt.simulate!(P, d)).toEqual(direct.simulate!(P, d));
  });

  it("render receives `state` (play mode) and may return polyline; a `use` of a primitive that is not in the library is rejected", async () => {
    const src = `(p, d, view, state) => state
      ? [{ kind: "polyline", id: "trace", points: [{ x: 0, y: 0 }, { x: state.s, y: 1 }] }]
      : [{ kind: "use", primitive: "nonexistent", args: {}, id: "k" }]`;
    const rt = createNodeSandbox({ ...fixture, renderSrc: src }, { timeoutMs: 500 });
    const d = await rt.solve(P);
    expect(await rt.render(P, d, "scene", { s: 7 })).toEqual([{ kind: "polyline", id: "trace", points: [{ x: 0, y: 0 }, { x: 7, y: 1 }] }]);
    await expect(rt.render(P, d, "scene")).rejects.toThrow(/unknown primitive "nonexistent"/);
  });

  describe("primitive expansion (in the sandbox)", () => {
    const def = (expandSrc: string) => makeLibrary([{
      name: "zig", description: "zigzag", args: [{ name: "n", type: "number" }], anchorsSrc: "(a) => ({})", expandSrc,
    }]);
    const useModule = { ...fixture, primitives: ["zig"], renderSrc: `() => [{ kind: "use", primitive: "zig", args: { n: 2 }, id: "z" }, { kind: "line", from: {x:0,y:0}, to: {x:1,y:1} }]` };
    const rtWith = (expandSrc: string, timeoutMs = 500) => createNodeSandbox(useModule, { library: def(expandSrc), timeoutMs });

    it("expands to core commands, derives ids from the use id, and passes other commands through", async () => {
      const rt = rtWith(`(a) => [{ kind: "polyline", id: "seg-0", points: [{x:0,y:0},{x:a.n,y:1}] }, { kind: "text", at: {x:0,y:0}, content: "hi" }]`);
      const out = await rt.render(P, await rt.solve(P), "scene");
      expect(out.map((c) => ("id" in c ? c.id : c.kind))).toEqual(["z/seg-0", "text", "line"]);
    });

    it("a primitive may not `use` another (expansion must be core commands only)", async () => {
      const rt = rtWith(`(a) => [{ kind: "use", primitive: "zig", args: {}, id: "inner" }]`);
      await expect(rt.render(P, await rt.solve(P), "scene")).rejects.toThrow(/malformed/);
    });

    it("an expansion that throws or returns NaN is reported, not drawn", async () => {
      await expect(rtWith(`(a) => { throw new Error("boom"); }`).render(P, await rtWith("() => []").solve(P), "scene")).rejects.toBeInstanceOf(GeneratedCodeError);
      const nan = rtWith(`(a) => [{ kind: "polyline", id: "s", points: [{x:0,y:0},{x:NaN,y:1}] }]`);
      await expect(nan.render(P, await nan.solve(P), "scene")).rejects.toThrow(/malformed/);
    });

    it("an infinite loop inside an expansion times out like any other call", async () => {
      const rt = rtWith(`(a) => { for (;;) {} }`, 200);
      await expect(rt.render(P, await rt.solve(P), "scene")).rejects.toBeInstanceOf(SandboxTimeout);
    });
  });
});
