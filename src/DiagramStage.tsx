import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Draw } from "./draw";
import type { Box } from "./fit";
import type { Frame } from "./useRuntime";

const KEY = "minilab.inset-minimised";
const store = {
  get: (): "1" | "0" | null => { try { const v = window.sessionStorage.getItem(KEY); return v === "1" || v === "0" ? v : null; } catch { return null; } },
  set: (v: "1" | "0") => { try { window.sessionStorage.setItem(KEY, v); } catch { /* the choice just is not remembered */ } },
};

type Corner = "tl" | "tr" | "bl" | "br";
const CORNERS: Corner[] = ["tl", "tr", "bl", "br"];
const PAD = 8;
const SLACK = 4;

type Rect = { l: number; t: number; r: number; b: number };
const overlap = (a: Rect, b: Rect) => Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l) + SLACK) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t) + SLACK);

export function DiagramStage({ frame, ghost, focus, showValues, fit, fitScene, compare }: {
  frame: Frame; ghost: ReadonlySet<string>; focus: ReadonlySet<string>; showValues: boolean; fit?: Box; fitScene?: Box; compare?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [swapped, setSwapped] = useState(false);
  const [pref, setPref] = useState<"1" | "0" | null>(store.get);
  const [width, setWidth] = useState(0);
  const [corner, setCorner] = useState<Corner>("tl");

  const hasInset = frame.view !== "scene";
  const minimised = pref ? pref === "1" : width > 0 && width < 360;
  const showInset = hasInset && !compare;
  const big = swapped && hasInset ? { cmds: frame.sceneCommands, fit: fitScene } : { cmds: frame.commands, fit };
  const small = swapped && hasInset ? { cmds: frame.commands, fit } : { cmds: frame.sceneCommands, fit: fitScene };

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  // Choose the corner: keep the current one while nothing touches it, else the first one that is free, else the one touched least.
  useLayoutEffect(() => {
    const el = box.current;
    const thing = el?.querySelector<HTMLElement>(".inset, .inset-chip");
    if (!el || !thing || !showInset) return;
    const b = el.getBoundingClientRect();
    const w = thing.offsetWidth, h = thing.offsetHeight;
    const rect = (c: Corner): Rect => {
      const l = c === "tl" || c === "bl" ? b.left + PAD : b.right - PAD - w;
      const t = c === "tl" || c === "tr" ? b.top + PAD : b.bottom - PAD - h;
      return { l, t, r: l + w, b: t + h };
    };
    const main = el.querySelector(":scope > svg.diagram");
    const things = [...(main?.querySelectorAll("g[data-id], text") ?? [])]
      .map((n) => n.getBoundingClientRect())
      .filter((r) => r.width > 0 || r.height > 0)
      .map((r): Rect => ({ l: r.left, t: r.top, r: r.right, b: r.bottom }));
    const cost = (c: Corner) => things.reduce((sum, r) => sum + overlap(rect(c), r), 0);
    if (cost(corner) === 0) return;
    const free = CORNERS.find((c) => cost(c) === 0) ?? [...CORNERS].sort((a, c) => cost(a) - cost(c))[0]!;
    if (free !== corner) setCorner(free);
  });

  const minimise = (m: boolean) => { const v = m ? "1" : "0"; store.set(v); setPref(v); };

  return (
    <div className="diagram-box" ref={box} data-corner={corner}>
      {compare ?? <Draw key={String(swapped && hasInset)} commands={big.cmds} ghost={ghost} focus={focus} showValues={showValues} fit={big.fit} />}
      {showInset && (minimised ? (
        <button className="inset-chip" data-corner={corner} onClick={() => minimise(false)} aria-label="Show the problem picture">Problem</button>
      ) : (
        <div className="inset" data-corner={corner}>
          <span className="inset-label">{swapped ? "Free-body" : "Problem"}</span>
          <button className="inset-min" onClick={() => minimise(true)} aria-label="Minimise the problem picture" title="Minimise">
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 8h10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
          </button>
          <button className="inset-body" onClick={() => setSwapped((s) => !s)}
            aria-label={swapped ? "Free-body diagram. Click to swap views." : "Problem picture. Click to enlarge / swap views."}>
            <Draw key={String(swapped)} commands={small.cmds} ghost={ghost} focus={focus} showValues={false} labelFont={6} fit={small.fit} bodyOutline={!swapped} />
          </button>
        </div>
      ))}
    </div>
  );
}

/** What the lines in the picture mean, as samples of the lines themselves, and the switch for the numbers on the arrows. */
export function Legend({ showValues, onShowValues, locked }: { showValues: boolean; onShowValues: (v: boolean) => void; locked: boolean }) {
  return (
    <div className="legend">
      <ul aria-label="Legend">
        <li><svg width="34" height="10" aria-hidden="true"><line x1="1" y1="5" x2="33" y2="5" className="lg-found" /></svg>found</li>
        <li><svg width="34" height="10" aria-hidden="true"><line x1="1" y1="5" x2="33" y2="5" className="lg-next" /></svg>coming up</li>
        <li><svg width="34" height="10" aria-hidden="true"><line x1="1" y1="5" x2="33" y2="5" className="lg-now" /></svg>this step</li>
      </ul>
      <label className="switch" title={locked ? "The summary shows every number" : "Show or hide the numbers on the arrows"}>
        <input type="checkbox" role="switch" checked={locked || showValues} disabled={locked} onChange={(e) => onShowValues(e.target.checked)} />
        <span className="track" aria-hidden="true" />
        Show values
      </label>
    </div>
  );
}
