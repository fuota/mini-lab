
/** Spans that are already correct: \text-like groups, then any other \command or escaped character. */
const PROTECTED = /\\(?:text|textbf|textit|textrm|mathrm|mathbf|mathit|operatorname)\s*\{[^{}]*\}|\\[A-Za-z]+|\\./g;

const GREEK = "theta|alpha|beta|gamma|delta|epsilon|zeta|eta|kappa|lambda|mu|nu|xi|rho|sigma|tau|phi|chi|psi|omega|pi";
const FUNCS = "sin|cos|tan|cot|sec|csc|arcsin|arccos|arctan|ln|log|exp|min|max";
/** Function words that are safe to set as text when they stand alone. Not "at", "as", "in", "by", "to" or "of": `at` is a product (a t) in kinematics. */
const CONNECTIVE = "and|so|is|are|the|with|while|where|when|then|for|gives|give|take|because|therefore|hence|that|this|which|its|not|if";

const WORD = "[A-Za-z]+(?:[-'’][A-Za-z]+)*";
/** Two or more words separated by spaces or punctuation: a candidate sentence. A word that follows `_`, `^` or `\` is a subscript or command, not prose. */
const RUN = new RegExp(`(?<![_^\\\\A-Za-z0-9])${WORD}(?:(?:[ ]+|[,;:.][ ]*)${WORD})+[.,;:]?`, "g");

const words = (s: string) => s.match(/[A-Za-z]+/g) ?? [];

/** Repairs the math (not prose) part of a line. */
function fixMath(s: string): string {
  return s
    .replace(new RegExp(`(?<![\\\\A-Za-z])(${GREEK})(?![a-z])`, "g"), "\\$1")
    .replace(new RegExp(`(?<![\\\\A-Za-z])(${FUNCS})(?=\\s*[(\\\\{])`, "g"), "\\$1")
    .replace(/_([A-Za-z]{2,})/g, "_{\\text{$1}}")
    .replace(new RegExp(`(?<![\\\\A-Za-z_^])\\b(${CONNECTIVE})\\b(?![A-Za-z_(])`, "g"), "\\text{ $1 }");
}

const GREEK_WORD = new RegExp(`^(${GREEK})$`);

function proseOf(run: string): string | undefined {
  const parts = run.match(/[A-Za-z]+(?:[-'’][A-Za-z]+)*|[^A-Za-z]+/g) ?? [run];
  const real = (i: number) => /^[A-Za-z]/.test(parts[i]!) && parts[i]!.length >= 2 && !GREEK_WORD.test(parts[i]!);
  let a = 0, b = parts.length - 1;
  while (a <= b && !real(a)) a++;
  while (b >= a && !real(b)) b--;
  if (a > b) return undefined;
  let core = parts.slice(a, b + 1).join("");
  let left = parts.slice(0, a).join(""), right = parts.slice(b + 1).join("");
  const long = words(core).filter((w) => w.length >= 3).length;
  const lone = new RegExp(`^(${CONNECTIVE})$`).test(core.trim());
  if (long < 2 && !lone) return undefined;
  const punct = /^[.,;:]/.exec(right)?.[0];
  if (punct) { core += punct; right = right.slice(1); }
  return `${fixMath(left)}\\text{ ${core} }${fixMath(right)}`;
}

/** Prose runs are set aside first, the math fixes run over the whole line (a function name and its "(" may sit in different runs), then the prose goes back. */
function fixPlain(seg: string): string {
  const stash: string[] = [];
  const masked = seg.replace(RUN, (run) => {
    const prose = proseOf(run);
    if (prose === undefined) return run;
    stash.push(prose);
    return `\uE000${stash.length - 1}\uE001`;
  });
  return fixMath(masked).replace(/\uE000(\d+)\uE001/g, (_m, i: string) => stash[Number(i)]!);
}

export function readableLatex(src: string): string {
  let out = "", last = 0;
  for (const m of src.matchAll(PROTECTED)) {
    out += fixPlain(src.slice(last, m.index)) + m[0];
    last = m.index + m[0].length;
  }
  return out + fixPlain(src.slice(last));
}

/** The longest a formula line may be, in words: an equation with a few words of text, not a paragraph. */
export const MAX_FORMULA_WORDS = 14;

/** What is wrong with a formula line as written (empty when it is fine). */
export function latexProblems(src: string): string[] {
  const out: string[] = [];
  const fixed = readableLatex(src);
  if (fixed !== src) out.push("it writes words, a Greek letter name, a function name or a multi-letter subscript as plain math (write prose inside \\text{...}, \\theta not theta, \\sin not sin, and F_{\\text{net}} not F_net)");
  const prose = words(src.replace(PROTECTED, " ")).filter((w) => w.length >= 3).length + (src.match(/\\text\s*\{([^{}]*)\}/g) ?? []).join(" ").split(/\s+/).filter((w) => /[A-Za-z]{3,}/.test(w)).length;
  if (prose > MAX_FORMULA_WORDS) out.push(`it is a paragraph (${prose} words): a formula line is an equation with at most a few words, and the explanation belongs in the step's goal`);
  return out;
}
