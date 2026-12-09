import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { appendRows, attemptRows, promptHash } from "../src/attemptLog";
import benchmark from "../src/benchmark/problems.json";
import heldout from "../src/benchmark/heldout.json";
import { BenchmarkSchema, evalFormula } from "../src/benchmark/schema";
import { resultsMarkdown, type SweepRow } from "../src/benchmark/sweep";
import { generateCached } from "../src/cache";
import { makeLibrary, primitiveLibrary } from "../src/primitives";
import { createNodeSandbox } from "../src/sandbox/node";
import { defaultParams } from "../src/types";
import { callLlm } from "./llm";

let args = process.argv.slice(2);
const HELDOUT = args.includes("--heldout") ? (args.splice(args.indexOf("--heldout"), 1), true) : false;
const RESULTS = HELDOUT ? "src/benchmark/RESULTS-heldout.md" : "src/benchmark/RESULTS.md";
const bench = BenchmarkSchema.parse(HELDOUT ? heldout : benchmark);
const flag = (name: string): string | undefined => { const i = args.indexOf(name); if (i < 0) return undefined; const v = args[i + 1]; args = [...args.slice(0, i), ...args.slice(i + 2)]; return v; };

const readRows = (path: string): SweepRow[] => (existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as SweepRow) : []);
const writeTable = (rows: SweepRow[], maxAttempts: number) => {
  writeFileSync(RESULTS, resultsMarkdown(rows, { date: new Date().toISOString().slice(0, 10), maxAttempts }));
  console.log(`-> ${RESULTS} (${rows.length} runs)`);
};

const tableIdx = args.indexOf("--table");
if (tableIdx >= 0) {
  const files = args.slice(tableIdx + 1);
  if (!files.length) { console.error("usage: npm run sweep -- --table <jsonl> ..."); process.exit(2); }
  writeTable(files.flatMap(readRows), Number(flag("--attempts") ?? 4));
  process.exit(0);
}

const samples = Number(flag("--samples") ?? 1);
const maxAttempts = Number(flag("--attempts") ?? 4);
const units = flag("--units")?.split(",").map(Number);
const ids = flag("--ids")?.split(",");
const save = args.includes("--save") ? (args.splice(args.indexOf("--save"), 1), true) : false;
const out = flag("--out") ?? `logs/sweep-${new Date().toISOString().replace(/[:.]/g, "-")}.jsonl`;
mkdirSync(dirname(out), { recursive: true });

const done = new Set(readRows(out).map((r) => `${r.id}#${r.sample}`));
const todo = bench.problems.filter((p) => p.reach === "initial" && (!units || units.includes(p.unit)) && (!ids || ids.includes(p.id)));
console.log(`sweep: ${todo.length} problems x ${samples} sample(s), ${maxAttempts} attempts, out=${out}, already done: ${done.size}`);

const hash = promptHash();
const infra: string[] = [];
let stopped = false;
let n = 0;
outer: for (const p of todo) {
  for (let s = 1; s <= samples; s++) {
    n++;
    if (done.has(`${p.id}#${s}`)) { console.log(`[${n}] ${p.id} s${s}: skipped (already in ${out})`); continue; }
    const t0 = Date.now();
    const answers = p.answers.map((a) => ({ name: a.name, value: evalFormula(a.formula, p.givens, bench.constants) }));
    let row: SweepRow;
    try {
      const r = await generateCached(p.text, { llm: callLlm, maxAttempts, promptHash: hash, useCache: false });
      if (save) {
        mkdirSync("scripts/out/sweep-records", { recursive: true });
        writeFileSync(`scripts/out/sweep-records/${p.id}.s${s}.json`, JSON.stringify({ id: p.id, text: p.text, answers, ok: r.ok, disputed: r.disputed, plan: r.plan, module: r.module, attempts: r.attempts }, null, 2));
      }
      appendRows(attemptRows(r, { runId: `sweep.${p.id}.s${s}.${t0}`, problemId: p.id, sample: s, promptHash: hash }));

      let found = 0;
      if (r.ok && r.module) {
        try {
          const lib = makeLibrary([...Object.values(primitiveLibrary), ...r.primitiveDefs.filter((d) => !(d.name in primitiveLibrary))]);
          const d = await createNodeSandbox(r.module, { library: lib, timeoutMs: 8000 }).solve(defaultParams(r.module));
          const nums = Object.values(d).filter((v): v is number => typeof v === "number");
          found = answers.filter((a) => nums.some((x) => Math.abs(x - a.value) <= 5e-3 * Math.abs(a.value) + 1e-12)).length;
        } catch { /* found stays 0: solve failed at the defaults */ }
      }
      const cats: Record<string, number> = {};
      for (const a of r.attempts) {
        const seen = new Set<string>();
        for (const o of a.outcomes) if ("category" in o && o.category && !seen.has(o.category)) { seen.add(o.category); cats[o.category] = (cats[o.category] ?? 0) + 1; }
      }
      const last = r.attempts.at(-1)?.outcomes ?? [];
      row = {
        id: p.id, unit: p.unit, role: p.role, sample: s, ok: r.ok, attempts: r.attempts.length, attemptsToValid: r.attemptsToValid,
        answersFound: found, answersTotal: answers.length, disputed: r.disputed, failedCategories: cats,
        finalFailure: r.ok ? undefined : last.map((o) => (o.kind === "validation-failed" ? `validation failed: ${o.failedIds.join(", ")}` : o.kind === "stage-failed" ? `${o.stage} stage ${o.errorKind}: ${o.issues[0]?.slice(0, 160)}` : o.kind === "primitive-failed" ? `new shape ${o.names.join(", ")} failed` : o.kind)).join(" | "),
        newPrimitives: r.registered.filter((x) => x.status === "added").map((x) => x.name), reusedPrimitives: r.reused,
        seconds: Math.round((Date.now() - t0) / 1000), promptHash: hash, model: r.attempts[0]?.calls[0]?.model ?? "", ts: new Date().toISOString(),
      };
    } catch (e) {
      // Not a verdict on the problem (network down, API error): record nothing, so a resume tries it again.
      infra.push(`${p.id} s${s}: ${(e as Error).message.slice(0, 160)}`);
      if (/HTTP (401|402|403)\b/.test((e as Error).message)) {
        console.log(`\nstopping: the API refused the request (${(e as Error).message.slice(0, 140)}). Fix the key or balance, then re-run with the same --out to resume.`);
        stopped = true;
        break outer;
      }
      console.log(`[${n}/${todo.length * samples}] ${p.id} s${s}: INFRASTRUCTURE ERROR, not recorded (${(e as Error).message.slice(0, 120)})`);
      continue;
    }
    appendFileSync(out, JSON.stringify(row) + "\n");
    console.log(`[${n}/${todo.length * samples}] ${row.id} s${s}: ${row.ok ? `PASS in ${row.attemptsToValid}` : `FAIL (${row.finalFailure?.slice(0, 120)})`}  answers ${row.answersFound}/${row.answersTotal}  ${row.seconds}s  [rss ${Math.round(process.memoryUsage().rss / 1e6)} MB]`);
  }
}
if (infra.length) console.log(`\n${infra.length} run(s) hit infrastructure errors and were NOT recorded; re-run with the same --out to retry them:\n  ${infra.join("\n  ")}`);
// A partial sweep must never overwrite the published table: rebuild it with --table once every problem has a row.
if (stopped || infra.length || ids || units) console.log(`\nnot writing ${RESULTS}: this run was ${stopped || infra.length ? "incomplete" : "a subset"}. Rebuild with: npm run sweep -- --table ${out}`);
else writeTable(readRows(out), maxAttempts);
