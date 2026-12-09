import { describe, expect, it } from "vitest";
import { MAX_FORMULA_WORDS, latexProblems, readableLatex } from "./latex";

// The strings below are the formula lines of a generated module as the student saw them: prose written as math.
describe("readableLatex repairs prose written as math", () => {
  it("sets a sentence as text, writes Greek names as letters, and keeps the numbers as math", () => {
    const r = readableLatex("Take positive direction down the incline. theta = 0.82 rad and v0 = 2.00 m/s.");
    expect(r).toContain("\\text{ Take positive direction down the incline. }");
    expect(r).toContain("\\theta = 0.82");
    expect(r).toContain("\\text{ rad and }");
    expect(r).toContain("v0 = 2.00");
  });

  it("braces a multi-letter subscript and sets it as text; adds backslashes to bare function and Greek names", () => {
    const r = readableLatex("W_parallel = mg sin(theta) = 91.12 N, and W_perpendicular = mg cos(theta) = 84.97 N.");
    expect(r).toContain("W_{\\text{parallel}}");
    expect(r).toContain("W_{\\text{perpendicular}}");
    expect(r).toContain("\\sin(\\theta)");
    expect(r).toContain("\\cos(\\theta)");
    expect(r).toContain("\\text{ and }");
  });

  it("keeps a variable next to a sentence as math (the trailing N and the f of f_k are not text)", () => {
    const r = readableLatex("Perpendicular balance gives N = W_perpendicular = 84.97 N; kinetic friction is f_k = mu N = 18.69 N.");
    expect(r).toMatch(/\\text\{ Perpendicular balance gives \} ?N/);
    expect(r).toMatch(/\\text\{ kinetic friction is \} ?f_k/);
    expect(r).toContain("\\mu N");
  });

  it("handles a hyphenated word, a standalone connective between bars, and a product that looks like a word (at)", () => {
    const r = readableLatex("Signed along-slope force: F_net,s = W_parallel - f_k = 72.42 N, so |F_net| = 72.42 N and a = F_net,s/m.");
    expect(r).toContain("\\text{ Signed along-slope force: }");
    expect(r).toContain("\\text{ so }");
    expect(r).toContain("F_{\\text{net}}");
    expect(readableLatex("v(t) = v_0 + at")).toBe("v(t) = v_0 + at"); // "at" is a times t, never text
  });

  it("leaves correct LaTeX exactly as it is", () => {
    for (const ok of [
      "W = mg = 49.05\\, \\text{N}",
      "\\theta = 30.0^\\circ, \\quad m = 5.0\\, \\text{kg}",
      "f = \\mu N = 0.30 \\times 42.48 = 12.74\\, \\text{N}",
      "mg \\sin\\theta = 24.52\\, \\text{N}, \\quad mg \\cos\\theta = 42.48\\, \\text{N}",
      "F_{\\text{net}} = mg \\sin\\theta - f = 11.77\\, \\text{N}, \\quad a = 2.36\\, \\text{m/s}^2",
      "x(t) = v_0 t + \\tfrac{1}{2} a t^2",
      "f = \\mu N \;(\\text{static: } \\tan\\theta \\le \\mu)",
      "\\frac{1}{f} = \\frac{1}{d_o} + \\frac{1}{d_i}",
      "V = IR",
    ]) expect(readableLatex(ok), ok).toBe(ok);
  });

  it("does not touch what is inside \\text{...}", () => {
    expect(readableLatex("\\text{the theta of the sin} = 3")).toBe("\\text{the theta of the sin} = 3");
  });

  it("is stable: repairing a repaired line changes nothing", () => {
    const once = readableLatex("Take positive direction down the incline. theta = 0.82 rad and W_perpendicular = mg cos(theta)");
    expect(readableLatex(once)).toBe(once);
  });
});

describe("latexProblems says what to fix", () => {
  it("flags prose as math, bare names and unbraced subscripts, and says how to write them", () => {
    expect(latexProblems("theta = 0.82 rad").join()).toContain("\\theta not theta");
    expect(latexProblems("F_net = 3").join()).toContain("F_{\\text{net}} not F_net");
    expect(latexProblems("Perpendicular balance gives N = 84.97 N").length).toBeGreaterThan(0);
  });
  it("flags a paragraph, and accepts a line with a few words of text", () => {
    const para = "\\text{" + "With constant acceleration the block keeps speeding up while it slides down the incline because the net force stays the same ".repeat(2) + "}";
    expect(latexProblems(para).join()).toContain("paragraph");
    expect(latexProblems("\\text{static: } \\tan\\theta \\le \\mu")).toEqual([]);
    expect(MAX_FORMULA_WORDS).toBeGreaterThan(8);
  });
});
