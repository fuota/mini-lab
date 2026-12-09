import { mkdtempSync, existsSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { PrimitiveDef } from "../types";
import { primitiveLibrary } from ".";
import { LIBRARY_DIR, readLibraryDir, registerPrimitive, signature } from "./store";
import { PRIMITIVE_CHECK_IDS, validatePrimitive } from "./validate";

const spring = primitiveLibrary.spring!;

type Mut = { name: string; field: "expandSrc" | "anchorsSrc"; from: string; to: string; catches: string; timeoutMs?: number };
/** Deliberately broken springs. Each replacement must apply, or the test would pass for the wrong reason. */
const BROKEN: Mut[] = [
  { name: "wrong anchors (start offset by 5)", field: "anchorsSrc", from: "start: { x: args.from.x, y: args.from.y }", to: "start: { x: args.from.x + 5, y: args.from.y }", catches: "primitive.anchors-on-geometry" },
  { name: "NaN at zero length (no degenerate guard)", field: "expandSrc", from: "if (len < 1e-9) {", to: "if (false) {", catches: "primitive.degenerate-args" },
  { name: "throws at zero length", field: "expandSrc", from: "return [{ kind: 'polyline', points: [{ x: from.x, y: from.y }, { x: to.x, y: to.y }], id: 'coil' }];", to: "throw new Error('degenerate');", catches: "primitive.degenerate-args" },
  { name: "non-deterministic (random amplitude)", field: "expandSrc", from: "const w = args.width || 7;", to: "const w = (args.width || 7) * (0.9 + 0.2 * Math.random());", catches: "primitive.deterministic" },
  { name: "expands to a `use` of another primitive", field: "expandSrc", from: "return [{ kind: 'polyline', points: pts, id: 'coil' }];", to: "return [{ kind: 'use', primitive: 'spring', args: {}, id: 'inner' }];", catches: "primitive.core-only" },
  { name: "element id depends on the coil count", field: "expandSrc", from: "return [{ kind: 'polyline', points: pts, id: 'coil' }];", to: "return [{ kind: 'polyline', points: pts, id: 'coil-' + coils }];", catches: "primitive.stable-ids" },
  { name: "coil count changes when stretched", field: "expandSrc", from: "for (let i = 1; i <= coils; i++) {", to: "for (let i = 1; i <= Math.floor(len / 6); i++) {", catches: "primitive.structure-invariant-under-stretch" },
  { name: "explodes (thousands of points)", field: "expandSrc", from: "for (let i = 1; i <= coils; i++) {", to: "for (let i = 1; i <= coils * 2500; i++) {", catches: "primitive.bounded" },
  { name: "emits duplicate ids", field: "expandSrc", from: "return [{ kind: 'polyline', points: pts, id: 'coil' }];", to: "return [{ kind: 'polyline', points: pts, id: 'coil' }, { kind: 'polyline', points: pts, id: 'coil' }];", catches: "primitive.core-only" },
  { name: "infinite loop", field: "expandSrc", from: "const w = args.width || 7;", to: "const w = args.width || 7; if (args.coils === 0) { for (;;) {} }", catches: "primitive.degenerate-args", timeoutMs: 200 },
];

function broken(m: Mut): PrimitiveDef {
  const before = spring[m.field];
  const after = before.replace(m.from, m.to);
  if (after === before) throw new Error(`mutation "${m.name}" did not apply`);
  return { ...spring, [m.field]: after };
}

describe("Task 18, Tier P: the generated spring", () => {
  it("passes every primitive check", async () => {
    const r = await validatePrimitive(spring);
    expect(r.failures.map((f) => `${f.id}: ${f.problems.join("; ")}`)).toEqual([]);
    expect(r.results.map((x) => x.id)).toEqual(PRIMITIVE_CHECK_IDS);
  });
});

describe("Task 18, Tier P: each deliberately broken spring is rejected by the check aimed at it", () => {
  for (const m of BROKEN) {
    it(`${m.name}  →  ${m.catches}`, async () => {
      const r = await validatePrimitive(broken(m), { timeoutMs: m.timeoutMs });
      expect(r.ok, "a broken primitive must not pass").toBe(false);
      expect(r.failures.map((f) => f.id), `failed: ${r.failures.map((f) => f.id).join(", ")}`).toContain(m.catches);
    });
  }

  it("a root-cause failure is reported once, not once per later check", async () => {
    const nested = BROKEN.find((m) => m.name.startsWith("expands to a `use`"))!;
    const r = await validatePrimitive(broken(nested));
    expect(r.failures.map((f) => f.id)).toEqual(["primitive.core-only"]);
  });

  it("every Tier P check is exercised by at least one broken spring", () => {
    const covered = new Set(BROKEN.map((m) => m.catches));
    expect(PRIMITIVE_CHECK_IDS.filter((id) => !covered.has(id))).toEqual([]);
  });
});

describe("Tier P: anchors must lie on the drawn outline (not just on vertices)", () => {
  const block: PrimitiveDef = {
    name: "block_mass", description: "a rectangular block", args: [{ name: "center", type: "vec", description: "" }, { name: "size", type: "number", description: "", default: 4 }],
    anchorsSrc: "(a) => ({ left: { x: a.center.x - a.size / 2, y: a.center.y }, right: { x: a.center.x + a.size / 2, y: a.center.y }, top: { x: a.center.x, y: a.center.y + a.size / 2 }, centre: a.center })",
    expandSrc: "(a) => [{ kind: 'rect', center: a.center, w: a.size, h: a.size, rotation: 0, id: 'body' }]",
  };
  it("a rect with anchors at its edge midpoints and centre passes", async () => {
    const r = await validatePrimitive(block);
    expect(r.failures.map((f) => `${f.id}: ${f.problems.join("; ")}`)).toEqual([]);
  });
  it("an anchor floating in empty space is still rejected", async () => {
    const r = await validatePrimitive({ ...block, anchorsSrc: "(a) => ({ left: { x: a.center.x - a.size, y: a.center.y } })" });
    expect(r.failures.map((f) => f.id)).toContain("primitive.anchors-on-geometry");
  });
  it("circle: anchors on the circumference pass; polyline: a point on a segment (not a vertex) passes", async () => {
    const ball: PrimitiveDef = { ...block, name: "ball", expandSrc: "(a) => [{ kind: 'circle', center: a.center, r: a.size / 2, id: 'body' }]" };
    expect((await validatePrimitive(ball)).ok).toBe(true);
    const bar: PrimitiveDef = {
      name: "bar", description: "a bar", args: [{ name: "from", type: "vec", description: "" }, { name: "to", type: "vec", description: "" }],
      anchorsSrc: "(a) => ({ start: a.from, mid: { x: (a.from.x + a.to.x) / 2, y: (a.from.y + a.to.y) / 2 } })",
      expandSrc: "(a) => [{ kind: 'polyline', points: [a.from, a.to], id: 'bar' }]",
    };
    expect((await validatePrimitive(bar)).ok).toBe(true);
  });
});

describe("Task 18: the library", () => {
  const dirs: string[] = [];
  const tmp = () => { const d = mkdtempSync(path.join(os.tmpdir(), "minilab-lib-")); dirs.push(d); return d; };
  afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

  it("the shipped library is exactly the folder's contents, and every entry passes Tier P", async () => {
    const onDisk = readLibraryDir(LIBRARY_DIR).map((d) => d.name).sort();
    expect(Object.keys(primitiveLibrary).sort()).toEqual(onDisk);
    expect(onDisk).toContain("spring");
    for (const def of Object.values(primitiveLibrary)) expect((await validatePrimitive(def)).ok, def.name).toBe(true);
  });

  it("a valid primitive is added; the same name + signature is reused, not overwritten", async () => {
    const dir = tmp();
    const a = await registerPrimitive(spring, { dir });
    expect(a.status).toBe("added");
    expect(readdirSync(dir).sort()).toEqual(["index.ts", "spring.json"]);
    const again = await registerPrimitive({ ...spring, description: "a different wording" }, { dir });
    expect(again.status).toBe("reused");
    expect(readLibraryDir(dir)[0]!.description).toBe(spring.description);
  });

  it("the same name with a different signature is rejected", async () => {
    const dir = tmp();
    await registerPrimitive(spring, { dir });
    const clash = await registerPrimitive({ ...spring, args: spring.args.filter((x) => x.name !== "width") }, { dir });
    expect(clash.status).toBe("rejected");
    expect(clash.status === "rejected" && clash.reason).toMatch(/different signature/);
  });

  it("a broken primitive is rejected and writes nothing", async () => {
    const dir = tmp();
    for (const m of BROKEN.filter((x) => !x.timeoutMs)) {
      const r = await registerPrimitive({ ...broken(m), name: "bad_spring" }, { dir, timeoutMs: 500 });
      expect(r.status, m.name).toBe("rejected");
    }
    expect(existsSync(path.join(dir, "bad_spring.json"))).toBe(false);
    expect(readLibraryDir(dir)).toEqual([]);
  });

  it("a malformed def is rejected by schema before anything runs", async () => {
    const r = await registerPrimitive({ name: "Bad Name!", description: "x", args: [], anchorsSrc: "a", expandSrc: "e" }, { dir: tmp() });
    expect(r.status).toBe("rejected");
  });

  it("signature is name + ordered arg names and types", () => {
    expect(signature(spring)).toBe("spring(from:vec, to:vec, coils:number, width:number)");
  });
});
