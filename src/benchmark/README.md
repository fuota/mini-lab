# Curriculum benchmark (Task 20)

60 problems, 3 per unit across the 20 units of the Physics 1 and 2 syllabus, as data in
[`problems.json`](problems.json) (schema: [`schema.ts`](schema.ts), checks: [`benchmark.test.ts`](benchmark.test.ts)).
It exists to measure the pipeline (Task 26), so it was written **before** the pipeline.

## Rules

- **Written first, never tuned.** A problem is never edited to make it pass; a failure is recorded as a failure.
  (Four problems *were* changed while this corpus was being written, before any pipeline run: three were reworded to
  stand alone, one had its pressure changed so its answer didn't coincide with a number in its own text.)
- **Three roles per unit:** `routine` (one idea), `twist` (friction, damping, two bodies, a second step) and
  `new-shape` (needs a drawing the core vocabulary lacks: rope, pulley, loop track, ladder, ellipse, schematics,
  ray diagrams, field symbols, plots). Roles are reported separately: the new-shape problems are where generated
  primitives are exercised.
- **The pipeline sees only `text`.** `needs` and `diagram` are for analysis. A test checks that a text never
  contains its own answer or the system's vocabulary, and never refers to another problem.
- **Stated answers are verified.** Every answer has a `formula` over the problem's `givens` and shared `constants`;
  the test evaluates it and requires it to match the stated 4-significant-figure `value`. That checks arithmetic
  and typos; it does **not** check that the formula is the right physics (the formulas are mine). Several were checked
  by hand against textbook values (escape speed 11.19 km/s, Brewster angle 56.31°, Doppler 755.0/652.4 Hz, ...).

## Scope: what "initial" means

The initial corpus holds problems the system should be able to support. That is decided by these criteria, written
down now and applied to the *problem*, not to whether the pipeline passes it:

1. one 2D diagram (or a projection) shows the situation;
2. the physics is closed-form or ODE-level (no PDE/FEM, no numerical field solver);
3. at most a handful of given numbers and one unambiguous set of numeric answers;
4. standard calculus-based introductory level (no 3-D vector fields, no relativity or quantum beyond formula level);
5. the text stands alone.

The end goal is *any* physics problem. The corpus is **append-only**: harder problems are added as new entries with
`reach: "stretch"` (same schema) and reported separately, so the initial pass rate stays comparable over time.

## Infrastructure decisions (read from the problems, as Task 20 requires)

| Gap | Problems | Decision |
|---|---|---|
| Gridded signals (space × time) for waves | unit 8 | **Not built.** All three unit-8 problems are drawn from one scalar phase/time signal: a travelling-wave snapshot and a standing wave are `y(x)` computed in `render` from `state`, and the Doppler wavefronts are circles whose radii follow from the emission times. A grid is needed only for problems with history (pulse reflection, diffusion): `stretch`. |
| ⊗ / ⊙ out-of-page field symbols | units 14, 15 | **No core change.** A generated primitive from `circle` + `line` (cross) and a small `circle` (dot). |
| Axes, ticks, plotted curves, intensity curves | units 1, 7, 10, 13, 15, 16, 19 | **No core change.** Generated primitives from `polyline` and `text`. |
| Energy bar chart | units 3, 20 | **No core change.** A primitive from `rect`. |
| Schematic symbols (resistor, capacitor, inductor, source, lens, mirror, polarizer) | units 12, 13, 15, 16, 17, 18 | **No core change.** Generated primitives from `polyline`. |
| Collisions | unit 4 | Already supported: `Trajectory.events` marks the instant; the continuity check allows a jump there. |
| Rotation of a body | unit 5 | Already supported: `rect` has `rotation`; a marker line shows the spin. |

So Phase 3 adds nothing to the core vocabulary beyond `polyline`. If the Task 26 sweep shows one of these decisions was
wrong, that is a finding to report, not something to patch quietly.

## How it will be reported (Task 26)

Per problem: generated or not, validated or not, attempts to valid, failure category. Per unit and per role: pass rate.
**Answer coverage:** at the params the text states, how many of the stated answers appear (within 0.5%) among the
module's `derived` numbers; this is an evaluation of the pipeline and is separate from the Tier 2 checks, which are
written by their own model call from the text.
