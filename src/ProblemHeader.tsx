import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icons";
import type { FindItem } from "./walk";

/** "F_net" is set as F with a subscript; every other symbol is shown as written. */
export function Sym({ text }: { text: string }) {
  const i = text.indexOf("_");
  return i > 0 ? <>{text.slice(0, i)}<sub>{text.slice(i + 1)}</sub></> : <>{text}</>;
}

/** The given values, one chip each (m = 5 kg, θ = 30°, μ = 0.3). They follow the sliders. */
export function GivenChips({ given }: { given: { name: string; chip: string; label: string }[] }) {
  if (given.length === 0) return null;
  return (
    <div className="given">
      <span className="fact-label" id="given-label">Given</span>
      <ul className="chips" aria-labelledby="given-label">
        {given.map((g) => <li key={g.name} title={g.label}>{g.chip}</li>)}
      </ul>
    </div>
  );
}

export function ProblemPopover({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); button.current?.focus(); } };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  if (!text.trim()) return null;
  return (
    <div className="problem-pop" ref={box}>
      <button ref={button} className="problem-btn" aria-expanded={open} aria-controls="problem-text" onClick={() => setOpen((o) => !o)}>
        Problem <Icon name="caret" />
      </button>
      {open && <div id="problem-text" className="problem-panel" role="region" aria-label="The problem"><p>{text}</p></div>}
    </div>
  );
}

export function FindChips({ find, current }: { find: FindItem[]; current: number }) {
  if (find.length === 0) return null;
  return (
    <div className="find">
      <span className="fact-label" id="find-label">Find</span>
      <ul className="chips" aria-labelledby="find-label">
        {find.map((f) => {
          const done = current >= f.at;
          return (
            <li key={f.id} data-done={done || undefined} title={f.full} aria-label={done ? `${f.full}: found${f.value ? `, ${f.value}` : ""}` : `${f.full}: not found yet`}>
              <Sym text={f.name} />
              {done && <><span className="tick" aria-hidden="true"><Icon name="check" /></span>{f.value && <b>{f.value}</b>}</>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
