import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GenerationError, transcribeStage, type CallRecord, type Llm, type LlmImage } from "./generate";
import { generateValidated, type ModuleCache, type PipelineResult } from "./pipeline";
import type { EarlierVersion } from "./mutate";
import type { Plan } from "./plan";
import { makeLibrary } from "./primitives";
import { LIBRARY_DIR, readLibraryDir, registerPrimitive } from "./primitives/store";
import { PrimitiveDefSchema, ProblemModuleSchema, type PrimitiveDef, type ProblemModule } from "./types";
import { z } from "zod";

export const CACHE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "modules", "cache");

/** kind + sorted param names + dynamic or static. Param names are the shape; ranges and defaults are not. */
export function cacheKey(plan: Pick<Plan, "kind" | "dynamic" | "params">): string {
  return `${plan.kind}|${plan.params.map((p) => p.name).sort().join(",")}|${plan.dynamic ? "dynamic" : "static"}`;
}

const fileFor = (key: string) => `${key.split("|")[0]!.replace(/[^a-z0-9_]/gi, "_")}.${createHash("sha1").update(key).digest("hex").slice(0, 8)}.json`;

const EntrySchema = z.object({
  key: z.string(),
  module: ProblemModuleSchema,
  primitiveDefs: z.array(PrimitiveDefSchema).default([]),
  provenance: z.object({ problem: z.string(), storedAt: z.string(), attemptsToValid: z.number().nullable(), promptHash: z.string().optional() }),
});
export type CacheEntry = z.infer<typeof EntrySchema>;

export function readEntry(key: string, dir = CACHE_DIR): CacheEntry | undefined {
  const file = path.join(dir, fileFor(key));
  if (!existsSync(file)) return undefined;
  const parsed = EntrySchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
  return parsed.success && parsed.data.key === key ? parsed.data : undefined;
}

export function listEntries(dir = CACHE_DIR): CacheEntry[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".json")).sort()
    .flatMap((f) => { const p = EntrySchema.safeParse(JSON.parse(readFileSync(path.join(dir, f), "utf8"))); return p.success ? [p.data] : []; });
}

export function writeEntry(entry: CacheEntry, dir = CACHE_DIR): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, fileFor(entry.key)), JSON.stringify(entry, null, 2) + "\n");
}

/** The cached module with the new problem's defaults, or undefined when a default falls outside the cached range. */
export function adoptDefaults(cached: ProblemModule, plan: Plan): ProblemModule | undefined {
  const params = cached.params.map((p) => {
    const want = plan.params.find((q) => q.name === p.name)?.default;
    return want === undefined ? p : { ...p, default: want };
  });
  if (params.some((p) => p.default < p.min || p.default > p.max)) return undefined;
  return { ...cached, params };
}

export function makeModuleCache(dir = CACHE_DIR): ModuleCache {
  return {
    kinds: () => listEntries(dir).map((e) => ({ kind: e.module.kind, params: e.module.params.map((q) => q.name), dynamic: !!e.module.simulateSrc })),
    lookup(plan) {
      const key = cacheKey(plan);
      const entry = readEntry(key, dir);
      const module = entry && adoptDefaults(entry.module, plan);
      return entry && module ? { key, module, primitiveDefs: entry.primitiveDefs } : undefined;
    },
  };
}

export type CachedRun = PipelineResult & {
  /** What happened to each new primitive when it was offered to the library. */
  registered: { name: string; status: "added" | "reused" | "rejected"; reason?: string }[];
  /** True when the module was written to the cache by this run. */
  stored: boolean;
};

export async function generateCached(problem: string, opts: { llm: Llm; maxAttempts?: number; cacheDir?: string; libraryDir?: string; promptHash?: string; onProgress?: (message: string) => void;
  /** false: neither read nor write the module cache (a coverage sweep must test generation, not the cache). New primitives are still registered. Default true. */
  useCache?: boolean;
  /** The earlier version (step ids, param names) of the problem being edited, kept where they still apply (Task 29). */
  earlier?: EarlierVersion;
  /** Interactive mode of the pipeline (see PipelineOptions.lenient). */
  lenient?: boolean }): Promise<CachedRun> {
  const libraryDir = opts.libraryDir ?? LIBRARY_DIR;
  const library = makeLibrary(readLibraryDir(libraryDir));
  const r = await generateValidated(problem, { llm: opts.llm, library, maxAttempts: opts.maxAttempts, cache: opts.useCache === false ? undefined : makeModuleCache(opts.cacheDir), onProgress: opts.onProgress, earlier: opts.earlier, lenient: opts.lenient });
  const registered: CachedRun["registered"] = [];
  let stored = false;
  if (r.ok && !r.cacheHit && r.module && r.plan) {
    for (const def of r.primitiveDefs as PrimitiveDef[]) {
      const res = await registerPrimitive(def, { dir: libraryDir });
      registered.push({ name: def.name, status: res.status, reason: res.status === "rejected" ? res.reason : undefined });
    }
    if (opts.useCache !== false && registered.every((x) => x.status !== "rejected")) {
      writeEntry({ key: cacheKey(r.plan), module: r.module, primitiveDefs: [], provenance: { problem, storedAt: new Date().toISOString(), attemptsToValid: r.attemptsToValid, promptHash: opts.promptHash } }, opts.cacheDir);
      stored = true;
    }
  }
  return { ...r, registered, stored };
}

export type ImageRun = CachedRun & { transcript: string; unclear: string[]; transcribeCall: CallRecord };

export async function generateFromImage(images: LlmImage[], opts: Parameters<typeof generateCached>[1]): Promise<ImageRun> {
  const calls: CallRecord[] = [];
  opts.onProgress?.("reading the image");
  const t = await transcribeStage(images, { llm: opts.llm, calls });
  if (t.text.length < 20) throw new GenerationError("transcribe", "contract", [`transcript too short to be a problem: "${t.text}"`], calls, t.text);
  const r = await generateCached(t.text, opts);
  return { ...r, transcript: t.text, unclear: t.unclear, transcribeCall: calls[0]! };
}
