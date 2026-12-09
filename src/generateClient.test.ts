import { describe, expect, it } from "vitest";
import { generateOnServer, mutateOnServer } from "./generateClient";
import { summarize } from "./mutate";
import { springFixture as fx } from "./modules/fixture";
import primitives from "./primitives/library/spring.json";
import { defaultParams } from "./types";

const enc = new TextEncoder();
/** A fetch whose body arrives in the given chunks (so lines can be split anywhere). */
const streamFetch = (chunks: string[], status = 200): typeof fetch => (async () =>
  new Response(new ReadableStream({ start(c) { for (const ch of chunks) c.enqueue(enc.encode(ch)); c.close(); } }), { status })) as typeof fetch;

const ok = { type: "result", ok: true, module: fx, primitives: [primitives], stored: true, disputed: [], attempts: [{ n: 1, stages: ["plan"], notes: ["passed"] }] };

describe("generateOnServer", () => {
  it("forwards progress and returns the validated module, with lines split across chunks", async () => {
    const line = JSON.stringify(ok) + "\n";
    const seen: string[] = [];
    const out = await generateOnServer({ text: "x".repeat(30) }, {
      onProgress: (m) => seen.push(m),
      fetchImpl: streamFetch([
        JSON.stringify({ type: "progress", message: "planning" }) + "\n" + '{"type":"progre',
        'ss","message":"validating"}\n',
        line.slice(0, 40), line.slice(40)]),
    });
    expect(seen).toEqual(["planning", "validating"]);
    expect(out.ok).toBe(true);
    if (out.ok) { expect(out.module.kind).toBe("spring_mass"); expect(out.primitives.map((p) => p.name)).toEqual(["spring"]); expect(out.unclear).toEqual([]); }
  });

  it("returns the server's failure with its attempt log", async () => {
    const f = { type: "result", ok: false, error: "no valid module after 4 attempts", attempts: [{ n: 1, stages: ["module"], notes: ["validation failed: geometry.bounds"] }] };
    const out = await generateOnServer({ text: "x".repeat(30) }, { fetchImpl: streamFetch([JSON.stringify(f) + "\n"]) });
    expect(out).toMatchObject({ ok: false, error: "no valid module after 4 attempts" });
    expect(out.attempts).toHaveLength(1);
  });

  it("refuses a module that does not match the schema instead of passing it on", async () => {
    const bad = { ...ok, module: { ...fx, solveSrc: undefined } };
    const out = await generateOnServer({ text: "x".repeat(30) }, { fetchImpl: streamFetch([JSON.stringify(bad) + "\n"]) });
    expect(out).toMatchObject({ ok: false });
    expect(!out.ok && out.error).toContain("schema");
  });

  it("reports an HTTP error, a stream with no answer, an unreachable server and a cancel, each readably", async () => {
    const http = await generateOnServer({ text: "x" }, { fetchImpl: (async () => new Response(JSON.stringify({ error: "request too large" }), { status: 400 })) as typeof fetch });
    expect(http).toMatchObject({ ok: false, error: "request too large" });
    const none = await generateOnServer({ text: "x" }, { fetchImpl: streamFetch([JSON.stringify({ type: "progress", message: "a" }) + "\n"]) });
    expect(!none.ok && none.error).toContain("without an answer");
    const down = await generateOnServer({ text: "x" }, { fetchImpl: (async () => { throw new TypeError("fetch failed"); }) as typeof fetch });
    expect(!down.ok && down.error).toContain("could not reach the server");
    const cancel = await generateOnServer({ text: "x" }, { fetchImpl: (async () => { throw Object.assign(new Error("x"), { name: "AbortError" }); }) as typeof fetch });
    expect(!cancel.ok && cancel.error).toBe("cancelled");
  });
});


describe("mutateOnServer (Task 27)", () => {
  const req = { message: "make it faster", problem: "p".repeat(30), config: summarize(fx, defaultParams(fx)) };
  const lines = (...e: unknown[]) => e.map((x) => JSON.stringify(x) + "\n");

  it("a value edit comes back as the sliders to set, after its progress", async () => {
    const seen: string[] = [];
    const out = await mutateOnServer(req, { onProgress: (m) => seen.push(m), fetchImpl: streamFetch(lines({ type: "progress", message: "reading your edit" }, { type: "edit", kind: "values", set: { m: 2 } })) });
    expect(out).toEqual({ kind: "values", set: { m: 2 } });
    expect(seen).toEqual(["reading your edit"]);
  });

  it("an unclear request comes back as the reply", async () => {
    expect(await mutateOnServer(req, { fetchImpl: streamFetch(lines({ type: "edit", kind: "unclear", reply: "I can change sliders." })) })).toEqual({ kind: "unclear", reply: "I can change sliders." });
  });

  it("a structural edit comes back as a validated module plus what changed and the rewritten problem", async () => {
    const out = await mutateOnServer(req, { fetchImpl: streamFetch(lines({ ...ok, edit: { change: "adds a damper", problem: "q".repeat(30) } })) });
    expect(out.kind).toBe("structural");
    if (out.kind === "structural") {
      expect(out.generated.module.kind).toBe("spring_mass");
      expect(out.change).toBe("adds a damper");
      expect(out.problem).toBe("q".repeat(30));
    }
  });

  it("a failed rebuild keeps what the edit was read as, so the answer can name it", async () => {
    const f = { type: "result", ok: false, error: "no valid module after 4 attempts", attempts: [{ n: 1, stages: ["module"], notes: ["validation failed: geometry.bounds"] }], edit: { change: "adds a damper", problem: "q".repeat(30) } };
    expect(await mutateOnServer(req, { fetchImpl: streamFetch(lines(f)) })).toMatchObject({ kind: "failed", error: "no valid module after 4 attempts", change: "adds a damper", attempts: [{ n: 1 }] });
  });

  it("refuses a structural module that fails the schema, and a plain problem answering a chat edit", async () => {
    const bad = { ...ok, module: { ...fx, solveSrc: undefined }, edit: { change: "x y z", problem: "q".repeat(30) } };
    expect(await mutateOnServer(req, { fetchImpl: streamFetch(lines(bad)) })).toMatchObject({ kind: "failed" });
    expect(await mutateOnServer(req, { fetchImpl: streamFetch(lines(ok)) })).toMatchObject({ kind: "failed", error: expect.stringContaining("plain problem") });
  });

  it("transport problems are failures, never exceptions", async () => {
    expect(await mutateOnServer(req, { fetchImpl: (async () => { throw new Error("offline"); }) as typeof fetch })).toMatchObject({ kind: "failed", error: expect.stringContaining("could not reach") });
    expect(await mutateOnServer(req, { fetchImpl: streamFetch([]) })).toMatchObject({ kind: "failed", error: expect.stringContaining("without an answer") });
  });
});
