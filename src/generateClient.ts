import type { ServerEvent } from "../server/api";
import type { ConfigSummary } from "./mutate";
import { PrimitiveDefSchema, ProblemModuleSchema, type PrimitiveDef, type ProblemModule } from "./types";

export type GenerateRequest = { text: string } | { images: { mediaType: string; data: string }[] };

export type GenerateSuccess = {
  ok: true; module: ProblemModule; primitives: PrimitiveDef[];
  transcript?: string; unclear: string[]; cacheHit?: string; disputed: string[];
  attempts: { n: number; stages: string[]; notes: string[] }[];
};
export type GenerateFailure = { ok: false; error: string; stage?: string; attempts: { n: number; stages: string[]; notes: string[] }[]; transcript?: string };
export type GenerateOutcome = GenerateSuccess | GenerateFailure;

type StreamOptions = { onProgress?: (message: string) => void; signal?: AbortSignal; fetchImpl?: typeof fetch; url?: string };
type Final = Exclude<ServerEvent, { type: "progress" }>;

/** POST a JSON body, read the newline-delimited event stream, forward progress, and return the one final event. */
async function postEvents(defaultUrl: string, body: unknown, o: StreamOptions): Promise<{ final: Final } | { error: string }> {
  let res: Response;
  try {
    res = await (o.fetchImpl ?? fetch)(o.url ?? defaultUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: o.signal });
  } catch (e) {
    return { error: (e as Error).name === "AbortError" ? "cancelled" : "could not reach the server (is `npm run dev` running?)" };
  }
  if (!res.ok || !res.body) {
    const msg = await res.json().then((j: { error?: string }) => j.error, () => undefined);
    return { error: msg ?? `server answered ${res.status}` };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let final: Final | undefined;
  const take = (line: string) => {
    if (!line.trim()) return;
    let ev: ServerEvent;
    try { ev = JSON.parse(line) as ServerEvent; } catch { return; }
    if (ev.type === "progress") o.onProgress?.(ev.message);
    else final = ev;
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) { take(buf.slice(0, i)); buf = buf.slice(i + 1); }
    }
    buf += decoder.decode();
    take(buf);
  } catch (e) {
    return { error: (e as Error).name === "AbortError" ? "cancelled" : "the connection broke before the server answered" };
  }
  return final ? { final } : { error: "the server closed the connection without an answer" };
}

type ResultEvent = Extract<ServerEvent, { type: "result" }>;

/** A result event, checked against the schemas before the app trusts it. */
function toOutcome(result: ResultEvent): GenerateOutcome {
  if (!result.ok) return { ok: false, error: result.error, stage: result.stage, attempts: result.attempts, transcript: result.transcript };
  const mod = ProblemModuleSchema.safeParse(result.module);
  if (!mod.success) return { ok: false, error: `the server sent a module that does not match the schema: ${mod.error.issues[0]?.path.join(".")}: ${mod.error.issues[0]?.message}`, attempts: result.attempts };
  const prims = result.primitives.map((p) => PrimitiveDefSchema.safeParse(p));
  if (prims.some((p) => !p.success)) return { ok: false, error: "the server sent a primitive that does not match the schema", attempts: result.attempts };
  return {
    ok: true, module: mod.data, primitives: prims.map((p) => p.data!), transcript: result.transcript, unclear: result.unclear ?? [],
    cacheHit: result.cacheHit, disputed: result.disputed, attempts: result.attempts,
  };
}

export async function generateOnServer(body: GenerateRequest, o: StreamOptions = {}): Promise<GenerateOutcome> {
  const r = await postEvents("/api/generate", body, o);
  if ("error" in r) return { ok: false, error: r.error, attempts: [] };
  if (r.final.type !== "result") return { ok: false, error: "the server answered with something unexpected", attempts: [] };
  return toOutcome(r.final);
}

// ---- chat edits (Task 27) ----------------------------------------------------------------------------------

export type MutateRequest = { message: string; problem: string; config: ConfigSummary };

export type MutateOutcome =
  | { kind: "values"; set: Record<string, number> }
  | { kind: "unclear"; reply: string }
  /** The edit changed the setup: a regenerated, validated module and the problem text it was built from. */
  | { kind: "structural"; generated: GenerateSuccess; change: string; problem: string }
  /** Nothing changed on screen. `change` is set when the edit was read as structural but the rebuild failed. */
  | { kind: "failed"; error: string; change?: string; stage?: string; attempts: GenerateFailure["attempts"] };

export async function mutateOnServer(body: MutateRequest, o: StreamOptions = {}): Promise<MutateOutcome> {
  const r = await postEvents("/api/mutate", body, o);
  if ("error" in r) return { kind: "failed", error: r.error, attempts: [] };
  const ev = r.final;
  if (ev.type === "edit") return ev.kind === "values" ? { kind: "values", set: ev.set } : { kind: "unclear", reply: ev.reply };
  const out = toOutcome(ev);
  if (!out.ok) return { kind: "failed", error: out.error, stage: out.stage, attempts: out.attempts, change: ev.edit?.change };
  if (!ev.edit) return { kind: "failed", error: "the server answered a chat edit with a plain problem", attempts: [] };
  return { kind: "structural", generated: out, change: ev.edit.change, problem: ev.edit.problem };
}
