import { z } from "zod";


export const ROLES = ["routine", "twist", "new-shape"] as const;
export type Role = (typeof ROLES)[number];

export const TIERS = ["A", "B", "C"] as const;
export type Tier = (typeof TIERS)[number];

/** Priority tiers: A must work, B should work, C stretch. */
export const TIER_OF_UNIT: Record<number, Tier> = {
  1: "A", 2: "A", 3: "A", 7: "A", 13: "A", 18: "A",
  4: "B", 5: "B", 6: "B", 9: "B", 10: "B", 11: "B", 14: "B",
  8: "C", 12: "C", 15: "C", 16: "C", 17: "C", 19: "C", 20: "C",
};

export const UNIT_NAMES: Record<number, string> = {
  1: "Kinematics", 2: "Newton's laws", 3: "Work and energy", 4: "Momentum, collisions", 5: "Rotation",
  6: "Gravitation", 7: "Oscillations", 8: "Waves and sound", 9: "Fluids", 10: "Thermodynamics",
  11: "Electrostatics", 12: "Capacitors, dielectrics", 13: "DC circuits", 14: "Magnetism", 15: "Induction",
  16: "AC circuits", 17: "EM waves", 18: "Geometric optics", 19: "Wave optics", 20: "Modern physics",
};

export const AnswerSchema = z.object({
  name: z.string().min(1),
  unit: z.string(),
  formula: z.string().min(1),
  /** The answer as it would be stated in a worked solution, to 4 significant figures. */
  value: z.number().finite(),
});
export type Answer = z.infer<typeof AnswerSchema>;

export const BenchmarkProblemSchema = z.object({
  id: z.string().regex(/^u\d\d-(routine|twist|new)-[a-z0-9-]+$/),
  unit: z.number().int().min(1).max(20),
  role: z.enum(ROLES),
  /** The ONLY thing the pipeline sees. Must stand alone and must not contain its own answers. */
  text: z.string().min(20),
  /** SI numbers used by the formulas (the same numbers as in the text, possibly unit-converted). */
  givens: z.record(z.string(), z.number().finite()),
  answers: z.array(AnswerSchema).min(1),
  reach: z.enum(["initial", "stretch"]).default("initial"),
  /** True if the picture changes with time (play mode needs a `simulate`). */
  dynamic: z.boolean(),
  /** What a good module is likely to need beyond the core commands. For analysis only; never given to the pipeline. */
  needs: z.array(z.string()),
  /** What the finished diagram should show. For analysis only; never given to the pipeline. */
  diagram: z.string().min(1),
});
export type BenchmarkProblem = z.infer<typeof BenchmarkProblemSchema>;

export const BenchmarkSchema = z.object({
  constants: z.record(z.string(), z.number().finite()),
  problems: z.array(BenchmarkProblemSchema),
});
export type Benchmark = z.infer<typeof BenchmarkSchema>;

const FUNCTIONS = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, atan: Math.atan, asin: Math.asin, sqrt: Math.sqrt,
  exp: Math.exp, log: Math.log, pi: Math.PI,
  rad: (d: number) => (d * Math.PI) / 180, deg: (r: number) => (r * 180) / Math.PI,
};

/** Evaluate an answer formula. Trusted data (our own corpus), evaluated only in tests and scripts. */
export function evalFormula(formula: string, givens: Record<string, number>, constants: Record<string, number>): number {
  const env: Record<string, unknown> = { ...constants, ...FUNCTIONS, ...givens };
  const names = Object.keys(env);
  return new Function(...names, `"use strict"; return (${formula});`)(...names.map((n) => env[n])) as number;
}
