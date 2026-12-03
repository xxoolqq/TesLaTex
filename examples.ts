// The example gallery (the demo's "Examples" menu): each a small project the
// user can load into the workspace. Every file compiles with xelatex and the
// TeX Live tree phitex reads; ctex is loaded where Chinese appears.

export type ExampleFile = { name: string; text: string };
export type Example = { id: string; title: string; blurb: string; files: ExampleFile[] };

const CJK = String.raw`% 中文：xelatex 引擎下用 ctex；不引入则汉字被静默丢弃。
`;

export const EXAMPLES: Example[] = [
  {
    id: "article",
    title: "Article",
    blurb: "一页论文式文章：摘要、章节、公式、定理",
    files: [
      {
        name: "main.tex",
        text: String.raw`% !TeX program = xelatex
% 试试：改动任意一个词，只有你碰到的那一段会重新排版，右侧页面随之更新。
${CJK}\documentclass[11pt]{article}
\usepackage[margin=1in]{geometry}
\usepackage{amsmath,amssymb,amsthm}
\usepackage{xcolor}
\usepackage[colorlinks,linkcolor=navy,urlcolor=navy]{hyperref}
\definecolor{navy}{HTML}{1D3E72}

\title{Typesetting as You Type}
\author{TesLaTex}
\date{\today}
\newtheorem{theorem}{定理}

\begin{document}
\maketitle

\begin{abstract}
这份文档由 PhiTeX 增量排版：改左边任意一个词，只有受影响的段落会被重新排版。
\end{abstract}

\section{增量构建}
传统 \TeX{} 每次都从头读取整篇文档。PhiTeX 在每个段落末尾切分，只重跑被编辑触及的
部分。无论从干净构建还是经过一千次编辑，PDF 都与 pdf\TeX{} 的字节一致。

\section{数学}
\begin{theorem}[Basel 问题]
  $\displaystyle\sum_{n=1}^{\infty}\frac{1}{n^2}=\frac{\pi^2}{6}$。
\end{theorem}
\begin{equation}
  \int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}
\end{equation}

\section{动手试试}
改下面这一行，看只有这一段重排：
\begin{center}
  \color{navy}\Large\bfseries 你好，世界。Hello from TesLaTex!
\end{center}

\end{document}
`,
      },
    ],
  },
  {
    id: "paper",
    title: "Paper",
    blurb: "双栏论文：摘要、参考文献、图表引用",
    files: [
      {
        name: "main.tex",
        text: String.raw`% !TeX program = xelatex
\documentclass[10pt,twocolumn]{article}
\usepackage[margin=0.8in]{geometry}
\usepackage{amsmath,amssymb}
\usepackage{graphicx}
\usepackage{booktabs}
\usepackage{xcolor}
\usepackage[colorlinks,citecolor=teal]{hyperref}

\title{Incremental Typesetting with Persistent Node Graphs}
\author{A. Author \and B. Author}
\date{}

\begin{document}
\maketitle

\begin{abstract}
We describe an incremental \TeX{} engine that keeps the document as a graph of
nodes and re-evaluates only those whose inputs changed after an edit. Edit
latency is proportional to the size of the edit, not the document.
\end{abstract}

\section{Introduction}
A conventional \TeX{} compiler reads the document from the top on every run.
For a book this is seconds per keystroke. We cut the token stream at paragraph
boundaries and record what each piece read, so an edit invalidates a small set
of nodes~\cite{knuth84,patashnik88}.

\section{Evaluation}
Table~\ref{tab:latency} shows the latency of a one-word edit in documents of
growing size. The engine's time stays flat while a clean build grows linearly.

\begin{table}[h]
  \centering
  \caption{One-word edit latency.}
  \label{tab:latency}
  \begin{tabular}{lrr}
    \toprule
    Pages & Clean build & Incremental \\
    \midrule
    1   & 1.8 s & 31 ms \\
    50  & 14 s  & 48 ms \\
    300 & 96 s  & 71 ms \\
    \bottomrule
  \end{tabular}
\end{table}

The probability that a node is revisited is
$P = 1-\prod_{i}(1-p_i)$, which for small $p_i$ is close to $\sum_i p_i$.

\begin{thebibliography}{9}
\bibitem{knuth84} D. E. Knuth. \textit{The \TeX book}. Addison-Wesley, 1984.
\bibitem{patashnik88} O. Patashnik. \textit{BibTeXing}. TUGboat, 1988.
\end{thebibliography}

\end{document}
`,
      },
    ],
  },
  {
    id: "slides",
    title: "Slides",
    blurb: "Beamer 幻灯片：帧、块、逐步显示",
    files: [
      {
        name: "main.tex",
        text: String.raw`% !TeX program = xelatex
${CJK}\documentclass{beamer}
\usetheme{Madrid}
\usecolortheme{seahorse}
\usepackage{ctex}

\title{PhiTeX: 边打字边排版}
\author{TesLaTex}
\date{\today}

\begin{document}

\begin{frame}
  \titlepage
\end{frame}

\begin{frame}{问题}
  \begin{itemize}
    \item 传统 \TeX{}：每次改动都从头编译整篇文档
    \item 大文档：每次按键等几秒
    \item<2-> 幻灯片里的中文怎么办？
  \end{itemize}
\end{frame}

\begin{frame}{做法}
  \begin{block}{节点图}
    文档被切成段落级的节点，每个节点记录它读了什么、写了什么。
  \end{block}
  \begin{block}{增量}
    编辑只让少数节点失效；其余节点从记录中预测输出，直接复用。
  \end{block}
  \begin{example}<2->
    改一个词：只重跑 8 个节点，31 毫秒。
  \end{example}
\end{frame}

\begin{frame}{结果}
  \centering
  \begin{tabular}{lrr}
    \hline
    文档 & 冷编译 & 增量 \\
    \hline
    1 页   & 1.8 s & 31 ms \\
    50 页  & 14 s  & 48 ms \\
    300 页 & 96 s  & 71 ms \\
    \hline
  \end{tabular}
  \vfill
  \small PDF 与 pdf\TeX{} 字节一致。
\end{frame}

\end{document}
`,
      },
    ],
  },
  {
    id: "maths",
    title: "Maths",
    blurb: "数学排版：align、cases、定理环境",
    files: [
      {
        name: "main.tex",
        text: String.raw`% !TeX program = xelatex
${CJK}\documentclass{article}
\usepackage{amsmath,amssymb,amsthm,mathtools}
\usepackage{tikz-cd}
\usepackage{ctex}
\newtheorem{theorem}{定理}
\newtheorem{lemma}{引理}

\begin{document}
\section*{数学排版示例}

\begin{theorem}[Euler 乘积公式]
对 $\Re s>1$，
\[
  \zeta(s) = \sum_{n=1}^{\infty}\frac{1}{n^s} = \prod_{p\ \text{prime}}\frac{1}{1-p^{-s}}.
\]
\end{theorem}

\begin{proof}
由几何级数展开并比较系数即得。
\end{proof}

\paragraph{多行对齐}
\begin{align}
  (a+b)^2 &= a^2 + 2ab + b^2 \\
  (a-b)^2 &= a^2 - 2ab + b^2 \\
  (a+b)(a-b) &= a^2 - b^2
\end{align}

\paragraph{分段函数}
\[
  |x| =
  \begin{cases}
    x, & x \ge 0 \\
    -x, & x < 0
  \end{cases}
  \qquad
  \Gamma(n) = (n-1)!\quad \text{for } n \in \mathbb{N}
\]

\paragraph{矩阵}
\[
  A = \begin{pmatrix}
    1 & 2 & 3 \\
    4 & 5 & 6 \\
    7 & 8 & 10
  \end{pmatrix},
  \qquad
  \det A = -3,\quad
  A^{-1} = \begin{pmatrix}
    -\tfrac{10}{3} & 2 & -\tfrac13 \\[2pt]
    2 & -1 & 0 \\[2pt]
    -\tfrac13 & 0 & \tfrac13
  \end{pmatrix}
\]

\paragraph{交换图}
\[ \begin{tikzcd} A \rar{f} \dar{g} & B \dar{h} \\ C \rar{k} & D \end{tikzcd} \]
\end{document}
`,
      },
    ],
  },
  {
    id: "plots",
    title: "Plots",
    blurb: "PGFPlots：函数图、数据图、对数轴",
    files: [
      {
        name: "main.tex",
        text: String.raw`% !TeX program = xelatex
${CJK}\documentclass{article}
\usepackage{pgfplots}
\pgfplotsset{compat=1.18}
\usepackage{ctex}
\usepackage{geometry}
\geometry{margin=1in}

\begin{document}
\section*{PGFPlots 示例}

\begin{tikzpicture}
\begin{axis}[
  width=0.9\textwidth, height=6cm,
  xlabel={$x$}, ylabel={$f(x)$},
  grid=major, legend pos=north west,
  domain=-3:3, samples=120,
]
  \addplot {exp(-x^2)}; \addlegendentry{$e^{-x^2}$}
  \addplot {sin(deg(x))}; \addlegendentry{$\sin x$}
  \addplot {x^2/6}; \addlegendentry{$x^2/6$}
\end{axis}
\end{tikzpicture}

% 注意：本机 TeX Live 2025 的 pgfplots 对“空格分隔”的坐标点解析失败
% （LaTeX 2025-06 内核与 pgf 3.1.10 的已知不兼容），坐标点请用逗号分隔。
\begin{tikzpicture}
\begin{semilogyaxis}[
  width=0.9\textwidth, height=6cm,
  xlabel={$n$}, ylabel={time (ms)},
]
  \addplot coordinates {(1,1800) (50,14000) (300,96000)};
  \addlegendentry{clean build}
  \addplot coordinates {(1,31) (50,48) (300,71)};
  \addlegendentry{incremental}
\end{semilogyaxis}
\end{tikzpicture}

\begin{tikzpicture}
\begin{axis}[ybar, width=0.8\textwidth, height=5cm, symbolic x coords={A,B,C,D}, xtick=data]
  \addplot coordinates {(A,3) (B,7) (C,5) (D,9)};
\end{axis}
\end{tikzpicture}
\end{document}
`,
      },
    ],
  },
  {
    id: "tikz",
    title: "TikZ",
    blurb: "TikZ：流程图、自动机、树",
    files: [
      {
        name: "main.tex",
        text: String.raw`% !TeX program = xelatex
${CJK}\documentclass[tikz,border=8pt]{standalone}
\usetikzlibrary{automata,positioning,arrows.meta,shapes.geometric,calc}
\usepackage{ctex}

\begin{document}
\begin{tikzpicture}[
  node distance=2.2cm,
  state/.style={circle,draw=navy,thick,minimum size=1.1cm,fill=blue!6},
  box/.style={rectangle,rounded corners,draw=navy,fill=blue!6,thick,minimum width=2.4cm,minimum height=1cm,align=center},
  arrow/.style={-{Stealth[length=3mm]},thick},
]
\definecolor{navy}{HTML}{1D3E72}

\node[box] (edit) {编辑\\ \small 改一个词};
\node[box,right=of edit] (split) {切分\\ \small 段落级节点};
\node[box,right=of split] (inv) {失效分析\\ \small 只标记受影响的};
\node[box,right=of inv] (run) {重跑\\ \small 其余节点复用记录};
\node[box,right=of run] (pdf) {PDF\\ \small 只重绘变化的页};

\draw[arrow] (edit) -- (split);
\draw[arrow] (split) -- (inv);
\draw[arrow] (inv) -- node[above]{\small 8 个节点} (run);
\draw[arrow] (run) -- node[above]{\small 31 ms} (pdf);
\draw[arrow,dashed] (pdf.south) to[out=-90,in=-90] node[below]{\small 下一次编辑} (edit.south);

\node[state,initial,initial text=开始,below=2.5cm of split] (q0) {$q_0$};
\node[state,right=of q0] (q1) {$q_1$};
\node[state,accepting,right=of q1] (q2) {$q_2$};
\draw[arrow] (q0) edge[bend left] node[above]{a} (q1);
\draw[arrow] (q1) edge[bend left] node[below]{b} (q0);
\draw[arrow] (q1) -- node[above]{a} (q2);
\draw[arrow] (q2) edge[loop above] node{a,b} (q2);
\end{tikzpicture}
\end{document}
`,
      },
    ],
  },
  {
    id: "chemistry",
    title: "Chemistry",
    blurb: "mhchem：方程式、同位素、热化学",
    files: [
      {
        name: "main.tex",
        text: String.raw`% !TeX program = xelatex
${CJK}\documentclass{article}
\usepackage{amsmath}
\usepackage[version=4]{mhchem}
\usepackage{ctex}
\usepackage{geometry}
\geometry{margin=1in}

\begin{document}
\section*{化学式示例}

\paragraph{方程式}
\ce{2H2 + O2 ->[\text{点燃}] 2H2O}

\ce{CH4 + 2O2 -> CO2 + 2H2O}

\ce{NaOH + HCl -> NaCl + H2O}

\paragraph{可逆反应与沉淀}
\ce{NH3 + H2O <=> NH4+ + OH-}

\ce{Ag+ + Cl- -> AgCl v}

\paragraph{同位素与放射性衰变}
\ce{^{226}_{88}Ra -> ^{222}_{86}Rn + ^{4}_{2}He}

\ce{^{14}6C -> ^{14}7N + e-}

\paragraph{热化学}
\ce{H2(g) + 1/2O2(g) -> H2O(l)} \quad $\Delta H = -285.8\ \mathrm{kJ\,mol^{-1}}$

\paragraph{氧化还原（半反应法）}
\ce{MnO4- + 8H+ + 5e- -> Mn^2+ + 4H2O}

\ce{Fe^2+ -> Fe^3+ + e-} \quad ($\times 5$)

\end{document}
`,
      },
    ],
  },
  {
    id: "book",
    title: "Book",
    blurb: "书籍：章节、目录、页眉页脚",
    files: [
      {
        name: "main.tex",
        text: String.raw`% !TeX program = xelatex
${CJK}\documentclass[12pt]{book}
\usepackage[a4paper,margin=2.5cm]{geometry}
\usepackage{amsmath}
\usepackage{fancyhdr}
\usepackage[colorlinks]{hyperref}
\usepackage{ctex}
\pagestyle{fancy}
\fancyhf{}
\fancyhead[LE]{\small\nouppercase{\leftmark}}
\fancyhead[RO]{\small\nouppercase{\rightmark}}
\fancyfoot[C]{\thepage}

\title{增量排版入门}
\author{TesLaTex}
\date{\today}

\begin{document}
\maketitle
\tableofcontents

\chapter{为什么需要增量}
一本书有几百页。如果每按一个键都要从头编译，作者会把编辑器关掉。
增量排版的承诺是：延迟取决于改动的大小，而不是文档的大小。

\section{文档作为图}
把文档切成段落级的节点，每个节点记录输入与输出，就得到了一张可以局部
失效、局部重算的图。

\section{输出预测}
一个未变的节点可以从它的记录里直接预测输出，不必真的重跑。

\chapter{实现要点}
\section{读取集}
节点读了哪些文件、哪些宏，必须被完整记录，否则一次编辑会漏掉依赖。

\section{不动点}
目录、交叉引用和参考文献可能要多轮才收敛；引擎在节点级迭代到不动点。

\chapter{性能}
\begin{itemize}
  \item 1 页：冷编译 1.8 s，增量 31 ms
  \item 50 页：冷编译 14 s，增量 48 ms
  \item 300 页：冷编译 96 s，增量 71 ms
\end{itemize}

\end{document}
`,
      },
    ],
  },
  {
    id: "exam",
    title: "Exam",
    blurb: "exam 文档类：题目、分值、答案",
    files: [
      {
        name: "main.tex",
        text: String.raw`% !TeX program = xelatex
${CJK}\documentclass[addpoints,12pt]{exam}
\usepackage{amsmath,amssymb}
\usepackage{ctex}
\usepackage{geometry}
\geometry{margin=1in}
\printanswers

\begin{document}
\begin{center}
  {\Large \textbf{高等数学 期中测验}}\\[4pt]
  姓名：\underline{\hspace{3cm}}\quad 学号：\underline{\hspace{3cm}}\quad 得分：\underline{\hspace{2cm}}
\end{center}
\vspace{1em}

\begin{questions}

\question[10] 求下列极限。
\begin{parts}
  \part[5] $\displaystyle\lim_{x\to 0}\frac{\sin x}{x}$
  \part[5] $\displaystyle\lim_{n\to\infty}\left(1+\frac{1}{n}\right)^n$
\end{parts}
\begin{solution}
  (a) 用夹逼定理，极限为 $1$。(b) 这是 $e$ 的定义。
\end{solution}

\question[15] 计算定积分 $\displaystyle\int_0^1 x^2\,dx$。
\begin{solution}
  $\displaystyle\int_0^1 x^2\,dx = \left[\frac{x^3}{3}\right]_0^1 = \frac13$。
\end{solution}

\question[15] 判断级数 $\displaystyle\sum_{n=1}^{\infty}\frac{1}{n^2}$ 是否收敛，并说明理由。
\begin{solution}
  收敛。$p$-级数在 $p>1$ 时收敛，且其和为 $\dfrac{\pi^2}{6}$。
\end{solution}

\question[10] 下列哪些是偶函数？（多选）
\begin{checkboxes}
  \choice $x^2$
  \choice $\sin x$
  \CorrectChoice $\cos x$
  \choice $x^3$
\end{checkboxes}

\end{questions}
\end{document}
`,
      },
    ],
  },
  {
    id: "cv",
    title: "CV",
    blurb: "简历：article 排版，无需额外宏包",
    files: [
      {
        name: "main.tex",
        text: String.raw`% !TeX program = xelatex
${CJK}\documentclass[10pt]{article}
\usepackage[margin=1.5cm]{geometry}
\usepackage{titlesec}
\usepackage{enumitem}
\usepackage{xcolor}
\usepackage{hyperref}
\usepackage{ctex}
\definecolor{navy}{HTML}{1D3E72}
\titleformat{\section}{\large\bfseries\color{navy}\uppercase}{}{0em}{}[\titlerule]
\titlespacing{\section}{0pt}{10pt}{6pt}
\setlist[itemize]{leftmargin=1.2em,itemsep=1pt,topsep=2pt}
\pagestyle{empty}
\setlength{\parindent}{0pt}

\begin{document}
\begin{center}
  {\LARGE\bfseries 张 三}\\[4pt]
  嵌入式软件工程师 \quad$\cdot$\quad \href{mailto:zhangsan@example.com}{zhangsan@example.com}
  \quad$\cdot$\quad \href{https://github.com/}{github.com/zhangsan}
\end{center}

\section*{简介}
八年嵌入式 Linux 与固件开发经验，熟悉从原理图到量产的全流程，关注可测试性与长期可维护性。

\section*{经历}
\textbf{某智能硬件公司} \hfill 高级嵌入式工程师 \quad 2021 -- 至今
\begin{itemize}
  \item 主导新一代控制器的固件架构：基于 Rust 的 \texttt{no\_std} 运行时，启动时间缩短 40\%。
  \item 搭建 CI 上的硬件在环测试，回归从 2 天压缩到 3 小时。
\end{itemize}
\textbf{某仪器厂商} \hfill 固件工程师 \quad 2016 -- 2021
\begin{itemize}
  \item 实现多通道数据采集的驱动与校准算法，测量精度提升一个数量级。
  \item 编写基于 FreeRTOS 的任务调度与低功耗策略，待机功耗降低 60\%。
\end{itemize}

\section*{技能}
\textbf{语言}：C / C++ / Rust / Python\\
\textbf{平台}：STM32、i.MX RT、嵌入式 Linux、Yocto\\
\textbf{工具}：KiCad、GDB、Git、CMake、LaTeX

\section*{教育}
\textbf{某大学} 测控技术与仪器 \quad 工学学士 \quad 2010 -- 2014

\end{document}
`,
      },
    ],
  },
  {
    id: "code",
    title: "Code",
    blurb: "listings：带语法高亮的代码清单",
    files: [
      {
        name: "main.tex",
        text: String.raw`% !TeX program = xelatex
${CJK}\documentclass{article}
\usepackage{listings}
\usepackage{xcolor}
\usepackage{ctex}
\usepackage{geometry}
\geometry{margin=1in}

\definecolor{codebg}{HTML}{F6F8FA}
\definecolor{codekw}{HTML}{CF222E}
\definecolor{codestr}{HTML}{0A3069}
\definecolor{codecom}{HTML}{6E7781}
\lstset{
  basicstyle=\ttfamily\small,
  backgroundcolor=\color{codebg},
  keywordstyle=\color{codekw},
  stringstyle=\color{codestr},
  commentstyle=\color{codecom}\itshape,
  numbers=left,numberstyle=\tiny\color{gray},
  frame=single,rulecolor=\color{black!10},
  breaklines=true,showstringspaces=false,
  language=Python,
}

\begin{document}
\section*{代码清单示例}

\begin{lstlisting}[caption={快速排序（Python）},label={code:quicksort}]
def quicksort(xs):
    if len(xs) <= 1:
        return xs
    pivot, *rest = xs
    less = [x for x in rest if x < pivot]
    more = [x for x in rest if x >= pivot]
    return quicksort(less) + [pivot] + quicksort(more)

print(quicksort([3, 6, 1, 8, 2, 9, 4]))
\end{lstlisting}

如代码~\ref{code:quicksort} 所示，快速排序的分治在 $O(n\log n)$ 期望时间内完成。

\begin{lstlisting}[language=C,caption={一段 C}]
#include <stdio.h>

int main(void) {
    for (int i = 0; i < 3; i++) {
        printf("hello %d\n", i);
    }
    return 0;
}
\end{lstlisting}

\end{document}
`,
      },
    ],
  },
  {
    id: "languages",
    title: "Languages",
    blurb: "多语言：中、日、韩、俄、法、德",
    files: [
      {
        name: "main.tex",
        text: String.raw`% !TeX program = xelatex
\documentclass{article}
\usepackage{fontspec}
\usepackage{geometry}
\geometry{margin=1in}

% 中文（ctex 自带断行与标点）
\usepackage{ctex}
% 俄文、法文、德文：babel 在 xelatex 下只需字体支持
\usepackage[russian,french,german,main=english]{babel}

\begin{document}
\section*{Hello in many languages}

\begin{tabular}{ll}
\hline
English   & Hello, how are you? \\
Chinese   & 你好，最近怎么样？(简体) \\
Chinese   & 你好，最近怎麼樣？(繁体) \\
Japanese  & こんにちは、お元気ですか。 \\
Korean    & 안녕하세요, 잘 지내세요? \\
Russian   & \foreignlanguage{russian}{Здравствуйте, как дела?} \\
French   & \foreignlanguage{french}{Bonjour, comment allez-vous ?} \\
German   & \foreignlanguage{german}{Guten Tag, wie geht es Ihnen?} \\
\hline
\end{tabular}

\paragraph{混排}
中文段落里夹杂 English words 和 数字 12345 的断行由 ctex 处理；
标点“引号”、省略号……、破折号——都是全角。

\end{document}
`,
      },
    ],
  },
  {
    id: "new",
    title: "New",
    blurb: "空白文档",
    files: [
      {
        name: "main.tex",
        text: String.raw`% !TeX program = xelatex
${CJK}\documentclass{article}
\usepackage{ctex}
\usepackage{amsmath}
\usepackage[colorlinks]{hyperref}

\title{}
\author{}
\date{\today}

\begin{document}
\maketitle

\end{document}
`,
      },
    ],
  },
];

export const EXAMPLE_BY_ID = Object.fromEntries(EXAMPLES.map((e) => [e.id, e]));
