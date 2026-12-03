// Compiles every example with `phitex build --engine xelatex` in a scratch
// directory and reports pages / errors / time for each.
// usage: node --experimental-strip-types tools/check-examples.mjs
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { pathToFileURL } from "node:url";

const mod = await import(pathToFileURL(path.resolve("examples.ts")).href);
const only = process.argv[2];
let bad = 0;
for (const ex of mod.EXAMPLES) {
  if (only && ex.id !== only) continue;
  const dir = mkdtempSync(path.join(tmpdir(), `phitex-ex-${ex.id}-`));
  for (const f of ex.files) writeFileSync(path.join(dir, f.name), f.text);
  const t0 = Date.now();
  const r = spawnSync("phitex", ["build", "main.tex", "--engine", "xelatex", "--color", "never", "--json"], { cwd: dir, encoding: "utf8", timeout: 180_000 });
  const ms = Date.now() - t0;
  let pages = "?", errors = [];
  for (const line of (r.stdout + "\n" + r.stderr).split("\n")) {
    try { const e = JSON.parse(line); if (e.event === "build") { pages = e.pages; errors = e.errors ?? []; } } catch {}
  }
  const log = existsSync(path.join(dir, "main.log")) ? readFileSync(path.join(dir, "main.log"), "utf8") : "";
  if (!r.status === 0 || errors.length || pages === "?") {
    bad++;
    console.log(`✗ ${ex.id.padEnd(10)} ${ms} ms pages=${pages} ${errors.slice(0, 2).join(" | ")}`);
    const m = log.match(/^! .*(\n(?:l\.\d+.*|.*\n){0,4})/m);
    if (m) console.log("   " + m[0].split("\n").slice(0, 5).join("\n   "));
    if (pages === "?") console.log("   " + (r.stdout + r.stderr).split("\n").filter(Boolean).slice(-3).join("\n   "));
  } else {
    console.log(`✓ ${ex.id.padEnd(10)} ${String(ms).padStart(6)} ms pages=${pages}`);
  }
  rmSync(dir, { recursive: true, force: true });
}
process.exit(bad ? 1 : 0);
