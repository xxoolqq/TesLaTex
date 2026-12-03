// 探 texlab：initialize → didOpen → 补全 / hover / 定义 / 诊断。
//   node tools\texlab-probe.js [texlab.exe] [dir]
// 默认 texlab 在 vendor\texlab\texlab.exe，文档在 %TEMP%\texlab-probe\main.tex。
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const exe = process.argv[2] || path.join(__dirname, "..", "vendor", "texlab", "texlab.exe");
const dir = process.argv[3] || path.join(process.env.TEMP, "texlab-probe");
fs.mkdirSync(dir, { recursive: true });
const main = path.join(dir, "main.tex");
fs.writeFileSync(
  main,
  `% !TEX program = xelatex
\\documentclass{article}
\\usepackage{amsmath}
\\newcommand{\\foo}{bar}
\\begin{document}
\\section{Intro}
\\label{sec:intro}
See \\ref{sec:} and $\\alpha$.
\\textbf{bold}
\\usepackage{ams}
\\end{document}
`,
);
const child = spawn(exe, [], { cwd: dir, stdio: ["pipe", "pipe", "pipe"] });
child.stderr.on("data", (d) => process.stderr.write(`[stderr] ${d}`));

let buf = Buffer.alloc(0);
const pending = new Map();
const notes = [];
child.stdout.on("data", (d) => {
  buf = Buffer.concat([buf, d]);
  for (;;) {
    const i = buf.indexOf("\r\n\r\n");
    if (i < 0) break;
    const m = /Content-Length: (\d+)/i.exec(buf.slice(0, i).toString());
    const n = Number(m[1]);
    if (buf.length < i + 4 + n) break;
    const msg = JSON.parse(buf.slice(i + 4, i + 4 + n).toString());
    buf = buf.subarray(i + 4 + n);
    if (msg.id != null && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    } else if (msg.method) notes.push(msg);
  }
});
let id = 0;
const send = (method, params) => new Promise((res) => {
  const my = ++id;
  pending.set(my, res);
  const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: my, method, params }));
  child.stdin.write(`Content-Length: ${body.length}\r\n\r\n`);
  child.stdin.write(body);
});
const notify = (method, params) => {
  const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", method, params }));
  child.stdin.write(`Content-Length: ${body.length}\r\n\r\n`);
  child.stdin.write(body);
};
const uri = (p) => "file:///" + p.replace(/\\/g, "/").replace(/ /g, "%20");
const pos = (line, character) => ({ line, character });
const text = fs.readFileSync(main, "utf8");
const lineOf = (s) => text.split("\n").findIndex((l) => l.includes(s));
const colOf = (line, s) => text.split("\n")[line].indexOf(s) + s.length;

(async () => {
  const t0 = Date.now();
  const init = await send("initialize", {
    processId: null,
    rootUri: uri(dir),
    workspaceFolders: [{ uri: uri(dir), name: "probe" }],
    capabilities: {
      textDocument: {
        hover: { contentFormat: ["plaintext"] },
        completion: { completionItem: { snippetSupport: false, documentationFormat: ["plaintext"] } },
        definition: { linkSupport: true },
        publishDiagnostics: { relatedInformation: true },
        foldingRange: { lineFoldingOnly: true },
        semanticTokens: { requests: { full: { delta: false }, range: false }, tokenTypes: [], tokenModifiers: [], formats: [] },
      },
      workspace: { configuration: true, workspaceFolders: true },
    },
    initializationOptions: {},
  });
  console.log(`initialize ${Date.now() - t0} ms`, JSON.stringify(init.result.capabilities.completionProvider), "semanticTokens:", !!init.result.capabilities.semanticTokensProvider);
  notify("initialized", {});
  notify("textDocument/didOpen", { textDocument: { uri: uri(main), languageId: "latex", version: 1, text } });
  await new Promise((r) => setTimeout(r, 800));

  // 补全：\usepackage{ams|
  {
    const l = lineOf("\\usepackage{ams}");
    const r = await send("textDocument/completion", { textDocument: { uri: uri(main) }, position: pos(l, colOf(l, "\\usepackage{ams")) });
    const items = r.result.items || r.result || [];
    console.log(`completion(usepackage ams) ${items.length}:`, items.slice(0, 8).map((i) => i.label + (i.kind != null ? ` [${i.kind}]` : "")).join(" | "));
  }
  // 补全：\ref{sec:|
  {
    const l = lineOf("\\ref{sec:}");
    const r = await send("textDocument/completion", { textDocument: { uri: uri(main) }, position: pos(l, colOf(l, "\\ref{sec:")) });
    const items = r.result.items || r.result || [];
    console.log(`completion(ref sec:) ${items.length}:`, items.map((i) => i.label).join(" | "), JSON.stringify(items[0] || null).slice(0, 200));
  }
  // 补全：\begin{ite|
  {
    const l = lineOf("\\begin{document}");
    const r = await send("textDocument/completion", { textDocument: { uri: uri(main) }, position: pos(l, colOf(l, "\\begin{ite")) });
    const items = r.result.items || r.result || [];
    console.log(`completion(begin ite) ${items.length}:`, items.slice(0, 6).map((i) => i.label).join(" | "));
  }
  // hover：\textbf
  {
    const l = lineOf("\\textbf{bold}");
    const r = await send("textDocument/hover", { textDocument: { uri: uri(main) }, position: pos(l, colOf(l, "\\textbf") - 2) });
    console.log("hover(textbf):", JSON.stringify(r.result).slice(0, 200));
  }
  // 定义：\ref → \label
  {
    const l = lineOf("\\ref{sec:}");
    const r = await send("textDocument/definition", { textDocument: { uri: uri(main) }, position: pos(l, colOf(l, "\\ref{sec:}") - 2) });
    console.log("definition(ref):", JSON.stringify(r.result).slice(0, 200));
  }
  // 补全：输入 \sec 后
  {
    const l = lineOf("\\textbf{bold}");
    const r = await send("textDocument/completion", { textDocument: { uri: uri(main) }, position: pos(l, 1) });
    const items = r.result.items || r.result || [];
    console.log(`completion(\\t at line ${l}) ${items.length}:`, items.slice(0, 8).map((i) => i.label + `(${i.kind})`).join(" | "));
  }
  await new Promise((r) => setTimeout(r, 1200));
  const diags = notes.filter((n) => n.method === "textDocument/publishDiagnostics");
  console.log("diagnostics:", JSON.stringify(diags.map((d) => d.params.diagnostics)).slice(0, 400));
  console.log("other notifications:", [...new Set(notes.map((n) => n.method))].join(", "));
  await send("shutdown", {});
  notify("exit", {});
  child.on("exit", () => process.exit(0));
  setTimeout(() => child.kill(), 2000);
})();
