import { GeneratedCodeError, MalformedOutputError, SandboxTimeout } from "../runtime";
import { createPrimitiveSandbox, type PrimitiveRuntime } from "../sandbox/node";
import type { CoreCommand, PrimitiveDef } from "../types";
import { commandPoints } from "../validate";

export type PrimitiveCheckResult = { id: string; ok: boolean; problems: string[] };
export type PrimitiveReport = { name: string; ok: boolean; results: PrimitiveCheckResult[]; failures: PrimitiveCheckResult[] };

/** Limits on what one expansion may emit. A macro that explodes is rejected, not drawn. */
export const MAX_COMMANDS = 100;
export const MAX_POINTS = 2000;
export const MAX_COORD = 1e4;

const STRETCHES = [10, 30, 60];
const EPS = 1e-6;

type Args = Record<string, unknown>;

function argsFor(def: PrimitiveDef, stretch: number, over: Args = {}): Args {
  const out: Args = {};
  let vecIndex = 0;
  for (const a of def.args) {
    if (a.type === "vec") out[a.name] = { x: 10 + vecIndex++ * stretch, y: 50 };
    else if (a.type === "number") out[a.name] = typeof a.default === "number" ? a.default : 4;
    else if (a.type === "boolean") out[a.name] = typeof a.default === "boolean" ? a.default : false;
    else out[a.name] = typeof a.default === "string" ? a.default : "x";
  }
  return { ...out, ...over };
}

const allPoints = (cmds: CoreCommand[]) => cmds.flatMap(commandPoints);

type P = { x: number; y: number };
const distToSegment = (p: P, a: P, b: P): number => {
  const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
};
const distToPath = (p: P, pts: P[], closed: boolean): number => {
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) best = Math.min(best, distToSegment(p, pts[i]!, pts[i + 1]!));
  if (closed && pts.length > 2) best = Math.min(best, distToSegment(p, pts[pts.length - 1]!, pts[0]!));
  return best;
};

/** How far point p is from the drawn outline of one command (0 = on it). A rect or circle counts its centre too. */
function distToCommand(p: P, c: CoreCommand): number {
  switch (c.kind) {
    case "polygon": return distToPath(p, c.points, true);
    case "polyline": return distToPath(p, c.points, !!c.closed);
    case "line": case "arrow": return distToSegment(p, c.from, c.to);
    case "angleArc": case "text": return Math.hypot(p.x - c.at.x, p.y - c.at.y);
    case "circle": {
      const d = Math.hypot(p.x - c.center.x, p.y - c.center.y);
      return Math.min(d, Math.abs(d - c.r));
    }
    case "rect": {
      // into the rect's own frame (rotation is degrees counter-clockwise), then distance to its boundary
      const th = (-c.rotation * Math.PI) / 180, dx = p.x - c.center.x, dy = p.y - c.center.y;
      const lx = Math.abs(dx * Math.cos(th) - dy * Math.sin(th)), ly = Math.abs(dx * Math.sin(th) + dy * Math.cos(th));
      const hw = c.w / 2, hh = c.h / 2;
      const toBoundary = lx <= hw && ly <= hh ? Math.min(hw - lx, hh - ly) : Math.hypot(Math.max(0, lx - hw), Math.max(0, ly - hh));
      return Math.min(toBoundary, Math.hypot(dx, dy));
    }
  }
}
const shape = (cmds: CoreCommand[]) =>
  JSON.stringify(cmds.map((c) => [c.kind, "id" in c ? c.id : null, commandPoints(c).length]));
const describeError = (e: unknown): string => {
  if (e instanceof SandboxTimeout) return `timeout: ${e.message}`;
  if (e instanceof MalformedOutputError) return e.message;
  if (e instanceof GeneratedCodeError) return `threw: ${e.message}`;
  return `unexpected error: ${(e as Error)?.message ?? String(e)}`;
};

type Check = { id: string; run(def: PrimitiveDef, rt: PrimitiveRuntime): Promise<string[]> };

const CHECKS: Check[] = [
  {
    id: "primitive.core-only",
    async run(def, rt) {
      // expand() returns schema-valid CORE commands only (a primitive may not `use` another; NaN/Infinity
      // are rejected by the schema), with ids unique inside the expansion; anchors() returns finite points.
      const out: string[] = [];
      for (const L of STRETCHES) {
        const args = argsFor(def, L);
        const cmds = await rt.expand(args);
        const ids = cmds.flatMap((c) => ("id" in c ? [c.id] : []));
        const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
        if (dup.length) out.push(`duplicate ids in the expansion: ${[...new Set(dup)].join(", ")}`);
        await rt.anchors(args);
      }
      return out;
    },
  },
  {
    id: "primitive.deterministic",
    async run(def, rt) {
      const out: string[] = [];
      for (const L of STRETCHES) {
        const args = argsFor(def, L);
        if (JSON.stringify(await rt.expand(args)) !== JSON.stringify(await rt.expand(args))) out.push(`expand() differs between two calls with the same args (stretch ${L})`);
        if (JSON.stringify(await rt.anchors(args)) !== JSON.stringify(await rt.anchors(args))) out.push(`anchors() differs between two calls with the same args (stretch ${L})`);
      }
      return out;
    },
  },
  {
    id: "primitive.bounded",
    async run(def, rt) {
      const out: string[] = [];
      for (const L of STRETCHES) {
        const cmds = await rt.expand(argsFor(def, L));
        const pts = allPoints(cmds);
        if (cmds.length > MAX_COMMANDS) out.push(`${cmds.length} commands > ${MAX_COMMANDS} (stretch ${L})`);
        if (pts.length > MAX_POINTS) out.push(`${pts.length} points > ${MAX_POINTS} (stretch ${L})`);
        const far = pts.find((p) => Math.abs(p.x) > MAX_COORD || Math.abs(p.y) > MAX_COORD);
        if (far) out.push(`point (${far.x}, ${far.y}) beyond ±${MAX_COORD} (stretch ${L})`);
      }
      return out;
    },
  },
  {
    id: "primitive.anchors-on-geometry",
    async run(def, rt) {
      // Every declared attach point must lie ON the drawn outline (a vertex, a segment, a rect edge, a circle), otherwise whatever
      // is attached to it floats off the shape.
      const out: string[] = [];
      for (const L of STRETCHES) {
        const args = argsFor(def, L);
        const cmds = await rt.expand(args);
        for (const [name, a] of Object.entries(await rt.anchors(args))) {
          if (!cmds.some((c) => distToCommand(a, c) < EPS)) {
            out.push(`anchor "${name}" (${a.x.toFixed(2)}, ${a.y.toFixed(2)}) is not on the expansion's drawn outline (stretch ${L})`);
          }
        }
      }
      return out;
    },
  },
  {
    id: "primitive.degenerate-args",
    async run(def, rt) {
      // No blow-up at degenerate input: all vec args coincident (zero length), and each number arg at 0.
      const out: string[] = [];
      const probes: [string, Args][] = [["all vec args coincident", argsFor(def, 0)]];
      for (const a of def.args) if (a.type === "number") probes.push([`${a.name} = 0`, argsFor(def, 30, { [a.name]: 0 })]);
      for (const [label, args] of probes) {
        try {
          const cmds = await rt.expand(args);
          await rt.anchors(args);
          if (cmds.length === 0) out.push(`${label}: expansion is empty`);
        } catch (e) {
          out.push(`${label}: ${describeError(e)}`);
        }
      }
      return out;
    },
  },
  {
    id: "primitive.stable-ids",
    async run(def, rt) {
      // Element ids must not depend on the args (so the diagram keeps its keys while a slider drags).
      const out: string[] = [];
      const idsOf = async (args: Args) => JSON.stringify((await rt.expand(args)).flatMap((c) => ("id" in c ? [c.id] : [])).sort());
      const ref = await idsOf(argsFor(def, STRETCHES[0]!));
      for (const L of STRETCHES.slice(1)) if ((await idsOf(argsFor(def, L))) !== ref) { out.push(`element ids change with the vec args (stretch ${L})`); break; }
      for (const a of def.args) {
        if (a.type !== "number") continue;
        const base = argsFor(def, 30)[a.name] as number;
        for (const v of [base * 2, Math.max(1, base - 1)]) {
          if ((await idsOf(argsFor(def, 30, { [a.name]: v }))) !== (await idsOf(argsFor(def, 30)))) { out.push(`element ids change with ${a.name} (${base} → ${v})`); break; }
        }
      }
      return out;
    },
  },
  {
    id: "primitive.structure-invariant-under-stretch",
    async run(def, rt) {
      // Moving the vec args apart changes the geometry, not the structure: same commands, same ids,
      // same point counts. For a spring this is "stretching changes its length but not its coil count".
      if (def.args.filter((a) => a.type === "vec").length < 2) return [];
      const out: string[] = [];
      const ref = shape(await rt.expand(argsFor(def, STRETCHES[0]!)));
      for (const L of STRETCHES.slice(1)) {
        if (shape(await rt.expand(argsFor(def, L))) !== ref) out.push(`command structure changes when stretched from ${STRETCHES[0]} to ${L}`);
      }
      return out;
    },
  },
];

export const PRIMITIVE_CHECK_IDS = CHECKS.map((c) => c.id);

export async function validatePrimitive(def: PrimitiveDef, opts: { timeoutMs?: number } = {}): Promise<PrimitiveReport> {
  const rt = createPrimitiveSandbox(def, opts);
  const results: PrimitiveCheckResult[] = [];
  for (const check of CHECKS) {
    try {
      const problems = await check.run(def, rt);
      results.push({ id: check.id, ok: problems.length === 0, problems: problems.slice(0, 6) });
    } catch (e) {
      results.push({ id: check.id, ok: false, problems: [describeError(e)] });
    }
    // If it cannot even produce core commands, every later check would just repeat that one failure.
    if (check.id === "primitive.core-only" && !results.at(-1)!.ok) break;
  }
  const failures = results.filter((r) => !r.ok);
  return { name: def.name, ok: failures.length === 0, results, failures };
}

export const formatPrimitiveFailures = (r: PrimitiveReport) =>
  r.failures.map((f) => `[primitive error] ${f.id}\n  - ${f.problems.join("\n  - ")}`).join("\n");
