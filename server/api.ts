import { z } from "zod";
import { appendRows, attemptRows, promptHash } from "../src/attemptLog";
import { generateCached, generateFromImage, type CachedRun } from "../src/cache";
import { GenerationError, type Llm } from "../src/generate";
import { checkEdit, ConfigSummarySchema, MAX_MESSAGE_CHARS, parseEdit, type EarlierVersion } from "../src/mutate";
import type { AttemptOutcome } from "../src/pipeline";
import { editSystem, editUser, type Feedback } from "../src/prompts";
import { LIBRARY_DIR, readLibraryDir } from "../src/primitives/store";
import type { PrimitiveDef, ProblemModule } from "../src/types";


export const MAX_IMAGES = 3;
/** Per image, base64 characters (about 6 MB of picture). The client downsizes photos first. */
export const MAX_IMAGE_CHARS = 8_000_000;
/** What the interactive app allows: the stricter the rules, the more first attempts miss, and a student is waiting. The benchmark sweep keeps its own, smaller limit. */
export const MAX_ATTEMPTS = 6;

export const RequestSchema = z
  .object({
    text: z.string().trim().min(20, "describe the problem in at least a sentence").max(4000).optional(),
    images: z
      .array(z.object({
        mediaType: z.enum(["image/png", "image/jpeg", "image/webp", "image/gif"]),
        data: z.string().min(16).max(MAX_IMAGE_CHARS).regex(/^[A-Za-z0-9+/]+=*$/, "image data must be base64"),
      }))
      .min(1).max(MAX_IMAGES).optional(),
  })
  .refine((r) => (r.text ? 1 : 0) + (r.images ? 1 : 0) === 1, { message: "send either text or images, not both and not neither" });

export type AttemptSummary = { n: number; stages: string[]; notes: string[] };

/** Set on the result of a structural chat edit: what changed, and the rewritten problem the new module was built from. */
export type EditNote = { change: string; problem: string };

export type ServerEvent =
  | { type: "progress"; message: string }
  /** A chat edit that needs no regeneration: sliders to move, or an explanation (Task 27). */
  | { type: "edit"; kind: "values"; set: Record<string, number> }
  | { type: "edit"; kind: "unclear"; reply: string }
  | {
      type: "result"; ok: true; module: ProblemModule; edit?: EditNote;
      /** The library primitives the module uses (new ones included), so the browser can build its sandbox. */
      primitives: PrimitiveDef[];
      transcript?: string; unclear?: string[]; cacheHit?: string; stored: boolean; disputed: string[]; attempts: AttemptSummary[];
    }
  | { type: "result"; ok: false; error: string; stage?: string; attempts: AttemptSummary[]; transcript?: string; edit?: EditNote };

export function serverErrorText(err: unknown, fallback: string): string {
  const m = err instanceof Error ? err.message : "";
  return /API_KEY|LLM_PROVIDER|LLM_MODEL|No API key/.test(m) && !/sk-[A-Za-z0-9_-]{10,}/.test(m) ? `${fallback.replace(/; see the server log$/, "")}: ${m.slice(0, 200)}` : fallback;
}

const clip = (s: string, n = 220) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The first thing the validator said was wrong, so an attempt log explains itself ("friction_arrow should be perpendicular to weight_arrow ...") and not only names a check. */
function firstProblem(text: string): string {
  const line = text.split("\n").map((l) => l.trim()).find((l) => l.startsWith("- "));
  return line ? ` (${clip(line.slice(2), 200)})` : "";
}

export function describeOutcome(o: AttemptOutcome): string {
  switch (o.kind) {
    case "stage-failed": return `${o.stage} stage ${o.errorKind}: ${clip(o.issues[0] ?? "")}`;
    case "primitive-failed": return `new shape ${o.names.join(", ")} failed its checks`;
    case "conformance-failed": return `code does not match the plan: ${clip(o.issues[0] ?? "")}`;
    case "validation-failed": return `validation failed: ${o.failedIds.join(", ")}${firstProblem(o.text)}`;
    case "cache-hit": return "reused a cached module";
    case "cache-rejected": return `a cached module did not fit this problem (${o.failedIds.join(", ")})`;
    case "passed": return o.disputed.length ? `passed (dropped as disputed: ${o.disputed.join(", ")})` : "passed";
  }
}

let busy = false;
/** True while a generation is running: one at a time, so a stuck tab cannot run up the bill. */
export const isBusy = () => busy;

type GenerateOptions = { llm: Llm; emit: (e: ServerEvent) => void; cacheDir?: string; libraryDir?: string; maxAttempts?: number; logPath?: string; earlier?: EarlierVersion };

export async function runGenerate(body: unknown, o: GenerateOptions): Promise<void> {
  const parsed = RequestSchema.safeParse(body);
  if (!parsed.success) return o.emit({ type: "result", ok: false, error: parsed.error.issues.map((i) => i.message).join("; "), attempts: [] });
  if (busy) return o.emit({ type: "result", ok: false, error: "another problem is being generated; wait for it to finish", attempts: [] });
  busy = true;
  try { await generateNow(parsed.data, o, "web"); } finally { busy = false; }
}

/** The pipeline half of a request, shared by a new problem and a structural chat edit. The caller holds `busy`. */
async function generateNow(input: { text?: string; images?: { mediaType: string; data: string }[] }, o: GenerateOptions, problemId: string, edit?: EditNote): Promise<void> {
  const fail = (error: string, extra: Partial<Extract<ServerEvent, { ok: false }>> = {}) => o.emit({ type: "result", ok: false, error, attempts: [], edit, ...extra });
  const libraryDir = o.libraryDir ?? LIBRARY_DIR;
  const opts = { llm: o.llm, maxAttempts: o.maxAttempts ?? MAX_ATTEMPTS, cacheDir: o.cacheDir, libraryDir, promptHash: promptHash(), earlier: o.earlier, lenient: true, onProgress: (message: string) => o.emit({ type: "progress", message }) };
  try {
    const { text, images } = input;
    const r = images ? await generateFromImage(images, opts) : await generateCached(text!, opts);
    const attempts: AttemptSummary[] = r.attempts.map((a) => ({ n: a.n, stages: a.stagesRun, notes: a.outcomes.map(describeOutcome) }));
    try {
      appendRows(attemptRows(r, { runId: `${new Date().toISOString()}.web`, problemId, sample: 1 }), o.logPath);
    } catch { /* logging must not fail a generation */ }
    const transcript = "transcript" in r ? (r as { transcript: string }).transcript : undefined;
    if (!r.ok || !r.module) {
      return fail(`no valid module after ${r.attempts.length} attempts`, { attempts, transcript, stage: undefined });
    }
    const used = new Set(r.module.primitives);
    const primitives = readLibraryDir(libraryDir).filter((d) => used.has(d.name));
    o.emit({
      type: "result", ok: true, module: r.module, primitives, stored: (r as CachedRun).stored, disputed: r.disputed, attempts,
      cacheHit: r.cacheHit, transcript, unclear: "unclear" in r ? (r as { unclear: string[] }).unclear : undefined, edit,
    });
  } catch (e) {
    if (e instanceof GenerationError) fail(`${e.stage} stage failed (${e.kind}): ${clip(e.issues[0] ?? "", 300)}`, { stage: e.stage });
    else fail(serverErrorText(e, "generation failed on the server; see the server log")), console.error(e);
  }
}

// ---- chat edits (Task 27) ------------------------------------------------------------------------------------

export const MutateRequestSchema = z.object({
  message: z.string().trim().min(1, "type what you want to change").max(MAX_MESSAGE_CHARS, `keep the request under ${MAX_MESSAGE_CHARS} characters`),
  /** The problem text on screen (typed, or read from the photo). Empty for the pinned default. */
  problem: z.string().trim().max(4000).default(""),
  config: ConfigSummarySchema,
});

/** How many times the model is asked to produce a usable edit (the second ask carries what was wrong with the first). */
const EDIT_TRIES = 2;

export async function runMutate(body: unknown, o: GenerateOptions): Promise<void> {
  const parsed = MutateRequestSchema.safeParse(body);
  if (!parsed.success) return o.emit({ type: "result", ok: false, error: parsed.error.issues.map((i) => i.message).join("; "), attempts: [] });
  if (busy) return o.emit({ type: "result", ok: false, error: "another problem is being generated; wait for it to finish", attempts: [] });
  busy = true;
  try {
    const { message, problem, config } = parsed.data;
    o.emit({ type: "progress", message: "reading your edit" });
    let fb: Feedback | undefined;
    let edit: ReturnType<typeof parseEdit> & { ok: true } | undefined;
    for (let i = 0; i < EDIT_TRIES && !edit; i++) {
      const call = await o.llm({ system: editSystem(), user: editUser(problem, config, message, fb), maxTokens: 3000 });
      const p = parseEdit(call.text);
      const issues = p.ok ? checkEdit(p.edit, config) : p.issues;
      if (p.ok && !issues.length) edit = p;
      else fb = { previous: call.text, issues: issues.join("\n") };
    }
    if (!edit) return o.emit({ type: "result", ok: false, error: `could not tell what that edit means: ${clip(fb?.issues ?? "", 300)}`, attempts: [] });

    const e = edit.edit;
    if (e.kind === "values") return o.emit({ type: "edit", kind: "values", set: e.set });
    if (e.kind === "unclear") return o.emit({ type: "edit", kind: "unclear", reply: e.reply });
    o.emit({ type: "progress", message: `this changes the setup (${e.change}); rebuilding the problem` });
    // The rewritten statement is solved as a NEW problem: the model is not shown the earlier steps or slider names. The original stays in the app
    // for comparison, and the student lands on the nearest step that survives (usually the first). Earlier versions of this code passed the
    // earlier step ids to the plan stage so they would be kept; that is gone on purpose: it added constraints to a stage that already struggles.
    await generateNow({ text: e.problem }, o, "web-edit", { change: e.change, problem: e.problem });
  } catch (err) {
    o.emit({ type: "result", ok: false, error: serverErrorText(err, "could not read the edit on the server; see the server log"), attempts: [] });
    console.error(err);
  } finally {
    busy = false;
  }
}
