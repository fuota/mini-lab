import { inclinedPlane } from "./inclinedPlane";
import type { KindSpec } from "./types";

const REGISTRY: Record<string, KindSpec> = { [inclinedPlane.kind]: inclinedPlane };

/** A spec per problem kind. Unknown kinds get only the kind-independent checks. */
export const specFor = (kind: string): KindSpec | undefined => REGISTRY[kind];
export type { KindSpec } from "./types";
