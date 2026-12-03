// TesLaTex（原名 PhiTeX Desk）— 阶段 1：对齐 demo.phitex.org 的功能，在 Native Shell 里原生运行。
//
// 布局：工具栏（示例 / 引擎 / 重建 / 状态 / 问题 / 大纲）
//      文件树 | 编辑器（多文件标签 + 问题面板）| 大纲 + live PDF（WebView 里的 phitex viewer）
//
// 引擎（阶段 3，进程内）：Rust crate `ext/phitex-desk-native`（phitex-desk-native）在自己的线程上
// 跑 PhiTeX 的 Session（`phitex-cli` / `phitex-live` 当库用，不起子进程），并用 `View::start`
// 起 viewer 服务；右侧 WebView 加载它给的 http://127.0.0.1:PORT/TOKEN/。
//   编辑器 → 引擎  Engine.setFile(file,text)（未保存缓冲区，增量排版；其它文件写盘后 closeFile）
//                 Engine.cursor(file, at, from, to)（UTF-16 偏移）→ Rust 算出词/行的字节范围，
//                 调 Viewer::follow / Viewer::select —— 就是 LSP 编辑器走的那条路，页面据此高亮
//                 rebuild / cold
//   引擎 → 编辑器  Engine.next() 每次一个 JSON 事件：
//                 building {on,why} · built {ms,sinceMs,pages,errors,diagnostics,outline,…}
//                 source {file,line,col}（右侧双击 → 跳到源码）· select（右侧选区）· note · failed · closed
// 打包后的应用把可移植 TeX 文件树带在 <应用目录>/phitex/，通过 TEXMFCNF/TEXMF* 环境变量指给 kpathsea。

import { effect, mount, signal, cleanup, Clipboard, Text, View, Image } from "nsh";
import { currentWindow, Menu, Window, type MenuItem } from "nsh/desktop";
import { AlertDialog, Button, Dialog, Input, ResizablePanelGroup, type MenuButtonItem, type EditorDecoration, type EditorRange, type EditorRef, type EditorPosition } from "nsh/base";
import { Engine } from "phitex-desk-native";
import process from "process";
import path from "path";
import fs from "fs/promises";
import { EXAMPLES } from "./examples";
import { texDecorations } from "./tex-highlight";
import { copyTree, exists, ext, joinRel, normPath, pickMain, removeTree, splitPath, uniqueName, validName } from "./fsx";
import { offsetOf, positionAfter, positionOf, u16Offset } from "./textPos";
import { MAIN, NEW_FILE_TEX, PROJECT_MAIN_TEX } from "./templates";
import { runCommand, toAppMenuItems, toButtonItems, type Command } from "./menuModel";
import { EnginePump } from "./enginePump";
import { LspClient, relativeNameOf } from "./lspClient";
import { completionItemsFromLspResult, definitionTarget, editorDiagnostics, hoverTextFromLspResult, isCompletionIncomplete, problemsFromLspDiagnostics } from "./lspProtocol";
import type { BuildInfo, EngineName, FileEntry, OutlineEntry, Problem, Status } from "./types";
import { PreferencesDialog } from "./prefs";
import { FileTreePanel } from "./fileTreePanel";
import { StatusBar } from "./panels";
import { EditorArea, PdfPanel } from "./editorArea";
import { defaultProjectRoot, loadSettings as loadSettingsFile, writeSettings } from "./appSettings";
import { Buffers, remapName } from "./documents";
import treeIcon from "./assets/tree.png";
import rebuildIcon from "./assets/rebuild.png";
import coldIcon from "./assets/cold.png";
import type { ViewRef } from "nsh";

// 新文件 / 新项目的默认内容在 templates.ts；所有「新建」入口共用，避免模板漂移。
// 打包后的应用把 TeX 文件树带在身边：<app>/phitex/{texmf-dist,texmf-var,…}（bin/windows 不再需要）。
// 没有这一份时（开发模式）用 kpathsea 自己找到的 TeX Live。
const BUNDLED_TREE = "phitex";
const bundledTree = signal("");
const engine = new Engine();

// 打包后 import.meta.url = file:///C:/…/PhiTeX%20Desk/nsh/App.tsx；NSH 的 url/path 模块在 Windows 上
// 按 POSIX 处理（不解码 %20、盘符前多一个 /），所以这里手动解析。
const dirOfMetaUrl = (): string => {
  const u = import.meta.url;
  if (!u.startsWith("file:")) return "";
  let p = decodeURIComponent(u.replace(/^file:\/\/\/?/, "")).replace(/\\/g, "/");
  p = p.replace(/^\/([A-Za-z]:\/)/, "$1");
  const i = p.lastIndexOf("/");
  return i > 0 ? p.slice(0, i) : "";
};
const parentDir = (dir: string): string => {
  const i = dir.lastIndexOf("/");
  return i > 0 ? dir.slice(0, i) : "";
};
const resolveBundle = () => {
  const nshDir = dirOfMetaUrl();
  console.log(`[phitex-desk] import.meta.url=${import.meta.url} dir=${nshDir}`);
  if (/\/nsh\/[^/]+$/.test(import.meta.url) && nshDir) bundledTree.set(`${parentDir(nshDir)}/${BUNDLED_TREE}`);
  else bundledTree.set("");
};

// 诊断：把引擎定位结果写在数据目录，便于用户反馈问题。
const writeEngineInfo = async (dir: string) => {
  try {
    await fs.writeFile(
      path.join(dir, ".phitex-desk-engine.json"),
      JSON.stringify({ mode: "in-process", bundledTree: bundledTree(), meta: import.meta.url }, null, 2),
    );
  } catch {
    /* diagnostics only */
  }
};
const TEXT_EXT = new Set([".tex", ".bib", ".sty", ".cls", ".cfg", ".txt", ".md"]);
const LIST_EXT = new Set([...TEXT_EXT, ".png", ".jpg", ".jpeg", ".pdf", ".eps"]);
const WRITE_DELAY_MS = 500; // 其它文件落盘
const SAVE_DELAY_MS = 1500; // main.tex 落盘（引擎已经通过 setFile 拿到文本）
const PUSH_DELAY_MS = 40; // 按键 → setFile
const CURSOR_DELAY_MS = 120; // 光标停下 → cursor（页面高亮）

/** 菜单栏的一个入口：按下后把系统菜单弹在按钮正下方。不用 `MenuButton`——它在桌面上把菜单
 *  弹在指针处（`Menu.popup` 不给位置），菜单的左上角正压在菜单栏文字上。 */
function MenuTrigger(props: { label: string; items: MenuButtonItem[]; onSelect: (id: string) => void; class?: string }) {
  let node: ViewRef | undefined;
  const toMenuItem = (it: MenuButtonItem): MenuItem => ({
    label: it.label,
    checked: it.checked ?? undefined,
    disabled: it.disabled || undefined,
    submenu: it.items?.map(toMenuItem),
    onSelect: () => props.onSelect(it.id),
  });
  const open = async () => {
    const m = await node?.measure();
    if (!m) return;
    await Menu.popup(props.items.map(toMenuItem), { x: m.pagePosition.x, y: m.pagePosition.y + m.bounds.size.height + 2 });
  };
  return (
    <Button
      ref={(r) => {
        node = r;
      }}
      class={props.class ?? "rounded px-2 py-1 text-sm hover:bg-accent"}
      onPress={() => void open()}
    >
      <Text class="text-sm">{props.label}</Text>
    </Button>
  );
}

function App() {
  // 当前工作区：`dir` 是磁盘上的项目目录，`main` 是主文件（编译入口）；两者都会被
  //「打开项目 / 新建项目 / 另存为」改变。收在一个 signal 里：UI 表达式读它就会跟着重绘，
  // 不再需要 workspaceLabel 之类的补丁变量（以前普通变量冻结过根目录名和状态栏）。
  const workspace = signal({ dir: process.dataDir ?? "", main: MAIN });
  const workspaceDir = () => workspace().dir;
  const mainFile = () => workspace().main;
  const mainPath = () => path.join(workspaceDir(), mainFile());
  /** 应用数据目录（宿主给的 workspaceDir()）：设置文件、示例、诊断信息放这里；「打开项目」不会改它。 */
  const appDataDir = () => process.dataDir ?? "";
  /** 状态栏 / 关于框里的「主文件 · 目录」。 */
  const workspaceLabel = () => `${mainFile()} · ${workspaceDir()}`;

  // ---- state
  const loaded = signal(false);
  const files = signal<FileEntry[]>([]);
  const openTabs = signal<string[]>([MAIN]);
  const current = signal<string>(MAIN);
  const texts = new Buffers();
  const engineName = signal<EngineName>("xelatex"); // 当前文档用的引擎（工具栏里切换）
  const defaultEngine = signal<EngineName>("xelatex"); // 新建文档的默认引擎（偏好设置里改）；启动时从 .settings.json 读
  const projectRoot = signal(""); // 新建项目的默认保存位置（绝对路径，正斜杠）；启动时从 .settings.json 读
  const url = signal("");
  const status = signal<Status>("starting");
  const detail = signal("");
  const build = signal<BuildInfo | null>(null);
  const problems = signal<Problem[]>([]);
  const outline = signal<OutlineEntry[]>([]);
  const showFiles = signal(true);
  const showProblems = signal(true);
  const showOutline = signal(false);
  const showPrefs = signal(false);
  const expanded = signal<string[]>([]); // 文件树里展开着的文件夹（相对路径）
  const rootOpen = signal(true); // 文件树根行展开着吗：收起时整棵树都收起来（VS 资源管理器那样）
  // 「请输入名字」小对话框的状态：非空时显示；`askName()` 用它拿用户输入
  const promptState = signal<{ title: string; value: string; ok: string } | null>(null);
  let promptResolve: ((v: string | null) => void) | undefined;
  let promptInput = ""; // 输入框里的当前文字：不走 signal——受控 Input 每敲一个字就重渲染，光标会丢
  const askName = (title: string, value: string, ok: string) =>
    new Promise<string | null>((resolve) => {
      promptResolve = resolve;
      promptInput = value;
      promptState.set({ title, value, ok });
    });
  const finishPrompt = (v: string | null) => {
    promptState.set(null);
    const r = promptResolve;
    promptResolve = undefined;
    r?.(v);
  };
  const notice = signal(""); // 底部一行提示

  const say = (s: Status, d = "") => {
    status.set(s);
    detail.set(d);
  };
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  const note = (s: string) => {
    notice.set(s);
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => notice.set(""), 6000);
  };

  // ---- workspace files
  // 文件树：顶层 + 展开着的文件夹里的内容（递归）。主文件排最前，再文件夹、再文件，各按名字。
  const refreshFiles = async () => {
    if (!workspaceDir()) return;
    try {
      const list: FileEntry[] = [];
      const walk = async (rel: string, depth: number) => {
        const names = (await fs.readdir(path.join(workspaceDir(), rel)))
          .filter((n) => LIST_EXT.has(ext(n)) || ext(n) === "")
          .filter((n) => !n.startsWith("."));
        for (const n of names) {
          const name = rel ? `${rel}/${n}` : n;
          const dir = ext(n) === "";
          list.push({ name, editable: !dir && TEXT_EXT.has(ext(n)), dir, depth });
          if (dir && expanded().includes(name)) await walk(name, depth + 1);
        }
      };
      await walk("", 0);
      list.sort((a, b) => {
        // 按路径段比：第一个不同的段就是两棵子树分岔的兄弟节点，按「主文件 > 文件夹 > 名字」排；
        // 一段是另一段的前缀时祖先在前（不能拿整个路径 localeCompare："src-2" 会插进 src 和它的孩子之间）。
        const sa = a.name.split("/"), sb = b.name.split("/");
        const n = Math.min(sa.length, sb.length);
        for (let i = 0; i < n; i++) {
          if (sa[i] === sb[i]) continue;
          const aSelf = i === sa.length - 1, bSelf = i === sb.length - 1;
          const aMain = aSelf && a.name === mainFile(), bMain = bSelf && b.name === mainFile();
          if (aMain !== bMain) return aMain ? -1 : 1;
          const aDir = aSelf ? a.dir : true, bDir = bSelf ? b.dir : true;
          if (aDir !== bDir) return aDir ? -1 : 1;
          return sa[i].localeCompare(sb[i]);
        }
        return sa.length - sb.length;
      });
      files.set(list);
    } catch {
      /* 目录还没建好 */
    }
  };

  const readFile = async (name: string) => {
    if (texts.has(name)) return texts.get(name)!;
    const text = await fs.readFile(path.join(workspaceDir(), name), "utf8");
    texts.set(name, text);
    return text;
  };

  const openFile = async (name: string) => {
    const e = files().find((f) => f.name === name);
    if (e?.dir) {
      // 点文件夹：展开 / 收起
      expanded.update((s) => (s.includes(name) ? s.filter((x) => x !== name) : [...s, name]));
      await refreshFiles();
      return;
    }
    if (e && !e.editable) {
      note(`${name} 是二进制文件，编辑器只打开文本文件`);
      return;
    }
    try {
      await readFile(name);
    } catch (error) {
      note(`无法读取 ${name}：${(error as Error).message}`);
      return;
    }
    if (!openTabs().includes(name)) openTabs.update((t) => [...t, name]);
    current.set(name);
    editor?.setValue(texts.get(name) ?? "");
    lspSync(name);
  };

  const closeTab = (name: string) => {
    openTabs.update((t) => t.filter((x) => x !== name));
    if (current() === name) current.set(openTabs()[openTabs().length - 1] ?? mainFile());
    if (openTabs().length === 0) openTabs.set([mainFile()]);
    if (!openTabs().includes(current())) current.set(mainFile());
  };

  // 文件树的右键菜单：删除（主文件除外——引擎要靠它编译）。先弹系统确认框，再从磁盘删掉。
  const deleteEntry = async (name: string) => {
    if (!files().some((f) => f.name === name)) return;
    if (name === mainFile()) {
      note(`「${name}」是主文件，不能删除：先用「打开项目」或「新建」换一个主文件`);
      return;
    }
    let isDir = false;
    try {
      isDir = (await fs.stat(path.join(workspaceDir(), name))).isDirectory();
    } catch {
      /* 不存在了：下面的删除会报出来 */
    }
    const r = await AlertDialog.show({
      title: isDir ? `删除文件夹「${name}」？` : `删除文件「${name}」？`,
      description: isDir ? "文件夹和里面的全部内容会从磁盘删除，无法恢复。" : "文件会从磁盘删除，无法恢复。",
      actions: [
        { id: "cancel", label: "取消", role: "cancel" },
        { id: "delete", label: "删除", role: "destructive" },
      ],
      closeOnEscape: true,
    });
    if (r.action !== "delete") return;
    // 文件夹：连同里面已打开的标签页一起关
    for (const open of openTabs().filter((t) => t === name || t.startsWith(`${name}/`))) {
      closeTab(open);
      engine.closeFile(open);
      texts.delete(open);
    }
    try {
      await removeTree(path.join(workspaceDir(), name));
      note(`已删除 ${name}`);
    } catch (error) {
      note(`删除 ${name} 失败：${(error as Error).message}`);
    }
    expanded.update((s) => s.filter((x) => x !== name && !x.startsWith(`${name}/`)));
    await refreshFiles();
  };

  // ---- 文件树里的新建：`rel` 是所在文件夹（"" 是工作区根）。名字先过一遍 Windows 不允许的字符。
  const newDirIn = async (rel: string) => {
    const name = await askName("新建文件夹", await uniqueName(path.join(workspaceDir(), rel), "新建文件夹", ""), "创建");
    if (name === null) return;
    if (!validName(name)) return note("文件夹名不能为空，也不能含 \\ / : * ? \" < > |");
    try {
      await fs.mkdir(path.join(workspaceDir(), rel, name));
    } catch (error) {
      return note(`新建文件夹失败：${(error as Error).message}`);
    }
    if (rel && !expanded().includes(rel)) expanded.update((s) => [...s, rel]);
    await refreshFiles();
    note(`已创建文件夹 ${joinRel(rel, name)}`);
  };

  const newFileIn = async (rel: string) => {
    const def = await uniqueName(path.join(workspaceDir(), rel), "untitled", ".tex");
    const name = await askName("新建文件", def, "创建");
    if (name === null) return;
    const fixed = ext(name) ? name : `${name}.tex`;
    if (!validName(fixed)) return note("文件名不能为空，也不能含 \\ / : * ? \" < > |");
    try {
      await fs.stat(path.join(workspaceDir(), rel, fixed));
      return note(`${joinRel(rel, fixed)} 已经存在`);
    } catch {
      /* 不存在，可以建 */
    }
    // .tex 给 LaTeX 模板；其它扩展名（.bib/.sty…）建空文件。
    const body = ext(fixed) === ".tex" ? NEW_FILE_TEX : "";
    try {
      await fs.writeFile(path.join(workspaceDir(), rel, fixed), body);
    } catch (error) {
      return note(`新建文件失败：${(error as Error).message}`);
    }
    if (rel && !expanded().includes(rel)) expanded.update((s) => [...s, rel]);
    await refreshFiles();
    if (TEXT_EXT.has(ext(fixed))) await openFile(joinRel(rel, fixed));
  };

  // ---- 文件树剪贴板：复制记下源路径（可跨工作区粘贴），粘贴往目标文件夹写一份副本，重名按 -1/-2 顺延。
  let copied: { rel: string; abs: string; dir: boolean } | null = null;
  const copyEntry = async (name: string) => {
    const abs = path.join(workspaceDir(), name);
    try {
      copied = { rel: name, abs, dir: (await fs.stat(abs)).isDirectory() };
      note(`已复制 ${name}（到目标文件夹右键粘贴）`);
    } catch (error) {
      note(`复制失败：${(error as Error).message}`);
    }
  };
  const pasteInto = async (rel: string) => {
    if (!copied) return;
    if (copied.dir && (rel === copied.rel || rel.startsWith(`${copied.rel}/`))) {
      return note("不能把文件夹粘贴到它自己或它的子文件夹里");
    }
    const baseName = copied.rel.slice(copied.rel.lastIndexOf("/") + 1);
    const dot = baseName.lastIndexOf(".");
    const hasExt = !copied.dir && dot > 0;
    const name = await uniqueName(path.join(workspaceDir(), rel), hasExt ? baseName.slice(0, dot) : baseName, hasExt ? baseName.slice(dot) : "");
    try {
      await copyTree(copied.abs, path.join(workspaceDir(), rel, name));
    } catch (error) {
      return note(`粘贴失败：${(error as Error).message}`);
    }
    if (rel && !expanded().includes(rel)) expanded.update((s) => [...s, rel]);
    await refreshFiles();
    note(`已粘贴 ${joinRel(rel, name)}`);
  };

  const revealEntry = (name: string) => {
    try {
      engine.revealInExplorer(path.join(workspaceDir(), name));
    } catch (error) {
      note(`在资源管理器中显示失败：${(error as Error).message}`);
    }
  };
  const copyText = (text: string, what: string) => {
    Clipboard.writeText(text).then(
      (r) => note(r === "failed" ? `复制${what}失败` : `已复制${what}`),
      (e) => note(`复制${what}失败：${(e as Error).message}`),
    );
  };

  // 重命名：磁盘上 rename + 编辑器状态跟着新路径走（标签页/缓冲/LSP/问题面板）。
  // 主文件和含主文件的文件夹不能改（引擎靠这个名字编译）。
  const renameEntry = async (name: string) => {
    const isDir = files().find((f) => f.name === name)?.dir ?? false;
    if (name === mainFile() || (isDir && mainFile().startsWith(`${name}/`))) {
      return note(`「${name}」${isDir ? "里含主文件" : "是主文件"}，不能重命名：引擎靠这个名字编译`);
    }
    const slash = name.lastIndexOf("/");
    const rel = slash < 0 ? "" : name.slice(0, slash);
    const oldBase = slash < 0 ? name : name.slice(slash + 1);
    const input = await askName(isDir ? "重命名文件夹" : "重命名文件", oldBase, "重命名");
    if (input === null || input === oldBase) return;
    if (!validName(input)) return note("名字不能为空，也不能含 \\ / : * ? \" < > |");
    const to = joinRel(rel, input);
    if (await fs.exists(path.join(workspaceDir(), to))) return note(`${to} 已经存在`);
    try {
      await fs.rename(path.join(workspaceDir(), name), path.join(workspaceDir(), to));
    } catch (error) {
      return note(`重命名失败：${(error as Error).message}`);
    }
    // 缓冲跟新名：引擎忘掉旧缓冲，未保存文本按新名推回去
    for (const k of texts.rename(name, to)) {
      const text = texts.get(remapName(name, to, k))!;
      engine.closeFile(k);
      engine.setFile(remapName(name, to, k), text);
    }
    openTabs.update((t) => t.map((k) => remapName(name, to, k)));
    current.update((c) => remapName(name, to, c));
    expanded.update((s) => s.map((k) => remapName(name, to, k)));
    problems.update((p) => p.map((x) => ({ ...x, file: remapName(name, to, x.file) })));
    // texlab：旧 URI didClose，新名下次同步时 didOpen
    for (const k of lsp.closeUnder(name)) lspProblems.delete(k);
    await refreshFiles();
    engine.rebuild();
    note(`已重命名 ${name} → ${to}`);
  };

  // 文件树右键：文件夹和文件同一组命令。新建/粘贴的目标文件夹：文件夹本身 / 文件的父目录。
  const fileTreeMenu = (name: string, at: { x: number; y: number }) => {
    const isDir = files().find((f) => f.name === name)?.dir ?? false;
    const slash = name.lastIndexOf("/");
    const into = isDir ? name : slash < 0 ? "" : name.slice(0, slash);
    const hasMain = name === mainFile() || (isDir && mainFile().startsWith(`${name}/`));
    const items: MenuItem[] = [];
    // .tex/.ltx 可以当编译入口：切过去后引擎按它重新出 PDF（见 setMainFile）
    if (!isDir && (ext(name) === ".tex" || ext(name) === ".ltx") && name !== mainFile()) {
      items.push({ label: "★ 设为主文件（在此渲染）", onSelect: () => void setMainFile(name) });
      items.push({ type: "separator" });
    }
    if (!isDir && openTabs().includes(name)) {
      items.push({ label: "关闭标签页", onSelect: () => closeTab(name) });
      items.push({ type: "separator" });
    }
    items.push({ label: "新建文件", onSelect: () => void newFileIn(into) });
    items.push({ label: "新建文件夹", onSelect: () => void newDirIn(into) });
    items.push({ type: "separator" });
    items.push({ label: "在文件资源管理器中显示", onSelect: () => revealEntry(name) });
    items.push({ type: "separator" });
    items.push({ label: "复制", onSelect: () => void copyEntry(name) });
    items.push({ label: "粘贴", disabled: !copied, onSelect: () => void pasteInto(into) });
    items.push({ type: "separator" });
    items.push({ label: "复制路径", onSelect: () => copyText(path.join(workspaceDir(), name).replace(/\//g, "\\"), "路径") });
    items.push({ label: "复制相对路径", onSelect: () => copyText(name, "相对路径") });
    items.push({ type: "separator" });
    items.push({ label: hasMain ? (name === mainFile() ? "重命名（主文件不可改）" : "重命名（含主文件，不可改）") : "重命名", disabled: hasMain, onSelect: () => void renameEntry(name) });
    items.push({ label: name === mainFile() ? "删除（主文件不可删）" : "删除", disabled: name === mainFile(), onSelect: () => void deleteEntry(name) });
    void Menu.popup(items, at);
  };
  const fileTreeBlankMenu = (at: { x: number; y: number }) =>
    void Menu.popup([
      { label: "新建文件", onSelect: () => void newFileIn("") },
      { label: "新建文件夹", onSelect: () => void newDirIn("") },
      { type: "separator" },
      { label: "粘贴", disabled: !copied, onSelect: () => void pasteInto("") },
    ], at);

  // ---- 文件树头（VS 资源管理器样式）：根目录名（大写）、全部折叠、⋯ 溢出菜单。
  // 根路径读 workspace 信号：换工作区时根名与悬停提示自动跟着变。
  const rootPath = () => workspaceDir();
  const rootName = () => {
    const d = rootPath().replace(/[\\/]+$/, "");
    const n = d.slice(Math.max(d.lastIndexOf("/"), d.lastIndexOf("\\")) + 1);
    return (n || d || "工作区").toUpperCase();
  };
  const collapseAll = async () => {
    expanded.set([]);
    await refreshFiles();
  };
  const openTreeMoreMenu = async (anchor?: ViewRef) => {
    const m = await anchor?.measure();
    if (!m) return;
    await Menu.popup([
      { label: "新建文件", onSelect: () => void newFileIn("") },
      { label: "新建文件夹", onSelect: () => void newDirIn("") },
      { label: "刷新", onSelect: () => void refreshFiles() },
      { label: "全部折叠", onSelect: () => void collapseAll() },
      { type: "separator" },
      { label: "在文件资源管理器中显示", onSelect: () => revealEntry("") },
      { label: "打开项目…", onSelect: () => void openProject() },
    ], { x: m.pagePosition.x, y: m.pagePosition.y + m.bounds.size.height + 2 });
  };

  // 切工作区 / 载入示例之前：把还没落盘的编辑立刻写回当前工作区，免得丢字。
  const flushEdits = async () => {
    if (!pushTimer && !saveTimer && !writeTimer) return;
    if (pushTimer) clearTimeout(pushTimer);
    if (saveTimer) clearTimeout(saveTimer);
    if (writeTimer) clearTimeout(writeTimer);
    pushTimer = saveTimer = writeTimer = undefined;
    for (const [name, text] of texts.entries()) {
      try {
        await fs.writeFile(path.join(workspaceDir(), name), text);
      } catch {
        /* 单个文件写失败不挡住切换 */
      }
    }
  };

  // 切换工作区：`dir` 成为工作区，`main`（dir 下的一个名字）成为主文件。
  // 上一个工作区里还没落盘的编辑先写回去，再清空编辑器状态、重启引擎与 texlab。
  const openWorkspace = async (dir: string, main: string) => {
    await flushEdits();
    workspace.set({ dir, main });
    texts.clear();
    openTabs.set([main]);
    current.set(main);
    problems.set([]);
    outline.set([]);
    hoverText.set("");
    files.set([]);
    expanded.set([]);
    rootOpen.set(true);
    await refreshFiles();
    await openFile(main);
    engineName.set(defaultEngine()); // 新工作区从偏好设置里的默认引擎起步
    restartEngine();
  };

  // 「打开项目」：系统文件夹对话框选一个项目目录（Rust 侧 IFileOpenDialog + FOS_PICKFOLDERS），
  // 整个目录（.tex/图片等）成为工作区。主文件（编译入口）：优先 main.tex；否则唯一的顶层 .tex；
  // 多个时弹列表让用户选；一个都没有则不开。
  const openProject = async () => {
    let dir: string;
    try {
      dir = await engine.pickFolder("打开项目", projectRoot() || workspaceDir());
    } catch (error) {
      note(`无法打开文件夹对话框：${(error as Error).message}`);
      return;
    }
    if (!dir) return; // 取消
    dir = normPath(dir);
    let texs: string[];
    try {
      texs = (await fs.readdir(dir)).filter((n) => ext(n) === ".tex" || ext(n) === ".ltx").sort();
    } catch (error) {
      note(`读不了这个目录：${(error as Error).message}`);
      return;
    }
    if (!texs.length) {
      note(`目录里没有 .tex 文件，无法确定编译入口：${dir}`);
      return;
    }
    let main = pickMain(texs, MAIN);
    if (!texs.includes(MAIN) && texs.length > 1) {
      const r = await AlertDialog.show({
        title: "选主文件（编译入口）",
        description: `目录里没有 ${MAIN}，有多个 .tex 文件：`,
        actions: [...texs.map((n) => ({ id: n, label: n })), { id: "cancel", label: "取消", role: "cancel" as const }],
        closeOnEscape: true,
      });
      if (!r.action || r.action === "cancel") return;
      main = r.action;
    }
    await openWorkspace(dir, main);
    note(`已打开项目 ${dir}（主文件 ${main}）`);
  };

  // 文件树右键：把这个 .tex/.ltx 设为编译入口（主文件），引擎重启后按它出 PDF。
  // 单主文件模型下，这是「只打开别的 .tex 也想看它渲染」的出口。
  const setMainFile = async (name: string) => {
    if (name === mainFile()) return;
    if (!files().some((f) => f.name === name && !f.dir)) return note(`${name} 已经不在工作区里`);
    // 先把未落盘的编辑写回磁盘：引擎重启后从磁盘读；旧主文件的延迟回写也不能落到新名下
    await flushEdits();
    workspace.set({ dir: workspaceDir(), main: name });
    problems.set([]);
    outline.set([]);
    hoverText.set("");
    build.set(null);
    await openFile(name);
    note(`主文件已切换为 ${name}，正在重新渲染…`);
    restartEngine();
  };

  // 「新建项目」：在默认项目保存位置下建 <保存位置>/<项目名>/main.tex（默认模板），
  // 然后直接把新目录作为工作区打开。目标目录已存在时不动它。
  const newProject = async () => {
    const parent = projectRoot() || defaultProjectRoot();
    if (!parent) return note("没有默认项目位置：先在 偏好设置 ▸ 项目 里设置保存位置");
    try {
      await fs.mkdir(parent, { recursive: true });
    } catch (error) {
      return note(`无法创建项目保存位置 ${parent}：${(error as Error).message}`);
    }
    let def = "新建项目";
    for (let n = 1; await exists(`${parent}/${def}`); n++) def = `新建项目-${n}`;
    const name = await askName("新建项目", def, "创建");
    if (name === null) return;
    if (!validName(name)) return note("项目名不能为空，也不能含 \\ / : * ? \" < > |");
    const dir = `${parent}/${name}`;
    if (await exists(dir)) return note(`目录已存在：${dir}`);
    const body = PROJECT_MAIN_TEX;
    try {
      await fs.mkdir(dir);
      await fs.writeFile(path.join(dir, MAIN), body);
    } catch (error) {
      return note(`新建项目失败：${(error as Error).message}`);
    }
    await openWorkspace(dir, MAIN);
    note(`已新建项目 ${dir}（主文件 ${MAIN}）`);
  };

  // 偏好设置 ▸ 项目 ▸ 更改…：选一个新的默认项目保存位置，写进 .settings.json。
  const pickProjectRoot = async () => {
    let dir: string;
    try {
      dir = await engine.pickFolder("选择默认项目保存位置", projectRoot() || workspaceDir());
    } catch (error) {
      return note(`无法打开文件夹对话框：${(error as Error).message}`);
    }
    if (!dir) return; // 取消
    projectRoot.set(normPath(dir));
    void saveSettings();
    note(`默认项目保存位置：${projectRoot().replace(/\//g, "\\")}`);
  };

  const newFile = async () => {
    if (!workspaceDir()) return;
    let n = 1;
    while (files().some((f) => f.name === `untitled-${n}.tex`)) n++;
    const name = `untitled-${n}.tex`;
    const body = NEW_FILE_TEX;
    await fs.writeFile(path.join(workspaceDir(), name), body);
    texts.set(name, body);
    await refreshFiles();
    await openFile(name);
  };

  const loadExample = async (id: string) => {
    const ex = EXAMPLES.find((e) => e.id === id);
    const home = appDataDir();
    if (!ex || !home) return;
    // 每个示例一个独立工作区目录：<数据目录>/samples/<标题>。这样切示例时文件树根名、
    // 路径提示跟着变，编译产物互不混杂，也不会覆盖默认工作区里的文件。
    const dir = normPath(path.join(home, "samples", ex.title));
    await flushEdits(); // 先把当前工作区没落盘的编辑写回去，再写示例内容
    try {
      await fs.mkdir(dir, { recursive: true });
      for (const f of ex.files) await fs.writeFile(path.join(dir, f.name), f.text);
    } catch (error) {
      note(`无法写入示例 ${dir}：${(error as Error).message}`);
      return;
    }
    await openWorkspace(dir, MAIN);
    note(`已载入示例「${ex.title}」`);
    for (const f of ex.files) if (f.name !== MAIN) engine.closeFile(f.name);
    pushMain(texts.get(MAIN) ?? "");
  };

  // ---- engine (in-process) : events from the Rust thread, one JSON text each
  let builds = 0;
  let pages = 0;
  let errors = 0;
  const eventPump = new EnginePump();
  cleanup(() => engine.close());

  const setProblems = (items: unknown[]) => {
    const list = (items as Record<string, unknown>[]).map((it) => ({
      file: String(it.file ?? ""),
      line: Number(it.line ?? 1),
      col: Number(it.col ?? 1),
      severity: String(it.severity ?? it.kind ?? "error"),
      message: String(it.message ?? ""),
      range: (it.range as [number, number] | undefined) ?? [0, 0],
    }));
    problems.set([...list, ...lspProblemsAll()]);
    errors = list.filter((p) => p.severity === "error").length;
  };

  const onEvent = (ev: Record<string, unknown>) => {
    switch (ev.type) {
      case "diagnostics": {
        // texlab 自己的快速诊断（未定义引用、未使用标签…）：只作 warning/info，错误状态仍由引擎决定
        const file = String(ev.file ?? "");
        const items = (ev.items as Record<string, any>[] | undefined) ?? [];
        const list = problemsFromLspDiagnostics(file, items);
        if (list.length) lspProblems.set(file, list);
        else lspProblems.delete(file);
        problems.update((l) => [...l.filter((p) => !p.message.startsWith("[texlab]")), ...lspProblemsAll()]);
        break;
      }
      case "building":
        say("building", ev.on ? (ev.why === "cold" ? "冷构建…" : "重新排版…") : detail());
        break;
      case "built": {
        const cold = Boolean(ev.cold);
        pages = Number(ev.pages ?? pages);
        const d = (ev.diagnostics as unknown[]) ?? [];
        setProblems(d);
        const o = ev.outline as { items?: unknown } | undefined;
        outline.set((o?.items as OutlineEntry[]) ?? []);
        const b: BuildInfo = {
          n: ++builds,
          ms: Number(ev.ms ?? 0),
          sinceMs: ev.sinceMs == null ? null : Number(ev.sinceMs),
          pages,
          errors: Number(ev.errors ?? 0),
          cold,
          ran: Number(ev.ran ?? 0),
        };
        build.set(b);
        say(errors ? "errors" : "ok", errors ? `${errors} 个错误` : "");
        break;
      }
      case "source": {
        // 右侧双击：跳到源码
        const file = String(ev.file ?? "");
        jumpTo({ file, line: Number(ev.line ?? 1), col: Number(ev.col ?? 1), severity: "info", message: "", range: [0, 0] });
        break;
      }
      case "select": {
        // 右侧拖选：左侧选中同一范围
        const file = String(ev.file ?? "");
        const a = (ev.from as number[] | undefined) ?? [1, 1];
        const b = (ev.to as number[] | undefined) ?? a;
        if (file !== mainFile()) return;
        void (async () => {
          await openFile(mainFile());
          const text = texts.get(mainFile()) ?? "";
          const from = positionOf(text, a[0], a[1]);
          const to = positionOf(text, b[0], b[1] + 1);
          editor?.setSelections([{ anchor: from, head: to }]);
          editor?.revealPosition(from, true);
        })();
        break;
      }
      case "note": {
        const t = String(ev.text ?? "");
        console.log(`[phitex] ${t}`);
        if (/^error\b/i.test(t)) note(t);
        break;
      }
      case "failed":
        say("failed", String(ev.message ?? "引擎内部错误"));
        break;
      case "closed":
        if (status() !== "starting") say("exited", "引擎已关闭");
        break;
      default:
        break;
    }
  };

  const startEngine = async () => {
    if (!workspaceDir()) return;
    url.set("");
    say("starting", "启动引擎（进程内 PhiTeX）…");
    try {
      await engine.open(workspaceDir(), mainFile(), engineName(), bundledTree());
      url.set(engine.url);
      console.log(`[phitex-desk] viewer ${engine.url}（进程内，TeX 文件${bundledTree() ? `：${bundledTree()}` : "：系统 TeX Live"}）`);
      eventPump.start(() => engine.next(), onEvent);
      void startLsp();
      say("building", "等待首次构建…");
    } catch (error) {
      console.error(`[phitex-desk] open 失败：${(error as Error).message}`);
      say("failed", `无法打开文档：${(error as Error).message}`);
    }
  };

  const restartEngine = () => {
    eventPump.cancel();
    url.set("");
    say("starting", "切换引擎，重新启动…");
    void startEngine();
  };

  // ---- language server（texlab）：补全、跳定义、hover、它自己的快速诊断
  // 引擎 open() 会把上一个 texlab 一并关掉，所以每次 startEngine 之后重新拉起。
  // 文档同步（didOpen/didChange/didClose）与请求发送都收在 LspClient 里；这里只留 texlab 的诊断。
  const lsp = new LspClient(engine, workspaceDir, (name) => texts.get(name));
  const lspProblems = new Map<string, Problem[]>(); // 文件名 → texlab 诊断
  const lspProblemsAll = (): Problem[] => [...lspProblems.values()].flat();
  const hoverText = signal("");

  // ---- 设置持久化：<数据目录>/.settings.json（读写、默认值与校验都在 appSettings.ts）。
  const loadSettings = async () => {
    const s = await loadSettingsFile(appDataDir());
    defaultEngine.set(s.engine);
    engineName.set(s.engine); // 启动时的当前引擎 = 默认引擎
    projectRoot.set(s.projectRoot);
  };
  const saveSettings = async () => {
    try {
      await writeSettings(appDataDir(), { engine: defaultEngine(), projectRoot: projectRoot() });
    } catch (error) {
      note(`设置保存失败：${(error as Error).message}`);
    }
  };
  const texlabPath = () => {
    // 开发：import.meta.url 在 <app>/App.tsx；打包：在 <out>/nsh/App.tsx，应用目录是上一级
    const dir = dirOfMetaUrl();
    const appDir = bundledTree() ? parentDir(dir) : dir;
    return bundledTree() ? `${appDir}/bin/texlab.exe` : `${appDir}/vendor/texlab/texlab.exe`;
  };
  const startLsp = async () => {
    lsp.reset();
    lspProblems.clear();
    try {
      await engine.openLsp(texlabPath(), workspaceDir());
    } catch (error) {
      console.log(`[phitex-desk] texlab 未启动（补全/跳转不可用）：${(error as Error).message}`);
      return;
    }
    console.log(`[phitex-desk] texlab ${texlabPath()}`);
    for (const name of openTabs()) lspSync(name);
  };
  /** 文本文件才同步给 texlab（图片、PDF 没有意义）。 */
  const lspSync = (name: string) => {
    if (TEXT_EXT.has(ext(name))) lsp.sync(name);
  };

  const onCompletionRequest = (e: { id: number; position: EditorPosition; query?: string; trigger?: string }) => {
    void (async () => {
      const r = await lsp.ask("textDocument/completion", current(), e.position);
      if (!r) return;
      editor?.presentCompletions(e.id, completionItemsFromLspResult(r), isCompletionIncomplete(r));
    })();
  };

  const onDefinitionRequest = (e: { id: number; position: EditorPosition; range: EditorRange; trigger: string }) => {
    void (async () => {
      const target = definitionTarget(await lsp.ask("textDocument/definition", current(), e.position));
      if (e.trigger === "hover") {
        // Ctrl 悬停：有定义就给这个词画下划线
        if (target) editor?.presentDefinitionLink(e.id, e.range);
        else editor?.hideDefinitionLink();
        return;
      }
      if (!target) return;
      // texlab 回 file:///D:/… 这种 URI：换成工作区相对路径再打开
      const name = relativeNameOf(workspaceDir(), target.uri);
      await openFile(name);
      editor?.setSelections([{ anchor: target.position, head: target.position }]);
      editor?.revealPosition(target.position, true);
      editor?.focus();
    })();
  };

  const onHover = (e: { position: EditorPosition }) => {
    void (async () => {
      hoverText.set(hoverTextFromLspResult(await lsp.ask("textDocument/hover", current(), e.position)));
    })();
  };
  const onHoverEnd = () => hoverText.set("");

  // ---- editor → engine
  let pushTimer: ReturnType<typeof setTimeout> | undefined;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let writeTimer: ReturnType<typeof setTimeout> | undefined;
  let cursorTimer: ReturnType<typeof setTimeout> | undefined;

  const pushMain = (text: string) => {
    texts.set(mainFile(), text);
    engine.setFile(mainFile(), text);
  };

  const writeOther = (name: string, text: string) =>
    fs.writeFile(path.join(workspaceDir(), name), text).then(
      () => engine.closeFile(name),
      (err) => note(`写入失败：${(err as Error).message}`),
    );

  // 文件 ▸ 保存（Ctrl+S）：平时编辑后 0.5/1.5 s 自动落盘；「保存」把当前标签页立刻写盘。
  const saveNow = async () => {
    const name = current();
    const text = texts.get(name);
    if (text === undefined) return;
    if (name === mainFile()) {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = undefined;
      if (pushTimer) clearTimeout(pushTimer);
      pushTimer = undefined;
      pushMain(text);
    } else if (writeTimer) {
      clearTimeout(writeTimer);
      writeTimer = undefined;
    }
    try {
      await fs.writeFile(path.join(workspaceDir(), name), text);
      if (name !== mainFile()) engine.closeFile(name);
      note(`已保存 ${name}`);
    } catch (error) {
      note(`写入失败：${(error as Error).message}`);
    }
  };

  // 文件 ▸ 另存为（Ctrl+Shift+S）：系统「另存为」对话框选路径，当前标签页的内容写到那里。
  // 存到别的目录：那个目录成为新的工作区、新文件成为主文件；同目录：只加进文件树并切过去。
  const saveAs = async () => {
    const name = current();
    const text = texts.get(name);
    if (text === undefined) return;
    let picked: string;
    try {
      picked = await engine.pickSaveFile("另存为", workspaceDir(), name);
    } catch (error) {
      note(`无法打开文件对话框：${(error as Error).message}`);
      return;
    }
    if (!picked) return; // 取消
    const full = normPath(picked);
    const { dir, name: newName } = splitPath(full);
    if (!dir || !newName) return;
    try {
      await fs.writeFile(path.join(dir, newName), text);
    } catch (error) {
      note(`另存为失败：${(error as Error).message}`);
      return;
    }
    if (normPath(dir).toLowerCase() === normPath(workspaceDir()).toLowerCase()) {
      texts.set(newName, text);
      await refreshFiles();
      await openFile(newName);
    } else {
      await openWorkspace(dir, newName);
    }
    note(`已另存为 ${path.join(dir, newName)}`);
  };

  const onChange = (e: { value: string }) => {
    const name = current();
    const text = e.value;
    if (texts.get(name) === text) return; // 程序性 setValue（打开文件）不是编辑，别落盘
    texts.set(name, text);
    lspSync(name);
    if (name === mainFile()) {
      if (pushTimer) clearTimeout(pushTimer);
      pushTimer = setTimeout(() => pushMain(text), PUSH_DELAY_MS);
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => fs.writeFile(mainPath(), text).catch((err) => note(`写入失败：${(err as Error).message}`)), SAVE_DELAY_MS);
    } else {
      if (writeTimer) clearTimeout(writeTimer);
      writeTimer = setTimeout(() => void writeOther(name, text), WRITE_DELAY_MS);
    }
  };

  const onSelectionChange = (e: { selections: { anchor: EditorPosition; head: EditorPosition }[] }) => {
    if (current() !== mainFile()) return;
    const sel = e.selections[e.selections.length - 1];
    if (!sel) return;
    const text = texts.get(mainFile()) ?? "";
    const at = u16Offset(text, sel.head);
    const from = u16Offset(text, sel.anchor);
    const to = at;
    if (cursorTimer) clearTimeout(cursorTimer);
    cursorTimer = setTimeout(() => engine.cursor(mainFile(), at, from, to), CURSOR_DELAY_MS);
  };

  // ---- boot
  let editor: EditorRef | undefined;
  if (!workspaceDir()) {
    say("failed", "process.dataDir 为 null：宿主没有提供数据目录");
  }
  /** 启动时 main.tex 不存在：目录顶层有现成的 .tex/.ltx 就选它当编译入口（不凭空再写一份 main.tex）。 */
  const pickStartMain = async (): Promise<string> => {
    try {
      const texs = (await fs.readdir(workspaceDir())).filter((n) => ext(n) === ".tex" || ext(n) === ".ltx").sort();
      return pickMain(texs, MAIN);
    } catch {
      return "";
    }
  };
  (async () => {
    if (!workspaceDir()) return;
    try {
      await fs.mkdir(workspaceDir(), { recursive: true });
      await loadSettings(); // 引擎默认值 / 项目保存位置要在 startEngine 之前加载
      void fs.mkdir(projectRoot(), { recursive: true }).catch(() => {}); // 默认工作目录先建好；失败不影响启动
      try {
        texts.set(mainFile(), await fs.readFile(mainPath(), "utf8"));
      } catch (error) {
        if ((error as { code?: string })?.code !== "ENOENT") throw error;
        const picked = await pickStartMain();
        if (picked) {
          // 目录里已有别的 .tex：拿它当主文件（打开项目时也是这么挑的）
          workspace.set({ dir: workspaceDir(), main: picked });
          texts.set(picked, await fs.readFile(path.join(workspaceDir(), picked), "utf8"));
        } else {
          const first = EXAMPLES[0].files[0].text;
          await fs.writeFile(mainPath(), first);
          texts.set(mainFile(), first);
        }
      }
      await refreshFiles();
      loaded.set(true);
      resolveBundle();
      await writeEngineInfo(appDataDir());
      void startEngine();
      setInterval(refreshFiles, 2000);
    } catch (error) {
      console.error(`[phitex-desk] 无法准备工作区 ${workspaceDir()}：${(error as Error).message} ${(error as { code?: string }).code ?? ""}`);
      say("failed", `无法准备工作区 ${workspaceDir()}：${(error as Error).message}`);
    }
  })();

  // ---- derived
  const statusClass = () =>
    status() === "ok"
      ? "text-green-600"
      : status() === "errors" || status() === "failed" || status() === "exited"
        ? "text-red-600"
        : "text-muted-foreground";
  const dotClass = () =>
    status() === "ok" ? "bg-green-500" : status() === "building" || status() === "starting" ? "bg-amber-500" : "bg-red-500";
  const statusText = () => {
    const b = build();
    switch (status()) {
      case "starting":
        return detail() || "正在启动 phitex…";
      case "building":
        return detail() || "构建中…";
      case "errors":
        return `有错误：${detail()}`;
      case "exited":
      case "failed":
        return detail();
      case "ok":
        return b ? `构建 #${b.n} · ${b.cold ? "冷编译" : "增量"} ${Math.round(b.ms)} ms${b.sinceMs != null && !b.cold ? ` · 按键→页面 ${Math.round(b.sinceMs)} ms` : ""} · ${b.pages} 页` : "就绪";
    }
  };
  const engineLabel = (e: EngineName) => (e === "auto" ? "Auto" : e === "pdflatex" ? "pdfLaTeX" : "XeLaTeX");

  // ---- 公式菜单：在主选区处插入公式环境。有选区就包住它；没选区就放空模板，光标停在中间。
  type FormulaKind = "inline" | "display" | "equation" | "equation*" | "align" | "align*";
  const formulaItems: { id: FormulaKind; label: string }[] = [
    { id: "inline", label: "行内公式  $…$" },
    { id: "display", label: "行间公式  \\[…\\]" },
    { id: "equation", label: "equation 环境（带编号）" },
    { id: "equation*", label: "equation* 环境（不编号）" },
    { id: "align", label: "align 环境（多行对齐，带编号）" },
    { id: "align*", label: "align* 环境（多行对齐，不编号）" },
  ];
  const insertFormula = (kind: FormulaKind) => {
    void (async () => {
      if (!editor) return;
      editor.focus();
      const sels = await editor.selections();
      const sel = sels[sels.length - 1];
      if (!sel) return;
      const text = texts.get(current()) ?? "";
      const a = offsetOf(text, sel.anchor), b = offsetOf(text, sel.head);
      const from = a <= b ? sel.anchor : sel.head, to = a <= b ? sel.head : sel.anchor;
      const s = Math.min(a, b), e = Math.max(a, b);
      const env = kind !== "inline" && kind !== "display";
      const open = kind === "inline" ? "$" : kind === "display" ? "\\[" : `\\begin{${kind}}\n    `;
      const close = kind === "inline" ? "$" : kind === "display" ? "\\]" : `\n\\end{${kind}}`;
      const inner = kind.startsWith("align") ? "& " : ""; // 没选区时放在中间的占位
      // 环境要独占整行：同一行前后若还有别的字，就补换行
      let lead = "", tail = "";
      if (env) {
        if (text.slice(text.lastIndexOf("\n", s - 1) + 1, s).trim()) lead = "\n";
        let nl = text.indexOf("\n", e);
        if (nl < 0) nl = text.length;
        if (text.slice(e, nl).trim()) tail = "\n";
      }
      const body = s === e ? inner : text.slice(s, e);
      const ins = lead + open + body + close + tail;
      editor.edit([{ range: { start: from, end: to }, text: ins }]);
      // 选区落在中间：有内容就选中它，没内容就把光标停在占位后面
      const i0 = lead.length + open.length;
      const p0 = positionAfter(from, ins, i0);
      editor.setSelections([{ anchor: p0, head: s === e ? p0 : positionAfter(from, ins, i0 + body.length) }]);
      if (kind.startsWith("align") && !/\\usepackage(\[[^\]]*\])?\{[^}]*amsmath/.test(text)) note("align 需要 amsmath：\\usepackage{amsmath}");
    })();
  };
  // TeX 语义着色：按当前文件文本缓存一份，文本没变就不重新切词
  let tintedText = "";
  let tinted: EditorDecoration[] = [];
  const decorations = (): EditorDecoration[] => {
    const t = texts.get(current()) ?? "";
    if (t !== tintedText) {
      tintedText = t;
      tinted = texDecorations(t);
    }
    return tinted;
  };
    const diagnosticsFor = (name: string) => editorDiagnostics(problems(), name);

  const jumpTo = (p: Problem) => {
    void (async () => {
      await openFile(p.file);
      const pos = positionOf(texts.get(p.file) ?? "", p.line, p.col);
      editor?.setSelections([{ anchor: pos, head: pos }]);
      editor?.revealPosition(pos, true);
      editor?.focus();
    })();
  };

  const flatOutline = (): { e: OutlineEntry; depth: number }[] => {
    const out: { e: OutlineEntry; depth: number }[] = [];
    const walk = (es: OutlineEntry[] | undefined, depth: number) => {
      for (const e of es ?? []) {
        out.push({ e, depth });
        walk(e.k, depth + 1);
      }
    };
    walk(outline(), 0);
    return out;
  };

  // ---- 应用菜单（窗口左上角的菜单栏）：文件 / 帮助。快捷键在菜单栏不显示的平台上照常生效。
  const showHelp = () =>
    void AlertDialog.show({
      title: "编辑器用法",
      description: [
        "补全：直接打字（如 \\sec、\\usepackage{ams），或输入 \\ 、{ 、@ ；↑↓ 选择，Enter/Tab 插入，Esc 关闭。",
        "跳转：鼠标悬停在 \\ref/\\cite 上出现链接，点一下跳到 \\label/\\bibliography 所在行。",
        "悬停：光标停在命令上，状态栏显示 texlab 的说明。",
        "PDF ⇄ 源码：双击右侧页面跳到源码；左侧光标所在的行/选区在页面上高亮。",
        "Ctrl+O 打开项目：选磁盘上的一个目录（.tex/图片等一并列入文件树）；主文件优先 main.tex，没有就选目录里唯一的 .tex，多个时弹列表让你选。Ctrl+S 保存当前文件（平时编辑后也会自动落盘），Ctrl+Shift+S 另存为，Ctrl+B 重建，Ctrl+Shift+B 清理重建，Ctrl+N 新建 .tex 文件。文件树里右键可删除文件。",
        "公式菜单：行内 / 行间 / equation / align 环境。先选中一段再点就把它包起来；不选就插入空模板，光标停在中间。工具菜单里切换引擎（Auto / pdfLaTeX / XeLaTeX）。",
      ].join("\n"),
      actions: [{ id: "ok", label: "好", role: "default" }],
      closeOnEscape: true,
    });
  const showAbout = () =>
    void AlertDialog.show({
      title: "关于 TesLaTex",
      description: [
        "TesLaTex — PhiTeX 增量 TeX 引擎的桌面实时预览。",
        `PhiTeX 1.0.4（进程内）· texlab 5.26.0（补全/跳转/诊断）· Native Shell 0.7.2`,
        `TeX 文件：${bundledTree() ? "内置可移植树" : "系统 TeX Live"}`,
        `工作区：${workspaceDir() || "（尚未打开）"}　主文件：${mainFile()}`,
      ].join("\n"),
      actions: [{ id: "ok", label: "好", role: "default" }],
      closeOnEscape: true,
    });
  const openTableGenerator = async () => {
    // 表格用 Tables Generator 网页版生成 LaTeX 源码，再用「粘贴」搬回来
    try {
      await engine.openUrl("https://www.tablesgenerator.com/");
    } catch (error) {
      note(`无法打开浏览器：${(error as Error).message}`);
    }
  };

  // ---- 命令表：应用菜单、窗口内菜单、onSelect 分发都从这一份生成（见 menuModel.ts）。
  // 之前「应用菜单 / 工具栏菜单 / switch 分发」各维护一份，已经漂移出过「有处理无入口」的死分支。
  const fileCommands = (): Command[] => [
    { id: "newProject", label: "新建项目…", run: () => void newProject() },
    { id: "new", label: "新建 .tex 文件", shortcut: "Ctrl+N", nsShortcut: "mod+n", run: () => void newFile() },
    { id: "open", label: "打开项目…", shortcut: "Ctrl+O", nsShortcut: "mod+o", separatorBefore: true, run: () => void openProject() },
    { id: "save", label: "保存", shortcut: "Ctrl+S", nsShortcut: "mod+s", run: () => void saveNow() },
    { id: "saveAs", label: "另存为…", shortcut: "Ctrl+Shift+S", nsShortcut: "mod+shift+s", run: () => void saveAs() },
    { id: "rebuild", label: "重建", shortcut: "Ctrl+B", nsShortcut: "mod+b", separatorBefore: true, run: () => engine.rebuild() },
    { id: "cold", label: "清理重建", shortcut: "Ctrl+Shift+B", nsShortcut: "mod+shift+b", run: () => engine.cold() },
    {
      id: "view",
      label: "视图",
      separatorBefore: true,
      items: [
        { id: "files", label: "文件树", checked: () => showFiles(), run: () => showFiles.update((v) => !v) },
        { id: "problems", label: "问题面板", checked: () => showProblems(), run: () => showProblems.update((v) => !v) },
        { id: "outline", label: "大纲", checked: () => showOutline(), run: () => showOutline.update((v) => !v) },
      ],
    },
    { id: "closeTab", label: "关闭标签页", separatorBefore: true, run: () => closeTab(current()) },
    { id: "close", label: "关闭窗口", shortcut: "Alt+F4", nsShortcut: "alt+f4", role: "close", run: () => currentWindow().close() },
  ];
  const insertCommands = (): Command[] => [
    { id: "table", label: "表格…", toolbarLabel: "表格…（在浏览器里打开 Tables Generator）", run: () => void openTableGenerator() },
  ];
  const formulaCommands = (): Command[] => formulaItems.map((f) => ({ id: `formula:${f.id}`, label: f.label, run: () => insertFormula(f.id) }));
  const helpCommands = (): Command[] => [
    { id: "prefs", label: "偏好设置…", shortcut: "Ctrl+,", nsShortcut: "mod+,", run: () => showPrefs.set(true) },
    { id: "usage", label: "编辑器用法", run: showHelp },
    { id: "about", label: "关于 TesLaTex", run: showAbout },
  ];
  const allCommands = (): Command[] => [...fileCommands(), ...insertCommands(), ...formulaCommands(), ...helpCommands()];

  // 应用菜单（Windows/Linux 上不显示，快捷键照常生效）；在 effect 里读 checked 信号，勾选会跟着更新。
  effect(() => {
    Menu.setApplicationMenu([
      { label: "文件", submenu: toAppMenuItems(fileCommands()) },
      { label: "插入", submenu: toAppMenuItems(insertCommands()) },
      { label: "公式", submenu: toAppMenuItems(formulaCommands()) },
      { label: "帮助", submenu: toAppMenuItems(helpCommands()) },
    ]);
  });

  // 工具栏 ▾ 切换当前文档的引擎：立刻重启引擎（不写默认值——默认值只给之后新建的文档）。
  const chooseEngine = (v: EngineName) => {
    if (v === engineName()) return;
    engineName.set(v);
    restartEngine();
  };
  // 偏好设置里改默认引擎：只写设置，当前文档不动。
  const chooseDefaultEngine = (v: EngineName) => {
    if (v === defaultEngine()) return;
    defaultEngine.set(v);
    void saveSettings();
  };
  // 工具栏菜单（MenuTrigger）与应用菜单共用同一张命令表；引擎下拉自己的 id 留在这里处理。
  const onMenuSelect = (id: string) => {
    if (id.startsWith("engine:")) return chooseEngine(id.slice(7) as EngineName);
    runCommand(allCommands(), id);
  };

  const exampleItems = [
    { id: "new", label: "New（空白文档）" },
    ...EXAMPLES.filter((e) => e.id !== "new").map((e) => ({
      id: e.id,
      label: `${e.title} — ${e.blurb}`,
    })),
  ];

  const render = () => (
    <Window id="main">
      <View class="flex-1 flex-col bg-background text-foreground">
        {/* 工具栏 */}
        <View class="flex-row items-center gap-2 border-b border-border bg-muted px-2 py-1">
          {/* 菜单栏：文件 / 插入 / 公式 / 帮助（弹出的菜单列在按钮正下方，不遮菜单栏文字） */}
          <MenuTrigger label="文件" items={toButtonItems(fileCommands())} onSelect={onMenuSelect} />
          <MenuTrigger label="插入" items={toButtonItems(insertCommands())} onSelect={onMenuSelect} />
          <MenuTrigger label="公式" items={toButtonItems(formulaCommands())} onSelect={onMenuSelect} />
          <MenuTrigger label="帮助" items={toButtonItems(helpCommands())} onSelect={onMenuSelect} />
          <View class="mx-1 h-4 w-px bg-border" />
          <MenuTrigger label="示例 ▾" items={exampleItems} onSelect={(id) => void loadExample(id)} />
          <View class="flex-row items-center gap-1.5 px-2">
            <View class={`h-2 w-2 rounded-full ${dotClass()}`} />
            <Text class={`text-xs ${hoverText() ? "text-blue-600" : statusClass()}`}>{hoverText() || statusText()}</Text>
            {/* 当前文档的引擎：点开切换。偏好设置里那个只改「新建文档的默认引擎」。 */}
            <MenuTrigger
              label={`${engineLabel(engineName())} ▾`}
              class="rounded px-1 py-0 text-xs text-muted-foreground hover:bg-accent"
              items={[
                { id: "engine:auto", label: "Auto (XeLaTeX)", checked: engineName() === "auto" },
                { id: "engine:pdflatex", label: "pdfLaTeX", checked: engineName() === "pdflatex" },
                { id: "engine:xelatex", label: "XeLaTeX", checked: engineName() === "xelatex" },
              ]}
              onSelect={onMenuSelect}
            />
            <Text class="text-xs text-muted-foreground">{bundledTree() ? "· 内置 TeX 树" : "· 系统 TeX Live"}</Text>
          </View>
          <View class="flex-1" />
          {/* 右侧：重建 / 清理重建 / 文件树 三个图标按钮（悬停 0.5 s 出文字提示）；「问题」「大纲」仍可从 文件 ▸ 视图 里开关 */}
          <Button
            accessibilityLabel="重建"
            tooltip={<View class="rounded border border-border bg-popover px-2 py-1 shadow"><Text class="text-xs">重建（Ctrl+B）</Text></View>}
            class="rounded p-1.5 hover:bg-accent"
            onPress={() => engine.rebuild()}
          >
            <Image src={rebuildIcon} class="h-4 w-4" style={{ objectFit: "contain" }} />
          </Button>
          <Button
            accessibilityLabel="清理重建"
            tooltip={<View class="rounded border border-border bg-popover px-2 py-1 shadow"><Text class="text-xs">清理重建（Ctrl+Shift+B）</Text></View>}
            class="rounded p-1.5 hover:bg-accent"
            onPress={() => engine.cold()}
          >
            <Image src={coldIcon} class="h-4 w-4" style={{ objectFit: "contain" }} />
          </Button>
          <Button
            selected={showFiles()}
            accessibilityLabel="文件树"
            tooltip={<View class="rounded border border-border bg-popover px-2 py-1 shadow"><Text class="text-xs">文件树</Text></View>}
            class="rounded p-1.5 hover:bg-accent"
            onPress={() => showFiles.update((v) => !v)}
          >
            <Image src={treeIcon} class="h-4 w-4" style={{ objectFit: "contain" }} />
          </Button>
        </View>

        <ResizablePanelGroup class="flex-1 min-h-0" handleClass="bg-border">
          {/* 文件树 */}
          <FileTreePanel
            visible={() => showFiles()}
            rootPath={rootPath}
            rootName={rootName}
            files={files}
            current={current}
            main={mainFile}
            expanded={expanded}
            rootOpen={rootOpen}
            onToggleRoot={() => rootOpen.update((v) => !v)}
            onOpen={(name) => void openFile(name)}
            onEntryMenu={fileTreeMenu}
            onBlankMenu={fileTreeBlankMenu}
            onMore={(anchor) => void openTreeMoreMenu(anchor)}
            onNewFile={() => void newFileIn("")}
            onNewFolder={() => void newDirIn("")}
            onRefresh={() => void refreshFiles()}
            onCollapseAll={() => void collapseAll()}
            onNewTex={() => void newFile()}
          />

          {/* 编辑器 */}
          <EditorArea
            loaded={loaded()}
            failText={status() === "failed" ? detail() : ""}
            tabs={openTabs}
            current={current}
            text={() => texts.get(current()) ?? ""}
            onChange={onChange}
            onSelectionChange={onSelectionChange}
            diagnostics={() => diagnosticsFor(current())}
            decorations={decorations}
            onCompletionRequest={onCompletionRequest}
            onDefinitionRequest={onDefinitionRequest}
            onHover={onHover}
            onHoverEnd={onHoverEnd}
            onOpen={(name) => void openFile(name)}
            onClose={closeTab}
            setRef={(r) => {
              editor = r;
            }}
            problemsOpen={showProblems()}
            problems={problems}
            onJump={jumpTo}
          />

          {/* 大纲 + PDF */}
          <PdfPanel
            url={url}
            build={build}
            status={status}
            detail={detail}
            outlineOpen={showOutline()}
            outlineItems={flatOutline}
            onWebViewError={note}
          />
        </ResizablePanelGroup>

        {/* 状态栏 */}
        <StatusBar notice={notice} workspace={workspaceLabel} />
      </View>
      {/* 偏选设置：模态框盖在整个窗口上 */}
      <PreferencesDialog
        open={showPrefs()}
        onOpenChange={(open) => showPrefs.set(open)}
        engine={() => defaultEngine()}
        chooseEngine={chooseDefaultEngine}
        projectRoot={() => projectRoot()}
        chooseProjectRoot={() => void pickProjectRoot()}
        flags={{ files: () => showFiles(), problems: () => showProblems(), outline: () => showOutline() }}
        setFlag={(k, v) => (k === "files" ? showFiles : k === "problems" ? showProblems : showOutline).set(v)}
      />
      {/* 「请输入名字」小对话框：文件树里新建目录 / 新建 .tex 文件时用 */}
      <Dialog
        open={promptState() !== null}
        onOpenChange={(e) => {
          if (!e.open) finishPrompt(null);
        }}
        closeOnEscape
        closeOnBackdropPress
        animation="fade"
        accessibilityLabel={promptState()?.title ?? "输入名字"}
        backdropClass="bg-black/40"
        class="h-full w-full items-center justify-center"
      >
        <View class="w-80 flex-col gap-3 rounded-lg border border-border bg-background p-5 shadow-xl">
          <Text class="text-base font-semibold">{promptState()?.title}</Text>
          <Input
            defaultValue={promptState()?.value ?? ""}
            onChange={(e) => {
              promptInput = e.value;
            }}
            class="h-9 w-full rounded border border-border px-2 text-sm"
          />
          <View class="flex-row justify-end gap-2">
            <Button class="rounded border border-border px-3 py-1 hover:bg-accent" onPress={() => finishPrompt(null)}>
              <Text class="text-sm">取消</Text>
            </Button>
            <Button class="rounded bg-primary px-3 py-1" onPress={() => finishPrompt(promptInput)}>
              <Text class="text-sm text-primary-foreground">{promptState()?.ok}</Text>
            </Button>
          </View>
        </View>
      </Dialog>
    </Window>
  );
  return render();
}

mount(App);
