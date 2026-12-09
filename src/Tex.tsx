import katex from "katex";
import "katex/dist/katex.min.css";
import { readableLatex } from "./latex";

/** One LaTeX line. throwOnError:false renders bad LaTeX as red source instead of crashing the card; models write prose as math, so readableLatex sets it as text first (see latex.ts). */
export function Tex({ latex }: { latex: string }) {
  const html = katex.renderToString(readableLatex(latex), { throwOnError: false, displayMode: false });
  return <span dangerouslySetInnerHTML={{ __html: html }} />;
}
