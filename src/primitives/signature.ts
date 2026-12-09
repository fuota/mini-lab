import type { PrimitiveDef } from "../types";

/** name + arg names and types, in order. Two defs with the same signature are interchangeable to a caller. */
export const signature = (def: Pick<PrimitiveDef, "name" | "args">) =>
  `${def.name}(${def.args.map((a) => `${a.name}:${a.type}`).join(", ")})`;
