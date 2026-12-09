export type LabelRequest = {
  key: string;
  text: string;
  /** Preferred anchor point, SVG space. */
  x: number;
  y: number;
  /** Unit direction pointing away from the thing being labelled; picks which side the text sits on. */
  dirX: number;
};

/** `dy` is how far the label was moved from where it asked to be: remembered across frames so a label does not hop sides as things move. */
export type PlacedLabel = { key: string; x: number; y: number; anchor: "start" | "end"; w: number; h: number; dy: number };

/** Label size in diagram units (the viewBox is 100 wide). 4 renders at about 14px when the diagram is 350px wide. */
export const FONT = 4;
const CHAR_W = FONT * 0.56;
const LINE_H = FONT * 1.15;

/** Label metrics for a font size in diagram units. */
const metrics = (font: number) => ({ charW: font * 0.56, lineH: font * 1.15 });

export const labelWidth = (text: string, font = FONT) => text.length * metrics(font).charW;

type Box = { x0: number; x1: number; y0: number; y1: number };
const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** Keep every label fully inside the canvas (SVG space). */
export const LABEL_BOUNDS = { x0: 1, x1: 99, y0: 4, y1: 99 };

/** A line the labels should stay off (SVG space): an axis, a surface, an arrow shaft. */
export type Segment = { x0: number; y0: number; x1: number; y1: number };

/** Does the segment cross or lie inside the box? (Liang-Barsky clipping.) */
export function segmentHitsBox(s: Segment, b: Box): boolean {
  let t0 = 0, t1 = 1;
  const dx = s.x1 - s.x0, dy = s.y1 - s.y0;
  const p = [-dx, dx, -dy, dy];
  const q = [s.x0 - b.x0, b.x1 - s.x0, s.y0 - b.y0, b.y1 - s.y0];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) { if (q[i]! < 0) return false; continue; }
    const t = q[i]! / p[i]!;
    if (p[i]! < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
    else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return t0 <= t1;
}

/** Offsets tried in order: stay, then alternately down and up, one line at a time (in multiples of the line height). */
const STEPS = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5];

export type LayoutOptions = {
  /** Font size in diagram units (default FONT). */
  font?: number;
  /** Where each label sat last time (key -> dy): tried first, so a label stays put until something actually blocks it. */
  prefer?: ReadonlyMap<string, number>;
};

export function layoutLabels(reqs: LabelRequest[], bounds = LABEL_BOUNDS, segments: Segment[] = [], opts: LayoutOptions = {}): PlacedLabel[] {
  const font = opts.font ?? FONT;
  const { lineH } = metrics(font);
  const NUDGE = lineH;
  const OFFSETS = STEPS.map((k) => k * NUDGE);
  const placed: PlacedLabel[] = [];
  const boxes: Box[] = [];
  for (const r of reqs) {
    const w = labelWidth(r.text, font);
    const anchor: "start" | "end" = r.dirX < -0.2 ? "end" : "start";
    let x = r.x;
    if (anchor === "start") x = Math.min(x, bounds.x1 - w);
    else x = Math.max(x, bounds.x0 + w);
    x = anchor === "start" ? Math.max(x, bounds.x0) : Math.min(x, bounds.x1);
    const y0 = Math.min(Math.max(r.y, bounds.y0), bounds.y1);
    let y = y0;
    const box = (yy: number): Box =>
      anchor === "start"
        ? { x0: x, x1: x + w, y0: yy - font, y1: yy + font * 0.25 }
        : { x0: x - w, x1: x, y0: yy - font, y1: yy + font * 0.25 };
    if (segments.length) {
      // Keep off other labels AND off the drawing's lines, trying a few lines up or down; if nothing is clear, keep the nearest clear-of-labels spot.
      const clear = (yy: number) => yy >= bounds.y0 && yy <= bounds.y1 && !boxes.some((b) => overlaps(box(yy), b)) && !segments.some((sg) => segmentHitsBox(sg, box(yy)));
      const remembered = opts.prefer?.get(r.key);
      const found = (remembered === undefined ? OFFSETS : [remembered, ...OFFSETS]).map((o) => y + o).find(clear);
      if (found !== undefined) y = found;
      else for (let i = 0; i < 12 && boxes.some((b) => overlaps(box(y), b)); i++) y += NUDGE;
    } else {
      for (let i = 0; i < 12 && boxes.some((b) => overlaps(box(y), b)); i++) y += NUDGE;
    }
    boxes.push(box(y));
    placed.push({ key: r.key, x, y, anchor, w, h: lineH, dy: y - y0 });
  }
  return placed;
}
