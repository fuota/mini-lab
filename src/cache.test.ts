import { cpSync, existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { adoptDefaults, cacheKey, generateCached, makeModuleCache } from "./cache";
import type { Llm } from "./generate";
import { springFixture as fx } from "./modules/fixture";
import { LIBRARY_DIR } from "./primitives/store";

const PROBLEM = "A 0.5 kg block on a frictionless surface is attached to a wall by a spring (k = 200 N/m), pulled 0.10 m and released. Find the period.";
const PROBLEM_2 = "A 3 kg block on a frictionless surface is attached to a wall by a spring (k = 120 N/m), pulled 0.30 m and released. Find the frequency.";

const derivedKeys = [
  ["m", "mass"], ["k", "stiffness"], ["A", "amplitude"], ["b", "damping"], ["g", "gravity"], ["omega0", "angular frequency"],
  ["period", "period"], ["springForce", "spring force"], ["weight", "weight"], ["normal", "normal force"],
  ["maxSpeed", "max speed"], ["energy", "energy"], ["zeta", "damping ratio"],
].map(([key, description]) => ({ key: key as string, description: description as string, unit: "", type: "number" as const }));
const plan = (params = fx.params) => ({
  kind: "spring_mass", summary: "s", dynamic: true,
  components: [{ name: "wall", description: "", primitive: null, isNew: false }, { name: "spring", description: "", primitive: "spring", isNew: false }, { name: "block", description: "", primitive: null, isNew: false }],
  params, derived: [...derivedKeys, { key: "regime", description: "r", unit: "", type: "string" as const }],
  signals: [{ name: "x", description: "displacement", unit: "m" }, { name: "v", description: "velocity", unit: "m/s" }], quantities: fx.quantities, steps: fx.steps, freeBody: "point" as const,
});
const mod = () => ({ solveSrc: fx.solveSrc, renderSrc: fx.renderSrc, formulasSrc: fx.formulasSrc, simulateSrc: fx.simulateSrc, primitiveDefs: [] });

function llm() {
  const calls: string[] = [];
  const planSystems: string[] = [];
  const f: Llm = async (req) => {
    if (req.system.includes("PLAN for an interactive")) planSystems.push(req.system);
    const stage = req.system.includes("PLAN for an interactive") ? "plan" : req.system.includes("write the code") ? "module" : "checks";
    calls.push(stage);
    const body = { plan: plan(), module: mod(), checks: fx.checks }[stage];
    return { text: JSON.stringify(body), provider: "fake", model: "fake-1", stop: "stop" };
  };
  return { f, calls, planSystems };
}
const dirs = () => {
  const root = mkdtempSync(path.join(tmpdir(), "minilab-cache-"));
  const libraryDir = path.join(root, "library");
  cpSync(LIBRARY_DIR, libraryDir, { recursive: true });
  return { cacheDir: path.join(root, "cache"), libraryDir };
};

describe("cache key", () => {
  it("is kind + sorted param names + dynamic flag, and ignores ranges, defaults and order", () => {
    const k = cacheKey(plan());
    expect(k).toBe(cacheKey(plan([...fx.params].reverse().map((p) => ({ ...p, default: p.min })))));
    expect(k).toContain("spring_mass|");
    expect(k.endsWith("|dynamic")).toBe(true);
    expect(cacheKey({ ...plan(), dynamic: false })).not.toBe(k);
    expect(cacheKey(plan(fx.params.slice(1)))).not.toBe(k);
  });
});

describe("adoptDefaults", () => {
  it("takes the new problem's defaults inside the cached ranges, and refuses a default outside them", () => {
    const p = fx.params.find((x) => x.name === "m")!;
    const inside = adoptDefaults(fx, plan(fx.params.map((x) => (x.name === "m" ? { ...x, default: (p.min + p.max) / 2 } : x))));
    expect(inside!.params.find((x) => x.name === "m")!.default).toBe((p.min + p.max) / 2);
    expect(inside!.solveSrc).toBe(fx.solveSrc);
    expect(adoptDefaults(fx, plan(fx.params.map((x) => (x.name === "m" ? { ...x, default: p.max * 10 } : x))))).toBeUndefined();
  });
});

describe("generateCached", () => {
  it("the first problem generates and stores; the second of the same kind is a hit with no module or checks call", async () => {
    const d = dirs();
    const a = llm();
    const r1 = await generateCached(PROBLEM, { llm: a.f, ...d });
    expect(r1.ok).toBe(true);
    expect(r1.stored).toBe(true);
    expect(r1.cacheHit).toBeUndefined();
    expect(a.calls.sort()).toEqual(["checks", "module", "plan"]);
    expect(readdirSync(d.cacheDir)).toHaveLength(1);

    const b = llm();
    const r2 = await generateCached(PROBLEM_2, { llm: b.f, ...d });
    expect(r2.ok).toBe(true);
    expect(r2.cacheHit).toBe(cacheKey(plan()));
    expect(r2.stored).toBe(false);
    expect(b.calls).toEqual(["plan"]);
    expect(r2.attempts[0]!.outcomes).toEqual([{ kind: "cache-hit", key: cacheKey(plan()) }]);
    expect(r2.module!.solveSrc).toBe(r1.module!.solveSrc);
  });

  it("shows the plan stage the cached kinds and their param names, so it can reuse them", async () => {
    const d = dirs();
    const a = llm();
    await generateCached(PROBLEM, { llm: a.f, ...d });
    expect(a.planSystems[0]).not.toContain("KNOWN KINDS"); // empty cache: nothing to show
    const b = llm();
    await generateCached(PROBLEM_2, { llm: b.f, ...d });
    expect(b.planSystems[0]).toContain("KNOWN KINDS");
    expect(b.planSystems[0]).toContain(`spring_mass (dynamic) params: ${fx.params.map((p) => p.name).join(", ")}`);
  });

  it("a cached module that fails validation is rejected and the run falls through to normal generation", async () => {
    const d = dirs();
    await generateCached(PROBLEM, { llm: llm().f, ...d });
    const file = path.join(d.cacheDir, readdirSync(d.cacheDir)[0]!);
    const { readFileSync, writeFileSync } = await import("node:fs");
    const e = JSON.parse(readFileSync(file, "utf8"));
    e.module.solveSrc = e.module.solveSrc.replace("Math.sqrt(k / m)", "Math.sqrt(k * m)");
    writeFileSync(file, JSON.stringify(e));
    const b = llm();
    const r = await generateCached(PROBLEM_2, { llm: b.f, ...d });
    expect(r.ok).toBe(true);
    expect(r.cacheHit).toBeUndefined();
    expect(r.attempts[0]!.outcomes.map((o) => o.kind)).toEqual(["cache-rejected", "passed"]);
    expect(b.calls.sort()).toEqual(["checks", "module", "plan"]);
    expect(r.stored).toBe(true); // the good module replaces the bad entry
    expect(makeModuleCache(d.cacheDir).lookup(plan() as never)).toBeDefined();
  });

  it("a different param shape is a miss", async () => {
    const d = dirs();
    await generateCached(PROBLEM, { llm: llm().f, ...d });
    expect(makeModuleCache(d.cacheDir).lookup(plan(fx.params.slice(1)) as never)).toBeUndefined();
  });

  it("does not store a module that failed to validate", async () => {
    const d = dirs();
    const bad: Llm = async (req) => {
      const stage = req.system.includes("PLAN for an interactive") ? "plan" : req.system.includes("write the code") ? "module" : "checks";
      const body = { plan: plan(), module: { ...mod(), solveSrc: fx.solveSrc.replace("Math.sqrt(k / m)", "Math.sqrt(k * m)") }, checks: fx.checks }[stage];
      return { text: JSON.stringify(body), provider: "fake", model: "fake-1", stop: "stop" };
    };
    const r = await generateCached(PROBLEM, { llm: bad, maxAttempts: 2, ...d });
    expect(r.ok).toBe(false);
    expect(r.stored).toBe(false);
    expect(existsSync(d.cacheDir)).toBe(false);
  });
});

describe("generateFromImage", () => {
  const IMG = [{ mediaType: "image/png", data: "AAAA" }];
  function visionLlm(transcript: unknown) {
    const seen: { stage: string; images: number; user: string }[] = [];
    const base = llm().f;
    const f: Llm = async (req) => {
      if (req.system.includes("TRANSCRIBE")) {
        seen.push({ stage: "transcribe", images: req.images?.length ?? 0, user: req.user });
        return { text: typeof transcript === "string" ? transcript : JSON.stringify(transcript), provider: "fake", model: "fake-1", stop: "stop" };
      }
      seen.push({ stage: req.system.includes("PLAN for an interactive") ? "plan" : "other", images: req.images?.length ?? 0, user: req.user });
      return base(req);
    };
    return { f, seen };
  }

  it("transcribes first, sends the picture only to that call, and feeds the text to the unchanged pipeline", async () => {
    const v = visionLlm({ problem: PROBLEM, figure: "A block on a table, spring to a wall on the left.", unclear: ["k digit smudged"] });
    const { generateFromImage } = await import("./cache");
    const r = await generateFromImage(IMG, { llm: v.f, ...dirs() });
    expect(r.ok).toBe(true);
    expect(r.transcript).toContain(PROBLEM);
    expect(r.transcript).toContain("Figure: A block on a table");
    expect(r.unclear).toEqual(["k digit smudged"]);
    expect(v.seen.filter((s) => s.images > 0).map((s) => s.stage)).toEqual(["transcribe"]);
    expect(v.seen.find((s) => s.stage === "plan")!.user).toContain(PROBLEM);
    expect(r.transcribeCall.stage).toBe("transcribe");
  });

  it("a transcript that is not the expected JSON, or too short, fails at the transcribe stage", async () => {
    const { generateFromImage } = await import("./cache");
    const { GenerationError } = await import("./generate");
    for (const bad of ["not json", { problem: "x", figure: "", unclear: [] }]) {
      const e = await generateFromImage(IMG, { llm: visionLlm(bad).f, ...dirs() }).catch((x) => x);
      expect(e).toBeInstanceOf(GenerationError);
      expect(e.stage).toBe("transcribe");
    }
    expect(await generateFromImage([], { llm: visionLlm("x").f, ...dirs() }).catch((x) => x.stage)).toBe("transcribe");
  });
});
