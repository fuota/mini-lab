import { FONT, labelWidth } from "./labels";
import type { CoreCommand, Params, ProblemModule } from "./types";
import type { AsyncRuntime } from "./runtime";

export type Box = { x: number; y: number; w: number; h: number };
type Extent = { x0: number; y0: number; x1: number; y1: number };

const ARC_R = 8; // matches draw.tsx

const grow = (e: Extent | null, x: number, y: number): Extent =>
  e ? { x0: Math.min(e.x0, x), y0: Math.min(e.y0, y), x1: Math.max(e.x1, x), y1: Math.max(e.y1, y) } : { x0: x, y0: y, x1: x, y1: y };

/** Where a drawing's content is, in world units (y up), with room for the labels it carries (their text is wider than their anchor point). */
export function contentExtent(commands: CoreCommand[], font = FONT): Extent | null {
  let e: Extent | null = null;
  const label = (x: number, y: number, text: string) => {
    const w = labelWidth(text, font);
    e = grow(e, x - w, y - font);
    e = grow(e, x + w, y + font);
  };
  for (const c of commands) {
    switch (c.kind) {
      case "arrow":
        e = grow(grow(e, c.from.x, c.from.y), c.to.x, c.to.y);
        if (c.label) label(c.to.x, c.to.y, c.label);
        break;
      case "line": e = grow(grow(e, c.from.x, c.from.y), c.to.x, c.to.y); break;
      case "polyline": case "polygon": for (const p of c.points) e = grow(e, p.x, p.y); break;
      case "rect": { const r = (Math.hypot(c.w, c.h)) / 2; e = grow(grow(e, c.center.x - r, c.center.y - r), c.center.x + r, c.center.y + r); break; }
      case "circle": e = grow(grow(e, c.center.x - c.r, c.center.y - c.r), c.center.x + c.r, c.center.y + c.r); break;
      case "angleArc": e = grow(grow(e, c.at.x - ARC_R, c.at.y - ARC_R), c.at.x + ARC_R * 2, c.at.y + ARC_R * 2); if (c.label) label(c.at.x + ARC_R, c.at.y + ARC_R, c.label); break;
      case "text": e = grow(e, c.at.x, c.at.y - font); e = grow(e, c.at.x + labelWidth(c.content, font), c.at.y + font); e = grow(e, c.at.x - labelWidth(c.content, font), c.at.y); break;
    }
  }
  return e;
}

/** Only worth zooming when the content leaves a good part of the canvas empty. */
const NO_ZOOM_ABOVE = 88;
const MIN_SIDE = 36;

export function fitBox(extent: Extent | null, margin = 0.08): Box | undefined {
  if (!extent) return undefined;
  const w = extent.x1 - extent.x0, h = extent.y1 - extent.y0;
  const side = Math.max(Math.max(w, h) * (1 + 2 * margin), MIN_SIDE);
  if (!(side < NO_ZOOM_ABOVE)) return undefined;
  const cx = (extent.x0 + extent.x1) / 2, cy = (extent.y0 + extent.y1) / 2;
  const x = Math.min(Math.max(cx - side / 2, 0), 100 - side);
  const yUp = Math.min(Math.max(cy - side / 2, 0), 100 - side); // bottom edge in world y
  return { x, y: 100 - yUp - side, w: side, h: side };
}

/** The slider settings to sample: every min/max combination while there are few sliders, otherwise each slider's min and max alone, plus the defaults. */
export function samplePoints(params: ProblemModule["params"]): Params[] {
  const base = Object.fromEntries(params.map((p) => [p.name, p.default])) as Params;
  const out: Params[] = [base];
  if (params.length <= 4) {
    for (let mask = 0; mask < 1 << params.length; mask++) out.push(Object.fromEntries(params.map((p, i) => [p.name, mask & (1 << i) ? p.max : p.min])) as Params);
  } else {
    for (const p of params) { out.push({ ...base, [p.name]: p.min }); out.push({ ...base, [p.name]: p.max }); }
  }
  return out;
}

/** The fitted viewBox for one view of a module: the union of its drawings at the sampled settings. Settings the module cannot solve are skipped. */
export async function fitFor(rt: AsyncRuntime, params: ProblemModule["params"], view: "scene" | "fbd" | "components"): Promise<Box | undefined> {
  let e: Extent | null = null;
  for (const p of samplePoints(params)) {
    try {
      const derived = await rt.solve(p);
      const cmds = await rt.render(p, derived, view);
      const x = contentExtent(cmds);
      if (x) e = grow(grow(e, x.x0, x.y0), x.x1, x.y1);
    } catch { /* an unsolvable corner (division by zero at a range end) tells nothing about the layout */ }
  }
  return fitBox(e);
}
