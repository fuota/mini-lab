import type { ReactNode } from "react";
import { defaultParams, type Params, type ProblemModule } from "./types";
import { tidy } from "./walk";

/** A slider step a person would choose: 1, 2 or 5 times a power of ten, at most 1% of the range ("46.1 kg" is not a mass anyone picks). */
export function niceStep(min: number, max: number): number {
  const raw = Math.abs(max - min) / 100;
  if (!(raw > 0)) return 1;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  return (f >= 5 ? 5 : f >= 2 ? 2 : 1) * pow;
}

export function WhatIfPanel({ primary, module, params, setParams, onClose, children }: {
  primary: boolean; module: ProblemModule; params: Params; setParams: (f: (p: Params) => Params) => void; onClose: () => void; children: ReactNode;
}) {
  return (
    <section className="col-whatif no-print" id="whatif-panel" aria-label="What if" data-primary={primary || undefined}>
      <div className="whatif-head">
        <h2>What if…?</h2>
        <button className="sheet-close" onClick={onClose}>Close</button>
      </div>
      <section className="sliders" aria-label="Parameters">
        <div className="sliders-head">
          <h3>Parameters</h3>
          <button onClick={() => setParams(() => defaultParams(module))}>Reset sliders</button>
        </div>
        {module.params.map((p) => (
          <label key={p.name} className="param">
            <span className="param-name">{p.label}: <b>{tidy(params[p.name]!)}</b>{p.unit === "°" || p.unit === "%" ? "" : " "}<span className="unit">{p.unit}</span></span>
            <input type="range" min={p.min} max={p.max} step={p.step ?? niceStep(p.min, p.max)}
              value={params[p.name]}
              onChange={(e) => setParams((prev) => ({ ...prev, [p.name]: Number(e.target.value) }))} />
          </label>
        ))}
      </section>
      {children}
    </section>
  );
}
