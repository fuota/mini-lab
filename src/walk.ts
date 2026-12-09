import { greekLetters } from "./draw";
import { introducedAt } from "./reveal";
import type { CoreCommand, ParamSpec, QuantityDecl, Step, StepFormula } from "./types";


const MAX_TITLE = 44;
const MIN_TITLE = 14;
/** Where a long goal is cut into a title and the rest: before a word that starts a qualifier ("... force W = mg | acting vertically downward"). */
const BREAKS = / (?:acting|along|perpendicular|parallel|opposing|into|and|when|while|with|that|which|at|on|in|to|for|from|using|given)\b/g;
const balanced = (t: string) => (t.match(/\(/g)?.length ?? 0) === (t.match(/\)/g)?.length ?? 0);
const capital = (t: string) => (t ? t[0]!.toUpperCase() + t.slice(1) : t);

export function splitGoal(goal: string): { title: string; detail?: string } {
  const g = goal.trim().replace(/\s+/g, " ");
  const colon = g.indexOf(":");
  if (colon >= MIN_TITLE - 6 && colon <= MAX_TITLE + 4) {
    const rest = g.slice(colon + 1).trim();
    return { title: g.slice(0, colon).trim(), detail: rest ? capital(rest) : undefined };
  }
  const first = g.split(/(?<=[.!?])\s/)[0] ?? g;
  const sentence = first.replace(/[.!?]$/, "");
  const after = g.slice(first.length).trim();
  if (sentence.length <= MAX_TITLE) return { title: sentence, detail: after || undefined };
  for (const m of sentence.matchAll(BREAKS)) {
    if (m.index >= MIN_TITLE && m.index <= MAX_TITLE + 2 && balanced(sentence.slice(0, m.index))) {
      const rest = `${capital(sentence.slice(m.index + 1))}.`;
      return { title: sentence.slice(0, m.index).replace(/[\s,;:]+$/, ""), detail: after ? `${rest} ${after}` : rest };
    }
  }
  const cut = sentence.slice(0, MAX_TITLE + 1);
  const at = cut.lastIndexOf(" ");
  return { title: `${cut.slice(0, at > 20 ? at : MAX_TITLE).replace(/[\s,;:=]+$/, "")}…`, detail: g };
}

export const stepLines = (formulas: StepFormula[], stepId: string): StepFormula[] => formulas.filter((f) => f.stepId === stepId);

/** The step's result: the last formula line it writes (undefined for a step that only shows the picture). */
export const resultLine = (formulas: StepFormula[], stepId: string): StepFormula | undefined => stepLines(formulas, stepId).at(-1);

/** A number without floating-point tails, as shown on a slider label or a chip. */
export const tidy = (v: number) => Number(v.toPrecision(6));

/** "m = 5 kg", "θ = 30°", "μ = 0.3": one given value, from the slider's own name, value and unit. */
export function givenChip(p: ParamSpec, value: number): string {
  const unit = p.unit === "°" || p.unit === "%" ? p.unit : p.unit ? ` ${p.unit}` : "";
  return `${greekLetters(p.name)} = ${tidy(value)}${unit}`;
}

/** Every arrow's own label ("W = 49.05 N"), by arrow id, over any number of drawings of the same problem. */
export function arrowLabels(...drawings: (CoreCommand[] | undefined)[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const d of drawings) for (const c of d ?? []) if (c.kind === "arrow" && c.label && !out.has(c.id)) out.set(c.id, c.label);
  return out;
}

export type FindItem = { id: string; /** a short symbol: W, N, f, W∥, F_net */ name: string; /** the full name, for a tooltip and a screen reader */ full: string; at: number; value?: string };

/** Symbols for the words a force problem names its quantities with. */
const SYMBOL: [RegExp, string][] = [
  [/\bnet\b|resultant|\btotal\b/, "F_net"],
  [/weight|gravit/, "W"], [/normal/, "N"], [/frict/, "f"], [/tension/, "T"], [/spring|elastic/, "F_s"],
  [/\bdrag\b|air resist/, "F_d"], [/appl|push|pull/, "F_a"], [/centripetal/, "F_c"], [/buoy/, "F_b"],
];

export function shortSymbol(full: string, arrow?: string): string {
  const l = full.toLowerCase();
  const word = l.match(/[a-z]+/)?.[0] ?? "";
  const known = (t: string) => SYMBOL.find(([re]) => re.test(t))?.[1];
  if (/component|projection/.test(l)) {
    const base = known(word) ?? (full[0] ?? "F").toUpperCase();
    if (/along|parallel|tangent|down the|up the/.test(l)) return `${base}∥`;
    if (/into|perpendicular|across|normal to|against/.test(l)) return `${base}⊥`;
  }
  const hit = known(l);
  if (hit) return hit;
  if (arrow && arrow.length <= 5) return arrow;
  return (full[0] ?? "?").toUpperCase();
}

export function findItems(quantities: QuantityDecl[], formulas: StepFormula[], order: string[], labels: ReadonlyMap<string, string>): FindItem[] {
  const at = introducedAt(formulas, order);
  return quantities
    .filter((q) => at.has(q.id))
    .map((q) => {
      const label = labels.get(q.id);
      const eq = label ? label.indexOf("=") : -1;
      const arrowSymbol = eq > 0 ? greekLetters(label!.slice(0, eq).trim()) : undefined;
      const value = label ? (eq > 0 ? label.slice(eq + 1).trim() : label) : undefined;
      return { id: q.id, name: shortSymbol(q.label, arrowSymbol), full: q.label, at: at.get(q.id)!, value };
    })
    .sort((a, b) => a.at - b.at);
}

/** A step is done once the student is past it; the one they are on counts as done only when `through` includes it. */
export const stepState = (index: number, current: number): "done" | "current" | "todo" => (index < current ? "done" : index === current ? "current" : "todo");

/** Step ids to the title shown for them. */
export const titleOf = (s: Pick<Step, "goal">) => splitGoal(s.goal).title;
