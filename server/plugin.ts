import type { IncomingMessage, ServerResponse } from "node:http";
import { loadEnv, type Plugin } from "vite";

const MAX_BODY_BYTES = 26_000_000; // 3 images at the per-image cap, plus JSON overhead
/** What the model client reads from the environment: every provider key and the LLM_* settings, so adding a provider to scripts/llm.ts cannot leave its key behind. */
const isLlmEnv = (k: string) => /_API_KEY$/.test(k) || /^LLM_/.test(k);

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) { reject(new Error("request too large")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

export function generationApi(): Plugin {
  return {
    name: "minilab-generation-api",
    apply: "serve",
    configureServer(server) {
      const env = loadEnv(server.config.mode, server.config.root, "");
      for (const [k, v] of Object.entries(env)) if (isLlmEnv(k) && v && !process.env[k]) process.env[k] = v;

      const route = (path: string, run: "runGenerate" | "runMutate") => server.middlewares.use(path, async (req: IncomingMessage, res: ServerResponse) => {
        const send = (status: number, obj: unknown) => { res.statusCode = status; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(obj)); };
        if (req.method !== "POST") return send(405, { error: "POST only" });
        let body: unknown;
        try { body = JSON.parse(await readBody(req)); } catch (e) { return send(400, { error: (e as Error).message === "request too large" ? "request too large" : "body must be JSON" }); }

        res.statusCode = 200;
        res.setHeader("content-type", "application/x-ndjson");
        res.setHeader("cache-control", "no-store");
        res.setHeader("x-accel-buffering", "no");
        const emit = (e: unknown) => { if (!res.writableEnded) res.write(JSON.stringify(e) + "\n"); };
        try {
          const api = (await server.ssrLoadModule("/server/api.ts")) as typeof import("./api");
          const { callLlm } = (await server.ssrLoadModule("/scripts/llm.ts")) as typeof import("../scripts/llm");
          await api[run](body, { llm: callLlm, emit });
        } catch (e) {
          console.error(e);
          emit({ type: "result", ok: false, error: "the server could not start generation (is an API key set in .env?)", attempts: [] });
        }
        res.end();
      });
      route("/api/generate", "runGenerate");
      route("/api/mutate", "runMutate"); // chat edits (Task 27)
    },
  };
}
