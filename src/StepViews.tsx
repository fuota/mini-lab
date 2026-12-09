import { useEffect, useRef, type ReactNode } from "react";
import { Icon } from "./Icons";
import { Tex } from "./Tex";
import type { StepFormula } from "./types";

export type StepItem = { id: string; n: number; title: string; detail?: string; lines: StepFormula[] };

function Lines({ lines }: { lines: StepFormula[] }) {
  if (lines.length === 0) return null;
  return (
    <div className="formula-lines">
      {lines.map((f, i) => <div key={`${f.stepId}-${i}`} className="formula"><Tex latex={f.latex} /></div>)}
    </div>
  );
}

/** The one step the student is on: what it is for, then its formulas with the numbers in (the module's own lines, in its order). */
export function StepCard({ item, total }: { item: StepItem; total: number }) {
  return (
    <article className="step-card" aria-label={`Step ${item.n} of ${total}`}>
      <h2>Step {item.n}: {item.title}</h2>
      {item.detail && <p className="step-detail">{item.detail}</p>}
      <Lines lines={item.lines} />
    </article>
  );
}

export function AllSteps({ items, current, reached, onSelect, onReveal, onActive, anchorBottom }: {
  items: StepItem[]; current: number; reached: number;
  onSelect: (i: number) => void; onReveal: (i: number) => void; onActive: (i: number) => void;
  /** Where the sticky picture ends on a phone (0 elsewhere): the list scrolls to just under it. */
  anchorBottom: () => number;
}) {
  const list = useRef<HTMLDivElement>(null);
  const els = useRef<(HTMLElement | null)[]>([]);
  const live = useRef({ current, reached, onActive, anchorBottom });
  live.current = { current, reached, onActive, anchorBottom };
  const fromScroll = useRef(false);
  // A scroll we caused (to bring a step to the top) is not the student choosing a step: ignore scroll events for a moment after it.
  const quietUntil = useRef(0);

  const phone = () => typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(max-width: 767px)").matches;
  // The list is scrolled by the column that holds it (`.steps-scroll`); on a phone nothing scrolls inside and the page does.
  const scroller = () => list.current?.closest<HTMLElement>(".steps-scroll") ?? null;
  // Room at the end so that even the last step can be scrolled to the top of the column (otherwise its title is cut off above the fold).
  // Set straight on the element, and again just before every scroll, because the column's height changes with the Find chips above it.
  const spacer = useRef<HTMLDivElement>(null);
  const fitRoom = () => {
    const box = scroller(), last = els.current[items.length - 1];
    if (spacer.current) spacer.current.style.height = `${box && last && !phone() ? Math.max(0, box.clientHeight - last.offsetHeight - 17) : 0}px`;
  };
  useEffect(() => {
    fitRoom();
    window.addEventListener("resize", fitRoom);
    return () => window.removeEventListener("resize", fitRoom);
  }, [items.length, reached]);

  // Scroll sync: the step whose top has passed the reading line is the one the diagram shows (never one that is still blurred).
  useEffect(() => {
    const box = scroller();
    if (!box) return;
    let raf = 0;
    const sync = () => {
      raf = 0;
      if (Date.now() < quietUntil.current) return;
      const inner = box.scrollHeight > box.clientHeight + 1;
      if (!inner && !phone()) return;
      const line = (inner ? box.getBoundingClientRect().top : live.current.anchorBottom()) + 24;
      let active = -1;
      els.current.forEach((e, i) => { if (e && e.getBoundingClientRect().top <= line) active = i; });
      if (active >= 0 && active !== live.current.current && active <= live.current.reached) { fromScroll.current = true; live.current.onActive(active); }
    };
    const on = () => { if (!raf) raf = requestAnimationFrame(sync); };
    box.addEventListener("scroll", on, { passive: true });
    window.addEventListener("scroll", on, { passive: true });
    return () => { box.removeEventListener("scroll", on); window.removeEventListener("scroll", on); if (raf) cancelAnimationFrame(raf); };
  }, []);

  // Next, Back, a dot or the outline moved the step: bring that step to the top of the list.
  useEffect(() => {
    if (fromScroll.current) { fromScroll.current = false; return; }
    const box = scroller(), e = els.current[current];
    if (!box || !e) return;
    quietUntil.current = Date.now() + 300;
    fitRoom();
    const inner = box.scrollHeight > box.clientHeight + 1;
    if (inner) box.scrollTop += e.getBoundingClientRect().top - box.getBoundingClientRect().top - 4; // the step's title, at the top of the column
    else if (phone()) window.scrollBy(0, e.getBoundingClientRect().top - live.current.anchorBottom() - 8);
  }, [current]);

  return (
    <div className="all-steps" ref={list}>
      <h2>All steps</h2>
      {items.map((it, i) => {
        const revealed = i <= reached;
        return (
          <article key={it.id} ref={(e) => { els.current[i] = e; }} className="step-item" data-active={i === current || undefined} data-revealed={revealed}>
            <h3>
              <button className="item-title" aria-current={i === current ? "true" : undefined} onClick={() => onSelect(i)}>
                <span className="item-n">{it.n}</span>{it.title}
              </button>
            </h3>
            {it.detail && <p className="step-detail">{it.detail}</p>}
            {it.lines.length > 0 && (
              <div className="locked" data-locked={!revealed || undefined}>
                <div aria-hidden={!revealed}><Lines lines={it.lines} /></div>
                {!revealed && <button className="reveal" onClick={() => onReveal(i)}>Reveal</button>}
              </div>
            )}
          </article>
        );
      })}
      <div aria-hidden="true" ref={spacer} />
    </div>
  );
}

/** Every result in one place, and the way on: start over, or change something and see what happens. Prints as a plain page. */
export function SummaryCard({ rows, onStartOver, onWhatIf }: { rows: { id: string; line: StepFormula }[]; onStartOver: () => void; onWhatIf: () => void }) {
  return (
    <article className="summary" aria-label="Solution summary">
      <h2>Solution summary</h2>
      {rows.length > 0
        ? <ul className="results">{rows.map((r) => <li key={r.id} className="formula"><Tex latex={r.line.latex} /></li>)}</ul>
        : <p className="step-detail">This problem has no worked formulas to list.</p>}
      <div className="summary-actions no-print">
        <button onClick={onStartOver}>Start over</button>
        <button onClick={onWhatIf}>Try what if…</button>
        <button onClick={() => window.print()}>Print</button>
      </div>
    </article>
  );
}

/** Back and Next, pinned to the bottom of the Steps column. Next is the primary button; on the last step it opens the summary. On a phone this bar is fixed to the bottom of the screen. */
export function StepNav({ canBack, onBack, nextLabel, canNext, onNext, middle }: { canBack: boolean; onBack: () => void; nextLabel: string; canNext: boolean; onNext: () => void; /** Shown only on a phone, between Back and Next (the What if sheet button). */ middle?: ReactNode }) {
  return (
    <div className="step-nav no-print">
      <button onClick={onBack} disabled={!canBack}><Icon name="back" /> Back</button>
      {middle}
      <button className="primary" onClick={onNext} disabled={!canNext}>{nextLabel} <Icon name="next" /></button>
    </div>
  );
}
