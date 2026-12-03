// 新文件的默认内容。所有「新建」入口共用这里的常量，避免同一模板在多处各写一份而漂移。

export const MAIN = "main.tex";

/** 文件树里「新建文件」/ 工具栏「新建 .tex」的最小可编译模板。 */
export const NEW_FILE_TEX = String.raw`% !TeX program = xelatex
\documentclass{article}
\usepackage{ctex}
\begin{document}

\end{document}
`;

/** 「新建项目」生成的默认 main.tex：一篇可编译的增量排版示例（摘要、章节、公式、定理），
 *  同时演示 xelatex + ctex 的中文用法。 */
export const PROJECT_MAIN_TEX = String.raw`% !TeX program = xelatex
% 试试：改动任意一个词，只有你碰到的那一段会重新排版，右侧页面随之更新。
% 中文：xelatex 引擎下用 ctex；不引入则汉字被静默丢弃。
\documentclass[11pt]{article}
\usepackage{ctex}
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
`;
