import defs from "./library";
import { PrimitiveDefSchema, type PrimitiveDef } from "../types";

export type PrimitiveLibrary = Record<string, PrimitiveDef>;

export function makeLibrary(defs: unknown[]): PrimitiveLibrary {
  const lib: PrimitiveLibrary = {};
  for (const raw of defs) {
    const def = PrimitiveDefSchema.parse(raw);
    if (lib[def.name]) throw new Error(`duplicate primitive in library: ${def.name}`);
    lib[def.name] = def;
  }
  return lib;
}

// `library/index.ts` is generated from the folder by registerPrimitive, only after Tier P passes.
export const primitiveLibrary: PrimitiveLibrary = makeLibrary(defs);
