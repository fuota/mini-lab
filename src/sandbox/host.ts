import { GeneratedCodeError, SandboxTimeout, makeAsyncRuntime, sourcesOf, type AsyncRuntime, type RawCall } from "../runtime";
import { primitiveLibrary, type PrimitiveLibrary } from "../primitives";
import type { ProblemModule } from "../types";
import { WORKER_SRC } from "./guest";

export const DEFAULT_TIMEOUT_MS = 1500;
const INIT_TIMEOUT_MS = 5000;

const srcdoc = () => {
  const worker = JSON.stringify(WORKER_SRC).replace(/<\//g, "<\\/");
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; connect-src 'none'"><script>
var w = new Worker(URL.createObjectURL(new Blob([${worker}], { type: "text/javascript" })));
addEventListener("message", function (e) { if (e.source === parent) w.postMessage(e.data); });
w.onmessage = function (e) { parent.postMessage(e.data, "*"); };
w.onerror = function (e) { parent.postMessage({ id: -1, ok: false, error: "worker error: " + e.message }, "*"); };
</script>`;
};

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

export function createSandbox(m: ProblemModule, opts: { timeoutMs?: number; library?: PrimitiveLibrary } = {}): AsyncRuntime {
  const library = opts.library ?? primitiveLibrary;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let frame: HTMLIFrameElement | null = null;
  let ready: Promise<void> | null = null;
  let seq = 0;
  let disposed = false;
  const pending = new Map<number, Pending>();

  const onMessage = (e: MessageEvent) => {
    if (!frame || e.source !== frame.contentWindow) return; // only our iframe
    const msg = e.data as { id?: number; ok?: boolean; value?: unknown; error?: string } | null;
    if (!msg || typeof msg.id !== "number") return;
    const p = pending.get(msg.id);
    if (!p) return;
    clearTimeout(p.timer);
    pending.delete(msg.id);
    if (msg.ok) p.resolve(msg.value);
    else p.reject(new GeneratedCodeError(msg.error ?? "unknown error"));
  };
  window.addEventListener("message", onMessage);

  const teardown = (reason: Error) => {
    for (const [id, p] of pending) {
      clearTimeout(p.timer);
      p.reject(reason);
      pending.delete(id);
    }
    frame?.remove();
    frame = null;
    ready = null;
  };

  const post = (msg: object) => frame!.contentWindow!.postMessage(msg, "*");

  const send = (msg: { type: string; [k: string]: unknown }, ms: number): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        // Kill everything: a stuck Worker cannot be interrupted any other way.
        teardown(new SandboxTimeout(`${msg.fn ?? msg.type}() exceeded ${ms} ms; sandbox restarted`));
      }, ms);
      pending.set(id, { resolve, reject, timer });
      post({ ...msg, id });
    });

  const boot = (): Promise<void> => {
    if (ready) return ready;
    const f = document.createElement("iframe");
    f.setAttribute("sandbox", "allow-scripts"); // deliberately NOT allow-same-origin
    f.style.display = "none";
    f.srcdoc = srcdoc();
    frame = f;
    ready = new Promise<void>((resolve, reject) => {
      f.addEventListener("load", () => {
        send({ type: "init", sources: sourcesOf(m, library) }, INIT_TIMEOUT_MS).then(() => resolve(), reject);
      });
    });
    document.body.appendChild(f);
    return ready;
  };

  const call: RawCall = async (fn, args) => {
    if (disposed) throw new Error("sandbox disposed");
    await boot();
    return send({ type: "call", fn, args }, timeoutMs);
  };

  return makeAsyncRuntime(call, !!m.simulateSrc, () => {
    disposed = true;
    window.removeEventListener("message", onMessage);
    teardown(new Error("sandbox disposed"));
  }, library);
}
