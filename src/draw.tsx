import { useRef } from "react";
import { FONT, layoutLabels, type LabelRequest, type Segment } from "./labels";
import type { CoreCommand, Vec } from "./types";

export const VIEWBOX = { w: 100, h: 100 };
const Y = (y: number) => VIEWBOX.h - y;
const pt = (v: Vec) => `${v.x},${Y(v.y)}`;

const HEAD = 2.2; // arrowhead length in world units (presentation only)
const ARC_R = 8;

function arrowHead(from: Vec, to: Vec): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return "";
  const ux = dx / len;
  const uy = dy / len;
  const h = Math.min(HEAD, len);
  const bx = to.x - ux * h;
  const by = to.y - uy * h;
  const w = h * 0.45;
  return [pt(to), pt({ x: bx - uy * w, y: by + ux * w }), pt({ x: bx + uy * w, y: by - ux * w })].join(" ");
}

function arcPath(at: Vec, startDeg: number, endDeg: number): string {
  const p = (deg: number) => ({
    x: at.x + ARC_R * Math.cos((deg * Math.PI) / 180),
    y: at.y + ARC_R * Math.sin((deg * Math.PI) / 180),
  });
  const a = p(startDeg);
  const b = p(endDeg);
  const sweep = endDeg - startDeg;
  const large = Math.abs(sweep) > 180 ? 1 : 0;
  // y-up CCW (positive sweep) is SVG sweep-flag 0
  return `M ${a.x} ${Y(a.y)} A ${ARC_R} ${ARC_R} 0 ${large} ${sweep >= 0 ? 0 : 1} ${b.x} ${Y(b.y)}`;
}

const STROKE = 0.5;

/** The drawing's straight edges in SVG space, so a label can be placed off them (presentation only). */
function segmentsOf(commands: CoreCommand[]): Segment[] {
  const out: Segment[] = [];
  const seg = (a: Vec, b: Vec) => out.push({ x0: a.x, y0: Y(a.y), x1: b.x, y1: Y(b.y) });
  for (const c of commands) {
    if (c.kind === "line" || c.kind === "arrow") seg(c.from, c.to);
    else if (c.kind === "polyline" || c.kind === "polygon") {
      const pts = c.points;
      for (let i = 1; i < pts.length; i++) seg(pts[i - 1]!, pts[i]!);
      if ((c.kind === "polygon" || c.closed) && pts.length > 2) seg(pts[pts.length - 1]!, pts[0]!);
    }
  }
  return out;
}

/** Paint order is a presentation rule: shapes under lines under arrows under text. */
const LAYER: Record<CoreCommand["kind"], number> = {
  polygon: 0, rect: 0, circle: 0, polyline: 1, line: 1, angleArc: 1, arrow: 2, text: 3,
};

const FORCE: Record<string, { stroke: string; text: string }> = {
  red: { stroke: "var(--f-weight)", text: "var(--f-weight-text)" },
  blue: { stroke: "var(--f-normal)", text: "var(--f-normal-text)" },
  green: { stroke: "var(--f-friction)", text: "var(--f-friction-text)" },
  purple: { stroke: "var(--f-component-a)", text: "var(--f-component-a-text)" },
  orange: { stroke: "var(--f-component-b)", text: "var(--f-component-b-text)" },
  net: { stroke: "var(--f-net)", text: "var(--f-net-text)" },
};
const PALETTE = ["red", "blue", "green", "purple", "orange", "net"] as const;
const INK = "var(--ink)";

/** The palette colour an arrow's identity suggests: components first (their ids also contain "gravity"), then net force, weight, normal, friction. */
export function semanticColor(id: string, label?: string): (typeof PALETTE)[number] | undefined {
  const key = id.toLowerCase().replace(/[^a-z]+/g, " ");
  if (/parallel|along|sin\b/.test(key)) return "purple";
  if (/perp|into|cos\b/.test(key)) return "orange";
  if (/\bnet\b|resultant|total/.test(key)) return "net";
  if (/grav|weight/.test(key)) return "red";
  if (/normal/.test(key)) return "blue";
  if (/frict/.test(key)) return "green";
  const l = (label ?? "").trim();
  if (/^mg\s*sin/i.test(l)) return "purple";
  if (/^mg\s*cos/i.test(l)) return "orange";
  if (/^(W|mg)\s*=/.test(l)) return "red";
  if (/^N\s*=/.test(l)) return "blue";
  if (/^f\s*=/i.test(l)) return "green";
  if (/^F_?net|^net\b/i.test(l)) return "net";
  return undefined;
}

/** A stable palette colour for an arrow nothing recognises: the same id always gets the same one, across frames and views. */
const hashColor = (id: string): (typeof PALETTE)[number] => {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length]!;
};

export const forceColor = (id: string, label?: string, given?: string): { stroke: string; text: string } => {
  const named = (given ?? "").toLowerCase();
  const name = named in FORCE ? (named as keyof typeof FORCE) : semanticColor(id, label) ?? hashColor(id);
  return FORCE[name]!;
};

export function assignColors(arrowsIn: { id: string; label?: string; color?: string }[]): Map<string, { stroke: string; text: string }> {
  const out = new Map<string, keyof typeof FORCE>();
  const taken = new Set<string>();
  const unknown: typeof arrowsIn = [];
  for (const a of arrowsIn) {
    const given = (a.color ?? "").toLowerCase();
    const known = given in FORCE ? (given as keyof typeof FORCE) : semanticColor(a.id, a.label);
    if (known) { out.set(a.id, known); taken.add(known); } else unknown.push(a);
  }
  for (const a of unknown) {
    let k = PALETTE.indexOf(hashColor(a.id));
    for (let i = 0; i < PALETTE.length && taken.has(PALETTE[k % PALETTE.length]!); i++) k++;
    const name = PALETTE[k % PALETTE.length]!;
    out.set(a.id, name);
    taken.add(name);
  }
  return new Map([...out].map(([id, n]) => [id, FORCE[n]!]));
}

const describe = (commands: CoreCommand[], ghost?: ReadonlySet<string>): string => {
  const parts = commands.flatMap((c) => (c.kind === "arrow" && c.label && !ghost?.has(c.id) ? [c.label] : c.kind === "text" ? [c.content] : c.kind === "angleArc" && c.label ? [c.label] : []));
  return parts.length ? `Diagram. ${parts.join("; ")}` : "Diagram";
};

export function sceneFill(fill?: string): string {
  const fallback = "var(--surface-sunken)";
  const f = (fill ?? "").trim().toLowerCase();
  if (!f || f === "black") return fallback;
  let rgb: number[] | undefined;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(f)?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((ch) => ch + ch).join("") : hex;
    rgb = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
  } else if (f.startsWith("rgb")) rgb = (f.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map(Number);
  if (!rgb || rgb.length !== 3) return f; // a named colour or anything else: kept
  const [r, g, b] = rgb.map((v) => v / 255);
  const lin = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!) < 0.4 ? fallback : f;
}

const GREEK_LETTER: Record<string, string> = { theta: "θ", alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", mu: "μ", nu: "ν", lambda: "λ", omega: "ω", phi: "φ", rho: "ρ", sigma: "σ", tau: "τ", pi: "π" };
/** A label that spells a Greek letter out ("theta = 30°") is shown with the letter. Whole words only, so "mu_k" becomes "μ_k" and "number" stays. */
export const greekLetters = (text: string) => text.replace(/\b(theta|alpha|beta|gamma|delta|epsilon|mu|nu|lambda|omega|phi|rho|sigma|tau|pi)(?![A-Za-z])/g, (w) => GREEK_LETTER[w]!);

const HALO = { paintOrder: "stroke", stroke: "var(--surface)", strokeWidth: 0.9, strokeLinejoin: "round" } as const;

/** A text command shaped like a readout ("a_parallel = 2.36 m/s²"): a value, not a name. */
const READOUT_TEXT = /^[^=\n]{1,16}=\s*-?\d/;

export function Draw({ commands: input, ghost, focus, labelFont = FONT, showValues = true, fit, bodyOutline }: { commands: CoreCommand[]; ghost?: ReadonlySet<string>; /** Arrow ids the current step introduces: drawn heavier, and drawn in when the step opens (not by colour alone: thicker and bold-labelled). */ focus?: ReadonlySet<string>; /** Label size in diagram units; a small inset asks for bigger labels so they stay readable. */ labelFont?: number; showValues?: boolean; /** A fixed zoom (fit.ts): the picture is drawn in this part of the canvas. Never changes with the sliders. */ fit?: { x: number; y: number; w: number; h: number }; /** Outline the body being studied (a rect or circle) in the accent colour, so a small reference picture shows where the free-body diagram's origin is. */ bodyOutline?: boolean }) {
  const sides = useRef(new Map<string, number>());
  const palette = assignColors(input.filter((c): c is Extract<CoreCommand, { kind: "arrow" }> => c.kind === "arrow"));
  // Stable sort keeps the generated order within a layer; remember each command's original index for keys.
  const commands = input
    .map((c, i) => ({ c, i }))
    .sort((a, b) => LAYER[a.c.kind] - LAYER[b.c.kind] || a.i - b.i)
    .map(({ c, i }) => ({ ...c, _i: i })) as (CoreCommand & { _i: number })[];

  const requests: LabelRequest[] = [];
  for (const c of commands) {
    if (c.kind === "arrow" && c.label && showValues && !ghost?.has(c.id)) {
      const dx = c.to.x - c.from.x, dy = c.to.y - c.from.y, len = Math.hypot(dx, dy) || 1;
      requests.push({ key: `a-${c.id}`, text: c.label, x: c.to.x + (dx / len) * 1.5, y: Y(c.to.y) - (dy / len) * 1.5 + labelFont * 0.35, dirX: dx / len });
    } else if (c.kind === "angleArc" && c.label) {
      const mid = ((c.startDeg + c.endDeg) / 2) * (Math.PI / 180);
      requests.push({ key: `r-${c._i}`, text: c.label, x: c.at.x + (ARC_R + 2) * Math.cos(mid), y: Y(c.at.y + (ARC_R + 2) * Math.sin(mid)), dirX: 1 });
    } else if (c.kind === "text" && (showValues || !READOUT_TEXT.test(c.content.trim()))) {
      requests.push({ key: `t-${c._i}`, text: c.content, x: c.at.x, y: Y(c.at.y), dirX: 1 });
    }
  }
  const placed = layoutLabels(requests, undefined, segmentsOf(commands), { font: labelFont, prefer: sides.current });
  sides.current = new Map(placed.map((l) => [l.key, l.dy])); // labels stay where they were until something blocks them (no hopping between frames)
  const labels = new Map(placed.map((l) => [l.key, l]));
  const Label = ({ k, color, bold }: { k: string; color?: string; bold?: boolean }) => {
    const l = labels.get(k);
    const text = greekLetters(requests.find((r) => r.key === k)!.text);
    return l ? <text x={l.x} y={l.y} textAnchor={l.anchor} fontSize={labelFont} fontWeight={bold ? 700 : undefined} style={{ fill: color ?? INK }} {...HALO}>{text}</text> : null;
  };

  return (
    <svg className="diagram" viewBox={fit ? `${fit.x} ${fit.y} ${fit.w} ${fit.h}` : `0 0 ${VIEWBOX.w} ${VIEWBOX.h}`} role="img" aria-label={describe(input, ghost)}>
      {commands.map((c) => {
        const i = c._i;
        switch (c.kind) {
          case "polygon":
            return (
              <polygon key={c.id} data-id={c.id} points={c.points.map(pt).join(" ")}
                style={{ fill: sceneFill(c.fill), stroke: "var(--ink-2)" }} strokeWidth={STROKE} />
            );
          case "polyline": {
            const d = c.points.map(pt).join(" ");
            const common = { "data-id": c.id, style: { stroke: "var(--ink-2)" }, strokeWidth: STROKE,
              strokeLinejoin: "round" as const, strokeDasharray: c.dashed ? "1.5 1.5" : undefined };
            return c.closed
              ? <polygon key={c.id} {...common} points={d} fill="none" />
              : <polyline key={c.id} {...common} points={d} fill="none" />;
          }
          case "rect":
            return (
              <rect key={c.id} data-id={c.id} x={c.center.x - c.w / 2} y={Y(c.center.y) - c.h / 2}
                width={c.w} height={c.h} style={{ fill: "var(--object)", stroke: bodyOutline ? "var(--accent)" : "var(--ink-2)" }} strokeWidth={bodyOutline ? STROKE * 3 : STROKE}
                transform={`rotate(${-c.rotation} ${c.center.x} ${Y(c.center.y)})`} />
            );
          case "circle":
            return (
              <circle key={c.id} data-id={c.id} cx={c.center.x} cy={Y(c.center.y)} r={c.r}
                style={{ fill: "var(--object)", stroke: bodyOutline ? "var(--accent)" : "var(--ink-2)" }} strokeWidth={bodyOutline ? STROKE * 3 : STROKE} />
            );
          case "arrow": {
            const { stroke: color, text: textColor } = palette.get(c.id) ?? forceColor(c.id, c.label, c.color);
            const isGhost = ghost?.has(c.id) ?? false;
            const isFocus = !isGhost && (focus?.has(c.id) ?? false);
            return (
              <g key={c.id} data-id={c.id} data-ghost={isGhost || undefined} data-current={isFocus || undefined} style={{ stroke: color, fill: color, opacity: isGhost ? 0.3 : 1 }}>
                <line x1={c.from.x} y1={Y(c.from.y)} x2={c.to.x} y2={Y(c.to.y)} strokeWidth={STROKE * (isFocus ? 2.6 : 1.4)}
                  strokeDasharray={isGhost ? "1.5 1.2" : undefined} pathLength={isFocus ? 1 : undefined} />
                <polygon points={arrowHead(c.from, c.to)} stroke="none" />
                {c.label && showValues && !isGhost && <Label k={`a-${c.id}`} color={textColor} bold={isFocus} />}
              </g>
            );
          }
          case "line":
            return (
              <line key={`line-${i}`} x1={c.from.x} y1={Y(c.from.y)} x2={c.to.x} y2={Y(c.to.y)}
                style={{ stroke: "var(--ink-3)" }} strokeWidth={STROKE} strokeDasharray={c.dashed ? "1.5 1.5" : undefined} />
            );
          case "angleArc": {
            return (
              <g key={`arc-${i}`}>
                <path d={arcPath(c.at, c.startDeg, c.endDeg)} fill="none" style={{ stroke: "var(--ink-2)" }} strokeWidth={STROKE} />
                {c.label && <Label k={`r-${i}`} />}
              </g>
            );
          }
          case "text":
            return !showValues && READOUT_TEXT.test(c.content.trim()) ? null : <g key={`text-${i}`}><Label k={`t-${i}`} /></g>;
        }
      })}
    </svg>
  );
}
