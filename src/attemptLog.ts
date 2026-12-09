import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname } from "node:path";
import type { PipelineResult } from "./pipeline";
import { primitiveLibrary, type PrimitiveLibrary } from "./primitives";
import { checksSystem, moduleSystem, planSystem } from "./prompts";


/** Short hash of the three system prompts (with the library catalogue), so rows from different prompt versions are never pooled by accident. */
export const promptHash = (library: PrimitiveLibrary = primitiveLibrary): string =>
  createHash("sha1").update(planSystem(library) + moduleSystem(library) + checksSystem()).digest("hex").slice(0, 8);

export const LOG_PATH = "logs/attempts.jsonl";

export type AttemptRow = {
  runId: string;
  ts: string;
  problemId: string;
  /** Which sample of the same problem this run is (the pipeline is stochastic; every rate needs several). */
  sample: number;
  model: string;
  promptHash: string;
  attempt: number;
  stagesRun: string[];
  llmCalls: number;
  llmMs: number;
  outcome: "stage-failed" | "primitive-failed" | "conformance-failed" | "validation-failed" | "passed" | "cache-hit" | "cache-rejected";
  category: string | null;
  stage?: string;
  errorKind?: string;
  failedIds?: string[];
  taxonomy?: Record<string, number>;
  disputed?: string[];
  cacheKey?: string;
};

export type RunMeta = { runId: string; problemId: string; sample: number; ts?: string; promptHash?: string };

export function attemptRows(r: PipelineResult, meta: RunMeta): AttemptRow[] {
  const ts = meta.ts ?? new Date().toISOString();
  const rows: AttemptRow[] = [];
  for (const a of r.attempts) {
    const base = {
      runId: meta.runId, ts, problemId: meta.problemId, sample: meta.sample,
      model: a.calls[0]?.model ?? "", promptHash: meta.promptHash ?? promptHash(), attempt: a.n, stagesRun: a.stagesRun,
      llmCalls: a.calls.length, llmMs: a.calls.reduce((s, c) => s + c.ms, 0),
    };
    for (const o of a.outcomes) {
      switch (o.kind) {
        case "stage-failed": rows.push({ ...base, outcome: o.kind, category: o.category, stage: o.stage, errorKind: o.errorKind }); break;
        case "primitive-failed": rows.push({ ...base, outcome: o.kind, category: o.category, failedIds: o.names }); break;
        case "conformance-failed": rows.push({ ...base, outcome: o.kind, category: o.category }); break;
        case "validation-failed": rows.push({ ...base, outcome: o.kind, category: o.category, failedIds: o.failedIds, taxonomy: o.taxonomy }); break;
        case "cache-hit": rows.push({ ...base, outcome: o.kind, category: null, cacheKey: o.key }); break;
        case "cache-rejected": rows.push({ ...base, outcome: o.kind, category: null, cacheKey: o.key, failedIds: o.failedIds }); break;
        case "passed": rows.push({ ...base, outcome: o.kind, category: null, disputed: o.disputed }); break;
      }
    }
  }
  return rows;
}

export function appendRows(rows: AttemptRow[], path = LOG_PATH): void {
  if (!rows.length) return;
  if (!existsSync(dirname(path))) mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
}

export function readRows(path = LOG_PATH): AttemptRow[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as AttemptRow);
}

export type Summary = {
  runs: number;
  passed: number;
  successRate: number;
  /** Fraction of runs whose first attempt already passed: the baseline the retry loop is measured against. */
  firstAttemptRate: number;
  /** Over passing runs only. */
  attemptsToValid: { mean: number; max: number } | null;
  /** Failed ATTEMPTS (not runs) by category, over every attempt including those of runs that later passed. */
  failedAttemptsByCategory: Record<string, number>;
  /** Passing runs that dropped at least one Tier 2 check as disputed. */
  runsWithDisputes: number;
  /** Runs answered from the module cache (they count as passed; a hit costs no module or checks call). */
  cacheHits: number;
  byProblem: Record<string, { runs: number; passed: number; meanAttemptsToValid: number | null }>;
};

export function summarize(rows: AttemptRow[]): Summary {
  const runs = new Map<string, AttemptRow[]>();
  for (const r of rows) runs.set(r.runId, [...(runs.get(r.runId) ?? []), r]);
  const byCat: Record<string, number> = {};
  const failedAttempts = new Set<string>();
  const perProblem: Record<string, { runs: number; passed: number; att: number[] }> = {};
  const att: number[] = [];
  let passed = 0, first = 0, disputes = 0, cacheHits = 0;
  for (const [id, rs] of runs) {
    const prob = (perProblem[rs[0]!.problemId] ??= { runs: 0, passed: 0, att: [] });
    prob.runs++;
    const win = rs.find((r) => r.outcome === "passed" || r.outcome === "cache-hit");
    if (win?.outcome === "cache-hit") cacheHits++;
    if (win) {
      passed++; att.push(win.attempt); prob.passed++; prob.att.push(win.attempt);
      if (win.attempt === 1) first++;
      if (win.disputed?.length) disputes++;
    }
    for (const r of rs) {
      if (r.outcome === "passed" || r.outcome === "cache-hit" || r.outcome === "cache-rejected") continue;
      const key = `${id}#${r.attempt}#${r.category}`; // one count per attempt per category, however many stages failed
      if (failedAttempts.has(key)) continue;
      failedAttempts.add(key);
      byCat[r.category ?? "unknown"] = (byCat[r.category ?? "unknown"] ?? 0) + 1;
    }
  }
  const n = runs.size;
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  return {
    runs: n, passed, successRate: n ? passed / n : 0, firstAttemptRate: n ? first / n : 0,
    attemptsToValid: att.length ? { mean: mean(att)!, max: Math.max(...att) } : null,
    failedAttemptsByCategory: byCat, runsWithDisputes: disputes, cacheHits,
    byProblem: Object.fromEntries(Object.entries(perProblem).map(([k, v]) => [k, { runs: v.runs, passed: v.passed, meanAttemptsToValid: mean(v.att) }])),
  };
}
