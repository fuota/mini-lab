# Coverage sweep results

Generated 2026-11-18 from 60 runs (1 sample per problem, up to 4 attempts each), model deepseek-chat, prompt version cc80d7e0. Module cache off. Written by `scripts/sweep.ts`; do not edit by hand.

"Passed" means the module met every Tier 1 and Tier 2 check within the attempt budget; a Tier 2 check dropped as disputed still counts as passed and is reported in its own column. "Stated answers found" counts the problem's own answers that appear among `derived` at the module's default params, over passing runs only: a value-level check the validator does not make by itself. A pass is not a claim that the diagram is right, only that the checks it was given did not catch a defect.

## By unit

| | passed | first attempt | mean attempts (passed) | stated answers found (passed) | runs with disputes | failed attempts by category |
|---|---|---|---|---|---|---|
| 1. Kinematics (A) | 1/3 (33%) | 0% | 2.0 | 3/3 | 1 | inconsistency 4, dynamics 3, malformed 1, physics 1 |
| 2. Newton's laws (A) | 2/3 (67%) | 0% | 2.5 | 5/5 | 1 | inconsistency 4, malformed 1, geometry 1, physics 1 |
| 3. Work and energy (A) | 2/3 (67%) | 0% | 2.0 | 5/5 | 0 | inconsistency 2, dynamics 2, malformed 2 |
| 4. Momentum, collisions (B) | 3/3 (100%) | 0% | 3.7 | 6/6 | 1 | dynamics 3, inconsistency 2, malformed 1, geometry 1, physics 1 |
| 5. Rotation (B) | 2/3 (67%) | 0% | 2.5 | 6/6 | 0 | malformed 5, inconsistency 1, physics 1 |
| 6. Gravitation (B) | 2/3 (67%) | 0% | 3.0 | 7/7 | 2 | physics 6, malformed 2 |
| 7. Oscillations (A) | 3/3 (100%) | 0% | 2.7 | 10/10 | 2 | malformed 2, inconsistency 1, physics 1, dynamics 1 |
| 8. Waves and sound (C) | 3/3 (100%) | 0% | 2.3 | 9/9 | 1 | dynamics 1, inconsistency 1, geometry 1, malformed 1 |
| 9. Fluids (B) | 2/3 (67%) | 0% | 2.5 | 5/5 | 1 | physics 5, malformed 2 |
| 10. Thermodynamics (B) | 3/3 (100%) | 0% | 2.3 | 5/7 | 1 | physics 2, malformed 2 |
| 11. Electrostatics (B) | 3/3 (100%) | 0% | 3.0 | 5/5 | 3 | physics 3, malformed 3 |
| 12. Capacitors, dielectrics (C) | 3/3 (100%) | 100% | 1.0 | 7/9 | 0 | – |
| 13. DC circuits (A) | 3/3 (100%) | 0% | 2.0 | 11/11 | 2 | malformed 2, physics 1 |
| 14. Magnetism (B) | 3/3 (100%) | 0% | 2.7 | 6/6 | 1 | malformed 2, inconsistency 2, geometry 1 |
| 15. Induction (C) | 1/3 (33%) | 0% | 2.0 | 3/3 | 1 | inconsistency 3, primitive 3, malformed 2, dynamics 1 |
| 16. AC circuits (C) | 3/3 (100%) | 67% | 2.0 | 11/11 | 0 | malformed 2, dynamics 1 |
| 17. EM waves (C) | 3/3 (100%) | 0% | 2.7 | 7/7 | 0 | inconsistency 4, geometry 1 |
| 18. Geometric optics (A) | 3/3 (100%) | 0% | 2.7 | 7/7 | 3 | physics 4, malformed 1 |
| 19. Wave optics (C) | 3/3 (100%) | 0% | 2.7 | 6/6 | 2 | physics 4, malformed 1 |
| 20. Modern physics (C) | 2/3 (67%) | 0% | 2.0 | 4/5 | 2 | malformed 3, physics 2, primitive 1 |

## By priority tier

| | passed | first attempt | mean attempts (passed) | stated answers found (passed) | runs with disputes | failed attempts by category |
|---|---|---|---|---|---|---|
| Tier A | 14/18 (78%) | 0% | 2.4 | 41/41 | 9 | inconsistency 11, malformed 9, physics 8, dynamics 6, geometry 1 |
| Tier B | 18/21 (86%) | 0% | 2.8 | 40/42 | 9 | physics 18, malformed 17, inconsistency 5, dynamics 3, geometry 2 |
| Tier C | 18/21 (86%) | 24% | 2.1 | 47/50 | 6 | malformed 9, inconsistency 8, physics 6, primitive 4, dynamics 3, geometry 2 |

## By problem role

| | passed | first attempt | mean attempts (passed) | stated answers found (passed) | runs with disputes | failed attempts by category |
|---|---|---|---|---|---|---|
| routine | 17/20 (85%) | 10% | 2.5 | 45/46 | 6 | inconsistency 11, physics 10, malformed 9, geometry 4, dynamics 3 |
| twist | 14/20 (70%) | 5% | 2.4 | 34/34 | 6 | malformed 14, physics 11, inconsistency 9, dynamics 6, primitive 3, geometry 1 |
| new-shape | 19/20 (95%) | 10% | 2.4 | 49/53 | 12 | malformed 12, physics 11, inconsistency 4, dynamics 3, primitive 1 |

## Overall

| | passed | first attempt | mean attempts (passed) | stated answers found (passed) | runs with disputes | failed attempts by category |
|---|---|---|---|---|---|---|
| all | 50/60 (83%) | 8% | 2.4 | 128/133 | 24 | malformed 35, physics 32, inconsistency 24, dynamics 12, geometry 5, primitive 4 |

## Failed runs

- `u01-routine-car` (sample 1): validation failed: consistency.label-values
- `u01-twist-projectile` (sample 1): validation failed: dynamics.continuity, checks.derivatives
- `u02-twist-two-blocks` (sample 1): validation failed: consistency.label-values, consistency.condition-removal, checks.proportionalities
- `u03-twist-friction-stop` (sample 1): validation failed: dynamics.timebase, dynamics.continuity, dynamics.dt-refinement, checks.derivatives, checks.analytic, checks.invariants
- `u05-twist-rolling` (sample 1): validation failed: checks.test-cases, checks.limiting-cases, checks.derivatives
- `u06-routine-circular-orbit` (sample 1): validation failed: consistency.label-values, checks.proportionalities, checks.invariants
- `u09-twist-floating-block` (sample 1): validation failed: malformed.smoke
- `u15-routine-faraday` (sample 1): validation failed: checks.derivatives
- `u15-twist-motional-emf` (sample 1): new shape b_field_dots failed
- `u20-new-bohr` (sample 1): validation failed: physics.finite, geometry.bounds, geometry.stable-ids, geometry.linear-scaling, consistency.quantities-declared, consistency.drawn-vs-formulas, consistency.label-values

## Primitives

New primitives accepted into the library during the sweep: none. Runs that reused a library primitive: 14 of 60 (30 uses).
