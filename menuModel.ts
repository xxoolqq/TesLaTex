// 菜单命令的单一来源：应用菜单（Menu.setApplicationMenu）、窗口内菜单（MenuTrigger /
// MenuButtonItem）、onSelect 分发都从同一棵 Command 树生成，避免同一命令维护三份而漂移
//（此前出现过「处理分支存在、但没有菜单项产生它」的死代码）。

import type { MenuItem } from "nsh/desktop";
import type { MenuButtonItem } from "nsh/base";

export type Command = {
  /** onSelect 里识别用；子菜单本身也有 id，但不会被报告。 */
  id: string;
  label: string;
  /** 窗口内菜单里的文字（默认用 label）。 */
  toolbarLabel?: string;
  /** 显示给用户的快捷键，如 "Ctrl+N"；窗口内菜单会拼在 label 后面。 */
  shortcut?: string;
  /** 应用菜单的快捷键写法，如 "mod+n"（见 nsh/desktop 的 MenuItem.shortcut）。 */
  nsShortcut?: string;
  /** 标准菜单项（目前只用到关闭窗口）。 */
  role?: "close";
  /** 勾选状态：生成菜单时读取，所以放进 effect 会跟着信号更新。 */
  checked?: () => boolean;
  disabled?: boolean;
  /** 应用菜单里在这一项前画分隔线；窗口内菜单没有分隔线，忽略它。 */
  separatorBefore?: boolean;
  run?: () => void;
  /** 子菜单。 */
  items?: Command[];
};

/** 生成应用菜单项（MenuItem 支持分隔线与 role）。 */
export function toAppMenuItems(cmds: Command[]): MenuItem[] {
  const out: MenuItem[] = [];
  for (const c of cmds) {
    if (c.separatorBefore && out.length) out.push({ type: "separator" });
    out.push({
      label: c.label,
      role: c.role,
      shortcut: c.nsShortcut,
      checked: c.checked?.(),
      disabled: c.disabled,
      submenu: c.items ? toAppMenuItems(c.items) : undefined,
      onSelect: c.run ? () => c.run?.() : undefined,
    });
  }
  return out;
}

/** 生成窗口内菜单项（MenuButtonItem 没有分隔线，快捷键要自己拼进文字）。 */
export function toButtonItems(cmds: Command[]): MenuButtonItem[] {
  return cmds.map((c) => ({
    id: c.id,
    label: `${c.toolbarLabel ?? c.label}${c.shortcut ? `  ${c.shortcut}` : ""}`,
    checked: c.checked?.(),
    disabled: c.disabled,
    items: c.items ? toButtonItems(c.items) : undefined,
  }));
}

/** 按 id 深度优先找命令（含子菜单）。 */
export function findCommand(cmds: Command[], id: string): Command | undefined {
  for (const c of cmds) {
    if (c.id === id) return c;
    const found = c.items && findCommand(c.items, id);
    if (found) return found;
  }
  return undefined;
}

/** 按 id 执行命令；找不到就静默忽略（菜单项可能来自旧渲染）。 */
export function runCommand(cmds: Command[], id: string): void {
  findCommand(cmds, id)?.run?.();
}
