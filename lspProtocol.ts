// texlab（LSP）结果的纯映射：协议 JSON → 编辑器/问题面板要的形状。
// 不含 UI 状态与副作用，方便单测；App 只负责发出请求、把结果交给这些函数。

import type { EditorCompletionItem, EditorDiagnostic, EditorPosition, EditorRange } from "nsh/base";
import type { Problem } from "./types";

/** LSP CompletionItemKind → 编辑器的 kind 名。 */
const KIND: Record<number, string> = {
  1: "text", 2: "method", 3: "function", 4: "constructor", 5: "field", 6: "variable", 7: "class", 8: "interface", 9: "module",
  10: "property", 11: "unit", 12: "value", 13: "enum", 14: "keyword", 15: "snippet", 17: "file", 20: "folder",
  21: "enumMember", 22: "constant", 23: "struct", 24: "event", 26: "operator",
};

/** LSP Range（line/character）→ 编辑器的 range。 */
export function toEditorRange(r: any): EditorRange | undefined {
  return r?.start?.line != null
    ? { start: { line: r.start.line, column: r.start.character ?? 0 }, end: { line: r.end?.line ?? r.start.line, column: r.end?.character ?? 0 } }
    : undefined;
}

/** 编辑器位置 → LSP 的 { line, character }（都是 0 起，UTF-16 码元）。 */
export const toLspPosition = (p: EditorPosition) => ({ line: p.line, character: p.column });

/** texlab 的 textDocument/publishDiagnostics → 问题面板的 Problem[]（行列为 1 起）。 */
export function problemsFromLspDiagnostics(file: string, items: Record<string, any>[]): Problem[] {
  return items.map((d) => {
    const s = d.range?.start ?? { line: 0, character: 0 };
    const severity = d.severity <= 3 ? "warning" : "info";
    return {
      file,
      line: Number(s.line ?? 0) + 1,
      col: Number(s.character ?? 0) + 1,
      severity,
      message: `[texlab] ${String(d.message ?? "")}`,
      range: [0, 0] as [number, number],
    };
  });
}

/** textDocument/completion 的结果 → 编辑器的补全项。 */
export function completionItemsFromLspResult(result: any): EditorCompletionItem[] {
  const list = (Array.isArray(result) ? result : (result?.items ?? [])) as Record<string, any>[];
  const items: EditorCompletionItem[] = [];
  for (const it of list) {
    const label = String(it.label ?? "");
    if (!label) continue;
    const item: EditorCompletionItem = { label };
    if (it.kind != null && KIND[it.kind]) item.kind = KIND[it.kind] as EditorCompletionItem["kind"];
    if (typeof it.detail === "string") item.detail = it.detail;
    const doc = it.documentation;
    const docText = typeof doc === "string" ? doc : typeof doc?.value === "string" ? doc.value : "";
    if (docText) item.documentation = docText;
    if (it.textEdit?.newText != null) {
      item.insertText = String(it.textEdit.newText);
      item.range = toEditorRange(it.textEdit.range);
    } else if (typeof it.insertText === "string") {
      item.insertText = it.insertText;
    }
    if (typeof it.filterText === "string") item.filterText = it.filterText;
    if (typeof it.sortText === "string") item.sortText = it.sortText;
    items.push(item);
  }
  return items;
}

/** 补全列表是否不完整（服务器建议边打边重查）。 */
export const isCompletionIncomplete = (result: any): boolean => Boolean(result?.isIncomplete);

/** textDocument/hover 的结果 → 纯文本（MarkupContent / MarkedString[] 都摊平）。 */
export function hoverTextFromLspResult(result: any): string {
  const c = result?.contents;
  const text = typeof c === "string" ? c : Array.isArray(c) ? c.map((x: any) => (typeof x === "string" ? x : x?.value ?? "")).join("\n") : (c?.value ?? "");
  return String(text).trim();
}

/** textDocument/definition 的结果 → 目标文件 uri 与位置。
 *  texlab 给 LocationLink：targetSelectionRange 是标签本身，targetRange 是整段；取前者。 */
export function definitionTarget(result: any): { uri: string; position: EditorPosition } | undefined {
  const loc = Array.isArray(result) ? result[0] : result;
  if (!loc) return undefined;
  const position = toEditorRange(loc.targetSelectionRange ?? loc.targetRange ?? loc.range)?.start;
  if (!position) return undefined;
  return { uri: String(loc.targetUri ?? loc.uri ?? ""), position };
}

/** 问题面板的 Problem[] → 某个文件在编辑器里的诊断装饰。 */
export function editorDiagnostics(problems: Problem[], name: string): EditorDiagnostic[] {
  return problems
    .filter((p) => p.file === name)
    .map((p) => ({
      range: { start: { line: Math.max(p.line - 1, 0), column: Math.max(p.col - 1, 0) }, end: { line: Math.max(p.line - 1, 0), column: p.col } },
      severity: p.severity === "warning" ? "warning" : p.severity === "info" ? "info" : "error",
      message: p.message,
      source: "phitex",
    }));
}
