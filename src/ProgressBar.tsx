import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icons";
import { Tex } from "./Tex";
import { stepState } from "./walk";

export type BarStep = { id: string; title: string; result?: string };

export function ProgressBar({ steps, index, summary, layout, onLayout, onPick, onStartOver, dim }: {
  steps: BarStep[]; index: number; summary: boolean; layout: "one" | "all"; onLayout: (l: "one" | "all") => void;
  onPick: (id: string) => void; onStartOver: () => void; dim?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); label.current?.focus(); } };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);

  const at = summary ? steps.length : index;
  const current = steps[index];
  const where = summary ? "Solution summary" : `Step ${index + 1} of ${steps.length}: ${current?.title ?? ""}`;
  return (
    <nav className="progress area-progress no-print" aria-label="Progress" data-dim={dim || undefined}>
      <ol className="dots">
        {steps.map((s, i) => {
          const st = stepState(i, at);
          return (
            <li key={s.id}>
              <button className="dot" data-state={st} aria-current={i === index ? "step" : undefined}
                aria-label={`Step ${i + 1}: ${s.title}, ${st === "done" ? "completed" : st === "current" ? "current" : "not reached"}`}
                onClick={() => onPick(s.id)}>
                {st === "done" ? <Icon name="check" /> : i + 1}
              </button>
            </li>
          );
        })}
      </ol>
      <div className="outline" ref={box}>
        <button ref={label} className="step-label" aria-expanded={open} aria-controls="outline-list" onClick={() => setOpen((o) => !o)}>
          <span>{where}</span> <Icon name="caret" />
        </button>
        {open && (
          <div id="outline-list" className="outline-pop">
            <ul>
              {steps.map((s, i) => {
                const st = stepState(i, at);
                return (
                  <li key={s.id}>
                    <button data-state={st} onClick={() => { setOpen(false); onPick(s.id); }}>
                      <span className="o-n">{i + 1}</span>
                      <span className="o-title">{s.title}</span>
                      {st === "done" && <span className="tick"><Icon name="check" /><span className="sr-only">done</span></span>}
                      {st === "done" && s.result && <span className="o-result"><Tex latex={s.result} /></span>}
                    </button>
                  </li>
                );
              })}
            </ul>
            <button className="start-over" onClick={() => { setOpen(false); onStartOver(); }}>Start over</button>
          </div>
        )}
      </div>
      <span role="group" aria-label="How many steps to show" className="seg">
        <button aria-pressed={layout === "one"} onClick={() => onLayout("one")}>One step</button>
        <button aria-pressed={layout === "all"} onClick={() => onLayout("all")}>All steps</button>
      </span>
    </nav>
  );
}
