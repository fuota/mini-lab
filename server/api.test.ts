import { cpSync, mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LIBRARY_DIR } from "../src/primitives/store";
import { SPRING_PROBLEM, springLlm, springModuleStage } from "../src/testLlm";
import { springFixture } from "../src/modules/fixture";
import { summarize } from "../src/mutate";
import { defaultParams } from "../src/types";
import { runGenerate, runMutate, type ServerEvent } from "./api";

function env() {
  const root = mkdtempSync(path.join(tmpdir(), "minilab-api-"));
  const libraryDir = path.join(root, "library");
  cpSync(LIBRARY_DIR, libraryDir, { recursive: true });
  return { cacheDir: path.join(root, "cache"), libraryDir, logPath: path.join(root, "attempts.jsonl") };
}
async function run(body: unknown, llm = springLlm().llm, extra: Record<string, unknown> = {}) {
  const events: ServerEvent[] = [];
  const e = env();
  await runGenerate(body, { llm, emit: (x) => events.push(x), ...e, ...extra });
  return { events, last: events.at(-1)!, ...e };
}
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

describe("runGenerate", () => {
  it("text in: streams progress, then one result with the module and the primitives it uses", async () => {
    const { events, last, logPath } = await run({ text: SPRING_PROBLEM });
    expect(events.filter((e) => e.type === "progress").length).toBeGreaterThanOrEqual(3);
    expect(events.filter((e) => e.type === "result")).toHaveLength(1);
    expect(last).toMatchObject({ type: "result", ok: true, stored: true, disputed: [] });
    if (last.type !== "result" || !last.ok) throw new Error("unreachable");
    expect(last.module.kind).toBe("spring_mass");
    expect(last.primitives.map((p) => p.name)).toEqual(["spring"]);
    expect(last.attempts[0]!.notes).toEqual(["passed"]);
    expect(readFileSync(logPath, "utf8")).toContain('"problemId":"web"'); // the attempt is logged like any other
  });

  it("image in: reads the picture first, returns the transcript", async () => {
    const s = springLlm({ transcript: { problem: SPRING_PROBLEM, figure: "block and spring", unclear: ["k smudged"] } });
    const { last } = await run({ images: [{ mediaType: "image/png", data: PNG }] }, s.llm);
    if (last.type !== "result" || !last.ok) throw new Error(JSON.stringify(last));
    expect(last.transcript).toContain("Figure: block and spring");
    expect(last.unclear).toEqual(["k smudged"]);
    expect(s.calls.filter((c) => c.images > 0).map((c) => c.stage)).toEqual(["transcribe"]);
  });

  it("a second problem of the same kind is answered from the cache and says so", async () => {
    const e = env();
    const events: ServerEvent[] = [];
    await runGenerate({ text: SPRING_PROBLEM }, { llm: springLlm().llm, emit: () => {}, ...e });
    await runGenerate({ text: SPRING_PROBLEM + " Then repeat." }, { llm: springLlm().llm, emit: (x) => events.push(x), ...e });
    const last = events.at(-1)!;
    expect(last).toMatchObject({ type: "result", ok: true, stored: false });
    expect((last as { cacheHit?: string }).cacheHit).toContain("spring_mass");
  });

  it("rejects malformed requests before any LLM call", async () => {
    const s = springLlm();
    for (const body of [{}, { text: "short" }, { text: SPRING_PROBLEM, images: [{ mediaType: "image/png", data: PNG }] }, { images: [] }, { images: [{ mediaType: "application/pdf", data: PNG }] }, { images: [{ mediaType: "image/png", data: "not base64!!" }] }, "string", null]) {
      const { last } = await run(body, s.llm);
      expect(last).toMatchObject({ type: "result", ok: false });
    }
    expect(s.calls).toHaveLength(0);
  });

  it("a generation that never validates ends in a failure result with the attempt log, not a module", async () => {
    const bad = { ...springModuleStage(), solveSrc: springModuleStage().solveSrc.replace("Math.sqrt(k / m)", "Math.sqrt(k * m)") };
    const { last, cacheDir } = await run({ text: SPRING_PROBLEM }, springLlm({ module: bad }).llm, { maxAttempts: 2 });
    if (last.type !== "result" || last.ok) throw new Error("expected a failure");
    expect(last.error).toContain("no valid module");
    expect(last.attempts).toHaveLength(2);
    expect(last.attempts[0]!.notes.join()).toContain("validation failed");
    expect(existsSync(cacheDir)).toBe(false);
  });

  it("an LLM that fails at the first stage is reported with its stage, and never as a server crash", async () => {
    const { last } = await run({ text: SPRING_PROBLEM }, async () => ({ text: "not json", provider: "x", model: "x", stop: "stop" }), { maxAttempts: 1 });
    expect(last).toMatchObject({ type: "result", ok: false });
  });

  it("only one generation runs at a time", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const base = springLlm().llm;
    const slow: typeof base = async (req) => { await gate; return base(req); };
    const first = run({ text: SPRING_PROBLEM }, slow);
    await new Promise((r) => setTimeout(r, 20));
    const second = await run({ text: SPRING_PROBLEM });
    expect(second.last).toMatchObject({ ok: false, error: expect.stringContaining("another problem") });
    release();
    expect((await first).last).toMatchObject({ ok: true });
  });

  it("never puts an API key in what it emits", async () => {
    process.env.DEEPSEEK_API_KEY = "sk-secret-test-key";
    const { events } = await run({ text: SPRING_PROBLEM });
    expect(JSON.stringify(events)).not.toContain("sk-secret-test-key");
    delete process.env.DEEPSEEK_API_KEY;
  });
});


describe("runMutate (Task 27)", () => {
  const config = summarize(springFixture, defaultParams(springFixture));
  const slider = config.params[0]!.name;
  const body = (message: string) => ({ message, problem: SPRING_PROBLEM, config });
  const NEW_PROBLEM = SPRING_PROBLEM + " Then add a viscous damper with coefficient 2 N s/m and find the damping ratio.";

  /** A scripted LLM: edit-reading calls get `answers` in order (the last repeats), everything else is the spring pipeline. */
  function scripted(...answers: unknown[]) {
    const spring = springLlm().llm;
    const edits: { user: string }[] = [];
    const llm: typeof spring = async (req) => {
      if (!req.system.includes("READ ONE EDIT REQUEST")) return spring(req);
      const a = answers[Math.min(edits.length, answers.length - 1)];
      edits.push({ user: req.user });
      return { text: typeof a === "string" ? a : JSON.stringify(a), provider: "fake", model: "fake-1", stop: "stop" };
    };
    return { llm, edits };
  }
  async function mutate(b: unknown, llm: ReturnType<typeof scripted>["llm"], extra: Record<string, unknown> = {}) {
    const events: ServerEvent[] = [];
    const e = env();
    await runMutate(b, { llm, emit: (x) => events.push(x), ...e, ...extra });
    return { events, last: events.at(-1)!, ...e };
  }

  it("a value edit costs one model call (reading the sentence), regenerates nothing, and touches no cache", async () => {
    const s = scripted({ kind: "values", set: { [slider]: config.params[0]!.max } });
    const { events, last, cacheDir } = await mutate(body("make it the maximum"), s.llm);
    expect(last).toEqual({ type: "edit", kind: "values", set: { [slider]: config.params[0]!.max } });
    expect(s.edits).toHaveLength(1);
    expect(events.filter((e) => e.type === "progress").map((e) => (e as { message: string }).message)).toEqual(["reading your edit"]);
    expect(existsSync(cacheDir)).toBe(false);
  });

  it("the model is shown the problem, the sliders with their current values, and the request", async () => {
    const s = scripted({ kind: "unclear", reply: "x" });
    await mutate(body("what is k?"), s.llm);
    const u = s.edits[0]!.user;
    expect(u).toContain(SPRING_PROBLEM);
    expect(u).toContain(slider);
    expect(u).toContain("what is k?");
  });

  it("an unclear request is only an answer", async () => {
    const { last } = await mutate(body("thanks!"), scripted({ kind: "unclear", reply: "I can change a slider or the setup." }).llm);
    expect(last).toEqual({ type: "edit", kind: "unclear", reply: "I can change a slider or the setup." });
  });

  it("a structural edit runs the pipeline on the rewritten problem and returns a module with what changed", async () => {
    const s = scripted({ kind: "structural", change: "adds a viscous damper", problem: NEW_PROBLEM });
    const { events, last, logPath } = await mutate(body("add a damper"), s.llm);
    const progress = events.filter((e) => e.type === "progress").map((e) => (e as { message: string }).message);
    expect(progress[0]).toBe("reading your edit");
    expect(progress.some((m) => m.includes("this changes the setup"))).toBe(true);
    expect(progress.length).toBeGreaterThanOrEqual(4); // plus the pipeline's own progress
    if (last.type !== "result" || !last.ok) throw new Error(JSON.stringify(last));
    expect(last.module.kind).toBe("spring_mass");
    expect(last.edit).toEqual({ change: "adds a viscous damper", problem: NEW_PROBLEM });
    expect(readFileSync(logPath, "utf8")).toContain('"problemId":"web-edit"');
  });

  it("a structural edit is solved as a NEW problem: the plan stage gets the rewritten statement and nothing about the earlier version", async () => {
    const sp = springLlm();
    const llm: typeof sp.llm = async (req) => req.system.includes("READ ONE EDIT REQUEST")
      ? { text: JSON.stringify({ kind: "structural", change: "adds a damper", problem: NEW_PROBLEM }), provider: "f", model: "f", stop: "stop" }
      : sp.llm(req);
    await mutate(body("add a damper"), llm);
    const planCall = sp.calls.find((c) => c.stage === "plan")!;
    expect(planCall.user).toContain(NEW_PROBLEM);
    expect(planCall.user).not.toContain("EARLIER VERSION");
    for (const s of config.steps) expect(planCall.user).not.toContain(s.id);
    for (const c of sp.calls) expect(c.user).not.toContain("EARLIER VERSION");
  });

  it("a plain upload does not carry any earlier steps", async () => {
    const sp = springLlm();
    await run({ text: SPRING_PROBLEM }, sp.llm);
    expect(sp.calls.find((c) => c.stage === "plan")!.user).not.toContain("EARLIER VERSION");
  });

  it("an answer naming a slider that does not exist is asked again with the reason, then used", async () => {
    const s = scripted({ kind: "values", set: { angle: 40 } }, { kind: "values", set: { [slider]: 1 } });
    const { last } = await mutate(body("set the angle"), s.llm);
    expect(last).toMatchObject({ type: "edit", kind: "values" });
    expect(s.edits).toHaveLength(2);
    expect(s.edits[1]!.user).toContain('"angle" is not a slider');
  });

  it("a value beyond the slider's range is sent back to the model, which then rebuilds the problem instead of clamping", async () => {
    const max = config.params[0]!.max;
    const s = scripted({ kind: "values", set: { [slider]: max * 3 } }, { kind: "structural", change: `widens ${slider} to include ${max * 3}`, problem: NEW_PROBLEM });
    const { events, last } = await mutate(body(`make ${slider} ${max * 3}`), s.llm);
    expect(s.edits).toHaveLength(2);
    expect(s.edits[1]!.user).toContain("outside the slider's range");
    expect(s.edits[1]!.user).toContain('answer "structural"');
    expect(events.some((e) => e.type === "edit" && e.kind === "values")).toBe(false); // never reached the browser as a clamped slider move
    if (last.type !== "result" || !last.ok) throw new Error(JSON.stringify(last));
    expect(last.edit?.change).toContain("widens");
  });

  it("an answer that never becomes usable is a failure that changes nothing, after two tries", async () => {
    const s = scripted("not json at all");
    const { last } = await mutate(body("???"), s.llm);
    expect(last).toMatchObject({ type: "result", ok: false });
    expect((last as { error: string }).error).toContain("could not tell what that edit means");
    expect(s.edits).toHaveLength(2);
  });

  it("a structural edit whose rebuild never validates reports the failure with the change and the attempt log", async () => {
    const bad = { ...springModuleStage(), solveSrc: springModuleStage().solveSrc.replace("Math.sqrt(k / m)", "Math.sqrt(k * m)") };
    const spring = springLlm({ module: bad }).llm;
    const llm: typeof spring = async (req) => req.system.includes("READ ONE EDIT REQUEST")
      ? { text: JSON.stringify({ kind: "structural", change: "adds a damper", problem: NEW_PROBLEM }), provider: "f", model: "f", stop: "stop" }
      : spring(req);
    const { last, cacheDir } = await mutate(body("add a damper"), llm, { maxAttempts: 2 });
    if (last.type !== "result" || last.ok) throw new Error("expected a failure");
    expect(last.edit).toEqual({ change: "adds a damper", problem: NEW_PROBLEM });
    expect(last.attempts).toHaveLength(2);
    expect(existsSync(cacheDir)).toBe(false);
  });

  it("rejects malformed requests before any model call", async () => {
    const s = scripted({ kind: "unclear", reply: "x" });
    for (const b of [{}, { message: "" }, { message: "x".repeat(501), config }, { message: "hi" }, { message: "hi", config: { ...config, params: [] } }, null, "str"]) {
      expect((await mutate(b, s.llm)).last).toMatchObject({ type: "result", ok: false });
    }
    expect(s.edits).toHaveLength(0);
  });

  it("shares the one-at-a-time lock with generation", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const base = springLlm().llm;
    const slow: typeof base = async (req) => { await gate; return base(req); };
    const first = run({ text: SPRING_PROBLEM }, slow);
    await new Promise((r) => setTimeout(r, 20));
    const second = await mutate(body("make it bigger"), scripted({ kind: "unclear", reply: "x" }).llm);
    expect(second.last).toMatchObject({ ok: false, error: expect.stringContaining("another problem") });
    release();
    await first;
    // and the lock is released afterwards, even by a value edit
    expect((await mutate(body("x"), scripted({ kind: "unclear", reply: "y" }).llm)).last).toMatchObject({ type: "edit" });
  });

  it("a configuration error (a missing key) is shown to the student, a secret never is, other errors stay in the log", async () => {
    const noKey = async () => { throw new Error("OPENAI_API_KEY is not set (needed for LLM_PROVIDER=openai)"); };
    const { last } = await mutate(body("x"), noKey as never);
    expect(last).toMatchObject({ type: "result", ok: false });
    expect((last as { error: string }).error).toContain("OPENAI_API_KEY is not set");
    const leaky = async () => { throw new Error("HTTP 401: Incorrect API_KEY provided: sk-proj-ABCDEFGHIJKLMNOP"); };
    expect(((await mutate(body("x"), leaky as never)).last as { error: string }).error).toBe("could not read the edit on the server; see the server log");
    const plain = async () => { throw new Error("network down"); };
    expect(((await mutate(body("x"), plain as never)).last as { error: string }).error).toBe("could not read the edit on the server; see the server log");
  });

  it("an LLM that throws is reported, not a crash, and the lock is released", async () => {
    const boom = async () => { throw new Error("network down"); };
    const { last } = await mutate(body("x"), boom as never);
    expect(last).toMatchObject({ type: "result", ok: false });
    expect((await mutate(body("x"), scripted({ kind: "unclear", reply: "y" }).llm)).last).toMatchObject({ type: "edit" });
  });
});
