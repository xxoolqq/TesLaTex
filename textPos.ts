// 文本位置换算：TeX 的 1 起行列 ⇄ 编辑器的 0 起行列 ⇄ JS 字符串的 UTF-16 偏移。
// 全是纯函数，编辑器和引擎两侧都用它。

import type { EditorPosition } from "nsh/base";

/** 1 起的行列（TeX 的字符计数）→ 编辑器位置（0 起，列是 UTF-16 码元）。 */
export function positionOf(text: string, line: number, col: number): EditorPosition {
  const lineText = text.split("\n")[line - 1] ?? "";
  const column = Array.from(lineText).slice(0, Math.max(col - 1, 0)).join("").length;
  return { line: Math.max(line - 1, 0), column };
}

/** 编辑器位置 → UTF-16 码元偏移（JS 字符串下标；Rust 侧再换成文件字节，origins 按字节计）。 */
export function u16Offset(text: string, p: EditorPosition): number {
  const lines = text.split("\n");
  let n = 0;
  for (let i = 0; i < p.line && i < lines.length; i++) n += lines[i].length + 1;
  const l = lines[p.line] ?? "";
  return n + Math.min(p.column, l.length);
}

/** 编辑器位置 → 字符偏移（按行累加，越界夹到文末）。 */
export function offsetOf(text: string, p: EditorPosition): number {
  let off = 0;
  for (let i = 0; i < p.line; i++) {
    const j = text.indexOf("\n", off);
    if (j < 0) return text.length;
    off = j + 1;
  }
  return Math.min(off + p.column, text.length);
}

/** 从 `from` 起写下 `s`，写到第 `offset` 个字符时所在的位置。 */
export function positionAfter(from: EditorPosition, s: string, offset: number): EditorPosition {
  const lines = s.slice(0, offset).split("\n");
  return lines.length === 1
    ? { line: from.line, column: from.column + lines[0].length }
    : { line: from.line + lines.length - 1, column: lines[lines.length - 1].length };
}
