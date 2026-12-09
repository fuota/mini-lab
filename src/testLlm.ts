import type { Llm } from "./generate";
import { springFixture as fx } from "./modules/fixture";

/** Shared test double: a scripted LLM that replays the pinned spring-mass fixture for every stage. Test code only. */
export const SPRING_PROBLEM = "A 0.5 kg block on a frictionless surface is attached to a wall by a spring (k = 200 N/m), pulled 0.10 m and released. Find the period.";

const derivedKeys = [
  ["m", "mass"], ["k", "stiffness"], ["A", "amplitude"], ["b", "damping"], ["g", "gravity"], ["omega0", "angular frequency"],
  ["period", "period"], ["springForce", "spring force"], ["weight", "weight"], ["normal", "normal force"],
  ["maxSpeed", "max speed"], ["energy", "energy"], ["zeta", "damping ratio"],
].map(([key, description]) => ({ key: key as string, description: description as string, unit: "", type: "number" as const }));

export const springPlan = () => ({
  kind: "spring_mass", summary: "spring-mass oscillator", dynamic: true,
  components: [{ name: "wall", description: "", primitive: null, isNew: false }, { name: "spring", description: "", primitive: "spring", isNew: false }, { name: "block", description: "", primitive: null, isNew: false }],
  params: fx.params, derived: [...derivedKeys, { key: "regime", description: "damping regime", unit: "", type: "string" as const }],
  signals: [{ name: "x", description: "displacement", unit: "m" }, { name: "v", description: "velocity", unit: "m/s" }],
  quantities: fx.quantities, steps: fx.steps,
});
export const springModuleStage = () => ({ solveSrc: fx.solveSrc, renderSrc: fx.renderSrc, formulasSrc: fx.formulasSrc, simulateSrc: fx.simulateSrc, primitiveDefs: [] as unknown[] });

export function springLlm(over: { transcript?: unknown; module?: unknown } = {}) {
  const calls: { stage: string; images: number; user: string }[] = [];
  const llm: Llm = async (req) => {
    const stage = req.system.includes("TRANSCRIBE") ? "transcribe" : req.system.includes("PLAN for an interactive") ? "plan" : req.system.includes("write the code") ? "module" : "checks";
    calls.push({ stage, images: req.images?.length ?? 0, user: req.user });
    const body = { transcribe: over.transcript ?? { problem: SPRING_PROBLEM, figure: "", unclear: [] }, plan: springPlan(), module: over.module ?? springModuleStage(), checks: fx.checks }[stage];
    return { text: typeof body === "string" ? body : JSON.stringify(body), provider: "fake", model: "fake-1", stop: "stop" };
  };
  return { llm, calls };
}
