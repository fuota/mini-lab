import { mkdirSync, writeFileSync } from "node:fs";
import benchmark from "../src/benchmark/problems.json";
import { BenchmarkSchema, evalFormula } from "../src/benchmark/schema";
import { appendRows, attemptRows, promptHash } from "../src/attemptLog";
import { readFileSync } from "node:fs";
import { extname } from "node:path";
import { generateCached, generateFromImage, type ImageRun } from "../src/cache";
import type { LlmImage } from "../src/generate";
import { makeLibrary, primitiveLibrary } from "../src/primitives";
import { createNodeSandbox } from "../src/sandbox/node";
import { defaultParams } from "../src/types";
import { callLlm } from "./llm";

const bench = BenchmarkSchema.parse(benchmark);

async function one(id: string, text: string, answers: { name: string; value: number }[], sample: number, maxAttempts: number, images?: LlmImage[]) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const out = `scripts/out/${stamp}.${id}.s${sample}.generate.json`;
  const t0 = Date.now();
  console.log(`\n=== ${id} (sample ${sample})\n${text}\n`);
  const opts = { llm: callLlm, maxAttempts, promptHash: promptHash() };
  const r = images ? await generateFromImage(images, opts) : await generateCached(text, opts);
  const img = r as Partial<ImageRun>;
  if (img.transcript) console.log(`TRANSCRIPT:
${img.transcript}
${img.unclear?.length ? `UNCLEAR: ${img.unclear.join(" | ")}
` : ""}`);
  for (const a of r.attempts) {
    console.log(`attempt ${a.n}: ran [${a.stagesRun.join(", ")}]`);
    for (const o of a.outcomes) {
      if (o.kind === "stage-failed") console.log(`  ${o.stage} ${o.errorKind}: ${o.issues.slice(0, 3).join(" | ").slice(0, 300)}`);
      else if (o.kind === "validation-failed") console.log(`  validation failed [${o.failedIds.join(", ")}] taxonomy=${JSON.stringify(o.taxonomy)}`);
      else if (o.kind === "primitive-failed") console.log(`  primitive failed: ${o.names.join(", ")}`);
      else if (o.kind === "conformance-failed") console.log(`  plan conformance: ${o.issues.join(" | ").slice(0, 300)}`);
      else if (o.kind === "cache-hit") console.log(`  CACHE HIT ${o.key}`);
      else if (o.kind === "cache-rejected") console.log(`  cache candidate rejected [${o.failedIds.join(", ")}]`);
      else console.log(`  PASSED${o.disputed.length ? ` (disputed: ${o.disputed.join(", ")})` : ""}`);
    }
  }
  appendRows(attemptRows(r, { runId: `${stamp}.${id}.s${sample}`, problemId: id, sample }));
  let hit = 0;
  if (r.ok && r.module) {
    try {
      const library = makeLibrary([...Object.values(primitiveLibrary), ...r.primitiveDefs]);
      const d = await createNodeSandbox(r.module, { library, timeoutMs: 8000 }).solve(defaultParams(r.module));
      const nums = Object.values(d).filter((v): v is number => typeof v === "number");
      for (const a of answers) {
        if (nums.some((n) => Math.abs(n - a.value) <= 5e-3 * Math.abs(a.value) + 1e-12)) hit++; else console.log(`  answer not found in derived: ${a.name} = ${a.value}`);
      }
    } catch (e) { console.log("answer coverage: solve failed:", (e as Error).message); }
  }
  console.log(`${r.ok ? "OK" : "FAILED"} after ${r.attempts.length} attempt(s), ${((Date.now() - t0) / 1000).toFixed(0)} s, answers ${hit}/${answers.length}, new primitives [${r.primitiveDefs.map((d) => d.name).join(", ")}], registered [${r.registered.map((x) => `${x.name}:${x.status}`).join(", ")}], cached ${r.stored}`);
  mkdirSync("scripts/out", { recursive: true });
  writeFileSync(out, JSON.stringify({ id, sample, ...r, answersFound: `${hit}/${answers.length}` }, null, 2));
  console.log(`-> ${out}`);
  return r.ok;
}

async function main() {
  let args = process.argv.slice(2);
  const take = (flag: string, dflt: number) => { const i = args.indexOf(flag); if (i < 0) return dflt; const v = Number(args[i + 1]); args = [...args.slice(0, i), ...args.slice(i + 2)]; return v; };
  const samples = take("--samples", 1), attempts = take("--attempts", 4);
  if (!args.length) { console.error("usage: npm run generate -- [--samples N] [--attempts N] <benchmark-id> ... | --text \"...\" | --image <file> ..."); process.exit(2); }
  const tally: string[] = [];
  const run = async (id: string, text: string, answers: { name: string; value: number }[]) => {
    let ok = 0;
    for (let s = 1; s <= samples; s++) if (await one(id, text, answers, s, attempts)) ok++;
    tally.push(`${id}: ${ok}/${samples}`);
  };
  const MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" };
  if (args[0] === "--image") {
    const files = args.slice(1);
    const images = files.map((f) => ({ mediaType: MIME[extname(f).toLowerCase()] ?? "image/png", data: readFileSync(f).toString("base64") }));
    let ok = 0;
    for (let s = 1; s <= samples; s++) if (await one("image", "(photo)", [], s, attempts, images)) ok++;
    tally.push(`image: ${ok}/${samples}`);
  } else if (args[0] === "--text") await run("adhoc", args.slice(1).join(" "), []);
  else for (const id of args) {
    const p = bench.problems.find((x) => x.id === id);
    if (!p) { console.error(`unknown benchmark id: ${id}`); process.exit(2); }
    await run(id, p.text, p.answers.map((a) => ({ name: a.name, value: evalFormula(a.formula, p.givens, bench.constants) })));
  }
  console.log(`\nsummary (passed within ${attempts} attempts):\n  ${tally.join("\n  ")}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
