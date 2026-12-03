// PhiTeX viewer WebSocket probe: connects, sends requests, prints everything.
// usage: node ws-probe.js <ws-url> [requestJSON ...]
const url = process.argv[2];
const reqs = process.argv.slice(3);
const ws = new WebSocket(url);
const t0 = Date.now();
const log = (s) => console.log(`[+${Date.now() - t0} ms] ${s}`);
ws.onopen = () => {
  log("open");
  for (const r of reqs) { ws.send(r); log(`sent ${r}`); }
};
ws.onmessage = (m) => {
  const s = typeof m.data === "string" ? m.data : "<binary>";
  log(`recv ${s.length > 400 ? s.slice(0, 400) + " ..." : s}`);
};
ws.onerror = (e) => log(`error ${e.message ?? JSON.stringify(e)}`);
ws.onclose = (e) => log(`close ${e.code} ${e.reason}`);
setTimeout(() => { ws.close(); setTimeout(() => process.exit(0), 300); }, 8000);
