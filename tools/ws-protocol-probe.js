// Starts `phitex watch` on a scratch project, connects a SECOND client to the
// viewer's WebSocket (the first is the page itself) and exercises the ops the
// editor side of the app will use. Prints every message with a timestamp.
// usage: node ws-protocol-probe.js
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const dir = mkdtempSync(path.join(tmpdir(), "phitex-proto-"));
const tex = String.raw`\documentclass{article}
\usepackage{ctex}
\begin{document}
Hello protocol.
\section{One}
你好，世界。
\undefinedmacro
\end{document}
`;
writeFileSync(path.join(dir, "main.tex"), tex);

const child = spawn("phitex", ["watch", "main.tex", "--engine", "xelatex", "--json", "--color", "never"], { cwd: dir });
let wsUrl = "";
const t0 = Date.now();
const log = (s) => console.log(`[+${Date.now() - t0} ms] ${s}`);
let ws;
let id = 0;
const send = (op, extra = {}) => { const m = JSON.stringify({ id: ++id, op, ...extra }); ws.send(m); log(`sent ${m.slice(0, 120)}`); };

child.stdout.on("data", (b) => {
  for (const line of b.toString().split("\n")) {
    if (!line.trim()) continue;
    log(`phitex> ${line.slice(0, 200)}`);
    try { const e = JSON.parse(line); if (e.event === "viewer" && e.url) wsUrl = e.url; } catch {}
  }
});
child.stderr.on("data", (b) => log(`phitex! ${b.toString().trim().slice(0, 200)}`));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await wait(2500);
if (!wsUrl) { log("no viewer url"); child.kill(); process.exit(1); }
const u = new URL(wsUrl);
const wsAddr = `ws://${u.host}${u.pathname}ws`;
log(`connecting ${wsAddr}`);
ws = new WebSocket(wsAddr);
ws.onmessage = (m) => {
  const s = typeof m.data === "string" ? m.data : "<binary " + m.data.byteLength + ">";
  const full = s.startsWith('{"id":');
  log(`recv ${!full && s.length > 300 ? s.slice(0, 300) + " ..." : s}`);
};
ws.onclose = (e) => log(`close ${e.code} ${e.reason}`);
ws.onopen = async () => {
  send("open");
  send("info", { what: "built" });
  send("diagnostics");
  send("outline");
  await wait(1500);
  send("select", { file: "main.tex", start: tex.indexOf("Hello"), end: tex.indexOf("Hello") + 5 });
  await wait(500);
  // an edit pushed as the whole buffer (the editor's unsaved text)
  send("set_file", { file: "main.tex", text: tex.replace("Hello protocol.", "Hello protocol, edited over the wire.") });
  await wait(3000);
  send("diagnostics");
  send("outline");
  send("info", { what: "built" });
  await wait(1500);
  ws.close();
  child.kill();
  await wait(300);
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  process.exit(0);
};
setTimeout(() => { log("timeout"); child.kill(); process.exit(2); }, 30000);
