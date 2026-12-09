import type { StepFormula } from "./types";

export function ghostForces(formulas: StepFormula[], stepOrder: string[], currentId: string): Set<string> {
  const now = stepOrder.indexOf(currentId);
  return new Set([...introducedAt(formulas, stepOrder)].filter(([, at]) => at > now).map(([id]) => id));
}

/** Each force (or any quantity a formula's `forces` lists) to the index of the first step whose formulas account for it. */
export function introducedAt(formulas: StepFormula[], stepOrder: string[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const f of formulas) {
    const at = stepOrder.indexOf(f.stepId);
    if (at < 0) continue;
    for (const force of f.forces) {
      if (!out.has(force) || at < out.get(force)!) out.set(force, at);
    }
  }
  return out;
}

/** The forces this very step introduces: the ones the picture highlights while the step is open. */
export function currentForces(formulas: StepFormula[], stepOrder: string[], currentId: string): Set<string> {
  const now = stepOrder.indexOf(currentId);
  return new Set([...introducedAt(formulas, stepOrder)].filter(([, at]) => at === now).map(([id]) => id));
}
