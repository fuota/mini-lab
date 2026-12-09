import { useEffect, useRef, useState, type FormEvent } from "react";
import { mutateOnServer, type MutateOutcome } from "./generateClient";
import { MAX_MESSAGE_CHARS, summarize } from "./mutate";
import type { Params, ProblemModule } from "./types";

export type Reply = { text: string; details?: string[] };
type Message = { id: number; role: "you" | "app"; text: string; details?: string[]; tone?: "ok" | "error" };

type Props = {
  module: ProblemModule;
  params: Params;
  /** The problem text on screen (typed, or read from the photo). */
  problemText: string;
  /** Move the sliders; returns the sentence to show. */
  onValues: (set: Record<string, number>) => Reply;
  /** Swap in the rebuilt problem; returns the sentence to show. */
  onStructural: (o: Extract<MutateOutcome, { kind: "structural" }>) => Reply;
};

export function ChatBox({ module, params, problemText, onValues, onStructural }: Props) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const nextId = useRef(1);
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => { log.current?.scrollTo?.({ top: log.current.scrollHeight }); }, [messages, progress]);

  const add = (m: Omit<Message, "id">) => setMessages((prev) => [...prev, { ...m, id: nextId.current++ }]);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const message = input.trim();
    if (!message || running) return;
    setInput("");
    add({ role: "you", text: message });
    setRunning(true);
    setProgress("reading your edit");
    const ctl = new AbortController();
    abort.current = ctl;
    try {
      const out = await mutateOnServer({ message, problem: problemText, config: summarize(module, params) }, { onProgress: setProgress, signal: ctl.signal });
      if (out.kind === "values") add({ role: "app", ...onValues(out.set), tone: "ok" });
      else if (out.kind === "structural") add({ role: "app", ...onStructural(out), tone: "ok" });
      else if (out.kind === "unclear") add({ role: "app", text: out.reply });
      else if (out.error !== "cancelled") {
        add({
          role: "app", tone: "error",
          text: `${out.change ? `Could not apply "${out.change}": ` : "Could not apply that: "}${out.error}. The problem on screen is unchanged.`,
          details: out.attempts.map((a) => `attempt ${a.n} (${a.stages.join(", ")}): ${a.notes.join("; ") || "no result"}`),
        });
      } else add({ role: "app", text: "Cancelled. Nothing changed." });
    } catch (err) {
      add({ role: "app", tone: "error", text: `Could not apply that: ${(err as Error).message}. The problem on screen is unchanged.` });
    } finally {
      setRunning(false);
      setProgress(null);
      abort.current = null;
    }
  };

  return (
    <section aria-label="Edit the problem" className="panel chat">
      <h3 className="sr-only">Edit the problem</h3>
      <div ref={log} role="log" aria-live="polite" aria-label="Chat messages" className="chat-log">
        {messages.length === 0 && (
          <p className="chat-hint">
            Try “make the angle 40°” (moves a slider) or “add a spring” (rebuilds the problem). Dragging a slider yourself never calls the model.
          </p>
        )}
        {messages.map((m) => (
          <div key={m.id} data-role={m.role} data-tone={m.tone} className="msg">
            {m.text}
            {m.details && m.details.length > 0 && (
              <details><summary>Attempt log</summary><ol>{m.details.map((d, i) => <li key={i}>{d}</li>)}</ol></details>
            )}
          </div>
        ))}
        {running && progress && <div role="status" className="progress-line">{progress}…</div>}
      </div>
      <form onSubmit={send} className="chat-form">
        <input id="chat-input" value={input} onChange={(e) => setInput(e.target.value)} disabled={running} maxLength={MAX_MESSAGE_CHARS}
          aria-label="Edit request" placeholder="e.g. make the mass 8 kg" />
        <button type="submit" disabled={running || !input.trim()}>Send</button>
        {running && <button type="button" onClick={() => abort.current?.abort()}>Cancel</button>}
      </form>
    </section>
  );
}
