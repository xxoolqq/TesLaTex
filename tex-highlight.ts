// TeX 语义着色：把一段源码切成 EditorDecoration（range 按 UTF-16 码元，和 NSH Editor 一致），
// 用编辑器内置的 token 配色：comment / keyword / built / title / attr / string / number。
//   \documentclass \usepackage \newcommand …      keyword   （声明）
//   \begin \end                                  keyword，后面的 {env}  title
//   \section{…} \title{…}                        keyword，参数          title
//   \ref \cite \label \url …                     attr，参数             string
//   其它控制序列                                  built
//   % 注释、verbatim/lstlisting 环境、\verb      string / comment
//   数学模式里的数字                              number
// 不追求和编译器一样精确（不展开宏、不跟踪 \catcode），够看就行。

import type { EditorDecoration } from "nsh/base";

type Pos = { line: number; column: number };
type Token = NonNullable<EditorDecoration["token"]>;

const DECL = new Set([
  "documentclass", "usepackage", "RequirePackage", "newcommand", "renewcommand", "providecommand", "DeclareMathOperator",
  "newenvironment", "renewenvironment", "newtheorem", "newcounter", "setcounter", "addtocounter", "setlength", "newlength",
  "titleformat", "titlespacing", "newcolumntype", "bibliographystyle", "bibliography", "input", "include", "includegraphics",
  "usetikzlibrary", "tikzset", "pgfplotsset", "pagestyle", "thispagestyle", "pagenumbering", "tableofcontents",
  "listoffigures", "listoftables", "maketitle", "footnote", "caption", "newpage", "clearpage", "pagebreak", "noindent",
  "graphicspath", "hypersetup", "setmainfont", "setsansfont", "setmonofont", "lstset", "pgfplotstableread",
]);
const SECTION = new Set(["part", "chapter", "section", "subsection", "subsubsection", "paragraph", "subparagraph", "title", "author", "date"]);
const REF = new Set([
  "ref", "eqref", "pageref", "autoref", "cref", "Cref", "vref", "nameref", "label", "url", "href",
  "cite", "citep", "citet", "citeauthor", "citeyear", "parencite", "textcite", "autocite", "footcite",
]);
/** 第一个必选参数是文件名/包名的声明：参数用 string 色。 */
const NAME_ARG = new Set(["documentclass", "usepackage", "RequirePackage", "input", "include", "bibliography", "includegraphics"]);
const VERBATIM = new Set(["verbatim", "verbatim*", "Verbatim", "lstlisting", "minted", "alltt", "comment"]);
const LETTER = /[A-Za-z]/;
const DIGIT = /[0-9]/;

/** 跳过 `from` 起的空格（同一行）。 */
function skipBlanks(s: string, from: number): number {
  let k = from;
  while (k < s.length && (s[k] === " " || s[k] === "\t")) k++;
  return k;
}

/** `s[from] === "{"` 时返回配对的 `}` 下标，否则 -1。 */
function closeBrace(s: string, from: number): number {
  if (s[from] !== "{") return -1;
  let depth = 0;
  for (let k = from; k < s.length; k++) {
    const c = s[k];
    if (c === "\\") {
      k++;
      continue;
    }
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return k;
    }
  }
  return -1;
}

/** 源码 → decorations（最多 `limit` 条，防止把上万行的文件拖慢渲染）。 */
export function texDecorations(text: string, limit = 6000): EditorDecoration[] {
  const out: EditorDecoration[] = [];
  const push = (line: number, c0: number, c1: number, token: Token) => {
    if (out.length >= limit) return;
    if (c1 <= c0) return;
    const start: Pos = { line, column: c0 };
    const end: Pos = { line, column: c1 };
    out.push({ range: { start, end }, token });
  };

  const lines = text.split("\n");
  let math = false;
  let verbEnv: string | null = null;

  for (let line = 0; line < lines.length; line++) {
    const s = lines[line];
    let i = 0;
    while (i < s.length) {
      // verbatim 环境：到 \end{env} 之前整段按字面量
      if (verbEnv) {
        const e = s.indexOf(`\\end{${verbEnv}}`, i);
        if (e < 0) {
          push(line, i, s.length, "string");
          i = s.length;
        } else {
          push(line, i, e, "string");
          i = e;
          verbEnv = null;
        }
        continue;
      }
      const ch = s[i];

      if (ch === "%") {
        push(line, i, s.length, "comment");
        break;
      }

      if (ch === "$") {
        if (s[i + 1] === "$") i += 2;
        else i++;
        math = !math;
        continue;
      }

      if (ch === "\\") {
        const next = s[i + 1];
        // \verb⟨char⟩…⟨char⟩ / \verb*⟨char⟩…⟨char⟩
        const vm = /^\\verb\*?([^A-Za-z\s])/.exec(s.slice(i, i + 8));
        if (vm) {
          const delim = vm[1];
          const body = i + vm[0].length;
          const e = s.indexOf(delim, body);
          if (e < 0) {
            push(line, body, s.length, "string");
            i = s.length;
          } else {
            push(line, body, e, "string");
            i = e + 1;
          }
          continue;
        }
        // \( \) \[ \]：数学开关
        if (next === "(" || next === ")") {
          math = next === "(";
          i += 2;
          continue;
        }
        if (next === "[" || next === "]") {
          math = next === "[";
          i += 2;
          continue;
        }
        // \\ 换行、\, \; \! \{ \% 等转义：不着色
        if (!next || !LETTER.test(next)) {
          i += 2;
          continue;
        }
        // 控制序列 \name
        let j = i + 1;
        while (j < s.length && LETTER.test(s[j])) j++;
        const name = s.slice(i + 1, j);
        const isBegin = name === "begin";
        const token: Token =
          isBegin || name === "end" || DECL.has(name) || SECTION.has(name) ? "keyword" : REF.has(name) ? "attr" : "built";
        push(line, i, j, token);
        i = j;

        // 可选参数 [..]：选项
        let k = skipBlanks(s, i);
        while (k < s.length && s[k] === "[") {
          const e = s.indexOf("]", k);
          if (e < 0) break;
          push(line, k + 1, e, "attr");
          k = skipBlanks(s, e + 1);
        }
        // 第一个必选参数 {..}
        if (k < s.length && s[k] === "{") {
          const e = closeBrace(s, k);
          if (e > 0) {
            const inner: Token =
              isBegin || name === "end" ? "title" : SECTION.has(name) ? "title" : REF.has(name) ? "string" : NAME_ARG.has(name) ? "string" : "attr";
            push(line, k + 1, e, inner);
            if (isBegin) {
              const env = s.slice(k + 1, e).trim();
              if (VERBATIM.has(env)) verbEnv = env;
            }
            i = e + 1;
          }
        }
        continue;
      }

      if (math && DIGIT.test(ch)) {
        let j = i + 1;
        while (j < s.length && (DIGIT.test(s[j]) || s[j] === ".")) j++;
        push(line, i, j, "number");
        i = j;
        continue;
      }
      i++;
    }
  }
  return out;
}
