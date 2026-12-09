import type { PrimitiveLibrary } from "./primitives";
import { signature } from "./primitives/signature";
import type { ConfigSummary, EarlierVersion } from "./mutate";


const JSON_ONLY = "Output ONLY one JSON object: no prose, no code fences.";

/** What `render` may emit. Kept in sync with CoreCommandSchema / UseCommandSchema in types.ts. */
const CORE_VOCAB = `Core drawing commands (the only things the app draws; anything else is rejected):
  { kind:"polygon",  points:[{x,y},...>=3], fill?, id }
  { kind:"polyline", points:[{x,y},...>=2], closed?, dashed?, id }
  { kind:"rect",     center:{x,y}, w, h, rotation /*degrees, counter-clockwise*/, id }
  { kind:"circle",   center:{x,y}, r, id }
  { kind:"arrow",    from:{x,y}, to:{x,y}, color?, label?, id }
  { kind:"line",     from:{x,y}, to:{x,y}, dashed? }            // no id
  { kind:"angleArc", at:{x,y}, startDeg, endDeg, label? }        // no id
  { kind:"text",     at:{x,y}, content }                         // no id
plus one macro that calls a primitive (library or one you define):
  { kind:"use", primitive:"<name>", args:{...}, id }
The app expands a "use" into core commands. Primitives are geometry only (no physics) and may not use other primitives.
Coordinates are world units in a viewBox x in [0,100], y in [0,100], y pointing UP (the app flips it).`;

/** What the validator checks on generated code. Stated so the model satisfies it first time. */
const VALIDATOR_CONTRACT = `WHAT THE VALIDATOR ENFORCES (your code must satisfy all of this)
solve:
  - Returns a flat object. Values are finite numbers (or booleans / strings where the plan says so) for EVERY parameter value in the declared range: the validator evaluates every param at its min, midpoint, max and default, in all combinations. Guard divisions; choose ranges (in the plan) that avoid singularities.
  - Every key the plan lists under "derived" is returned, under exactly that name. All physics lives here; render and formulas never recompute it.
  - UNITS: params arrive in the units the plan gives them (degrees for an angle with unit "°"). Convert inside solve (p.theta * Math.PI / 180) and show every angle in the param's unit, so the picture, the labels and the formulas say 30°, never 0.52 rad.
render(p, derived, view, state?):
  - Must return valid commands for ALL THREE views: "scene", "fbd", "components". render MUST branch on its view argument. If every step of the plan uses "scene", the other two views may draw the same picture; if any step uses "fbd" or "components" that view MUST follow the free-body convention below (an "fbd" that is just the scene again is rejected).
  - FREE-BODY CONVENTION (a problem with two or more forces, vector quantities with unit N). scene: the physical picture (objects, the surface, the ground) with the force arrows starting at the body. fbd: NO scenery (no surface, ground or wall): only the body as a small shape or dot at (50,50), EVERY force arrow starting at exactly that point, and two dashed axis lines through it with their names; the same arrow scale and the same labels as the scene. components: the fbd, with the two axes rotated to lie along and across the surface (or the line of motion), and the component arrows drawn from the same point. Unless the plan says freeBody "extended", all force arrows of the fbd and components views start at one point (within 1.5 units).
  - LABEL EACH THING ONCE. An angle is labelled on its arc with its value (label "θ = 30°"); do not add a second text that says the same. A quantity has its label on its arrow. Two labels for one thing are rejected.
  - SCENERY IS PLAIN: a surface is one solid shape or one line. Do not add tick marks, hatching, divisions or a ruler along it unless the problem asks for a measured distance, and then label the ruler. Unlabelled marks mean nothing to a student.
  - THE PICTURE HAS NO READOUT. The only text on a picture is: a label on an arrow, an angle's label on its arc, an axis name, the short name of a part, the value beside the part it belongs to (a resistor's ohms), a ruler's length. NEVER print a list of "name = value" lines (mass, coefficient, angle, acceleration) in a corner: those numbers belong in the formulas. Four such lines in one column are rejected.
  - DIRECTIONS (checked against rules written without seeing your code): gravity is -y; friction acts against the motion (or its tendency); a velocity arrow points the way the body moves; and when state moves a body along a surface, move it the way the physics says: a block that slides DOWN a slope moves down it (lower y). Work out the unit vector along the surface once and choose its sign on purpose; draw the arrows from the same vector.
  - Do not set arrow colours: the app colours arrows by what they are (weight, normal force, friction, components).
  - Every coordinate stays inside [0,100] for every param value (and, when dynamic, for every state in the trajectory).
  - Element ids are unique, never depend on params or state, and the SAME set of ids is returned at every param value (a quantity that is zero is still drawn: from == to, label shows 0).
  - For each plan quantity of kind "vector" draw an arrow whose id equals the quantity id, in at least one view. Its label's LAST number equals derived[derivedKey] (1 decimal is fine, e.g. "N = 42.5 N"; a bare "N" fails). Its length equals magnitude x ONE scale shared by every vector with the SAME unit and identical in every view: all forces (N) share one scale, all velocities (m/s) share another, so different kinds can sit in one picture. Recipe, per unit group, recomputed at every param value: const mx = Math.max(m1, m2, ...); const scale = mx > 0 ? 24 / mx : 0; so the group's longest arrow (a displacement or a drag force as much as a weight) is 24 units (never below 12) whatever the magnitude (1e-17 N is a real force: do NOT add an epsilon such as 1e-9 to mx). A vector whose magnitude is 0 has length exactly 0. NEVER clamp an arrow's tip (or tail-to-tip length) into the viewBox with Math.min/Math.max: a clamped arrow is shorter than 24 x magnitude / max and fails the scale check. If the body can sit near an edge, move the arrow's TAIL instead (clamp the tail so that tail +/- 24 stays inside [2, 98]) or start the arrows from a fixed spot beside the scene; the length is never touched. Worked example for ANY unit, velocities too, when the picture draws two velocity arrows, v0 and v_now: const mxV = Math.max(derived.v0, derived.v_now); const kV = mxV > 0 ? 24 / mxV : 0; the arrows are derived.v0 * kV and derived.v_now * kV. mxV is the maximum over the arrows you DRAW, and only those: never add a value that has no arrow (an impact speed shown only as text, a final or asymptotic value, a peak over time, a second derived key) and never use a different reference such as imax when the arrow shows the current at time t; that leaves the longest drawn arrow shorter than 24 and fails. A unit with a SINGLE arrow is always exactly 24 long whenever its magnitude is nonzero (a displacement arrow too: no min(24, ...) cap, no scaling by the amplitude). (arrow length is a function of the DERIVED magnitude and the group maximum only: never a fixed factor such as 0.5 * v, which makes it shrink or grow with the params, and never "state"; a velocity arrow drawn at t>0 still has the length of its derived magnitude and is not the instantaneous speed).
  - Quantities that are not directed things with a length (voltages, currents, resistances, energies, temperatures, accelerations shown next to forces, distances) are kind "scalar": do NOT draw them as vector arrows. Show each as text whose content contains its derived number, placed next to the part it labels (e.g. { kind:"text", at, content:"V1 = 4.00 V" } beside the resistor).
  - When a parameter whose range includes 0 is set to 0 and some vector's derived value becomes 0, that arrow's length AND label AND its formula line must all show 0.
  - A use of a primitive goes through { kind:"use", ... }, never inline copies of its geometry.
  - Draw an "arrow" command ONLY for a plan quantity of kind "vector", with that quantity's id. Never draw any other arrow (a velocity or acceleration marker the plan does not declare): use a "line" or "text" for it, or leave it out. You cannot add quantities in this stage.
  - A quantity's label shows its DERIVED number (the one in the plan), never the instantaneous value from "state": a label like "v = 0.0" while derived.v_max is 2.5 fails.
  - Size: one picture is at most 2000 commands and 10000 points IN TOTAL (primitive expansions included). A plotted curve or an interference pattern is a polyline of a FIXED few hundred samples; never a count that grows with a param (wavelength / slit separation, a number of fringes, field lines per charge). A picture with tens of thousands of points is rejected before any other check.
  - Layout: y points UP, so gravity is -y. Arrows start at the body and can be 24 units long, so keep the body's centre inside x,y in [30,70] at EVERY param value, not only the default. The validator renders every combination of each param's min, midpoint, max and default, so the extremes decide.
  - LAYOUT RECIPE for scenery whose size or position depends on a param (a surface whose tilt changes, a rope whose length changes): (1) fix the anchor of the scenery once, high enough that the lowest point of the scenery AND the body's weight arrow (24 units below the body) stay above y=0 at the smallest tilt or length (for example the lowest point of the scenery at y >= 30); (2) size the scenery from the param's LARGEST value (the plan's max), e.g. a surface of length L = 45 / Math.max(Math.sin(maxTilt), 0.5) never leaves the box at any tilt; (3) a body that MOVES in Play is placed by mapping its whole travel linearly onto the part of the scenery that lies inside x,y in [30,70]; NEVER clamp a moving body's centre with Math.min/Math.max: at a shallow tilt the clamp holds it at the same edge for every state and the validator reports that the picture does not change. A body that does not move may be clamped into [30,70]. (4) The direction of travel is physics, not layout: if the signal is the distance DOWN a surface, the body moves toward LOWER y; check the sign of the unit vector along the surface. When the validator reports "N below the bottom edge", raise the scenery by MORE than N; "right of the right edge", move it left by more than N.
formulas(p, derived):
  - READABLE KATEX: every latex string is an equation, not prose. Words go inside \\text{...} ("\\text{static: } \\tan\\theta \\le \\mu"); Greek letters are \\theta, \\mu, \\omega (never the words theta, mu, omega); functions are \\sin, \\cos; a multi-letter subscript is braced and set as text, F_{\\text{net}} (never F_net or W_perpendicular); units are \\text{N}, \\text{m/s}^2. A line has at most a few words of text and never a sentence or a paragraph: the explanation belongs in the step's goal. A line that writes words as plain math is rejected.
  - Returns [{ stepId, latex, forces }]. stepId is one of the plan's step ids. "forces" lists ONLY ids of quantities of kind "vector" (the arrows), and only those whose derived number is computed and shown in THIS line (the quantity this step introduces), never quantities from earlier steps that merely appear as inputs and never scalars. Each vector quantity appears in the "forces" of exactly the step that computes it, and every id listed must be an arrow you draw.
  - Build every number you print with ONE helper, const f = (x) => Number(x).toFixed(2), applied to the derived value itself (never to a rounded, recomputed or neighbouring value). Arrow label: "I = " + f(derived.current) + " A" (never a bare "I"). Formula line: the latex string concatenates f(derived.current) the same way. Before listing an id in "forces", check that the line prints f(derived[that quantity's derivedKey]) and not another quantity's number (a weight line must print the weight, a normal-force line the normal force).
  - For each id in "forces" the latex must contain that quantity's derived number rounded to 2 decimals. Each equation must be TRUE as written (the right-hand side is the expression shown). A line that shows no new quantity has "forces": [].
simulate(p, derived, opts) (only when the plan says dynamic):
  - Returns { moves, reason?, duration, dt, signals, events? }, where events (optional) is an array of { "t": number, "name": string } and nothing else. signals maps each plan signal name to an array of the SAME length; sample i is at t = i*dt; length = round(duration/dt)+1. YOU do the integration (closed form where one exists, else RK4); the app never integrates. If opts && opts.dt is given, use it as the step (the validator halves it to test convergence); a closed-form solution may ignore it.
  - Starts at the problem's initial conditions; continuous (a jump is allowed only at a time listed in "events"); deterministic (no randomness, no Date).
  - If nothing moves (equilibrium) return moves:false with a one-sentence "reason", duration 0, dt 1 and one sample per signal. Unbounded motion is capped (e.g. 5 periods) and says so in the plan.
  - If you cap unbounded motion (an oscillation shown for 5 periods), say so in the optional string "note", e.g. "Showing the first 5 periods; the motion repeats." Use "note" too for a regime the student should know about ("Overdamped: the block creeps back without oscillating."). Keep samples <= 20000. The step must RESOLVE the fastest rate the params can produce, even for a closed form: take dt <= 0.05 / (the largest decay or oscillation rate over the param ranges, e.g. the fast root |r2| of an overdamped system or omega), and set the duration from the slowest rate (capped so that duration / dt <= 20000). A fixed dt = 0.01 is wrong when a param range reaches a rate above about 5 per second; the signals then jump between the first samples.`;

const PRIMITIVE_RULES = `PRIMITIVE RULES (a primitive you define must pass these checks before it enters the library)
PrimitiveDef = {
  "name": snake_case, "description": string,
  "args": [{ "name", "type": "number"|"vec"|"string"|"boolean", "description", "default"? }],
  "anchorsSrc": "(args) => ({ <name>: {x,y}, ... })",     // attach points, at least one
  "expandSrc":  "(args) => CoreCommand[]"                    // pure geometry, never a use command
}
  - A vec arg arrives as {x,y}. Give every number arg a sensible default.
  - Every anchor must be a point the expansion actually draws (e.g. the two ends of a spring).
  - Deterministic and bounded (<= 100 commands, <= 2000 points). No Math.random, no Date.
  - Command ids inside the expansion are unique and do NOT depend on the args. The structure (which commands, how many points) does not change when the vec args move apart: stretching a spring changes its length, not its coil count.
  - Degenerate input must not blow up: all vec args equal (zero length), or any number arg = 0, must return valid finite commands (e.g. a straight segment), never NaN or an exception.
  - Every command that takes an id must have one. Anchors and expansion start/end exactly at the points the caller passed.`;

export function libraryCatalog(lib: PrimitiveLibrary): string {
  const defs = Object.values(lib);
  if (!defs.length) return "LIBRARY: (empty)";
  return `LIBRARY: validated primitives you can reuse with isNew:false and { kind:"use", primitive, args, id } (do NOT redefine them):\n` +
    defs.map((d) => `  - ${signature(d)}: ${d.description}\n      anchors: ${d.anchorsSrc}`).join("\n");
}

// ---------------------------------------------------------------------------
// Stage 1: plan
// ---------------------------------------------------------------------------

/** A problem family the module cache already holds: the plan should reuse its name and param names when the problem fits. */
export type KnownKind = { kind: string; params: string[]; dynamic: boolean };

export function kindCatalog(kinds: KnownKind[]): string {
  if (!kinds.length) return "";
  return `\n\nKNOWN KINDS (validated modules already exist for these). If the problem is the same family and needs the same quantities, use that "kind" string EXACTLY, the same "dynamic" value and EXACTLY those param names, so the existing module can be reused (put this problem's numbers in the params' defaults; choose min and max to cover them). Otherwise choose a new snake_case kind:\n${kinds.map((k) => `  - ${k.kind} (${k.dynamic ? "dynamic" : "static"}) params: ${k.params.join(", ")}`).join("\n")}`;
}

export function planSystem(lib: PrimitiveLibrary, kinds: KnownKind[] = []): string {
  return `You turn a physics problem into a PLAN for an interactive diagram. The plan is a contract: later stages write the code and the tests against it WITHOUT seeing each other, so every name must be decided here. ${JSON_ONLY}

First DECOMPOSE the problem into the components of its picture (block, incline, spring, wall, pulley, rope, charge, resistor, lens, ray, axes, ...). Each component is either a library primitive (isNew:false), a NEW primitive you name (isNew:true; stage 2 will define it), or drawn directly with core commands (primitive:null). Prefer reuse. Draw SIMPLE shapes directly with core commands (primitive:null): a block or box is one rect, a ball one circle, a wall or floor a polygon or polyline, a force an arrow, a marker a dashed polyline. Define a NEW primitive only for a reusable, multi-part shape the library lacks (a spring, a pulley, a resistor symbol, a lens, a field symbol); never wrap a single core command in a primitive.

PARAMS are the values the problem gives or that a student would sweep. Do NOT add a param for an effect the problem rules out ("frictionless" means no friction or damping param; "massless", "ideal", "negligible" likewise): the diagram and the tests would then have to cover physics the problem does not have. Everything the diagram draws as an ARROW must be a "vector" quantity declared here; if you want an extra arrow (a velocity, an acceleration), declare it as a quantity now, because the later stages cannot add one.

${libraryCatalog(lib)}${kindCatalog(kinds)}

Shape:
{
  "kind": snake_case problem family,
  "summary": one sentence,
  "dynamic": true if something evolves in time (play mode needs simulate), else false. It is TRUE whenever the problem gives an initial speed or velocity, says something is pushed, launched, dropped, released or thrown and then moves, or asks about speed, distance or time during the motion (a student must be able to press Play and watch it). It is false only for a body in equilibrium or a purely static or instantaneous question,
  "components": [{ "name", "description", "primitive": name | null, "isNew": boolean }],
  "params": [{ "name", "label", "min", "max", "default", "step", "unit" }],
  "derived": [{ "key", "description", "unit", "type": "number"|"boolean"|"string" }],
  "signals": [{ "name", "description", "unit" }],
  "quantities": [{ "id", "label", "derivedKey", "kind": "vector"|"scalar"|"curve"|"point", "unit" }],
  "steps": [{ "id", "goal", "view": "scene"|"fbd"|"components", "depends_on": [names] }],
  "freeBody": "point" | "extended"          // optional, default "point"
}

Rules:
- params: the numbers the problem GIVES, with the problem's values as defaults, in the UNITS THE PROBLEM USES (an angle given in degrees is a param in degrees with unit "°", a length given in cm is in cm, a mass given in g is in g: never convert the problem's numbers in the params; solve() converts to SI inside), names that are valid identifiers. Ranges let a student explore: roughly default/10 to default x 10 (or a physically sensible span), min < max, default inside. Avoid ranges that hit a singularity (a mass or stiffness must stay > 0; a formula must never divide by zero anywhere in the ranges: for a lens or mirror the object distance range must stay strictly beyond the focal length when the image distance is 1/(1/f - 1/do), and a param range may not depend on another param, so choose min/max that are safe for every combination), but when ZERO is physically meaningful for a parameter (no friction, no damping, no applied force, zero displacement) make 0 its minimum, so a student can remove that condition and the diagram, labels and equations can show it vanish; the code must then handle exactly 0. Add a param for anything the problem says "then add ..." (e.g. damping, defaulting to 0 when the base problem has none).
- derived: every key solve() will return, including EVERY quantity the problem asks to find (in the unit asked), plus what the drawing and formulas need. Names are identifiers; descriptions say exactly what the value is.
- signals: the time series simulate() returns, e.g. x and v (empty list iff dynamic is false). Say in the description what the initial value is.
- Every quantity's derivedKey MUST appear in the "derived" list, including a labelled GIVEN value (an object distance, a resistance, a field strength): a param is not a derived key, so list a derived key that copies it (e.g. "object_distance_value") and point the quantity at that. Do this for rulers, distance markers and scalar labels too.
- quantities: one per thing the diagram labels. Kind "vector" is only for directed quantities drawn as an arrow whose length is proportional to the magnitude, and ALL vectors in the problem must be the same physical kind (all forces, or all velocities, because they share one length scale): id is the id of the arrow that draws it, derivedKey is a NUMBER-typed derived key holding its MAGNITUDE (>= 0). Everything else you label is kind "scalar" (its id is just a unique name; there is no element with that id) (a voltage, current, resistance, energy, temperature, distance, an acceleration shown beside forces); curves and points are optional. Do not declare scalars as vectors.
- steps: the walkthrough, 3 to 7 steps, ordered, durable kebab-case ids, each with a view. "depends_on" lists param names and earlier step ids a change would invalidate. The step ids are used again by the formulas. The view type is fixed to scene | fbd | components; follow the VIEWS rule below.
- VIEWS follow one convention for every problem, so a student learns the layout once. When the problem has TWO OR MORE FORCES on a body (quantities of kind "vector" with unit "N"): the first step is a "scene" step (the physical picture); every step that names or finds a force uses "fbd" (the free-body diagram); steps that resolve a force into components, or sum the forces, use "components". A problem with fewer than two forces uses "scene" for every step. The free-body view draws every force from ONE point, so leave "freeBody" as "point"; set "extended" only for a rigid body whose forces act at different places (a ladder, a beam, a lever).
- Declare a quantity ONLY for something the diagram draws attached to a thing: an arrow, an angle (on its arc), a ruler, the value beside a resistor. NEVER declare a quantity just to print a GIVEN number (the mass, the coefficient of friction, the angle as a separate label): givens are in the problem text and the formulas, not printed on the picture.
- Do not invent numbers the problem does not give. Do not write any code.`;
}

export function planUser(problem: string, earlier?: EarlierVersion): string {
  const base = `Problem:\n${problem}`;
  if (!earlier || (!earlier.steps.length && !earlier.params.length)) return base;
  return `${base}\n\nEARLIER VERSION OF THIS PROBLEM. The student is partway through it, so what they hold on to must keep its name.\nSteps of the walkthrough:\n${earlier.steps.map((s) => `- ${s.id}: ${s.goal}`).join("\n")}\nSliders (param names):\n${earlier.params.map((p) => `- ${p.name}: ${p.label}${p.unit ? ` [${p.unit}]` : ""}`).join("\n")}\nFor every step of THIS problem that is still the same idea as an earlier step (even if its numbers or wording changed), reuse that earlier id VERBATIM and keep the steps in the same relative order. For every param that is still the same quantity, reuse the earlier name VERBATIM. Give a new kebab-case step id or a new param name only to something new; drop an earlier step or param only if this problem no longer has it. Never rename a step or param that survives.`;
}

// ---------------------------------------------------------------------------
// Stage 2: module code
// ---------------------------------------------------------------------------

export function moduleSystem(lib: PrimitiveLibrary): string {
  return `You write the code for an interactive physics module, against a fixed PLAN. ${JSON_ONLY}

Output shape:
{
  "solveSrc": string,
  "renderSrc": string,
  "formulasSrc": string,
  "simulateSrc": string,          // include iff the plan says dynamic is true; omit otherwise
  "primitiveDefs": [ PrimitiveDef ]  // one per plan component with isNew:true, none otherwise
}
The *Src fields are JavaScript function EXPRESSIONS as strings, e.g. "(p) => { ... }". They run in a sandbox with no imports, no DOM, no network. Pure functions of their arguments; no randomness, no Date. Use the plan's param names, derived keys, signal names, quantity ids and step ids EXACTLY. Use g = 9.81 m/s^2 and the constants the problem implies, as plain numbers inside the code.

solveSrc: (p) => derived. All the physics. Use closed-form results; evaluate every derived key in the plan.
Primitives: render may { kind:"use", primitive } ONLY a primitive that one of the plan's components names (a library one with isNew:false, or one you define for an isNew:true component). Any other part (a battery, a plate, a lead) is drawn with core commands; never use a library primitive the plan does not list, and never define one the plan does not list as new.

Variable names: never use a JavaScript reserved word as a name. Physics symbols collide with them: the object distance "do", "in", "if", "var", "new", "case", "default", "delete" all make the module fail to load. Write d_o, d_i, obj_dist, v_in.

p versus derived: p holds the PARAMS (read params from p, e.g. p.mass), derived holds ONLY the keys the plan lists under "derived" (e.g. derived.omega0). Never read a param from derived unless the plan lists it as a derived key, and never read a derived key the plan does not list: it would be undefined and every number downstream becomes NaN. Before you finish, check that every derived.<name> you wrote in render, formulas and simulate is a key in the plan's derived list, and every p.<name> is a plan param.
renderSrc: (p, derived, view, state) => CoreCommand|UseCommand[]. Draws from derived only. "state" is undefined in Explain mode; in Play mode it maps each plan signal name to its value at the current time, and the picture must show that state (e.g. the block at state.x; when state is undefined draw the starting position). The validator renders at states from the trajectory: the same element ids, every point inside [0,100], and the picture must CHANGE as the signals change. Choose scales from the param ranges so everything fits the viewBox.
formulasSrc: (p, derived) => [{ stepId, latex, forces }] with the numbers interpolated from derived.
simulateSrc: (p, derived, opts) => Trajectory.

${CORE_VOCAB}

${libraryCatalog(lib)}

${VALIDATOR_CONTRACT}

${PRIMITIVE_RULES}`;
}

/** Stage 2 sees the problem and the plan only (its own output is what stage 3 must not see). */
export function moduleUser(problem: string, planJson: string): string {
  return `Problem:\n${problem}\n\nPlan (follow it exactly):\n${planJson}`;
}

// ---------------------------------------------------------------------------
// Stage 3: Tier 2 checks, written WITHOUT seeing any code
// ---------------------------------------------------------------------------

export function checksSystem(): string {
  return `You write independent tests for a physics module whose code you have NOT seen and must not guess at. You have the problem text and the PLAN (the names). ${JSON_ONLY}

{
  "testCases":         [{ "name", "params": {<param>: number | "expression over the DEFAULT params"}, "expect": {<derived key>: number | boolean | "<JS expression>"}, "tol"? }],
  "limitingCases":     [{ "name", "params": {...}, "expect": {...}, "tol"? }],
  "initialConditions": [{ "name", "params": {...}, "signals": {<signal>: number | "expression over p"}, "tol"? }],
  "derivatives":       [{ "name", "of": "<signal>", "signal": "<signal>", "factor"?: number | "expression over p" }  or  { "name", "of": "<signal>", "equals": number | "expression over p" }],
  "proportionalities": [{ "name", "param": "<param>", "key": "<derived key>", "exponent": number, "factor"?: number, "params"?: {...} }],
  "directions":        [{ "name", "a": "<vector quantity id> | \"motion\" | \"down\"", "b": "<same>", "relation": "parallel" | "antiparallel" | "perpendicular" | "toward" | "away", "view"?: "scene"|"fbd"|"components", "params"?: {...}, "tolDeg"?: number }],
  "analytic":          [{ "name", "signal": "<signal>", "src": "(p, derived, times) => number[] | null", "tol" }],
  "invariants":        [{ "name", "description", "src": "(p, derived, traj) => number", "tol" }]
}

- PARAM VALUES MAY BE EXPRESSIONS TOO, evaluated over the default params only (p.<param> of the defaults): critical damping is "params": {"damping": "2 * Math.sqrt(p.mass * p.stiffness)"}. Never write a string that is not a JavaScript expression (no regime names, no words), and keep every value inside that param's [min, max].
- A CASE IS EVALUATED AT ITS OWN PARAMS. Inside an expectation, p.<param> is the value you set in that case's "params" (or the default if you did not set it). So if a case sets "mu_k" to half the default, the expression must use p.mu_k as is: writing "(p.mu_k / 2) * ..." halves it a second time. Apply a scaling in "params" OR in the expression, never both. A "scales with" law is tested with two cases whose expectations are the SAME formula of p.
- EVERY EXPECTATION MUST BE A FINITE NUMBER in the regime the plan models: never Infinity or NaN ("never stops", "diverges"): leave that case out. Keep every case where the model's own assumptions hold (a pendulum that swings past the string's length, a lens object inside the focal length, a spring stretched beyond its limit are not valid cases); stay at ordinary values of the params.
- EXPECTED VALUES ARE EXPRESSIONS. You are bad at arithmetic, so never compute a number yourself. Write each expectation as a JavaScript expression string over the case's params, e.g. "expect": {"omega0": "Math.sqrt(p.k / p.m)", "period": "2 * Math.PI * Math.sqrt(p.m / p.k)"}, and the validator evaluates it exactly. Inside an expression use only p.<param> (every param it reads must be in that case's "params", or have its default), Math, and numeric literals copied from the problem; never derived values. A plain number is allowed only for a value that needs no arithmetic (0, 1, a number stated in the problem). A derived key of type boolean takes true/false; text-valued derived keys cannot be tested here, leave them out.
- testCases: the numbers STATED IN THE PROBLEM TEXT and the answers it asks for. Work each answer out yourself from physics; "expect" keys are derived keys from the plan, values in the plan's units. "tol" is relative (default 0.001). One entry per distinct fact; never repeat a fact. These are the strongest signal: do not skip any quantity the problem asks for.
- limitingCases: configurations with a known answer from physics alone (a parameter at zero or very large, an equilibrium, a symmetric case, a quantity that must NOT depend on another). Every param value you set, here and in testCases, must lie INSIDE that param's [min, max] in the plan: to test a limit use the range's minimum or maximum (or a value inside), never a value outside it.
- initialConditions (dynamic only): each signal's value at sample 0 as a function of the params you list (defaults fill the rest).
- derivatives (dynamic only): kinematic relations between plan signals that always hold, e.g. {"of":"x","signal":"v"} for v = dx/dt. "factor" (default 1) is for relations with a constant: signal = factor x d(of)/dt, e.g. a pendulum's arc speed v = L x dtheta/dt is {"of":"theta","signal":"v","factor":"p.length"}; without the factor a rotation or arc relation is WRONG (an angle in rad and a speed in m/s differ by the radius). Declare every one, and only relations that are exactly true. A constant LAW is declared with "equals" instead of "signal": d(of)/dt equals an expression over the params, e.g. {"of":"vy","equals":"-p.g"} for a = -g in projectile motion, or {"of":"vx","equals":"0"} for a constant horizontal velocity. This is how you say "acceleration is -g" or "velocity is constant": never in an invariant (invariants must not use dt).
- proportionalities: "key is proportional to param^exponent when only that param changes" ("doubling the voltage doubles the current": param voltage, key current, exponent 1; T ~ sqrt(m): exponent 0.5; stopping distance ~ v0^2: exponent 2; a reactance ~ 1/f: exponent -1). Exponent 0 says the key does NOT depend on the param (the normal force does not depend on the friction coefficient: param friction, key normal, exponent 0). The VALIDATOR does the scaling, so you never write a scaled value. NEVER test a scaling law with two test cases or with an expression that scales a param ("2 * p.voltage") while "params" already sets it to the scaled value: that applies the scaling twice. "params" optionally sets the base configuration (defaults for the rest); it must be one where the key is not 0 and the param has room to be scaled by "factor" (default 2) inside its range.
- directions: how the PICTURE must be oriented, as relations that do not depend on how the module chooses to draw it (a ramp may rise to the left or the right). "a" and "b" are each a vector quantity id from the plan (an arrow), "down" (the direction of gravity), or "motion" (the way the drawn body moves during the run: only for a dynamic problem). Examples: the weight: {"a": "<weight quantity id>", "b": "down", "relation": "parallel"}; friction opposes the motion: {"a": "<friction id>", "b": "motion", "relation": "antiparallel"}; a body that slides down a slope or falls: {"a": "motion", "b": "down", "relation": "toward"}; a velocity arrow follows the body: {"a": "<velocity id>", "b": "motion", "relation": "parallel"}; the normal force is perpendicular to the friction force (both act at the contact surface): "perpendicular". Relate an arrow to "down" or to "motion" for weights, velocities, and friction; relate two ARROWS to each other only when the physics fixes the angle between them at EVERY configuration (normal and friction at a contact surface are always perpendicular; a weight and a friction force are NOT: on a slope the angle between them depends on the slope). Do not guess a direction you cannot derive: friction acts along the surface, opposite to the motion (or its tendency), never along the weight. Declare the relations that are physically certain for THIS problem. Never declare one that does not hold in the default configuration (friction on a body at rest has no motion to oppose; a ball that is rising is not moving "toward down"). "params" optionally sets the configuration. Leave it empty when unsure.
- analytic (dynamic only): a closed-form solution for one signal. "src" receives the param object p, the derived object and the array "times" of ALL sample times, and returns that signal's values at those times (same length), or null when the formula does not apply at these params (a different regime, a different case). Derive it yourself from the equation of motion and the initial conditions; use only p and derived values the plan names. Cover each regime the params can produce.
- invariants: "src" returns a RESIDUAL that must be ~0 (|r| <= tol) at every parameter value. traj is the simulate() result: traj.signals.<name> arrays, traj.dt, traj.moves (undefined for static problems). Take the WORST residual over all samples (a loop), never only the last. Return 0 when the invariant does not apply. Use conservation laws, balance equations (net force = m a, Kirchhoff's laws, 1/f = 1/d_o + 1/d_i) and sign/direction rules that fit THIS problem's physics. Invariants run over EVERY param value in the plan's ranges, so each must hold for all of them, or return 0 for the params where it does not apply (an undamped law returns 0 when a damping param is nonzero). NEVER differentiate or integrate sampled signals inside an invariant (finite differences of sampled data are only accurate to about 1e-4 to 1e-2, so a correct module would fail): use only signals the plan declares, one sample at a time (for m a = F, use the plan's acceleration signal; if there is none, write no such invariant). Kinematic relations such as v = dx/dt belong in "derivatives", which the validator evaluates accurately.
- PARAMS ARE IN THE PLAN'S UNITS: if an angle param has unit "°", p.theta is in degrees, so write Math.sin(p.theta * Math.PI / 180); a param in cm is in cm.
- CONSTANTS: the module uses g = 9.81 m/s^2 exactly, and the other constants the problem states or implies. Use the same values in your expressions (g = 9.81, never 9.8): two stages that round g differently fail the problem's own test cases by 0.1% although both are right.
- Use only param names, derived keys and signal names from the plan. For a static problem leave the dynamic-only lists empty. Make "tol" realistic for double precision (1e-6 relative for closed forms) but not so tight that rounding trips it. An empty list is fine; a wrong check is not: if you are unsure of the physics, leave it out.`;
}

export function checksUser(problem: string, planJson: string): string {
  return `Problem:\n${problem}\n\nPlan (the names you may use):\n${planJson}`;
}

// ---------------------------------------------------------------------------
// Retry feedback (Task 22)
// ---------------------------------------------------------------------------

/** What a stage is told when its previous answer was rejected: the answer itself and why. */
export type Feedback = { previous: string; issues: string };

export function withFeedback(user: string, fb?: Feedback): string {
  if (!fb) return user;
  return `${user}\n\nYour previous answer:\n${fb.previous}\n\nIt was rejected for these reasons:\n${fb.issues}\n\nFix every reason above and return the COMPLETE corrected JSON object again (not a diff).`;
}

// ---------------------------------------------------------------------------
// Stage 0: photo -> problem text (image input, Task 25)
// ---------------------------------------------------------------------------

export function transcribeSystem(): string {
  return `You read a photographed or scanned physics problem and TRANSCRIBE it. You do not solve it. ${JSON_ONLY}

{
  "problem": the full problem statement as text, in the original wording, with every number and unit exactly as printed (write exponents and symbols in plain text, e.g. "5.0 kg", "30°", "k = 200 N/m"; a sub-question "(b) ..." stays in order),
  "figure": what the figure shows in words if there is one: the objects and how they are arranged, every label, angle, length or value that appears ONLY in the figure, and which object each belongs to. Empty string if there is no figure,
  "unclear": [short notes on anything you could not read or are unsure of: a smudged digit, a cut-off line, an ambiguous label]
}

Rules: copy, never infer. If a value is unreadable, leave it out of "problem" and say so in "unclear" instead of guessing. Do not add given values that are not on the page. Do not state answers, formulas or physics. Ignore handwriting that is clearly a student's work or answer.`;
}

export const transcribeUser = (): string => "Transcribe the problem in the attached image(s).";

// ---- chat edits (Task 27) ----------------------------------------------------------------------------------

export function editSystem(): string {
  return `You READ ONE EDIT REQUEST from a student working on a physics problem in an interactive lab, and say which kind of edit it is. Output ONLY one JSON object: no prose, no code fences.

The lab shows the PROBLEM text and a CONFIGURATION: sliders (name, label, unit, range, current value), the walkthrough steps and the quantities drawn.

Three kinds of answer:

{ "kind": "values", "set": { "<slider name>": number, ... } }
  The request only changes numbers of sliders that EXIST ("make the angle 40 degrees", "double the mass", "remove the friction", "use a 2 kg block"). Give ABSOLUTE values in the slider's own unit (angles stay in the slider's unit; "double" = 2 x its current value; "remove" an effect = its slider's minimum, usually 0). Use only slider names from the list. If a number the student ASKED for is outside that slider's range, this is NOT a values edit, because the slider cannot show it: answer "structural" (below), with the whole problem rewritten using the requested value, so the lab rebuilds the problem with a range that includes it. A request to ADD an effect that already has a slider (friction when there is a friction coefficient at 0) sets that slider to a plausible value inside its range.

{ "kind": "structural", "change": "<5 to 10 words: what changes>", "problem": "<the WHOLE problem statement, rewritten with the edit applied>" }
  The request adds, removes or replaces something the lab has no slider for: a new object (a spring, a second block, a pulley), a new effect (air resistance, damping), a different question, different physics, or a value beyond a slider's range. Rewrite the problem so that a solver who has not seen the original can solve it: keep every given number, taking the CURRENT slider values as the given numbers, apply the edit, and keep asking for what the original asked (plus whatever the edit needs). If the edit adds MOTION (pushed, thrown, launched, released) and gives no number for where it starts, choose a modest round value and STATE it ("an initial speed of 2 m/s down the slope"), and also ask how the motion develops (its speed and the distance it travels), so the problem can be played; never leave a moving body without a stated starting speed. Do not solve it and do not state any answer.

{ "kind": "unclear", "reply": "<one or two sentences>" }
  A question, a compliment, something outside this problem's physics, or too vague to act on. Say what the box can do instead: change a slider value, or change the setup of the problem.

Choose "values" whenever sliders can do it; "structural" only when they cannot.`;
}

export function editUser(problem: string, cfg: ConfigSummary, message: string, fb?: Feedback): string {
  const sliders = cfg.params.map((p) => `  - ${p.name}: "${p.label}" ${p.unit ? `[${p.unit}] ` : ""}range ${p.min} to ${p.max}, now ${p.value}`).join("\n");
  const user = `PROBLEM
${problem || "(the problem text is not available; describe it from the configuration)"}

CONFIGURATION (${cfg.kind})
Sliders:
${sliders}
Steps: ${cfg.steps.map((s) => s.goal).join(" | ") || "(none)"}
Quantities drawn: ${cfg.quantities.join(", ") || "(none)"}

EDIT REQUEST
${message}`;
  return withFeedback(user, fb);
}
