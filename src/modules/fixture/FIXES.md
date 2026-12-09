# Fixture fixes (failure taxonomy, Phase 0 Task 4)

Every hand edit to `inclined_plane.json` is recorded here. Each is a first entry in the failure taxonomy.

Source: `scripts/gen-fixture.ts`, provider=deepseek, model=deepseek-chat, attempt 1.

| # | Category | What was wrong | Fix |
|---|----------|----------------|-----|
| – | – | none yet; `solve()` correct as generated | – |

## Observed, deliberately NOT fixed

Left in so the Phase 2 validator has real defects to catch (Task 12 corrupts the fixture on purpose; these are free ones).

| Category | Observation |
|----------|-------------|
| geometry error — **FIXED, see fix 5** | 6 scene-view points fall outside the 0–100 viewBox across θ ∈ {0,10,30,45,60,80} × m ∈ {0.5,5,20} (likely force arrows at high mass/angle). Needs a bounds check (Task 10). |

Verified OK as generated: all three views return schema-valid DrawCommands; normal arrow ⟂ surface at 10/30/45/60°; static case returns `moves:false` with a reason; arrow ids match formula `forces` lists.

## Hand fixes applied (Phase 1, found by eye in the running app)

All three were present in the model's first-attempt output (deepseek-chat). Categories follow the paper's taxonomy.

| # | Category | What was wrong | Fix |
|---|----------|----------------|-----|
| 1 | physics error (direction) | `renderSrc` drew the friction arrow pointing **down** the slope when sliding and up when static. Friction opposes motion and balances the down-slope gravity component, so it points **up** the slope in both cases. My Phase 0 probe checked the normal arrow's direction but not friction's, so this passed unnoticed. | `frictionDir = { x: cos, y: sin }` unconditionally. |
| 2 | inconsistency (formula vs physics) | `formulasSrc` showed `f = mg sinθ = <friction>` always. When sliding, friction is μN, so the equation's right side did not equal the left (24.53 ≠ 12.74). Hidden by interpolating `derived.friction` into the wrong formula. | Sliding: `f = μN = 0.30 × 42.48 = 12.74 N`. Static: `f = mg sinθ` with the tanθ ≤ μ note. |
| 3 | omission | Prompt asked for dashed axes in the components view; none generated, and fbd had no axes. | Added dashed x/y axes (fbd) and x′/y′ along/normal to the slope (components) with labels. Prompt in `scripts/gen-fixture.ts` updated so regeneration includes them. |

App-layer fixes (not generated code, so not taxonomy entries): paint order (shapes < lines < arrows < text) in `draw.tsx`, and label collision avoidance in `labels.ts`. The generated `render` emits the incline *after* the arrows; the app now owns draw order so command order can't hide a force.

## Hand fixes, round 2 (found by eye after the first UI pass)

| # | Category | What was wrong | Fix |
|---|----------|----------------|-----|
| 4 | geometry error (layout) | Scene incline was anchored at the lower-left (base at 20,20), leaving the diagram crowded into the bottom of the canvas. | Incline bounding box centred on (50,50) for every angle. |
| 5 | geometry error (bounds / scale) | `arrowScale = 0.3` was a fixed constant, so force arrows grew without limit: at high mass they left the viewBox (the 6 out-of-bounds points logged above; the weight arrow vanished off the bottom). | One linear scale for every force and every view: `32 / (20 * 9.81)`, so the largest possible weight (m = 20 kg, the param max) draws exactly 32 units and everything stays inside the canvas. Lengths stay proportional to force. Test: all geometry in [0,100] over m × θ × μ × view grid. |

Limitation of fix 5: the 20 kg is hard-coded in `renderSrc` (render cannot see param specs). If a param range changes, the scale must change with it. Phase 2's linear-scaling and bounds checks guard this; the prompt now states the rule.

App-layer, round 2 (not taxonomy): labels are clamped inside the canvas (`labels.ts`, previously "N = 80.1 N" was cut off at the left edge); a force not yet computed by the current step is drawn as a faint dashed ghost with no value (`reveal.ts`), derived from `formulas[].forces` + step order, so no generated code is involved.

## Hand fixes, round 3 (found by the Phase 2 validator, not by eye)

`geometry.force-directions` failed on the fixture the first time it ran. Neither bug was caught by the Phase 0/1 probes or by looking at the diagram.

| # | Category | What was wrong | Fix |
|---|----------|----------------|-----|
| 6 | physics error (direction) | `force-gravity-parallel` (mg sinθ) was drawn pointing **up** the slope. The component of gravity along the incline points **down** it. | `parallelDir = { x: -cos, y: -sin }` |
| 7 | physics error (direction) | `force-gravity-perp` (mg cosθ) was drawn pointing **away** from the surface, along the same direction as N. The perpendicular component of gravity points **into** the surface (N balances it). | `perpDir = { x: sin, y: -cos }` |

Both were first-attempt output of deepseek-chat. With 1–7 the first-attempt module had **7 defects in 4 categories** (physics-direction ×3, formula inconsistency ×1, omission ×1, geometry layout/bounds ×2). That is the baseline the Phase 3 retry loop is meant to remove without hand edits.

## Post-hoc change (user request): arrow scale and mass range
History: scale `32/(20·g)` made arrows tiny at small m; a per-frame scale (weight always 32) made the mass
slider change nothing visible; a global linear scale with m max 8 was too small at 0.5 kg and capped mass.
Final (user's rule): mass slider 0–50 kg. m=0 → no arrows; any m>0 → weight arrow ≥12 units, growing
linearly to 32 units at 50 kg (32 = canvas padding; 50 would leave the canvas in the scene view). N and f use
the same per-frame scale, so forces keep their exact ratios within a frame. Trade-off: length is not
proportional to mass across masses. `geometry.linear-scaling` checks one scale per param point and a ≥12 floor.

## Task 15 migration (not defect fixes)
Schema grew: `polyline`, `use`, `PrimitiveDef`, `QuantityDecl`, `ModuleChecks`, signal-based `Trajectory`
(`dt`, `signals`, `events`), `state` arg to render. The fixture was migrated by hand: `simulateSrc` now
returns signals `s`, `v` (+ "reaches bottom" event); `quantities` declares the 5 force vectors; `checks`
were hand-declared (problem-text test case, μ=0 limit, Σ F = m·a residual). In Phase 4 the LLM declares
`checks` in a separate call; these hand-written ones are a stand-in and must not be counted as generated.

---

# spring_mass fixture (Task 17)

Generated by DeepSeek (`deepseek-chat`) via `npm run gen:spring`: **two separate calls**, (1) module +
the `spring` PrimitiveDef, (2) Tier 2 `checks` from the problem text and a naming contract only (it never
saw solve/render). Raw output: `scripts/out/2026-11-14T05-10-10-150Z.deepseek.spring.*` (local only: `scripts/out/` is gitignored; the pinned `spring_mass.json` differs from it by fix #1 only).
Problem: 0.5 kg block, k = 200 N/m, pulled 0.10 m, released; then add viscous damping b.
One module covers both: `b` is a param (0 = undamped); `simulate` is closed-form for under/critical/over-damped.

## First attempt vs the validator
**13/13 checks passed on the first attempt** (Tiers 1+2). Zero validator-detected defects.
Independent oracle (`spring_mass.test.ts`: zero-crossing period, energy at *every* sample, v vs dx/dt in
all three regimes, spring geometry) also passed 17/17 on the unedited output, i.e. the generated `simulate`
does reproduce T = 2π√(m/k) (5 mass/stiffness pairs) and conserves energy to 1e-9 undamped.

## Hand fix (1)
| # | where | defect | fix | category | caught by validator? |
|---|-------|--------|-----|----------|----------------------|
| 1 | renderSrc | spring zigzag `width: 7` with block centre y=46 and floor y=40 puts the troughs at y=39: the spring is drawn through the floor | `width: 7` → `5` | geometry | **No.** Found only by looking at the rendered picture. Regression test added. |

## Observed, deliberately not fixed
- **Escape: no generic check that drawn elements don't overlap/cross** (the defect above). Tier 1 checks
  bounds, ids, scale and numbers; nothing says the spring must stay above the floor.
- **Weak generated invariants:** the energy-conservation and analytic-solution invariants only inspect the
  *last* sample, so a mid-run integrator error that returns to the right value would pass them. Task 19's
  dynamics checks should look at every sample. Also two redundant test cases ("nominal_omega0_again").
- **Step 5 (`period-and-speed`) has no formula when b > 0**: the walkthrough shows nothing for that step
  in the damped case. Not checked by any validator check ("every step has a formula" is not a generic rule yet).
- Dead code in the underdamped `v` (a long expression immediately overwritten by the correct one).
- Cross-engine: Chromium's and Node's V8 differ in the last bits of `Math.cos/exp` (the browser test
  compares simulate to 1e-12; solve/render are bit-identical).

**Baseline for the retry loop (spring):** 0 validator-detected defects, 1 defect only visible by eye.

## Task 19: spring_mass Tier 2 checks regenerated (not a hand fix)
The Task 17 generated checks compared energy and the analytic solution at the **last sample only** and had no
derivative or initial-condition declarations. `ModuleChecks` gained `initialConditions`, `derivatives` and
`analytic` (compared at every sample), and the separate Tier 2 call was re-run with the revised prompt
(`npm run regen:spring-checks`; it never sees solve/render/simulate). The new checks were pinned **unedited**;
the model derived the three damped closed forms itself and all of them match the generated `simulate`.
The Task 17 set is kept as `spring_mass.checks.v1.json` so `npm run escape-rate` can compare the two
(`src/specs/ESCAPES.md`). The incline's dynamics checks (initial conditions, v = ds/dt, s = ½at², v = at) were
hand-declared, like its other Tier 2 checks, and must not be counted as generated.

## Task 28: Play mode, two hand edits (2026-11-17)
Found while building Play mode (`render(p, derived, view, state)` sampled from `simulate`), not by a validator check: until now
nothing rendered the scene at a *state*.

| # | where | defect | fix | category | caught by validator? |
|---|-------|--------|-----|----------|----------------------|
| 1 | inclined_plane `renderSrc` | ignores `state` entirely, so Play mode showed a still picture while the numbers changed (the block never slid) | block offset along the slope = `38 - 18 * min(1, state.s / 2)` (2 m of travel = 18 units, ending where Explain used to draw it), `38` with no state. Start at 38, not 20: sliding down from 20 would push the weight arrow outside the viewBox for a heavy block on a steep slope. The Explain picture is the starting position, so the block sits 18 units higher up the slope than before | dynamics | **No**, before this task. A new Tier 1 check, `dynamics.render-state`, renders at states from the trajectory (same ids, inside the viewBox, picture changes when the signals do) and fails the old fixture at every grid point that moves. Three corruptions (ignores state, slides off the picture, id depends on state) now have regression tests |
| 2 | spring_mass `simulateSrc` | capped to 5 periods without saying so | returns an optional `note` ("Showing the first 5 periods; the motion repeats.", or the damping regime) that Play mode shows under the animation. `Trajectory.note` is a new optional field | dynamics | No: a missing note is not a defect the validator can see; this is presentation |

The 17 generated dynamic modules from the 2026-11-17 sweep all read `state` (the module prompt already required it), so the new check
would not have failed any of them on that account; it has not been re-run against the benchmark.

## Task 29b: Tier 2 declarations added to the incline (hand-declared, like its other checks, not generated)
`proportionalities`: weight and normal force are proportional to mass. They exist so the new check `checks.proportionalities` has a
fixture to run on and a corruption that must fail it ("weight grows as m²"); they are not a measurement of anything.

## UI pass (2026-11-18): the incline's diagram labels now say what its formulas say (presentation, not a physics fix)
Found by an expert critique of the interface (reading the first screen): the diagram showed "mg = 49.1 N" while the
formula beside it showed "W = mg = 49.05 N", and "mg sinθ = 24.5 N" against "24.52 N". Same number, two roundings and two symbols, in the product
whose claim is that the picture and the equations never disagree.

| # | where | defect | fix | category | caught by validator? |
|---|-------|--------|-----|----------|----------------------|
| 1 | inclined_plane `renderSrc` | arrow labels rounded to 1 decimal and named the weight `mg`; formulas round to 2 decimals and call it `W` | the five arrow labels use 2 decimals, and the weight arrow reads `W = 49.05 N` like its formula | inconsistency (presentation) | **No.** `consistency.labels-match-derived` accepts either rounding: both equal the derived number within tolerance. The check cannot see a symbol or a rounding that differs from the formula's text |

Not changed: modules generated since the "formula/label number helper" rule in `src/prompts.ts` already format both from one helper; older
generated modules in the cache may still round differently.

## Task 29b: Tier 2 `directions` declared on the incline (hand-declared, like its other checks, not generated)
`checks.directions` is new: "the weight points down", "the normal force is perpendicular to friction", "friction is opposite to the sliding
motion", "the block slides down". They exist so the check has a fixture to run on and corruptions it must fail ("the block slides UP the slope
in Play", "the weight arrow points up"). They were declared AFTER the three direction corruptions (`friction arrow points down the slope`,
`gravity parallel component points up the slope`, `normal arrow not perpendicular`) were known, so the check-escape rate is measured on the
fixture WITHOUT them (`withoutDirections` in `src/mutations.ts`) and stays 13.0%. With them Tier 2 catches the first and the third.
