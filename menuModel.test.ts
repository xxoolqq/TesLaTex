// 菜单命令表：同一棵 Command 树生成应用菜单、窗口内菜单，并按 id 分发。
import { expect, test } from "nsh/test";
import { findCommand, runCommand, toAppMenuItems, toButtonItems, type Command } from "./menuModel";

const tree = (ran: string[]): Command[] => [
  { id: "a", label: "A", shortcut: "Ctrl+A", nsShortcut: "mod+a", run: () => ran.push("a") },
  { id: "m", label: "M", separatorBefore: true, items: [{ id: "b", label: "B", checked: () => true, run: () => ran.push("b") }] },
  { id: "c", label: "C", toolbarLabel: "C…", disabled: true },
];

test("toAppMenuItems：插入分隔线，映射快捷键与勾选，递归子菜单", () => {
  const items = toAppMenuItems(tree([]));
  expect(items).toHaveLength(4);
  expect(items[1]).toEqual({ type: "separator" });
  expect(items[0]).toMatchObject({ label: "A", shortcut: "mod+a" });
  const m = items[2] as { submenu: { checked?: boolean; label?: string }[] };
  expect(m.submenu[0].checked).toBe(true);
  expect(m.submenu[0].label).toBe("B");
});

test("toButtonItems：带 id、快捷键拼进文字、不产生分隔线", () => {
  const items = toButtonItems(tree([]));
  expect(items).toHaveLength(3);
  expect(items[0]).toMatchObject({ id: "a", label: "A  Ctrl+A" });
  expect(items[2]).toMatchObject({ id: "c", label: "C…", disabled: true });
});

test("findCommand 深度优先；runCommand 执行子菜单项，找不到时静默", () => {
  expect(findCommand(tree([]), "b")?.label).toBe("B");
  expect(findCommand(tree([]), "nope")).toBeUndefined();
  const ran: string[] = [];
  runCommand(tree(ran), "b");
  runCommand(tree(ran), "nope");
  expect(ran).toEqual(["b"]);
});
