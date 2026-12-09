import { useEffect, useRef, useState } from "react";
import type { PrimitiveLibrary } from "./primitives";
import type { AsyncRuntime } from "./runtime";
import { fitFor, type Box } from "./fit";
import { createSandbox } from "./sandbox/host";
import type { CoreCommand, Params, ProblemModule, StepFormula, View } from "./types";

export type Frame = { view: View; commands: CoreCommand[]; sceneCommands: CoreCommand[]; formulas: StepFormula[] };

export function useSandbox(module_: ProblemModule, library: PrimitiveLibrary, enabled = true): AsyncRuntime | null {
  const [rt, setRt] = useState<AsyncRuntime | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const sandbox = createSandbox(module_, { library });
    setRt(sandbox);
    return () => { sandbox.dispose(); setRt(null); };
  }, [module_, library, enabled]);
  return rt;
}

export function useFrame(rt: AsyncRuntime | null, params: Params, view: View): { frame: Frame | null; error: string | null; reset: () => void } {
  const [frame, setFrame] = useState<Frame | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  useEffect(() => {
    if (!rt) return;
    const mine = ++latest.current;
    (async () => {
      try {
        const derived = await rt.solve(params);
        const [commands, sceneCommands, formulas] = await Promise.all([
          rt.render(params, derived, view),
          // Always-available scene picture, driven by the SAME derived values as the current view.
          view === "scene" ? Promise.resolve(null) : rt.render(params, derived, "scene"),
          rt.formulas(params, derived),
        ]);
        if (mine !== latest.current) return;
        setFrame({ view, commands, sceneCommands: sceneCommands ?? commands, formulas });
        setError(null);
      } catch (e) {
        if (mine === latest.current) setError((e as Error).message);
      }
    })();
  }, [rt, params, view]);
  return { frame, error, reset: () => { setFrame(null); setError(null); } };
}

export function useFit(rt: AsyncRuntime | null, module_: ProblemModule, view: View): Box | undefined {
  const cache = useRef<{ rt: AsyncRuntime | null; boxes: Map<string, Box | undefined> }>({ rt: null, boxes: new Map() });
  const [, bump] = useState(0);
  if (cache.current.rt !== rt) cache.current = { rt, boxes: new Map() };
  useEffect(() => {
    const mine = cache.current;
    if (!rt || mine.boxes.has(view)) return;
    let live = true;
    void fitFor(rt, module_.params, view).then((b) => { mine.boxes.set(view, b); if (live) bump((n) => n + 1); }).catch(() => { mine.boxes.set(view, undefined); });
    return () => { live = false; };
  }, [rt, module_, view]);
  return cache.current.boxes.get(view);
}
