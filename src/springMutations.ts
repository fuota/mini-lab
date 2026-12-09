import type { ProblemModule } from "./types";
import type { Category } from "./validate";

export type SpringSrc = "solveSrc" | "renderSrc" | "formulasSrc" | "simulateSrc";
export type SpringMutation = { name: string; src: SpringSrc; from: string; to: string; category: Category };

export const SPRING_MUTATIONS: SpringMutation[] = [
  // ---- physics: wrong numbers that stay self-consistent ----
  { name: "angular frequency uses sqrt(m/k)", src: "solveSrc", from: "const omega0 = Math.sqrt(k / m);", to: "const omega0 = Math.sqrt(m / k);", category: "physics" },
  { name: "spring force uses kA²", src: "solveSrc", from: "const springForce = k * A;", to: "const springForce = k * A * A;", category: "physics" },
  { name: "maximum speed uses A/ω", src: "solveSrc", from: "const maxSpeed = A * omega0;", to: "const maxSpeed = A / omega0;", category: "physics" },
  { name: "energy drops the factor 1/2", src: "solveSrc", from: "const energy = 0.5 * k * A * A;", to: "const energy = k * A * A;", category: "physics" },
  { name: "weight uses g = 10", src: "solveSrc", from: "const weight = m * g;", to: "const weight = m * 10;", category: "physics" },
  { name: "normal force is 80% of the weight", src: "solveSrc", from: "const normal = m * g;", to: "const normal = 0.8 * m * g;", category: "physics" },
  { name: "damping ratio uses sqrt(k/m)", src: "solveSrc", from: "const zeta = b / (2 * Math.sqrt(k * m));", to: "const zeta = b / (2 * Math.sqrt(k / m));", category: "physics" },
  { name: "regime boundary moved (overdamped called underdamped)", src: "solveSrc", from: "else if (zeta < 1) regime = \"underdamped\";", to: "else if (zeta < 1.5) regime = \"underdamped\";", category: "physics" },
  { name: "wrong only at the problem's own numbers (k = 200, m = 0.5)", src: "solveSrc", from: "const period = 2 * Math.PI / omega0;", to: "const period = 2 * Math.PI / omega0 * (k === 200 && m === 0.5 ? 1.03 : 1);", category: "physics" },
  { name: "period shortened above 2 kg", src: "solveSrc", from: "const period = 2 * Math.PI / omega0;", to: "const period = 2 * Math.PI / omega0 * (m > 2 ? 0.9 : 1);", category: "physics" },

  // ---- direction and geometry of the drawing ----
  { name: "spring force arrow points away from the wall", src: "renderSrc", from: "to: { x: fc.x - fsLen, y: fc.y }", to: "to: { x: fc.x + fsLen, y: fc.y }", category: "physics" },
  { name: "weight arrow points up", src: "renderSrc", from: "to: { x: fc.x, y: fc.y - mgLen }", to: "to: { x: fc.x, y: fc.y + mgLen }", category: "physics" },
  { name: "spring force arrow drawn at a different scale", src: "renderSrc", from: "const fsLen = derived.springForce * arrowScale;", to: "const fsLen = derived.springForce * arrowScale * 1.5;", category: "geometry" },
  { name: "block drawn on the wrong side of equilibrium", src: "renderSrc", from: "const cx = eqCenterX + dx * scale;", to: "const cx = eqCenterX - dx * scale;", category: "physics" },
  { name: "block leaves the picture at large amplitude", src: "renderSrc", from: "const scale = 80;", to: "const scale = 400;", category: "geometry" },

  // ---- inconsistency between picture, labels and formulas ----
  { name: "formula shows a spring force 10% too large", src: "formulasSrc", from: "const fs = derived.springForce.toFixed(2);", to: "const fs = (derived.springForce * 1.1).toFixed(2);", category: "inconsistency" },
  { name: "spring force arrow labelled with k instead of F", src: "renderSrc", from: "label: 'F_s = ' + derived.springForce.toFixed(1) + ' N'", to: "label: 'F_s = ' + derived.k.toFixed(1) + ' N'", category: "inconsistency" },
  { name: "ω₀ line prints the period's value", src: "formulasSrc", from: "\\\\omega_0 = \\\\sqrt{k/m} = ' + derived.omega0.toFixed(2)", to: "\\\\omega_0 = \\\\sqrt{k/m} = ' + derived.period.toFixed(2)", category: "inconsistency" },

  // ---- malformed output ----
  { name: "maximum speed is NaN at zero amplitude", src: "solveSrc", from: "const maxSpeed = A * omega0;", to: "const maxSpeed = A * omega0 * (A / A);", category: "malformed" },
  { name: "render emits a command the app cannot draw", src: "renderSrc", from: "cmds.push({ kind: 'rect', center: { x: cx, y: blockCY }", to: "cmds.push({ kind: 'ellipse', center: { x: cx, y: blockCY }", category: "malformed" },

  // ---- dynamics: the motion itself ----
  { name: "underdamped motion oscillates at ω₀ instead of ω_d", src: "simulateSrc", from: "const wd = Math.sqrt(omega0 * omega0 - gamma * gamma);", to: "const wd = omega0;", category: "dynamics" },
  { name: "overdamped motion ignores damping", src: "simulateSrc", from: "x = c1 * Math.exp(r1 * t) + c2 * Math.exp(r2 * t);", to: "x = A * Math.cos(omega0 * t);", category: "dynamics" },
  { name: "block starts with a small velocity", src: "simulateSrc", from: "vs[i] = v;", to: "vs[i] = v + (i === 0 ? 0.3 : 0);", category: "dynamics" },
  { name: "velocity signal has the wrong sign (undamped)", src: "simulateSrc", from: "v = -A * omega0 * Math.sin(omega0 * t);", to: "v = A * omega0 * Math.sin(omega0 * t);", category: "dynamics" },
];

export function mutateSpring(m: ProblemModule, mu: SpringMutation): ProblemModule {
  const before = m[mu.src];
  if (typeof before !== "string") throw new Error(`mutation "${mu.name}": module has no ${mu.src}`);
  const after = before.replace(mu.from, mu.to);
  if (after === before) throw new Error(`mutation "${mu.name}" did not apply (pattern not found)`);
  return { ...m, [mu.src]: after };
}
