// 文本位置换算：TeX 的 1 起行列 ⇄ 编辑器 0 起位置 ⇄ 字符串偏移。
import { expect, test } from "nsh/test";
import { offsetOf, positionAfter, positionOf, u16Offset } from "./textPos";

test("positionOf：1 起行列换成 0 起编辑器位置", () => {
  const text = "ab\ncd\n";
  expect(positionOf(text, 1, 1)).toEqual({ line: 0, column: 0 });
  expect(positionOf(text, 2, 2)).toEqual({ line: 1, column: 1 });
  expect(positionOf(text, 9, 9)).toEqual({ line: 8, column: 0 });
});

test("positionOf：列按 TeX 的字符数换算成 UTF-16 码元（emoji 占两位）", () => {
  expect(positionOf("α😀x", 1, 3).column).toBe(3);
});

test("u16Offset / offsetOf：编辑器位置换成字符串下标", () => {
  const text = "ab\ncd";
  expect(u16Offset(text, { line: 1, column: 1 })).toBe(4);
  expect(offsetOf(text, { line: 1, column: 1 })).toBe(4);
  expect(offsetOf(text, { line: 9, column: 9 })).toBe(text.length); // 越界夹到文末
});

test("positionAfter：跨行累加插入点位置", () => {
  expect(positionAfter({ line: 2, column: 5 }, "abc", 3)).toEqual({ line: 2, column: 8 });
  expect(positionAfter({ line: 2, column: 5 }, "a\nbc", 4)).toEqual({ line: 3, column: 2 });
});
