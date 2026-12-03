# TesLaTex（原名 PhiTeX Desk；阶段 3：进程内引擎 + 独立打包）

Native Shell（NSH）做桌面壳，**PhiTeX 引擎在应用进程内**（Rust crate 把 `phitex-cli` / `phitex-live` 当库用），对齐 <https://demo.phitex.org/> 的功能：
多文件工程、示例库、引擎切换、边打字边排版、PDF⇄源码双向同步、问题面板、大纲、构建耗时。

应用名 **TesLaTex**（`nsh.json` 的 `name`，打包出的 exe、窗口标题、开始菜单都用它），图标 `assets/icon.png`（1024×1024，`nsh.json` 的 `"icon"`；`nsh package` 会转成 `nsh\icon.ico` 并嵌进 exe）。原图只有 131 px，是用图片模型超清放大后重采样到 1024 的（`assets/icon-source-131px.png` 是原图）。应用 id 仍是 `com.example.phitex-desk`，**没改**：id 决定数据目录 `%APPDATA%\com.example.phitex-desk`，改了现有工作区就找不到了；要换成自己的域名前缀时记得把那个目录一起迁。

```
┌──────────┬──────────────────────────────┬──────────────────────────┐
│ 文件树    │ 标签页 · NSH Editor(多文件)    │ 大纲（hyperref 书签）      │
│ main.tex │  按键 40 ms → setFile ───────┐│ WebView：phitex viewer    │
│ 其它 .tex│  光标停 120 ms → cursor ──────┤│ 页面按词/行高亮 + 滚动定位    │
│ 图片/PDF │  问题面板：点一条 → 跳到那一行  ││ 双击 → source 事件 → 左侧光标 │
├──────────┴──────────────────────────────┤└──────────────────────────┘
│ 工具栏：文件 帮助 │ 示例 ▾ │ 引擎 Auto/pdfLaTeX/XeLaTeX │ 重建 │ 清理重建 │ ● 状态 · 构建N · ms · 页数 │ 文件树 问题 大纲 │
└──────────────────────────────────────────────────────────────────────┘
        App.tsx ──(import { Engine } from "phitex-desk-native")──▶ Rust：Engine 类
            线程 "phitex-desk"：Session（排版）+ View::start（viewer 的 HTTP strips / WebSocket）
```

## 运行

**普通用户：直接运行打包产物**（不需要安装 TeX Live、phitex 或 Node；只要系统有 WebView2 Runtime，Win10/11 一般自带）：

```
.nsh\out\TesLaTex\
├─ TesLaTex.exe             ← 双击这个（引擎已链接在里头）
├─ nsh\                      NSH 运行时 + 应用字节码
└─ phitex\                   可移植 TeX 文件树（不再是 phitex.exe）
   ├─ texmf-dist\             宏包/字体（LaTeX 内核、ctex、pgf/tikz、pgfplots、amsmath、hyperref、fandol 字体…）+ web2c\texmf.cnf
   └─ texmf-var\              pdftex.map 等
```

整个目录拷到任何位置都能跑。应用打开文档前把 `TEXMFCNF / TEXMFROOT / TEXMFDIST / TEXMFMAIN / TEXMFLOCAL / TEXMFSYSVAR / TEXMFSYSCONFIG`
设成 `<应用目录>\phitex\…`（kpathsea 先看环境变量，再看 texmf.cnf 里的 `$SELFAUTOPARENT`），所以不再要求 exe 在 `bin\windows\` 那一级深度。
首次编译某个引擎要先用 `.ini` 生成 format，约 10–20 s，之后 1–3 s。

**开发者：源码运行**

```powershell
# 前置：nsh 0.7.2（%LOCALAPPDATA%\nsh\bin）、Rust 1.100、TeX Live（kpathsea 自己找）、WebView2 Runtime；
#      nsh-core 等约 60 个 crate 要能离线拿到（本机 cargo 缓存里已有；首次 nsh check 约 7–17 min）
cd phitex-nsh
$env:CARGO_NET_OFFLINE = "true"   # 本机 crates.io 不可达时：别让 nsh 去 fetch（否则会卡住）
nsh run .                          # 开发宿主（debug，target\debug 约 8 GB）
cargo test --offline --manifest-path ext\phitex-desk-native\Cargo.toml   # 引擎端到端测试（tests/follow.rs）
```

开发模式热重载：改 `App.tsx` / `examples.ts` 即时生效；改 `ext/phitex-desk-native` 的 Rust 会重新链接宿主（约 1–3 min）；改 `nsh.json` 整体重载。
开发态没有随包的 TeX 树，引擎用系统 TeX Live。

## 打包

```powershell
pwsh tools\package.ps1 -BuildTree -Zip
#   -BuildTree  从本机 TeX Live（D:\software\texlive\2025，脚本内可改）重新提取可移植树 → %TEMP%\phitex-bundle
#   -Zip        额外压成 .nsh\out\TesLaTex-日期.zip
pwsh tools\test-packaged.ps1   # 以“干净 PATH + 全新缓存”启动打包产物并打印日志
```

三步：① `tools\bundle-texmf.mjs` 用 `-recorder` 记录 13 个示例编译时读过的每个文件，只复制这些（约 1000 个文件 / 61 MB）；② `nsh package --target windows`（release 构建宿主 + 引擎）；③ 把 `texmf-dist`、`texmf-var` 复制进输出目录。

实现要点（NSH 0.7.2 实测）：

- Rust/TSX 混合应用：`nsh.json` 的 `"dependencies": {"<crate>": {"path": "ext/<crate>"}}`，crate 里 `#[native_module("<crate>")]` 注册 `#[class]`，TSX `import { Engine } from "<crate>"`；`.nsh/types/<crate>.d.ts` 由 `nsh check` 从 Rust 的签名与文档注释生成。`nsh check` 会把 `.nsh/rust/` 下**所有目标**（android/ios/linux/macos/web/test）的 Cargo 工作区一起解析，依赖冲突在解析期就会炸——PhiTeX 上游把 `ureq` 钉在 `=3.5.0`，与 nsh-testing 的 `~3.5.2` 冲突，fork 里改成 `"3.5"`。
- Rust 类里不能直接开 `std::thread` 后用 `Callback` 回传：`Callback`/`Answer` 是 `Rc`，只能留在引擎线程。这里的做法：会话线程把事件写成 JSON 文本走 `std::sync::mpsc`，TSX 侧 `await engine.next()`，Rust 用 `nsh_core::blocking(|| rx.recv())` 在 tokio 阻塞线程上等（在 prelude 里，不是 `nsh_core::blocking`）。
- `import.meta.url` 在打包后是 `file:///…/<应用目录>/nsh/App.tsx`，`%20` 不解码、盘符前多一个 `/`——`App.tsx` 里手动解析出应用目录，随包 TeX 树按 `<应用目录>/phitex` 定位。
- 旧阶段的 `process.execute`/cmd.exe 转发/WS 客户端全部去掉；`nsh.json` 的 process 能力现在用不到（保留无害，可删）。`PHITEX_CACHE_DIR` 对进程内引擎直接生效，缓存在 `%LOCALAPPDATA%\phitex\cache`。
- 打包后 `nsh package` 每次删整个输出目录重建（树要之后复制）；运行中的目录被锁（os error 32）。

## 文件

| 文件 | 作用 |
| --- | --- |
| `App.tsx` | 全部 UI 与编排：工作区、`Engine` 事件泵、编辑器↔引擎、texlab 补全/跳转/hover、问题面板、大纲、布局 |
| `tex-highlight.ts` | TeX 语义着色：源码 → `EditorDecoration{range, token}`（声明/环境 keyword、`\section` 参数 title、`\ref/\cite/\label` 的键 string、注释、verbatim、数学模式数字） |
| `ext/phitex-desk-native/src/lib.rs` | 引擎宿主：`Engine` 类（open/setFile/closeFile/cursor/rebuild/cold/next/poll/close + openLsp/lsp/lspNotify）、会话线程（`Session` 构建 → `Built` → `View::built`；viewer 的 asks 用 `Edits::apply` 处理）、词/行字节范围、文件名解析、随包 TeX 树环境变量 |
| `ext/phitex-desk-native/src/lsp.rs` | LSP 客户端：spawn texlab、`Content-Length` 帧、请求/通知/服务器→客户端请求自动答 null、`publishDiagnostics` 转成应用的 `diagnostics` 事件 |
| `ext/phitex-desk-native/tests/follow.rs` | 端到端：构建 → `origins` 被唤醒并生成 → 光标 → `follow`/`select` 事件（范围与文件名） |
| `ext/phitex-desk-native/tests/lsp.rs` | 端到端：texlab 起来 → didOpen → 宏包补全 / `\ref` 定义 / 诊断事件（需要 `vendor/texlab/texlab.exe`） |
| `vendor/texlab/texlab.exe` | texlab 5.26.0（MIT，14.6 MB）：从 GitHub releases 下载 x86_64-windows.zip 解压；打包时复制到 `<out>\bin\texlab.exe` |
| `examples.ts` | 示例库（13 个），每个都用 `phitex --engine xelatex` 验证过可编译 |
| `nsh.json` | 能力：读写 `${dataDir}`、WebView 与网络访问 `127.0.0.1`；`dependencies` 指向 Rust crate |
| `tools/bundle-texmf.mjs` / `package.ps1` / `test-bundle.mjs` / `test-packaged.ps1` / `check-examples.mjs` | 可移植树提取、打包、验证 |
| `tools/ws-probe.js` | 连 viewer WS 发消息（viewer 地址看 `nsh run` 控制台或 app.log 的 `[phitex-desk] viewer …`） |
| `tools/texlab-probe.js` / `test-tex-highlight.mjs` | 用 Node 直接探 texlab 的补全/定义/诊断；跑一遍着色器并打印切出来的 token |
| `App.test.tsx` | 冒烟测试（`nsh test .`） |

工作区在 `%APPDATA%\com.example.phitex-desk\`（`process.dataDir`），首次运行写入 Article 示例；日志在 `%APPDATA%\com.example.phitex-desk\logs\app.log`。

## 引擎接口（TSX ⇄ Rust）

| 方向 | 调用 / 事件 | 说明 |
| --- | --- | --- |
| 编辑器 → 引擎 | `engine.open(dir, main, engine, bundle)` | 起会话线程，首次构建；`bundle` 为随包 TeX 树目录（开发态空串）。**注意**：线程里会 `set_current_dir(dir)`（PhiTeX 的路径都是项目目录相对的，和 `phitex watch` 一样） |
| | `engine.setFile(file, text)` / `closeFile(file)` | 编辑器缓冲区（不落盘）；其它文件写盘后 `closeFile` 让引擎重读 |
| | `engine.cursor(file, at, from, to)` | UTF-16 偏移；Rust 换成文件字节（origins 按字节计），算出词（光标所在词，否则行内最近的词）与行，调 `Viewer::follow`；有选区再调 `Viewer::select` |
| | `engine.rebuild()` / `cold()` | 重建 / 清理重建 |
| | `engine.openLsp(exe, root)` / `lspNotify(method, json)` / `await lsp(method, json)` | 语言服务器（texlab）：`open` 会把上一个关掉，所以每次 `open` 后重新拉起；编辑器打开/改动的文件用 didOpen / 整篇 didChange 同步给它 |
| 引擎 → 编辑器 | `await engine.next()` → JSON | `building{on,why}`、`built{ms,sinceMs,pages,errors,diagnostics,outline,…}`、`source{file,line,col}`（页面双击）、`select{file,from,to}`（页面拖选）、`diagnostics{file,items}`（texlab 的快速诊断）、`note`、`failed`、`closed` |

## 编辑器：着色与语言服务器

- **着色**：NSH `Editor` 的内置 `language="tex"` 之上，再叠一层 `decorations`（`tex-highlight.ts`，约 100 行切词器，1 KB 源码 0.1 ms）：`\documentclass \usepackage \newcommand`、`\begin/\end`、`\section` 等 keyword；它们的第一个必选参数按类别给 title / string / attr；`\ref \cite \label \url` 是 attr，键是 string；其它控制序列 built；`%` 注释、verbatim/lstlisting 环境、`\verb|x|` string；数学模式里的数字 number。不展开宏、不跟踪 `\catcode`，够看。
- **texlab**：补全（`onCompletionRequest` → `textDocument/completion` → `presentCompletions`，触发字符 `\ { @`）、跳定义（Ctrl 悬停画下划线 / Ctrl+点击 / F12 → `textDocument/definition`，texlab 给的是 LocationLink，用 `targetSelectionRange` 定到 `\label` 本身）、hover（目前只把 `contents` 显示在状态栏，没做浮层）。它的诊断（未定义引用、未使用标签…）作为 warning/info 并入问题面板，前缀 `[texlab]`；**错误状态仍只由 phitex 的构建结果决定**。
- 分工：光标→PDF 高亮、编译错误、大纲仍是 phitex 的；texlab 不编译（默认 `build.onSave=false`、chktex 关）、不跑 forwardSearch，不会和引擎抢 aux/pdf。texlab 的 `\ref{` 补全直接解析工作区里的 `\label`（含未保存的缓冲区），不需要再从 aux 补一层。
- 坑：LSP 客户端能力里 `semanticTokens` 一旦声明就必须带 `requests/tokenTypes/tokenModifiers/formats`（texlab 用 serde 严格校验，少一个字段直接 `Error: missing field …` 退出）；`semanticTokens` 其实不支持（`capabilities.semanticTokensProvider` 为空），所以高亮不走 LSP。texlab 自己定位 TeX 树（内嵌 kpathsea，`TEXMFCNF` 环境变量对它不起作用）：没装 TeX Live 的机器上宏包名补全可能为空，但 `\ref`/`\cite`/`\begin` 的补全和跳转不受影响。`\begin{ite` 这类环境名补全 texlab 给得很少（只认文档和宏包里 `\newenvironment` 过的）。
- 坑：编辑器的 `EditorPosition{line, column}` 不能原样发给 LSP（要 `{line, character}`），texlab 收到不合规报文不回错误、直接不回包，表现为"补全不弹"。所有请求统一经 `toLspPosition()`；排查过程见 `phitex.md` §3b.8（`PHITEX_LSP_TRACE=1` 可把每帧写进 `%TEMP%\phitex-lsp-trace.log`）。
- 坑：**打包版启动子进程会弹终端窗口**（打开文件时闪一个黑窗口、标签是工作区路径，texlab 的还会常驻）。原因：打包版是 GUI 子系统、没有自己的控制台，Windows 就给每个控制台程序（`fc-list` 枚举字体、`\write18` 的 cmd、texlab）新开一个终端；`nsh run` 的开发宿主自带控制台所以看不到。修法：所有 spawn 加 `CREATE_NO_WINDOW`（0x08000000）——`lsp.rs` 的 texlab，以及 PhiTeX fork 里新增的 `crates/cli/src/quiet.rs`（`quiet::command()`），用在 `xefonts.rs` fc-list、`shell.rs`、`view.rs`、`editor.rs`。验证：用 EnumWindows 看 texlab/conhost 没有可见窗口。

## 菜单栏：文件 / 帮助

- 两套并存：`Menu.setApplicationMenu(...)`（`nsh/desktop`，放在 `effect` 里随 `showFiles/showProblems/showOutline` 信号刷新勾选）——macOS 上是系统菜单栏，Windows/Linux 上 0.7.2 **不显示**（挂在隐藏的 app host 上，只有快捷键 Ctrl+N / Ctrl+O / Ctrl+B / Ctrl+Shift+B / Alt+F4 生效）；所以工具栏最左再画「文件」「帮助」「示例」三个入口（App.tsx 的 `MenuTrigger`：一个带 ref 的 `Button`，按下后 `ref.measure()` 拿到按钮在窗口里的位置，再 `Menu.popup(items, {x, y: 底边+2})` 把平台自己的上下文菜单弹在按钮**正下方**，支持子菜单和勾选，不显示快捷键列——快捷键写在标签末尾）。
- 坑：`nsh/base` 的 `MenuButton` 在桌面上把菜单弹在**指针处**（不给位置参数），菜单左上角正压在菜单栏文字上，所以改成了自己定位的 `MenuTrigger`；`Bounds` 的高度是 `bounds.size.height`，不是 `bounds.height`。
- 文件：新建 .tex 文件、**打开…（Ctrl+O）**、**保存（Ctrl+S）**、**另存为…（Ctrl+Shift+S）**、视图 ▸（文件树 / 问题面板 / 大纲，可勾选）、重建、清理重建、关闭标签页、关闭窗口（`currentWindow().close()`）。帮助：编辑器用法、关于（`AlertDialog.show`，系统原生对话框，Windows 上没有输入框但文本正常）。
- **偏好设置**（帮助 ▸ 偏好设置… / 应用菜单快捷键 Ctrl+,）：`nsh/base` 的 `Dialog` 模态框（`open` + `onOpenChange`，`closeOnEscape` / `closeOnBackdropPress`，`backdropClass="bg-black/40"`，弹窗本体用 `class` 定尺寸），布局照 Typora：左栏 `Input`「查找…」+ 分类列表（通用 / 外观 / 编辑器 / 导出），右栏分类标题 + 一行一项（`PrefRow`：粗体标签、一句说明、控件）。查找有字时按分类列出所有命中的项（按标签关键字匹配）。目前内容：通用 → 排版引擎（Auto / pdfLaTeX / XeLaTeX，从原「工具」菜单移来）；外观 → 显示文件树 / 问题面板 / 大纲；编辑器、导出 待补充。「插入」菜单（原「工具」改名）暂时只有一个置灰占位项。坑：NSH 的 `Radio` / `Checkbox` 只有行为没有外观，圆点和方框要用 `View` 自己画；TSX 里 **不支持 `key` 属性**（会报 TS2322）。公式：行内 `$…$`、行间 `\[…\]`、equation / equation* / align / align*——`insertFormula(kind)`：取主选区，有选区就用 `editor.edit()` 把它包起来并保持选中里面的内容，没选区就插入空模板、光标停在中间（align 放一个 `& ` 占位）；环境类前后若同一行还有别的字会自动补换行；文档里没有 `\usepackage{…amsmath}` 时选 align 会在状态栏提示。坑：`MenuTrigger` 的 `items` 是渲染时的快照，带 `checked` 的菜单数组要写成函数（`fileMenuItems()`）每次渲染重新生成，否则勾选不随 signal 变。工具栏右侧只剩一个「文件树」图标开关（`assets/tree.png` + `tree@1.5x.png` + `tree@2x.png`，NSH 按屏幕像素比挑，`Image` 配 `h-4 w-4` + `objectFit: "contain"`）；「问题」「大纲」按钮已删，面板开关在 文件 ▸ 视图。
- 保存 / 另存为：平时编辑后 0.5 s（其它文件）/ 1.5 s（主文件）自动落盘，「保存」是把当前标签页立刻写盘（清掉定时器）；「另存为」用 Rust 侧 `Engine.pickSaveFile(title, dir, name)`（comdlg32 `GetSaveFileNameW`，预填当前文件名，覆盖由系统确认）取路径，写完后：同目录 → 加进文件树并切到新文件；别的目录 → `openWorkspace` 切过去，新文件成为主文件。坑：从完整路径拆目录时，盘符根目录要保留斜杠（`D:/`）——单独的 `D:` 在 Windows 上是「D 盘的当前目录」而不是根目录，曾让存在 `D:\` 根下的文件读不到、文件树为空（`splitPath()` 统一处理）。另外文件树只列 .tex/.bib/.sty/.cls/.cfg/.txt/.md、图片、PDF 和文件夹，别的文件不显示。
- **打开磁盘上已有的 .tex**（`打开…` / Ctrl+O）：Rust 侧 `Engine.pickFile(title, dir)` 用 comdlg32 的 `GetOpenFileNameW`（`ext/phitex-desk-native/src/dialog.rs`，`windows-sys` 的 `Win32_UI_Controls_Dialogs` 特性，版本钉死 0.61.2 离线可编；对话框在 `blocking` 线程里跑，窗口不会卡）弹出系统文件对话框，拿到**完整路径**。TSX 侧 `openWorkspace(dir, name)`：该文件所在目录成为工作区、该文件成为主文件（`dataDir`/`mainName` 由 const 改为 `let`），编辑器/文件树/诊断清空，引擎和 texlab 以新目录重启；上一个工作区没落盘的编辑先写回去。示例库永远写进宿主数据目录，不会覆盖「打开」进来的外部工程。
  - 为什么不用 `Picker.pickFiles`：它只给字节和文件名、不给路径，而文档要从它自己的目录编译（`\input`、图片、`.bib` 都在旁边）。
  - 能力：`nsh.json` 的 `fs.read` 扩到 `${dataDir}`、`${homeDir}`、`C:\`、`D:\`，`fs.write` 扩到 `${dataDir}`、`${homeDir}`、`D:\`（NSH 的 fs 根只认目录前缀，不支持通配；`${homeDir}` 是宿主锚点）。其它盘要再往 nsh.json 里加；只读目录下编辑能编译但落盘会提示「写入失败」。
  - 坑：改 `nsh.json` 的能力后 **`nsh run` 热重载不会重新读能力**，要重启开发宿主；`#[class]` 的方法第一个参数不叫 `this`（如 `_this`）会被生成为静态方法（`Engine.pickFile`），TSX 里调实例方法就报 TS2576。
- **文件树的右键菜单**：每一行 `onContextMenu` → `Menu.popup(items, e.pagePosition)`（系统上下文菜单），项目：关闭标签页（已打开时）、删除。删除先弹 `AlertDialog.show`（取消 / 删除，`role: "destructive"`）确认，再从磁盘删；主文件不可删（引擎靠它编译，菜单项置灰）。坑：NSH 的 `fs/promises` 只有 `unlink`/`rmdir`，没有递归的 `rm`，文件夹用 `readdir(withFileTypes)` 自己递归；`AlertDialog.show` 的返回值是 `{ action, value }`。

页面高亮的流程（`crates/cli/viewer/viewer.js`）：收到 `follow` 后在**已缓存字形**的页里按 `g.file === file && 字节范围相交` 找字形画高亮框；字形缓存来自页面主动发的 `origins` op，引擎线程被 `on_ask` 唤醒后用 `Session::page_origins` 生成并 `put_origins`。所以：首次构建后页面要先把各页字形拿齐，高亮才会命中；`files[0]` 这类宏生成的文字落在宏定义处。

## 示例库

`示例 ▾` 选一项 → 再点一次确认（会覆盖**宿主数据目录**的 `main.tex`；若当前是「打开」进来的外部工作区，会先切回数据目录再载入，不碰外部工程）。改完用 `node --experimental-strip-types tools/check-examples.mjs` 验证。

> 本机 TeX Live 2025 的 pgfplots 解析**空格分隔**的坐标点会失败，示例里坐标点用逗号分隔 `(0,0)`。

## 中文与宏包

| 路线 | 结果 |
|---|---|
| pdflatex + `\usepackage{ctex}` | ❌ fandol / `fontset=windows` 都找不到字体文件 |
| **xelatex + `\usepackage{ctex}`** | ✅ Fandol 宋体 CID Type 0C 嵌入 |

示例首行都写了 `% !TeX program = xelatex`，引擎选 **Auto** 时 Rust 侧读 magic comment（前 20 行 `% !TEX program = …` / `% !TEX ts-program = …`），否则 pdflatex；切换引擎会关掉会话线程重开。

## 已知限制 / 下一步

- 双向同步都走进程内：PDF 双击 → `source` 事件跳转（只处理 `main.tex`）；光标 → `follow`/`select` 高亮。只对主文件做光标同步（`\input` 的文件在标签页里编辑时光标不发）。
- 引擎不再有磁盘监听（那是 `phitex watch` 的一部分）：外部改了文件要点“重建”。
- 大纲来自 hyperref 书签：文档要 `\usepackage{hyperref}` 且至少有一个 `\section`。
- 示例目前都是单文件；demo 的"多文件 + 上传图片"待做（NSH 还没有文件选择对话框 API）。
- 没有版本对比（compare）、审阅（review/blame）——viewer 自带这些面板，在 WebView 里按 `⋯` 可见。
- `nsh.json` 的 id 还是占位 `com.example.phitex-desk`；发布前换成自己的域名。
- 捆绑树只含 13 个示例用到的宏包/字体；用别的宏包会报找不到文件——用 `-BuildTree` 在 `bundle-texmf.mjs` 的示例列表里加上你的文档再提取。
- 打包产物：`TesLaTex.exe` 81 MB（含引擎）+ `bin\texlab.exe` 14.6 MB，整个目录约 167 MB，zip 约 82 MB；全新缓存下第一次冷构建约 18 s（先生成 fmt/字体缓存），之后 2–3 s。
- hover 浮层没做（texlab 的 hover 只显示在状态栏）；texlab 找不到时不影响其它功能，只在控制台打一行 `texlab 未启动`。
