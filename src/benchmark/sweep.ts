import { TIER_OF_UNIT, UNIT_NAMES, type Role, type Tier } from "./schema";

export type SweepRow = {
  id: string;
  unit: number;
  role: Role;
  sample: number;
  ok: boolean;
  attempts: number;
  attemptsToValid: number | null;
  answersFound: number;
  answersTotal: number;
  disputed: string[];
  /** Failed attempts by taxonomy category, over every attempt of the run (a passing run can have some). */
  failedCategories: Record<string, number>;
  /** For a failed run: what the last attempt failed on. */
  finalFailure?: string;
  newPrimitives: string[];
  reusedPrimitives: string[];
  seconds: number;
  promptHash: string;
  model: string;
  ts: string;
};

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const f1 = (x: number | null) => (x === null ? "–" : x.toFixed(1));
const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : "–");

export type Group = {
  runs: number; passed: number; firstAttempt: number; meanAttempts: number | null;
  answersFound: number; answersTotal: number; disputedRuns: number; categories: Record<string, number>;
};

export function group(rows: SweepRow[]): Group {
  const passed = rows.filter((r) => r.ok);
  const cats: Record<string, number> = {};
  for (const r of rows) for (const [k, v] of Object.entries(r.failedCategories)) cats[k] = (cats[k] ?? 0) + v;
  return {
    runs: rows.length, passed: passed.length, firstAttempt: passed.filter((r) => r.attemptsToValid === 1).length,
    meanAttempts: mean(passed.map((r) => r.attemptsToValid!)),
    answersFound: passed.reduce((s, r) => s + r.answersFound, 0), answersTotal: passed.reduce((s, r) => s + r.answersTotal, 0),
    disputedRuns: passed.filter((r) => r.disputed.length > 0).length, categories: cats,
  };
}

const catText = (c: Record<string, number>) => Object.entries(c).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(", ") || "–";
const row = (label: string, g: Group) =>
  `| ${label} | ${g.passed}/${g.runs} (${pct(g.passed, g.runs)}) | ${pct(g.firstAttempt, g.runs)} | ${f1(g.meanAttempts)} | ${g.answersTotal ? `${g.answersFound}/${g.answersTotal}` : "–"} | ${g.disputedRuns} | ${catText(g.categories)} |`;
const HEAD = "| | passed | first attempt | mean attempts (passed) | stated answers found (passed) | runs with disputes | failed attempts by category |\n|---|---|---|---|---|---|---|";

/** The published table: per unit, per tier, per role, overall, and every failed run with its reason. */
export function resultsMarkdown(rows: SweepRow[], meta: { date: string; maxAttempts: number }): string {
  const hashes = [...new Set(rows.map((r) => r.promptHash))];
  const models = [...new Set(rows.map((r) => r.model))];
  const samples = Math.max(0, ...rows.map((r) => r.sample));
  const units = [...new Set(rows.map((r) => r.unit))].sort((a, b) => a - b);
  const out: string[] = [
    "# Coverage sweep results", "",
    `Generated ${meta.date} from ${rows.length} runs (${samples} sample${samples === 1 ? "" : "s"} per problem, up to ${meta.maxAttempts} attempts each), model ${models.join(", ")}, prompt version ${hashes.join(", ")}. Module cache off. Written by \`scripts/sweep.ts\`; do not edit by hand.`,
    "", "\"Passed\" means the module met every Tier 1 and Tier 2 check within the attempt budget; a Tier 2 check dropped as disputed still counts as passed and is reported in its own column. \"Stated answers found\" counts the problem's own answers that appear among `derived` at the module's default params, over passing runs only: a value-level check the validator does not make by itself. A pass is not a claim that the diagram is right, only that the checks it was given did not catch a defect.", "",
    "## By unit", "", HEAD,
    ...units.map((u) => row(`${u}. ${UNIT_NAMES[u]} (${TIER_OF_UNIT[u]})`, group(rows.filter((r) => r.unit === u)))),
    "", "## By priority tier", "", HEAD,
    ...(["A", "B", "C"] as Tier[]).filter((t) => rows.some((r) => TIER_OF_UNIT[r.unit] === t)).map((t) => row(`Tier ${t}`, group(rows.filter((r) => TIER_OF_UNIT[r.unit] === t)))),
    "", "## By problem role", "", HEAD,
    ...(["routine", "twist", "new-shape"] as Role[]).map((ro) => row(ro, group(rows.filter((r) => r.role === ro)))),
    "", "## Overall", "", HEAD, row("all", group(rows)),
  ];
  const failed = rows.filter((r) => !r.ok);
  out.push("", "## Failed runs", "");
  out.push(failed.length ? failed.map((r) => `- \`${r.id}\` (sample ${r.sample}): ${r.finalFailure ?? "no detail"}`).join("\n") : "None.");
  const prims = rows.flatMap((r) => r.newPrimitives);
  const reused = rows.flatMap((r) => r.reusedPrimitives);
  out.push("", "## Primitives", "", `New primitives accepted into the library during the sweep: ${prims.length ? [...new Set(prims)].join(", ") : "none"}. Runs that reused a library primitive: ${rows.filter((r) => r.reusedPrimitives.length).length} of ${rows.length} (${reused.length} uses).`, "");
  return out.join("\n");
}
