import { useMemo } from "react";
import { Draw } from "./draw";
import type { PrimitiveLibrary } from "./primitives";
import { ghostForces } from "./reveal";
import { useFrame, useSandbox } from "./useRuntime";
import type { Params, ProblemModule } from "./types";

export type Snapshot = { module: ProblemModule; library: PrimitiveLibrary; params: Params; stepId: string; label: string };

export function ComparePanel({ prev, current }: { prev: Snapshot; current: { module: ProblemModule; params: Params } }) {
  const rt = useSandbox(prev.module, prev.library);
  const step = prev.module.steps.find((s) => s.id === prev.stepId) ?? prev.module.steps[0]!;
  const { frame, error } = useFrame(rt, prev.params, step.view);
  const order = useMemo(() => prev.module.steps.map((s) => s.id), [prev.module]);
  const ghost = useMemo(() => (frame ? ghostForces(frame.formulas, order, step.id) : new Set<string>()), [frame, order, step.id]);

  const sameSetup = prev.module === current.module;
  const diffs = sameSetup
    ? prev.module.params.filter((p) => prev.params[p.name] !== current.params[p.name])
    : [];

  return (
    <figure aria-label="Previous configuration">
      {error && <pre role="alert" className="error-text">{error}</pre>}
      {frame ? <Draw commands={frame.commands} ghost={ghost} /> : !error && <p className="note">Loading the earlier version…</p>}
      <figcaption>
        <b>Before:</b> {prev.label}
        {sameSetup ? (
          <ul>
            {diffs.map((p) => <li key={p.name}>{p.label}: {prev.params[p.name]} {p.unit} <span className="muted">(now {current.params[p.name]})</span></li>)}
            {diffs.length === 0 && <li>same values as now</li>}
          </ul>
        ) : (
          <div>A different setup ({prev.module.kind}); the sliders are not comparable one to one.</div>
        )}
      </figcaption>
    </figure>
  );
}
