import type { Derived, Params } from "../types";

export type Force = { arrowId: string; derivedKey: string };

export type KindSpec = {
  kind: string;
  /** Every force arrow the diagram may draw, and the derived value its label/formula must show. */
  forces: Force[];
  textbook: { name: string; params: Params; expect: Record<string, number | boolean>; tol?: number }[];
  /** Return a problem description, or null if the limiting case holds. */
  limits: { name: string; params: Params; check(d: Derived, p: Params): string | null }[];
  /** Cross-call identities: solve at two param sets must relate as stated. */
  scaling: { name: string; a: Params; b: Params; check(da: Derived, db: Derived): string | null }[];
  dimensional(d: Derived, p: Params): string[];
  /** The arrow that must be perpendicular to the surface, and the surface direction at θ. */
  surfaceNormal?: { arrowId: string; anglesDeg: number[]; surfaceDeg: (p: Params) => number; angleParam: string };
  /** Direction each force arrow must point (unit vector, world space, y up), as a function of params. */
  directions: { arrowId: string; unit(p: Params): { x: number; y: number } }[];
  /** A condition is removed (param -> value); that force must vanish from diagram AND equations. */
  zeroCases: { name: string; params: Params; arrowId: string; derivedKey: string }[];
};
