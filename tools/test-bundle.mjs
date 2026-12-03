// Verifies a bundle built by bundle-texmf.mjs the way a clean machine would see
// it: phitex.exe in <bundle>/bin/windows (TeX Live's depth, so that
// SELFAUTOPARENT is <bundle> and texmf.cnf's $TEXMFROOT resolves there), no TeX
// Live on PATH, a fresh phitex cache.
// Every example must build with xelatex; the ones without ctex also with pdflatex.
// usage: node --experimental-strip-types tools/test-bundle.mjs <bundle-dir>
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const bundle = path.resolve(process.argv[2] ?? "%TEMP%/phitex-bundle");
const exe = path.join(bundle, "bin", "windows", "phitex.exe");
const mod = await import(pathToFileURL(path.resolve("examples.ts")).href);
const env = {
  PATH: `${process.env.SystemRoot}\\System32;${process.env.SystemRoot}`,
  SystemRoot: process.env.SystemRoot,
  TEMP: process.env.TEMP,
  TMP: process.env.TEMP,
  USERPROFILE: process.env.USERPROFILE,
  LOCALAPPDATA: process.env.LOCALAPPDATA,
  APPDATA: process.env.APPDATA,
  PHITEX_CACHE_DIR: mkdtempSync(path.join(tmpdir(), "phitex-bundle-cache-")),
};
let bad = 0;
const t0 = Date.now();
for (const ex of mod.EXAMPLES) {
  const engines = [/ctex|fontspec/.test(ex.files[0].text) ? [] : ["pdflatex"], "xelatex"].flat();
  for (const engine of engines) {
    const d = mkdtempSync(path.join(tmpdir(), `phitex-bundle-${ex.id}-`));
    for (const f of ex.files) writeFileSync(path.join(d, f.name), f.text);
    const t = Date.now();
    const r = spawnSync(exe, ["build", "main.tex", "--engine", engine, "--color", "never"], { cwd: d, env, encoding: "utf8", timeout: 300_000 });
    const out = (r.stdout + r.stderr).split("\n").filter((l) => /error|failed|^done|pages/.test(l));
    const ok = r.status === 0 && !out.some((l) => /^error/.test(l));
    if (!ok) bad++;
    console.log(`${ok ? "✓" : "✗"} ${ex.id.padEnd(10)} ${engine.padEnd(8)} ${String(Date.now() - t).padStart(6)} ms  ${ok ? out[0]?.trim().slice(0, 80) ?? "" : out.slice(0, 3).join(" | ")}`);
    rmSync(d, { recursive: true, force: true });
  }
}
console.log(`-- ${bad ? `${bad} FAILED` : "all ok"} in ${((Date.now() - t0) / 1000).toFixed(0)} s (fresh cache)`);
process.exit(bad ? 1 : 0);
