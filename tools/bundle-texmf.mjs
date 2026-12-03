// Builds a portable texmf tree (TeX Live's `texmf-dist` layout, only the files
// the examples and the formats actually read) for shipping next to phitex.exe:
//
//   <out>/bin/phitex.exe            SELFAUTOLOC
//   <out>/texmf-dist/web2c/texmf.cnf
//   <out>/texmf-dist/ls-R            (regenerated for the subset)
//   <out>/texmf-dist/{tex,fonts,bibtex,...}
//
// usage: node tools/bundle-texmf.mjs <texlive-root> <out-dir>
//   e.g. node tools/bundle-texmf.mjs D:\software\texlive\2025 ..\dist\texmf
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, copyFileSync, readFileSync, writeSync, existsSync, readdirSync, statSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const texlive = path.resolve(process.argv[2] ?? "D:\\software\\texlive\\2025");
const out = path.resolve(process.argv[3] ?? "dist/texmf");
const bin = path.join(texlive, "bin", "windows");
const dist = path.join(texlive, "texmf-dist").toLowerCase();
const varDir = path.join(texlive, "texmf-var").toLowerCase();

const mod = await import(pathToFileURL(path.resolve("examples.ts")).href);
const wanted = new Set(); // relative to texmf-dist
const fromVar = new Set(); // relative to texmf-var (maps / formats)
const missing = [];

const record = (engine, dir, args, label) => {
  const r = spawnSync(path.join(bin, `${engine}.exe`), ["-recorder", "-interaction=nonstopmode", "-halt-on-error", ...args], { cwd: dir, encoding: "utf8" });
  const fls = readdirSync(dir).find((f) => f.endsWith(".fls"));
  if (!fls) {
    console.log(`  ! ${label}: no .fls (${r.status}) in ${dir}: ${readdirSync(dir).join(", ")}\n    ${String(r.stdout).split("\n").filter(Boolean).slice(-3).join("\n    ")}`);
    return false;
  }
  let n = 0;
  for (const line of readFileSync(path.join(dir, fls), "utf8").split(/\r?\n/)) {
    if (!line.startsWith("INPUT ")) continue;
    const p = line.slice(6).trim().replace(/\//g, "\\");
    const lower = p.toLowerCase();
    if (lower.startsWith(dist + "\\")) {
      const rel = p.slice(dist.length + 1);
      if (!wanted.has(rel)) n++;
      wanted.add(rel);
    } else if (lower.startsWith(varDir + "\\")) {
      fromVar.add(p.slice(varDir.length + 1));
    } else if (lower.startsWith(texlive.toLowerCase() + "\\") && !lower.startsWith(dist) && !lower.startsWith(varDir)) {
      missing.push(p);
    }
  }
  console.log(`  ${label}: +${n} files`);
  return r.status === 0;
};

console.log("== formats");
for (const [engine, ini] of [["xelatex", "xelatex.ini"], ["pdflatex", "pdflatex.ini"]]) {
  const d = mkdtempSync(path.join(tmpdir(), "phitex-fmt-"));
  record(engine, d, ["-ini", "-etex", `-progname=${engine}`, "-jobname=" + engine, ini], `${engine}.fmt inputs`);
}

console.log("== examples");
for (const ex of mod.EXAMPLES) {
  const d = mkdtempSync(path.join(tmpdir(), `phitex-rec-${ex.id}-`));
  for (const f of ex.files) writeFileSync(path.join(d, f.name), f.text);
  const xe = record("xelatex", d, ["main.tex"], `${ex.id} (xelatex)`);
  if (!/ctex|fontspec/.test(ex.files[0].text)) record("pdflatex", d, ["main.tex"], `${ex.id} (pdflatex)`);
  if (!xe) console.log(`  ! ${ex.id}: xelatex exit != 0`);
}

// Chinese through the other routes users may try
for (const [name, text] of [
  ["cjkutf8", "\\documentclass{article}\\usepackage{CJKutf8}\\begin{document}\\begin{CJK}{UTF8}{gbsn}你好\\end{CJK}\\end{document}\n"],
  ["cjkfandol", "\\documentclass{article}\\usepackage{ctex}\\begin{document}你好，世界。\\end{document}\n"],
]) {
  const d = mkdtempSync(path.join(tmpdir(), `phitex-rec-${name}-`));
  writeFileSync(path.join(d, "main.tex"), text);
  record("xelatex", d, ["main.tex"], name);
}

console.log(`== ${wanted.size} files in texmf-dist, ${fromVar.size} in texmf-var`);

// XeTeX's recorder does not list the OpenType fonts it opens (they go through
// its own file lookups), so the font sets xelatex documents name are copied
// whole; the engines' `.ini` files are what phitex starts its format builds
// from (not read by the runs that use a prebuilt format).
const EXTRA_DIRS = [
  ["fonts/opentype/public/fandol", /\.(otf|ttf|ttc)$/i],
  ["fonts/opentype/public/lm", /\.(otf|ttf|ttc)$/i],
  ["tex/latex/tex-ini-files", /\.ini$/i],
  // Computer Modern at every size (the recorder only saw the sizes TeX Live's
  // own run happened to use) and ctex's font sets for every platform
  ["fonts/type1/public/amsfonts", /\.pfb$/i],
  ["fonts/tfm/public/amsfonts", /\.tfm$/i],
  ["fonts/tfm/public/cm", /\.tfm$/i],
  ["tex/latex/ctex/fontset", /\.def$/i],
];
for (const [d, keep] of EXTRA_DIRS) {
  const abs = path.join(dist, d);
  if (!existsSync(abs)) {
    console.log(`  ! no ${d} in this TeX Live`);
    continue;
  }
  const walk = (a, rel) => {
    for (const n of readdirSync(a)) {
      const p = path.join(a, n);
      const r = rel ? `${rel}\\${n}` : n;
      if (statSync(p).isDirectory()) walk(p, r);
      else if (keep.test(n)) wanted.add(r);
    }
  };
  walk(abs, d);
}
if (missing.length) console.log(`other TeX Live files read (not bundled): ${[...new Set(missing)].slice(0, 10).join(", ")}${missing.length > 10 ? " ..." : ""}`);

rmSync(out, { recursive: true, force: true });
let bytes = 0;
const byTop = {};
for (const rel of wanted) {
  const src = path.join(dist, rel);
  const dst = path.join(out, rel);
  mkdirSync(path.dirname(dst), { recursive: true });
  copyFileSync(src, dst);
  const size = statSync(dst).size;
  bytes += size;
  const top = rel.split("\\").slice(0, 3).join("/");
  byTop[top] = (byTop[top] ?? 0) + size;
}
// texmf.cnf comes with texmf-dist/web2c (recorded? it is read by kpathsea, not logged) — copy it explicitly
const cnfSrc = path.join(texlive, "texmf-dist", "web2c", "texmf.cnf");
mkdirSync(path.join(out, "web2c"), { recursive: true });
if (!existsSync(path.join(out, "web2c", "texmf.cnf"))) copyFileSync(cnfSrc, path.join(out, "web2c", "texmf.cnf"));

// texmf-var: the prebuilt formats and pdftex.map phitex preloads (TEXMFVAR = $TEXMFROOT/texmf-var)
const varOut = path.join(path.dirname(out), "texmf-var");
rmSync(varOut, { recursive: true, force: true });
for (const rel of fromVar) {
  const dst = path.join(varOut, rel);
  mkdirSync(path.dirname(dst), { recursive: true });
  copyFileSync(path.join(texlive, "texmf-var", rel), dst);
}
const lsR = (root) => {
  const lines = [];
  const walk = (abs, rel) => {
    const names = readdirSync(abs).sort((a, b) => a.localeCompare(b, "en"));
    const files = names.filter((n) => statSync(path.join(abs, n)).isFile() && n !== "ls-R");
    lines.push(`./${rel}:`, ...files);
    for (const n of names) if (statSync(path.join(abs, n)).isDirectory()) walk(path.join(abs, n), rel ? `${rel}/${n}` : n);
  };
  walk(root, "");
  writeFileSync(path.join(root, "ls-R"), lines.join("\n") + "\n");
};
lsR(out);
if (fromVar.size) lsR(varOut);

const mb = (n) => (n / 1048576).toFixed(1) + " MB";
console.log(`== copied ${wanted.size} files, ${mb(bytes)}`);
for (const [k, v] of Object.entries(byTop).sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`   ${mb(v).padStart(10)}  ${k}`);
if (fromVar.size) console.log(`texmf-var files read (maps etc.): ${[...fromVar].slice(0, 8).join(", ")}`);
