// LSP 结果的纯映射：协议 JSON → 编辑器/问题面板的形状。
import { expect, test } from "nsh/test";
import {
  completionItemsFromLspResult,
  definitionTarget,
  editorDiagnostics,
  hoverTextFromLspResult,
  isCompletionIncomplete,
  problemsFromLspDiagnostics,
  toEditorRange,
  toLspPosition,
} from "./lspProtocol";

test("problemsFromLspDiagnostics：行列加 1、加 texlab 前缀，缺 severity 按 info", () => {
  const list = problemsFromLspDiagnostics("main.tex", [
    { range: { start: { line: 3, character: 2 } }, severity: 1, message: "Undefined" },
    { message: "no range" },
  ]);
  expect(list[0]).toEqual({ file: "main.tex", line: 4, col: 3, severity: "warning", message: "[texlab] Undefined", range: [0, 0] });
  expect(list[1].line).toBe(1);
  expect(list[1].severity).toBe("info");
});

test("completionItemsFromLspResult：支持数组与 { items }，映射 kind 与 textEdit", () => {
  const items = completionItemsFromLspResult({
    isIncomplete: true,
    items: [
      {
        label: "\\alpha",
        kind: 6,
        detail: "symbol",
        documentation: { value: "alpha doc" },
        textEdit: { newText: "alpha", range: { start: { line: 1, character: 0 }, end: { line: 1, character: 2 } } },
      },
      { label: "" },
    ],
  });
  expect(items).toHaveLength(1);
  expect(items[0].kind).toBe("variable");
  expect(items[0].insertText).toBe("alpha");
  expect(items[0].range).toEqual({ start: { line: 1, column: 0 }, end: { line: 1, column: 2 } });
  expect(items[0].documentation).toBe("alpha doc");
  expect(completionItemsFromLspResult(null)).toEqual([]);
  expect(isCompletionIncomplete({ isIncomplete: true })).toBe(true);
  expect(isCompletionIncomplete(null)).toBe(false);
});

test("hoverTextFromLspResult：摊平 MarkupContent 与 MarkedString[]", () => {
  expect(hoverTextFromLspResult({ contents: { kind: "markdown", value: "  doc  " } })).toBe("doc");
  expect(hoverTextFromLspResult({ contents: ["a", { language: "tex", value: "b" }] })).toBe("a\nb");
  expect(hoverTextFromLspResult(null)).toBe("");
});

test("definitionTarget：取 LocationLink 的 targetSelectionRange 与 targetUri", () => {
  const t = definitionTarget([
    {
      targetUri: "file:///D:/p/main.tex",
      targetSelectionRange: { start: { line: 2, character: 4 }, end: { line: 2, character: 9 } },
      targetRange: { start: { line: 1, character: 0 } },
    },
  ]);
  expect(t).toEqual({ uri: "file:///D:/p/main.tex", position: { line: 2, column: 4 } });
  expect(definitionTarget(null)).toBeUndefined();
});

test("editorDiagnostics：只留当前文件，行列为 0 起", () => {
  const d = editorDiagnostics(
    [
      { file: "a.tex", line: 2, col: 3, severity: "warning", message: "w", range: [0, 0] },
      { file: "b.tex", line: 1, col: 1, severity: "error", message: "e", range: [0, 0] },
    ],
    "a.tex",
  );
  expect(d).toHaveLength(1);
  expect(d[0]).toEqual({ range: { start: { line: 1, column: 2 }, end: { line: 1, column: 3 } }, severity: "warning", message: "w", source: "phitex" });
});

test("toEditorRange / toLspPosition：两种位置写法的换算", () => {
  expect(toEditorRange({ start: { line: 4, character: 2 }, end: { line: 4, character: 6 } })).toEqual({
    start: { line: 4, column: 2 },
    end: { line: 4, column: 6 },
  });
  expect(toEditorRange(undefined)).toBeUndefined();
  expect(toLspPosition({ line: 1, column: 7 })).toEqual({ line: 1, character: 7 });
});
