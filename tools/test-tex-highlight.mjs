// node --experimental-strip-types tools\test-tex-highlight.mjs
import { EXAMPLES } from "../examples.ts";
import { texDecorations } from "../tex-highlight.ts";

const sample = [
  "% !TEX program = xelatex",
  "\\documentclass[11pt]{article} \\usepackage{amsmath,ctex}",
  "\\begin{document}",
  "\\section{介绍 \\textbf{粗体}} 见~\\ref{eq:x} 与 \\cite{knuth}",
  "公式 $x^2 + 3.5$ 和 \\[ \\frac{1}{2} \\] 还有 100 元 \\% 转义 \\verb|a$b|",
  "\\begin{verbatim}",
  "in%side $verbatim$ \\ref{x}",
  "\\end{verbatim}",
  "\\end{document}",
].join("\n");
const t0 = performance.now();
const d = texDecorations(sample);
console.log(`${d.length} decorations in ${(performance.now() - t0).toFixed(2)} ms`);
const lines = sample.split("\n");
for (const x of d) {
  const s = lines[x.range.start.line].slice(x.range.start.column, x.range.end.column);
  console.log(`${x.range.start.line}:${x.range.start.column}-${x.range.end.column} ${x.token.padEnd(8)} ${JSON.stringify(s)}`);
}
// 全部示例：耗时和条数
for (const ex of EXAMPLES) {
  const t1 = performance.now();
  const n = texDecorations(ex.files[0].text).length;
  console.log(`${ex.id.padEnd(10)} ${String(ex.files[0].text.length).padStart(6)} chars ${String(n).padStart(4)} deco ${(performance.now() - t1).toFixed(1)} ms`);
}
