# Coverage sweep results

Generated 2026-11-18 from 60 runs (1 sample per problem, up to 4 attempts each), model deepseek-chat, prompt version e23741df, 80f6e4bf. Module cache off. Written by `scripts/sweep.ts`; do not edit by hand.

"Passed" means the module met every Tier 1 and Tier 2 check within the attempt budget; a Tier 2 check dropped as disputed still counts as passed and is reported in its own column. "Stated answers found" counts the problem's own answers that appear among `derived` at the module's default params, over passing runs only: a value-level check the validator does not make by itself. A pass is not a claim that the diagram is right, only that the checks it was given did not catch a defect.

## By unit

| | passed | first attempt | mean attempts (passed) | stated answers found (passed) | runs with disputes | failed attempts by category |
|---|---|---|---|---|---|---|
| 1. Kinematics (A) | 1/3 (33%) | 0% | 4.0 | 3/3 | 0 | geometry 7, malformed 4 |
| 2. Newton's laws (A) | 3/3 (100%) | 0% | 2.0 | 7/7 | 0 | inconsistency 2, malformed 1 |
| 3. Work and energy (A) | 2/3 (67%) | 0% | 3.0 | 5/5 | 2 | geometry 5, malformed 2, dynamics 1 |
| 4. Momentum, collisions (B) | 3/3 (100%) | 0% | 2.3 | 6/6 | 1 | dynamics 3, inconsistency 1 |
| 5. Rotation (B) | 3/3 (100%) | 67% | 1.3 | 8/9 | 1 | geometry 1 |
| 6. Gravitation (B) | 3/3 (100%) | 33% | 2.3 | 9/9 | 1 | malformed 2, dynamics 1, inconsistency 1 |
| 7. Oscillations (A) | 2/3 (67%) | 0% | 2.0 | 7/7 | 1 | malformed 3, dynamics 3 |
| 8. Waves and sound (C) | 3/3 (100%) | 33% | 2.3 | 9/9 | 1 | geometry 3, inconsistency 1 |
| 9. Fluids (B) | 3/3 (100%) | 0% | 2.3 | 9/9 | 1 | geometry 2, inconsistency 1, physics 1 |
| 10. Thermodynamics (B) | 3/3 (100%) | 33% | 2.7 | 5/7 | 1 | physics 3, inconsistency 1, geometry 1 |
| 11. Electrostatics (B) | 3/3 (100%) | 33% | 2.0 | 5/5 | 0 | geometry 2, inconsistency 1 |
| 12. Capacitors, dielectrics (C) | 2/3 (67%) | 33% | 2.0 | 4/6 | 0 | malformed 5, inconsistency 1 |
| 13. DC circuits (A) | 3/3 (100%) | 67% | 1.3 | 11/11 | 0 | geometry 1 |
| 14. Magnetism (B) | 3/3 (100%) | 0% | 2.3 | 6/6 | 1 | malformed 2, inconsistency 2 |
| 15. Induction (C) | 2/3 (67%) | 0% | 2.5 | 5/5 | 1 | geometry 4, dynamics 2, inconsistency 1 |
| 16. AC circuits (C) | 2/3 (67%) | 33% | 2.0 | 6/6 | 0 | physics 3, inconsistency 2, malformed 1 |
| 17. EM waves (C) | 3/3 (100%) | 33% | 2.3 | 7/7 | 0 | malformed 2, inconsistency 2 |
| 18. Geometric optics (A) | 3/3 (100%) | 0% | 2.7 | 5/7 | 0 | malformed 4, geometry 1 |
| 19. Wave optics (C) | 3/3 (100%) | 0% | 2.0 | 6/6 | 0 | inconsistency 2, geometry 1 |
| 20. Modern physics (C) | 3/3 (100%) | 0% | 2.0 | 7/8 | 1 | inconsistency 1, malformed 1, physics 1 |

## By priority tier

| | passed | first attempt | mean attempts (passed) | stated answers found (passed) | runs with disputes | failed attempts by category |
|---|---|---|---|---|---|---|
| Tier A | 14/18 (78%) | 11% | 2.3 | 38/40 | 3 | malformed 14, geometry 14, dynamics 4, inconsistency 2 |
| Tier B | 21/21 (100%) | 24% | 2.2 | 48/51 | 6 | inconsistency 7, geometry 6, dynamics 4, malformed 4, physics 4 |
| Tier C | 18/21 (86%) | 19% | 2.2 | 44/47 | 3 | inconsistency 10, malformed 9, geometry 8, physics 4, dynamics 2 |

## By problem role

| | passed | first attempt | mean attempts (passed) | stated answers found (passed) | runs with disputes | failed attempts by category |
|---|---|---|---|---|---|---|
| routine | 18/20 (90%) | 20% | 2.2 | 44/45 | 6 | malformed 11, geometry 6, inconsistency 6, dynamics 4, physics 3 |
| twist | 17/20 (85%) | 15% | 2.1 | 40/43 | 2 | malformed 13, inconsistency 9, geometry 5, dynamics 3 |
| new-shape | 18/20 (90%) | 20% | 2.3 | 46/50 | 4 | geometry 17, physics 5, inconsistency 4, dynamics 3, malformed 3 |

## Overall

| | passed | first attempt | mean attempts (passed) | stated answers found (passed) | runs with disputes | failed attempts by category |
|---|---|---|---|---|---|---|
| all | 53/60 (88%) | 18% | 2.2 | 130/138 | 12 | geometry 28, malformed 27, inconsistency 19, dynamics 10, physics 8 |

## Failed runs

- `u01-routine-car` (sample 1): validation failed: geometry.linear-scaling, checks.derivatives
- `u01-twist-projectile` (sample 1): validation failed: geometry.bounds, consistency.formula-values
- `u03-new-loop` (sample 1): validation failed: geometry.linear-scaling
- `u07-twist-damped` (sample 1): validation failed: geometry.linear-scaling, dynamics.continuity, checks.initial-conditions, checks.derivatives, checks.invariants
- `u12-twist-dielectric` (sample 1): module stage contract: defines primitive "battery_source" that the plan does not list as new
- `u15-new-rl` (sample 1): validation failed: geometry.linear-scaling
- `u16-routine-series-rlc` (sample 1): validation failed: checks.test-cases

## Primitives

New primitives accepted into the library during the sweep: dc_source. Runs that reused a library primitive: 10 of 60 (19 uses).
