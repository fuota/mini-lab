import vm from "node:vm";
import { GeneratedCodeError, MalformedOutputError, SandboxTimeout, makeAsyncRuntime, sourcesOf, type AsyncRuntime, type RawCall } from "../runtime";
import { primitiveLibrary, type PrimitiveLibrary } from "../primitives";
import { CoreCommandsSchema, VecSchema, type CoreCommand, type PrimitiveDef, type ProblemModule, type Vec } from "../types";
import { z } from "zod";
import { GUEST_SRC } from "./guest";

export const NODE_TIMEOUT_MS = 1500;

/** A fresh vm context holding `sources` (name -> function expression). Returns a timeout-guarded raw call. */
function makeVmCall(sources: Record<string, string>, timeoutMs: number): RawCall {
  const ctx = vm.createContext(Object.create(null), { codeGeneration: { strings: true, wasm: false } });
  vm.runInContext(GUEST_SRC, ctx, { timeout: timeoutMs });

  const run = (msg: object): { ok: boolean; value?: unknown; error?: string } => {
    (ctx as Record<string, unknown>).__in = JSON.stringify(msg);
    try {
      const out = vm.runInContext("JSON.stringify(__handle(JSON.parse(__in)))", ctx, { timeout: timeoutMs }) as string;
      return JSON.parse(out) as { ok: boolean; value?: unknown; error?: string };
    } catch (e) {
      if ((e as { code?: string }).code === "ERR_SCRIPT_EXECUTION_TIMEOUT") {
        throw new SandboxTimeout(`call exceeded ${timeoutMs} ms`);
      }
      throw new GeneratedCodeError(String((e as Error).message));
    }
  };

  const init = run({ type: "init", id: 0, sources });
  const initError = init.ok ? null : init.error;

  return async (fn, args) => {
    if (initError) throw new GeneratedCodeError(`module failed to load: ${initError}`);
    const r = run({ type: "call", id: 1, fn, args });
    if (!r.ok) throw new GeneratedCodeError(r.error ?? "unknown error");
    return r.value;
  };
}

export function createNodeSandbox(m: ProblemModule, opts: { timeoutMs?: number; library?: PrimitiveLibrary } = {}): AsyncRuntime {
  const library = opts.library ?? primitiveLibrary;
  const call = makeVmCall(sourcesOf(m, library), opts.timeoutMs ?? NODE_TIMEOUT_MS);
  return makeAsyncRuntime(call, !!m.simulateSrc, () => {}, library);
}

/** A primitive running alone (Tier P). Same vm, same timeouts, same schema checks as in a module. */
export type PrimitiveRuntime = {
  expand(args: Record<string, unknown>): Promise<CoreCommand[]>;
  anchors(args: Record<string, unknown>): Promise<Record<string, Vec>>;
};

const AnchorsSchema = z.record(z.string(), VecSchema).refine((a) => Object.keys(a).length > 0, "anchors must name at least one point");

export function createPrimitiveSandbox(def: PrimitiveDef, opts: { timeoutMs?: number } = {}): PrimitiveRuntime {
  const call = makeVmCall({ expand: def.expandSrc, anchors: def.anchorsSrc }, opts.timeoutMs ?? NODE_TIMEOUT_MS);
  const parse = <T>(schema: z.ZodType<T>, what: string, v: unknown): T => {
    const r = schema.safeParse(v);
    if (r.success) return r.data;
    const first = r.error.issues[0];
    throw new MalformedOutputError(`${what} returned malformed output: ${first ? `${first.path.join(".") || "(root)"}: ${first.message}` : "invalid"}`);
  };
  return {
    expand: async (args) => parse(CoreCommandsSchema, `primitive "${def.name}" expand()`, await call("expand", [args])),
    anchors: async (args) => parse(AnchorsSchema, `primitive "${def.name}" anchors()`, await call("anchors", [args])),
  };
}
