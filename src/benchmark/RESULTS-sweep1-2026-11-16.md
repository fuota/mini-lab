# Coverage sweep results

Generated 2026-11-16 from 60 runs (1 sample per problem, up to 4 attempts each), model deepseek-chat, prompt version fd528a2e. Module cache off. Written by `scripts/sweep.ts`; do not edit by hand.

"Passed" means the module met every Tier 1 and Tier 2 check within the attempt budget; a Tier 2 check dropped as disputed still counts as passed and is reported in its own column. "Stated answers found" counts the problem's own answers that appear among `derived` at the module's default params, over passing runs only: a value-level check the validator does not make by itself. A pass is not a claim that the diagram is right, only that the checks it was given did not catch a defect.

## By unit

| | passed | first attempt | mean attempts (passed) | stated answers found (passed) | runs with disputes | failed attempts by category |
|---|---|---|---|---|---|---|
| 1. Kinematics (A) | 1/3 (33%) | 0% | 2.0 | 2/2 | 0 | malformed 6, inconsistency 1, dynamics 1, geometry 1 |
| 2. Newton's laws (A) | 2/3 (67%) | 0% | 3.0 | 4/4 | 1 | malformed 5, geometry 2, physics 1 |
| 3. Work and energy (A) | 3/3 (100%) | 0% | 2.7 | 8/8 | 1 | inconsistency 3, malformed 1, dynamics 1 |
| 4. Momentum, collisions (B) | 1/3 (33%) | 0% | 2.0 | 2/2 | 0 | malformed 4, dynamics 3, physics 2 |
| 5. Rotation (B) | 1/3 (33%) | 0% | 3.0 | 3/3 | 1 | malformed 6, geometry 3, physics 1 |
| 6. Gravitation (B) | 2/3 (67%) | 0% | 3.5 | 4/4 | 2 | physics 5, malformed 4 |
| 7. Oscillations (A) | 1/3 (33%) | 0% | 3.0 | 4/4 | 0 | malformed 5, physics 3, dynamics 2 |
| 8. Waves and sound (C) | 1/3 (33%) | 0% | 3.0 | 4/4 | 1 | malformed 6, dynamics 3, geometry 1 |
| 9. Fluids (B) | 3/3 (100%) | 0% | 3.3 | 9/9 | 0 | malformed 4, geometry 2, inconsistency 1 |
| 10. Thermodynamics (B) | 0/3 (0%) | 0% | – | – | 0 | physics 8, malformed 4 |
| 11. Electrostatics (B) | 2/3 (67%) | 0% | 2.5 | 3/3 | 0 | geometry 3, physics 2, malformed 1, inconsistency 1 |
| 12. Capacitors, dielectrics (C) | 2/3 (67%) | 0% | 2.0 | 6/6 | 0 | malformed 5, inconsistency 1 |
| 13. DC circuits (A) | 2/3 (67%) | 0% | 2.5 | 7/7 | 0 | malformed 3, geometry 3, inconsistency 1 |
| 14. Magnetism (B) | 0/3 (0%) | 0% | – | – | 0 | primitive 4, malformed 3, inconsistency 3, physics 2 |
| 15. Induction (C) | 0/3 (0%) | 0% | – | – | 0 | physics 6, malformed 4, inconsistency 1, dynamics 1 |
| 16. AC circuits (C) | 2/3 (67%) | 33% | 2.5 | 7/8 | 0 | physics 5, malformed 2 |
| 17. EM waves (C) | 3/3 (100%) | 0% | 2.7 | 7/7 | 1 | inconsistency 3, malformed 2 |
| 18. Geometric optics (A) | 1/3 (33%) | 0% | 4.0 | 3/3 | 1 | malformed 7, physics 3, inconsistency 1 |
| 19. Wave optics (C) | 3/3 (100%) | 67% | 1.7 | 6/6 | 0 | malformed 1, inconsistency 1 |
| 20. Modern physics (C) | 3/3 (100%) | 0% | 2.7 | 7/8 | 1 | malformed 2, physics 2, inconsistency 1 |

## By priority tier

| | passed | first attempt | mean attempts (passed) | stated answers found (passed) | runs with disputes | failed attempts by category |
|---|---|---|---|---|---|---|
| Tier A | 10/18 (56%) | 0% | 2.8 | 28/28 | 3 | malformed 27, physics 7, inconsistency 6, geometry 6, dynamics 4 |
| Tier B | 9/21 (43%) | 0% | 3.0 | 21/21 | 3 | malformed 26, physics 20, geometry 8, inconsistency 5, primitive 4, dynamics 3 |
| Tier C | 14/21 (67%) | 14% | 2.4 | 37/39 | 3 | malformed 22, physics 13, inconsistency 7, dynamics 4, geometry 1 |

## By problem role

| | passed | first attempt | mean attempts (passed) | stated answers found (passed) | runs with disputes | failed attempts by category |
|---|---|---|---|---|---|---|
| routine | 14/20 (70%) | 5% | 2.9 | 37/39 | 4 | malformed 27, physics 8, inconsistency 7, dynamics 4, geometry 3, primitive 2 |
| twist | 12/20 (60%) | 10% | 2.2 | 31/31 | 3 | malformed 23, physics 8, dynamics 6, inconsistency 6, geometry 3 |
| new-shape | 7/20 (35%) | 0% | 3.0 | 18/18 | 2 | malformed 25, physics 24, geometry 9, inconsistency 5, primitive 2, dynamics 1 |

## Overall

| | passed | first attempt | mean attempts (passed) | stated answers found (passed) | runs with disputes | failed attempts by category |
|---|---|---|---|---|---|---|
| all | 33/60 (55%) | 5% | 2.7 | 86/88 | 9 | malformed 75, physics 40, inconsistency 18, geometry 15, dynamics 11, primitive 4 |

## Failed runs

- `u01-twist-projectile` (sample 1): validation failed: malformed.smoke
- `u01-new-cliff-graphs` (sample 1): validation failed: geometry.bounds, geometry.linear-scaling, consistency.formula-values, checks.test-cases
- `u02-routine-incline` (sample 1): validation failed: geometry.linear-scaling
- `u04-routine-elastic` (sample 1): validation failed: malformed.smoke
- `u04-new-ballistic-pendulum` (sample 1): validation failed: dynamics.continuity, checks.test-cases, checks.limiting-cases
- `u05-twist-rolling` (sample 1): validation failed: geometry.bounds, consistency.label-values, checks.limiting-cases
- `u05-new-ladder` (sample 1): validation failed: malformed.smoke
- `u06-new-ellipse` (sample 1): validation failed: checks.test-cases
- `u07-twist-damped` (sample 1): validation failed: geometry.linear-scaling, dynamics.continuity, checks.test-cases, checks.initial-conditions, checks.derivatives, checks.analytic
- `u07-new-pendulum` (sample 1): validation failed: checks.test-cases
- `u08-twist-standing` (sample 1): validation failed: geometry.stable-ids, checks.analytic
- `u08-new-doppler` (sample 1): validation failed: malformed.smoke
- `u10-routine-calorimetry` (sample 1): validation failed: checks.test-cases, checks.invariants
- `u10-twist-isothermal` (sample 1): validation failed: checks.limiting-cases, checks.invariants
- `u10-new-pv-cycle` (sample 1): validation failed: checks.test-cases, checks.limiting-cases
- `u11-new-field-point` (sample 1): validation failed: geometry.linear-scaling
- `u12-new-network` (sample 1): checks stage malformed: not valid JSON: Expected ',' or '}' after property value in JSON at position 931 (line 28 column 36)
- `u13-new-rc-charging` (sample 1): validation failed: geometry.linear-scaling, consistency.drawn-vs-formulas, checks.derivatives
- `u14-routine-circular-motion` (sample 1): validation failed: consistency.drawn-vs-formulas, consistency.label-values, consistency.formula-values, checks.test-cases, checks.limiting-cases, checks.initial-conditions, checks.analytic
- `u14-twist-wire` (sample 1): validation failed: consistency.quantities-declared, consistency.drawn-vs-formulas
- `u14-new-velocity-selector` (sample 1): validation failed: geometry.linear-scaling, checks.limiting-cases
- `u15-routine-faraday` (sample 1): validation failed: malformed.smoke
- `u15-twist-motional-emf` (sample 1): validation failed: geometry.linear-scaling, consistency.drawn-vs-formulas, checks.limiting-cases
- `u15-new-rl` (sample 1): validation failed: geometry.linear-scaling, checks.limiting-cases
- `u16-new-phasors` (sample 1): validation failed: checks.test-cases, checks.limiting-cases, checks.initial-conditions, checks.analytic
- `u18-routine-lens` (sample 1): validation failed: geometry.bounds, checks.test-cases
- `u18-twist-refraction` (sample 1): validation failed: checks.test-cases, checks.limiting-cases

## Primitives

New primitives accepted into the library during the sweep: pulley, resistor, inductor, capacitor, ac_source. Runs that reused a library primitive: 3 of 60 (6 uses).
