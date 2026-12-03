// 探 texlab 对某一篇现成文档的响应：initialize → didOpen(文件) → 补全 / hover / 定义，各计时。
//   node tools\texlab-probe-file.js <main.tex> [line] [character]
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const file = path.resolve(process.argv[2] || "main.tex");
const dir = path.dirname(file);
const line = Number(process.argv[3] || 4);
const character = Number(process.argv[4] || 6);
const exe = path.join(__dirname, "..", "vendor", "texlab", "texlab.exe");
const child = spawn(exe, [], { cwd: dir, stdio: ["pipe", "pipe", "pipe"] });
child.stderr.on("data", (d) => process.stderr.write(`[stderr] ${d}`));

let buf = Buffer.alloc(0);
const pending = new Map();
child.stdout.on("data", (d) => {
  buf = Buffer.concat([buf, d]);
  for (;;) {
    const i = buf.indexOf("\r\n\r\n");
    if (i < 0) break;
    const m = /Content-Length: (\d+)/i.exec(buf.slice(0, i).toString());
    const n = Number(m[1]);
    if (buf.length < i + 4 + n) break;
    const body = buf.slice(i + 4, i + 4 + n).toString();
    buf = buf.slice(i + 4 + n);
    const msg = JSON.parse(body);
    if (msg.id != null && msg.method) {
      const result = msg.method === "workspace/configuration" ? msg.params.items.map(() => null) : null;
      send({ jsonrpc: "2.0", id: msg.id, result });
      continue;
    }
    if (msg.method) continue; // 通知（诊断等）忽略
    const p = pending.get(msg.id);
    if (p) {
      pending.delete(msg.id);
      p(msg);
    }
  }
});
function send(msg) {
  const s = JSON.stringify(msg);
  child.stdin.write(`Content-Length: ${Buffer.byteLength(s)}\r\n\r\n${s}`);
}
let next = 1;
function request(method, params) {
  const id = next++;
  return new Promise((resolve) => {
    const t = Date.now();
    pending.set(id, (m) => resolve({ ms: Date.now() - t, m }));
    send({ jsonrpc: "2.0", id, method, params });
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        resolve({ ms: Date.now() - t, m: null });
      }
    }, 8000);
  });
}
const uri = "file:///" + file.replace(/\\/g, "/").replace(/ /g, "%20");

(async () => {
  const init = await request("initialize", {
    processId: null,
    rootUri: "file:///" + dir.replace(/\\/g, "/"),
    workspaceFolders: [{ uri: "file:///" + dir.replace(/\\/g, "/"), name: "probe" }],
    capabilities: {
      textDocument: {
        hover: { contentFormat: ["plaintext"] },
        completion: { completionItem: { snippetSupport: false, documentationFormat: ["plaintext"] } },
        definition: { linkSupport: true },
      },
      workspace: { configuration: true, workspaceFolders: true },
    },
    initializationOptions: {},
  });
  console.log(`initialize ${init.ms} ms`);
  send({ jsonrpc: "2.0", method: "initialized", params: {} });
  send({
    jsonrpc: "2.0",
    method: "textDocument/didOpen",
    params: { textDocument: { uri, languageId: "latex", version: 1, text: fs.readFileSync(file, "utf8") } },
  });
  await new Promise((r) => setTimeout(r, 300));
  const pos = { line, character };
  const c = await request("textDocument/completion", { textDocument: { uri }, position: pos });
  const items = c.m && c.m.result ? (Array.isArray(c.m.result) ? c.m.result : c.m.result.items) : null;
  console.log(`completion ${c.ms} ms → ${items ? items.length + " items" + (items[0] ? " e.g. " + items[0].label : "") : JSON.stringify(c.m)}`);
  const h = await request("textDocument/hover", { textDocument: { uri }, position: pos });
  console.log(`hover ${h.ms} ms → ${JSON.stringify(h.m).slice(0, 120)}`);
  const d = await request("textDocument/definition", { textDocument: { uri }, position: pos });
  console.log(`definition ${d.ms} ms → ${JSON.stringify(d.m).slice(0, 120)}`);
  child.kill();
  process.exit(0);
})();
