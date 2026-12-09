import { useEffect, useMemo, useRef, useState } from "react";
import { ChatBox, type Reply } from "./ChatBox";
import { ComparePanel, type Snapshot } from "./ComparePanel";
import type { GenerateSuccess, MutateOutcome } from "./generateClient";
import { fixture } from "./modules/fixture";
import { applyValueEdit, describeValueEdit, landingStep, survivingSteps } from "./mutate";
import { makeLibrary, primitiveLibrary, type PrimitiveLibrary } from "./primitives";
import { PlayNotes, PlayStage } from "./PlayView";
import { currentForces, ghostForces } from "./reveal";
import { Draw } from "./draw";
import { DiagramStage, Legend } from "./DiagramStage";
import { FindChips, GivenChips, ProblemPopover } from "./ProblemHeader";
import { ProgressBar } from "./ProgressBar";
import { AllSteps, StepCard, StepNav, SummaryCard, type StepItem } from "./StepViews";
import { arrowLabels, findItems, givenChip, resultLine, splitGoal, stepLines } from "./walk";
import { WhatIfPanel } from "./WhatIf";
import { UploadPanel } from "./UploadPanel";
import { usePlayback } from "./usePlayback";
import { useFit, useFrame, useSandbox } from "./useRuntime";
import { defaultParams, type ProblemModule, type Params } from "./types";

/** What the app is showing: the pinned default, or a module the server generated and validated. `text` is the problem it answers (chat edits are read against it). */
type Problem = { module: ProblemModule; library: PrimitiveLibrary; generated: GenerateSuccess | null; text: string };
const DEFAULT_PROBLEM_TEXT = "A 5 kg block rests on a rough incline that makes a 30° angle with the horizontal. The coefficient of friction is 0.3. Find the weight, the normal force, the friction force and the net force along the incline.";
const DEFAULT_PROBLEM: Problem = { module: fixture, library: primitiveLibrary, generated: null, text: DEFAULT_PROBLEM_TEXT };
const libraryWith = (g: GenerateSuccess) => makeLibrary([...Object.values(primitiveLibrary), ...g.primitives.filter((d) => !(d.name in primitiveLibrary))]);

export default function App() {
  const [problem, setProblem] = useState<Problem>(DEFAULT_PROBLEM);
  const module_ = problem.module;
  const [uploading, setUploading] = useState(false);

  // Generated code only ever runs inside the sandboxed iframe (Task 13). Never in this page.
  const rt = useSandbox(module_, problem.library);

  const [params, setParams] = useState<Params>(() => defaultParams(module_));
  // Durable step id, never an array index. Sliders and value edits never touch it.
  const [stepId, setStepId] = useState(module_.steps[0]!.id);

  // The configuration before the last chat edit, and whether it is shown beside the current one.
  // Explain walks the steps (solve); Play animates the motion (simulate). One param set serves both; time lives only in the
  // trajectory. Leaving Play returns to the step the student was on: Play never touches `stepId`.
  const [mode, setMode] = useState<"explain" | "play">("explain");
  const canPlay = Boolean(module_.simulateSrc);
  const playMode = mode === "play" && canPlay;

  // The walkthrough: one step at a time or all of them, the furthest step reached (what "All steps" has unblurred), and the summary after the last step.
  const [layout, setLayout] = useState<"one" | "all">("one");
  const [reached, setReached] = useState(0);
  const [summary, setSummary] = useState(false);
  // Which panel a medium screen shows beside the picture (Steps | What if), and whether the What if sheet is up on a phone. Wide screens show both columns.
  const [tab, setTab] = useState<"steps" | "whatif">("steps");
  const [sheet, setSheet] = useState(false);
  useEffect(() => { if (playMode) setTab("whatif"); else setTab("steps"); }, [playMode]);

  // Whether the arrows of the main diagram carry their numbers. The reference picture and Play mode never do.
  const [showValues, setShowValues] = useState(true);
  const [previous, setPrevious] = useState<Snapshot | null>(null);
  const [comparing, setComparing] = useState(false);
  // Bumped only when a different problem is loaded on purpose, so the chat starts fresh; a structural edit keeps the conversation.
  const [chatKey, setChatKey] = useState(0);

  // Loading a different problem is a deliberate action, so it starts that problem from its own defaults and first step.
  // (Sliders and chat edits never come through here.)
  const load = (p: Problem) => {
    setProblem(p);
    setParams(defaultParams(p.module));
    setStepId(p.module.steps[0]!.id);
    setReached(0);
    setSummary(false);
    resetFrame();
    setPrevious(null);
    setComparing(false);
    setChatKey((k) => k + 1);
  };
  const onGenerated = (g: GenerateSuccess, typed?: string) => {
    load({ module: g.module, library: libraryWith(g), generated: g, text: typed ?? g.transcript ?? "" });
    setUploading(false);
  };

  const order = useMemo(() => module_.steps.map((s) => s.id), [module_]);
  const step = module_.steps.find((s) => s.id === stepId) ?? module_.steps[0]!;
  const here = (label: string): Snapshot => ({ module: module_, library: problem.library, params, stepId: step.id, label });

  // Chat edit that only changes numbers: the sliders move, the step stays, nothing is regenerated.
  const onValues = (set: Record<string, number>): Reply => {
    const { params: next, changes } = applyValueEdit(module_.params, params, set);
    if (changes.length) {
      setPrevious(here("the sliders as they were"));
      setParams(next);
    }
    return { text: describeValueEdit(changes) };
  };
  // Chat edit that changes the setup: the rebuilt module replaces this one. The student keeps their place if the step survives.
  const onStructural = (o: Extract<MutateOutcome, { kind: "structural" }>): Reply => {
    const g = o.generated;
    const nextIds = g.module.steps.map((s) => s.id);
    const survives = survivingSteps(module_, g.module);
    const landing = landingStep(order, nextIds, step.id, survives);
    setPrevious(here(`before "${o.change}"`));
    setProblem({ module: g.module, library: libraryWith(g), generated: g, text: o.problem });
    setParams(defaultParams(g.module));
    setStepId(landing);
    setReached(0);
    setSummary(false);
    resetFrame();
    const goal = g.module.steps.find((s) => s.id === landing)!.goal;
    const holds = survives.has(landing);
    const place = landing === step.id
      ? `You are still on the same step ("${goal}").`
      : !holds
        ? `No step up to yours still holds after this edit, so you are back at the first step ("${goal}").`
        : nextIds.includes(step.id)
          ? `Your step depended on something this edit changed, so you are on the nearest earlier one that still holds ("${goal}").`
          : `Your step no longer exists, so you are on the nearest earlier one that does ("${goal}").`;
    const noPlay = playMode && !g.module.simulateSrc ? " The rebuilt problem has nothing that moves, so you are back in Explain." : "";
    return {
      text: `This changes the setup, so the problem was rebuilt (${o.change}); ${g.cacheHit ? "reused a validated module" : `${g.attempts.length} attempt${g.attempts.length === 1 ? "" : "s"}`}. The sliders start from the new problem's values. ${place}${noPlay} The previous version is available under "Compare with previous".`,
    };
  };

  const lastStep = module_.steps[module_.steps.length - 1]!;
  const index = Math.max(0, order.indexOf(step.id));
  // The summary shows everything at once: the last step's drawing, every arrow solid, every number on.
  const { frame, error, reset: resetFrame } = useFrame(rt, params, summary ? lastStep.view : step.view);
  const pb = usePlayback(rt, params, playMode);
  const fit = useFit(rt, module_, summary ? lastStep.view : step.view);
  const fitScene = useFit(rt, module_, "scene");
  const seen = Math.max(reached, index);

  const go = (i: number) => {
    const at = Math.min(Math.max(i, 0), order.length - 1);
    setStepId(order[at]!);
    setReached((r) => Math.max(r, at));
    setSummary(false);
  };
  const goToStep = (id: string) => { go(order.indexOf(id)); setMode("explain"); };
  const startOver = () => { setReached(0); go(0); setMode("explain"); };
  const next = () => { if (index < order.length - 1) go(index + 1); else { setReached(order.length - 1); setSummary(true); } };
  const back = () => { if (summary) setSummary(false); else if (index > 0) go(index - 1); };

  const ghost = useMemo(
    () => (frame ? ghostForces(frame.formulas, order, summary ? lastStep.id : step.id) : new Set<string>()),
    [frame, order, step.id, summary, lastStep.id],
  );
  const focus = useMemo(
    () => (frame && !summary ? currentForces(frame.formulas, order, step.id) : new Set<string>()),
    [frame, order, step.id, summary],
  );

  // What the lesson shows, read off the module: a title cut from each goal, the step's own formula lines, the given values, what is to be found.
  const formulas = frame?.formulas ?? [];
  const items: StepItem[] = module_.steps.map((s, i) => ({ id: s.id, n: i + 1, ...splitGoal(s.goal), lines: stepLines(formulas, s.id) }));
  const barSteps = items.map((it) => ({ id: it.id, title: it.title, result: resultLine(formulas, it.id)?.latex }));
  const given = module_.params.map((p) => ({ name: p.name, label: p.label, chip: givenChip(p, params[p.name]!) }));
  const find = findItems(module_.quantities, formulas, order, arrowLabels(frame?.commands, frame?.sceneCommands));
  const summaryRows = items.flatMap((it) => { const line = resultLine(formulas, it.id); return line ? [{ id: it.id, line }] : []; });

  // ← and → walk the steps, unless the student is typing, using a slider or a menu.
  const key = useRef({ next, back, on: false });
  key.current = { next, back, on: !playMode };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!key.current.on || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      if (e.key === "ArrowRight") key.current.next(); else key.current.back();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // On a phone the picture is stuck to the top while the page scrolls; "All steps" scrolls to just under it.
  const stageEl = useRef<HTMLElement>(null);
  const anchorBottom = () => (window.matchMedia?.("(max-width: 767px)").matches ? stageEl.current?.getBoundingClientRect().bottom ?? 0 : 0);

  // "Try what if…" and the phone's What if button: bring the sliders and the edit box into view, whichever layout is showing them.
  const showWhatIf = () => {
    setTab("whatif");
    setSheet(true);
    setTimeout(() => document.getElementById("chat-input")?.focus({ preventScroll: true }), 50);
  };

  // On a phone the picture must stay above the sheet: once the sheet is up (and the page has room to scroll that far), the picture goes to the top, where it sticks.
  useEffect(() => {
    if (sheet && window.matchMedia?.("(max-width: 767px)").matches && stageEl.current) window.scrollTo({ top: window.scrollY + stageEl.current.getBoundingClientRect().top });
  }, [sheet]);

  const effectiveValues = summary || showValues;
  const stepsBody = playMode ? (
    <>
      <div className="callout">
        <p>You are playing the motion. Picking a step goes back to Explain, on that step.</p>
        <button onClick={() => setMode("explain")}>Back to Explain</button>
      </div>
      <PlayNotes pb={pb} />
    </>
  ) : summary ? (
    <SummaryCard rows={summaryRows} onStartOver={startOver} onWhatIf={showWhatIf} />
  ) : layout === "one" ? (
    <StepCard item={items[index]!} total={items.length} />
  ) : (
    <AllSteps items={items} current={index} reached={seen} onSelect={go} onReveal={(i) => go(i)}
      onActive={(i) => { setStepId(order[i]!); }} anchorBottom={anchorBottom} />
  );

  return (
    <div className="app" data-mode={playMode ? "play" : "explain"} data-tab={tab} data-sheet={sheet || undefined}>
      <header className="app-head no-print">
        <h1>Mini-Lab <small data-kind={module_.kind}>{humanKind(module_.kind)}</small></h1>
        <span role="group" aria-label="Mode" className="seg">
          {(["explain", "play"] as const).map((m) => {
            const off = m === "play" && !canPlay;
            return (
              <button key={m} onClick={() => setMode(m)} disabled={off} aria-pressed={(playMode ? "play" : "explain") === m}
                title={off ? "This problem has nothing that moves, so there is nothing to play" : m === "explain" ? "Walk the solution one step at a time" : "Watch the motion happen"}>
                {m === "explain" ? "Explain" : "Play"}
              </button>
            );
          })}
        </span>
        {!canPlay && <span className="mode-hint" data-testid="mode-hint">Play is off: nothing in this problem moves.</span>}
        <GivenChips given={given} />
        <ProblemPopover text={problem.text} />
        <div className="head-actions">
          {previous && (
            <label className="check">
              <input type="checkbox" checked={comparing} onChange={(e) => setComparing(e.target.checked)} /> Compare with previous
            </label>
          )}
          {problem.generated && <button onClick={() => load(DEFAULT_PROBLEM)}>Back to default problem</button>}
          <button onClick={() => setUploading((u) => !u)} aria-expanded={uploading}>Upload new problem</button>
        </div>
      </header>

      {uploading && <UploadPanel onLoaded={onGenerated} onClose={() => setUploading(false)} />}

      {problem.generated && <GeneratedNote g={problem.generated} />}

      <ProgressBar steps={barSteps} index={index} summary={summary && !playMode} layout={layout} onLayout={setLayout}
        onPick={goToStep} onStartOver={startOver} dim={playMode} />

      <main className="app-main">
        <div className="tabs no-print" role="group" aria-label="Panel">
          <button aria-pressed={tab === "steps"} onClick={() => setTab("steps")}>Steps</button>
          <button aria-pressed={tab === "whatif"} onClick={() => setTab("whatif")}>What if</button>
        </div>

        <section className="col-steps" aria-label="Steps panel">
          <FindChips find={find} current={summary ? order.length : index} />
          <div className="steps-scroll">{stepsBody}</div>
          {!playMode && (
            <StepNav canBack={summary || index > 0} onBack={back} canNext={!summary} onNext={next}
              nextLabel={!summary && index === order.length - 1 ? "Summary" : "Next"}
              middle={<button className="whatif-open" onClick={showWhatIf} aria-expanded={sheet} aria-controls="whatif-panel">What if</button>} />
          )}
        </section>

        <section className="col-stage" aria-label="Diagram" ref={stageEl} data-compare={comparing && previous ? "true" : undefined}>
          <div className="stage">
            {playMode ? <PlayStage pb={pb} fit={fitScene} /> : <>
              {error && <pre role="alert" className="error-text">{error}</pre>}
              {!frame ? (
                !error && <p className="note">Loading the diagram…</p>
              ) : (
                <DiagramStage frame={frame} ghost={ghost} focus={focus} showValues={effectiveValues} fit={fit} fitScene={fitScene}
                  compare={comparing && previous ? (
                    <div className="compare">
                      <ComparePanel prev={previous} current={{ module: module_, params }} />
                      <figure aria-label="Current configuration"><Draw commands={frame.commands} ghost={ghost} focus={focus} showValues={effectiveValues} /></figure>
                    </div>
                  ) : undefined} />
              )}
            </>}
            {!playMode && <Legend showValues={showValues} onShowValues={setShowValues} locked={summary} />}
          </div>
        </section>

        <WhatIfPanel primary={playMode} module={module_} params={params} setParams={setParams} onClose={() => setSheet(false)}>
          <ChatBox key={chatKey} module={module_} params={params} problemText={problem.text} onValues={onValues} onStructural={onStructural} />
        </WhatIfPanel>
      </main>
      <div className="sheet-scrim no-print" onClick={() => setSheet(false)} aria-hidden="true" />
    </div>
  );
}

/** "inclined_plane" -> "inclined plane": the module's kind as a name a student can read. The raw kind stays on the element for tests and tools. */
const humanKind = (kind: string) => kind.replace(/_/g, " ");

/** Where the current problem came from, and anything the student should know about how it was checked. */
function GeneratedNote({ g }: { g: GenerateSuccess }) {
  return (
    <div role="status" className="banner">
      <b>Generated problem.</b>{" "}
      {g.cacheHit ? "Reused a validated module for this kind of problem. " : `Built in ${g.attempts.length} attempt${g.attempts.length === 1 ? "" : "s"}. `}
      {g.disputed.length > 0 && <>Some checks of the problem's own were dropped as disputed ({g.disputed.join(", ")}). </>}
      {g.unclear.length > 0 && <span className="caution">The photo was partly unclear: {g.unclear.join("; ")}. Check the numbers. </span>}
      {g.transcript && <details><summary>What was read from the photo</summary><pre>{g.transcript}</pre></details>}
    </div>
  );
}
