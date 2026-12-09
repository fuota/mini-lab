import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendRows, attemptRows, promptHash, readRows, summarize } from "./attemptLog";
import type { Attempt, PipelineResult } from "./pipeline";

const call = (stage: "plan" | "module" | "checks", ms: number) => ({ stage, system: "", user: "", text: "SECRET RAW TEXT", provider: "p", model: "m-1", stop: "stop", ms });
const tax = { malformed: 0, physics: 0, geometry: 1, inconsistency: 2, dynamics: 0 };

const attempts: Attempt[] = [
  { n: 1, stagesRun: ["plan"], calls: [call("plan", 100)], outcomes: [{ kind: "stage-failed", stage: "plan", errorKind: "contract", issues: ["x"], category: "malformed" }] },
  { n: 2, stagesRun: ["plan", "module", "checks"], calls: [call("plan", 100), call("module", 400), call("checks", 200)], outcomes: [
    { kind: "stage-failed", stage: "checks", errorKind: "malformed", issues: ["bad json"], category: "malformed" },
    { kind: "validation-failed", failedIds: ["geometry.bounds", "consistency.label-values"], text: "long text", taxonomy: tax, category: "inconsistency" },
  ] },
  { n: 3, stagesRun: ["module"], calls: [call("module", 300)], outcomes: [{ kind: "passed", disputed: ["checks.derivatives"] }] },
];
const run = (over: Partial<PipelineResult> = {}): PipelineResult => ({ ok: true, problem: "p", primitiveDefs: [], reused: [], disputed: [], attempts, attemptsToValid: 3, ...over });

describe("attempt log", () => {
  it("writes one row per outcome, failures included, with category, stage and cost", () => {
    const rows = attemptRows(run(), { runId: "r1", problemId: "u07", sample: 2, ts: "T" });
    expect(rows.map((r) => [r.attempt, r.outcome, r.category])).toEqual([
      [1, "stage-failed", "malformed"], [2, "stage-failed", "malformed"], [2, "validation-failed", "inconsistency"], [3, "passed", null],
    ]);
    expect(rows[0]).toMatchObject({ runId: "r1", problemId: "u07", sample: 2, model: "m-1", stage: "plan", errorKind: "contract", llmCalls: 1, llmMs: 100 });
    expect(rows[2]).toMatchObject({ failedIds: ["geometry.bounds", "consistency.label-values"], taxonomy: tax, llmCalls: 3, llmMs: 700 });
    expect(rows[3]!.disputed).toEqual(["checks.derivatives"]);
  });

  it("stamps each row with the prompt version, which changes when a prompt changes", () => {
    const rows = attemptRows(run(), { runId: "r1", problemId: "u07", sample: 1 });
    expect(rows[0]!.promptHash).toMatch(/^[0-9a-f]{8}$/);
    expect(rows[0]!.promptHash).toBe(promptHash());
    expect(attemptRows(run(), { runId: "r1", problemId: "u07", sample: 1, promptHash: "deadbeef" })[0]!.promptHash).toBe("deadbeef");
    expect(promptHash({})).not.toBe(promptHash());
  });

  it("keeps rows small: no raw LLM text or validator prose", () => {
    const json = JSON.stringify(attemptRows(run(), { runId: "r1", problemId: "u07", sample: 1 }));
    expect(json).not.toContain("SECRET RAW TEXT");
    expect(json).not.toContain("long text");
  });

  it("appends JSONL and reads it back, creating the directory", () => {
    const path = join(mkdtempSync(join(tmpdir(), "minilab-log-")), "nested", "a.jsonl");
    const rows = attemptRows(run(), { runId: "r1", problemId: "u07", sample: 1, ts: "T" });
    appendRows(rows, path);
    appendRows(attemptRows(run(), { runId: "r2", problemId: "u07", sample: 2, ts: "T" }), path);
    expect(readFileSync(path, "utf8").trim().split("\n")).toHaveLength(8);
    expect(readRows(path).slice(0, 4)).toEqual(JSON.parse(JSON.stringify(rows)));
    expect(readRows(join(tmpdir(), "does-not-exist.jsonl"))).toEqual([]);
  });

  it("summarizes runs: success rate, first-attempt rate, attempts-to-valid, failure categories, disputes", () => {
    const pass1: Attempt[] = [{ n: 1, stagesRun: ["plan", "module", "checks"], calls: [call("plan", 1)], outcomes: [{ kind: "passed", disputed: [] }] }];
    const failed: Attempt[] = [{ n: 1, stagesRun: ["module"], calls: [call("module", 1)], outcomes: [{ kind: "validation-failed", failedIds: ["physics.textbook"], text: "", taxonomy: { ...tax, physics: 1 }, category: "physics" }] }];
    const rows = [
      ...attemptRows(run(), { runId: "a", problemId: "u07", sample: 1 }),
      ...attemptRows(run({ attempts: pass1, attemptsToValid: 1 }), { runId: "b", problemId: "u07", sample: 2 }),
      ...attemptRows(run({ ok: false, attempts: failed, attemptsToValid: null }), { runId: "c", problemId: "u02", sample: 1 }),
    ];
    const s = summarize(rows);
    expect(s).toMatchObject({ runs: 3, passed: 2, runsWithDisputes: 1 });
    expect(s.successRate).toBeCloseTo(2 / 3);
    expect(s.firstAttemptRate).toBeCloseTo(1 / 3);
    expect(s.attemptsToValid).toEqual({ mean: 2, max: 3 });
    // run a: attempt 1 (malformed), attempt 2 (malformed + inconsistency, two stages -> counted once per category); run c: physics
    expect(s.failedAttemptsByCategory).toEqual({ malformed: 2, inconsistency: 1, physics: 1 });
    expect(s.byProblem.u07).toEqual({ runs: 2, passed: 2, meanAttemptsToValid: 2 });
    expect(s.byProblem.u02).toEqual({ runs: 1, passed: 0, meanAttemptsToValid: null });
  });

  it("an empty log summarizes to zeros", () => {
    expect(summarize([])).toMatchObject({ runs: 0, passed: 0, successRate: 0, attemptsToValid: null });
  });
});

describe("attempt log: cache outcomes", () => {
  it("a cache hit counts as a passed run, and a rejected candidate is not a failed attempt", () => {
    const hit: Attempt[] = [{ n: 1, stagesRun: ["plan"], calls: [call("plan", 5)], outcomes: [{ kind: "cache-rejected", key: "k", failedIds: ["physics.textbook"] }, { kind: "cache-hit", key: "k" }] }];
    const rows = attemptRows(run({ attempts: hit, attemptsToValid: 1 }), { runId: "h", problemId: "u07", sample: 1 });
    expect(rows.map((r) => r.outcome)).toEqual(["cache-rejected", "cache-hit"]);
    expect(rows[1]!.cacheKey).toBe("k");
    const s = summarize(rows);
    expect(s).toMatchObject({ runs: 1, passed: 1, cacheHits: 1, failedAttemptsByCategory: {} });
    expect(s.firstAttemptRate).toBe(1);
  });
});
