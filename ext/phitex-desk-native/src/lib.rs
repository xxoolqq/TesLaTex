//! PhiTeX Desk's engine, in process: a PhiTeX document session (the CLI's
//! machine pieces as a library, as `phitex watch` runs them) on a thread of
//! its own, serving the live viewer's page to the app's WebView
//! (`phitex_cli::view::View`: the HTTP strips and the WebSocket the page
//! talks to), and the editor's cursor shown on the pages (`Viewer::follow`,
//! `Viewer::select`: what an editor gets over LSP, here as a call).
//!
//! What the TSX app sees is [`Engine`]: `open` a document, give the engine
//! the editor's buffers (`set_file`), the cursor (`cursor`), read its
//! events (`next`: a JSON text each).

use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use nsh_core::prelude::*;
use phitex_cli::session::{Session, Status, pdf_date};
use phitex_cli::tex::Files;
use phitex_cli::view::View;
use phitex_live::panics::catch;
use phitex_live::session::Job;
use phitex_live::tex::engine;
use phitex_live::view::{Ask, Built};
use phitex_live::watch::{Applied, Edits, ViewFile, diagnostics, viewer_pdf};
use serde_json::{Value, json};

#[doc(hidden)]
pub mod lsp;
use lsp::Lsp;
#[doc(hidden)]
pub mod dialog;

/// What `App.tsx` imports from `phitex-desk-native`.
#[native_module("phitex-desk-native")]
fn native(registry: &mut Registry) {
    registry.class::<Engine>();
}

/// A request to the engine thread.
#[doc(hidden)]
pub enum Cmd {
    /// The editor's buffer of a file (none: the file as on disk again).
    SetFile { file: String, text: Option<String> },
    /// The editor's cursor: UTF-16 offsets into the buffer.
    Cursor { file: String, at: usize, from: usize, to: usize },
    Rebuild,
    Cold,
    /// A browser asked the watch for something: take its asks.
    Drain,
    Close,
}

/// The document's last build, as the viewer keeps it.
#[derive(Default)]
struct Last {
    pdf: Option<Arc<[u8]>>,
    hashes: Vec<u64>,
}

/// PhiTeX in process: a document's session and its live viewer.
#[class]
pub struct Engine {
    tx: Option<Sender<Cmd>>,
    rx: Arc<Mutex<Receiver<String>>>,
    url: String,
    /// The events' sending end, for the language server's diagnostics.
    ev: Option<Sender<String>>,
    /// The language server (texlab), when started.
    lsp: Option<Arc<Lsp>>,
}

#[class]
impl Engine {
    /// An engine with no document.
    pub fn new() -> Self {
        Engine {
            tx: None,
            rx: Arc::new(Mutex::new(channel::<String>().1)),
            url: String::new(),
            ev: None,
            lsp: None,
        }
    }

    /// The live viewer page's address (empty before `open`).
    #[getter]
    pub fn url(&self) -> String {
        self.url.clone()
    }

    /// Opens the document `main` (a name from `dir`) with `engine`
    /// (`auto`: the file's `% !TEX program`, else pdflatex); its TeX files
    /// from `bundle` (the portable texmf tree's folder; empty: TeX Live as
    /// `phitex` finds it). The first build runs; resolves with the viewer up.
    pub async fn open(
        this: Instance<Engine>,
        dir: String,
        main: String,
        engine: String,
        bundle: String,
    ) -> Result<(), String> {
        this.with_mut(Engine::close);
        let (tx, cmds) = channel::<Cmd>();
        let wake = tx.clone();
        let (ev, events) = channel::<String>();
        let ev_thread = ev.clone();
        let (done, opened) = channel::<Result<String, String>>();
        let dir = PathBuf::from(dir);
        let bundle = if bundle.is_empty() {
            None
        } else {
            Some(PathBuf::from(bundle))
        };
        std::thread::Builder::new()
            .name("phitex-desk".into())
            .spawn(move || run(dir, main, engine, bundle, cmds, wake, ev_thread, done))
            .map_err(|e| format!("the engine's thread: {e}"))?;
        this.with_mut(|e| {
            e.tx = Some(tx);
            e.rx = Arc::new(Mutex::new(events));
            e.url = String::new();
            e.ev = Some(ev);
        });
        let url = blocking(move || {
            opened
                .recv()
                .unwrap_or_else(|_| Err("the engine's thread is gone".into()))
        })
        .await
        .map_err(|e| e.to_string())??;
        this.with_mut(|e| e.url = url);
        Ok(())
    }

    /// Closes the document: the engine thread ends and the viewer with it
    /// (and the language server, should it run).
    pub fn close(&mut self) {
        if let Some(tx) = self.tx.take() {
            let _ = tx.send(Cmd::Close);
        }
        self.url.clear();
        self.close_lsp();
    }

    /// Starts the language server `exe` with `root` (the project's folder)
    /// as its workspace, beside the open document. Its diagnostics come as
    /// `diagnostics` events (`source: "texlab"`). Resolves when it is ready.
    pub async fn open_lsp(this: Instance<Engine>, exe: String, root: String) -> Result<(), String> {
        this.with_mut(Engine::close_lsp);
        let ev = this.with(|e| e.ev.clone());
        let started = blocking(move || {
            let ev = ev.ok_or("open a document first")?;
            Lsp::start(&exe, &root, ev).map(Arc::new)
        })
        .await
        .map_err(|e| e.to_string())??;
        this.with_mut(|e| e.lsp = Some(started));
        Ok(())
    }

    /// Stops the language server.
    pub fn close_lsp(&mut self) {
        if let Some(lsp) = self.lsp.take() {
            std::thread::Builder::new()
                .name("texlab-stop".into())
                .spawn(move || lsp.stop())
                .ok();
        }
    }

    /// Whether the language server runs.
    #[getter]
    pub fn has_lsp(&self) -> bool {
        self.lsp.is_some()
    }

    /// The platform's "open file" dialog (Windows: comdlg32's
    /// `GetOpenFileNameW`), starting in `dir`. Resolves with the chosen
    /// LaTeX document's full path, or `""` when the user cancelled. The
    /// dialog runs off the JS thread, so the window keeps repainting.
    pub async fn pick_file(this: Instance<Engine>, title: String, dir: String) -> Result<String, String> {
        let _ = &this;
        blocking(move || match dialog::pick_open_file(
            &title,
            &dir,
            &[("LaTeX 文档", "*.tex;*.ltx"), ("BibTeX", "*.bib"), ("所有文件", "*.*")],
            "tex",
        ) {
            Ok(Some(p)) => Ok(p),
            Ok(None) => Ok(String::new()),
            Err(e) => Err(e),
        })
        .await
        .map_err(|e| e.to_string())?
    }

    /// The platform's "open folder" dialog (Windows: `IFileOpenDialog` with
    /// `FOS_PICKFOLDERS`), starting in `dir`. Resolves with the chosen
    /// project folder's full path, or `""` when the user cancelled. The
    /// dialog runs off the JS thread, so the window keeps repainting.
    pub async fn pick_folder(this: Instance<Engine>, title: String, dir: String) -> Result<String, String> {
        let _ = &this;
        blocking(move || match dialog::pick_folder(&title, &dir) {
            Ok(Some(p)) => Ok(p),
            Ok(None) => Ok(String::new()),
            Err(e) => Err(e),
        })
        .await
        .map_err(|e| e.to_string())?
    }

    /// Opens `url` in the default browser (the shell's own "open"; no
    /// process of ours is started, so no console window appears).
    pub fn open_url(this: Instance<Engine>, url: String) -> Result<(), String> {
        let _ = &this;
        dialog::open_url(&url)
    }

    /// Shows `path` in the platform's file manager (Windows: Explorer —
    /// a folder opens as a window, a file is selected in its folder).
    pub fn reveal_in_explorer(this: Instance<Engine>, path: String) -> Result<(), String> {
        let _ = &this;
        dialog::reveal_in_explorer(&path)
    }

    /// The platform's "save as" dialog, starting in `dir` with `name`
    /// prefilled. Resolves with the chosen full path, or `""` when
    /// cancelled. The platform asks before an existing file is overwritten.
    pub async fn pick_save_file(this: Instance<Engine>, title: String, dir: String, name: String) -> Result<String, String> {
        let _ = &this;
        blocking(move || match dialog::pick_save_file(
            &title,
            &dir,
            &name,
            &[("LaTeX 文档", "*.tex;*.ltx"), ("BibTeX", "*.bib"), ("所有文件", "*.*")],
            "tex",
        ) {
            Ok(Some(p)) => Ok(p),
            Ok(None) => Ok(String::new()),
            Err(e) => Err(e),
        })
        .await
        .map_err(|e| e.to_string())?
    }

    /// A notification to the language server (`params`: a JSON text).
    pub fn lsp_notify(&self, method: String, params: String) -> bool {
        self.lsp.as_ref().is_some_and(|l| {
            serde_json::from_str::<Value>(&params)
                .map_or(false, |p| l.notify(&method, p).is_ok())
        })
    }

    /// A request to the language server (`params`: a JSON text): its answer
    /// (a JSON text, `"null"` for none). Fails when no server runs.
    pub async fn lsp(this: Instance<Engine>, method: String, params: String) -> Result<String, String> {
        let lsp = this.with(|e| e.lsp.clone());
        let Some(lsp) = lsp else {
            return Err("no language server".into());
        };
        let p = serde_json::from_str::<Value>(&params).map_err(|e| format!("params: {e}"))?;
        blocking(move || lsp.request(&method, p)).await.map_err(|e| e.to_string())?
    }

    /// Gives `file` (a name from the project's folder) the editor's buffer
    /// `text` as its version: the next build is an edit of it (the file on
    /// disk is not read until `closeFile`).
    pub fn set_file(&self, file: String, text: String) -> bool {
        self.send(Cmd::SetFile {
            file,
            text: Some(text),
        })
    }

    /// Forgets the editor's buffer of `file`: the file as on disk again.
    pub fn close_file(&self, file: String) -> bool {
        self.send(Cmd::SetFile { file, text: None })
    }

    /// The editor's cursor at UTF-16 offset `at` of `file`'s buffer, its
    /// selection `from..to` (equal: none): the word (else the line) marked on
    /// the pages, scrolled to when the line changed; the selection's glyphs
    /// marked on every page.
    pub fn cursor(&self, file: String, at: f64, from: f64, to: f64) -> bool {
        self.send(Cmd::Cursor {
            file,
            at: at.max(0.0) as usize,
            from: from.max(0.0) as usize,
            to: to.max(0.0) as usize,
        })
    }

    /// Builds again (every file checked).
    pub fn rebuild(&self) -> bool {
        self.send(Cmd::Rebuild)
    }

    /// Builds again from nothing (the session's build dropped).
    pub fn cold(&self) -> bool {
        self.send(Cmd::Cold)
    }

    /// The events waiting, oldest first (JSON texts; none: empty).
    pub fn poll(&self) -> Vec<String> {
        let mut out = Vec::new();
        let rx = self.rx.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        while let Ok(e) = rx.try_recv() {
            out.push(e);
        }
        out
    }

    /// The next event (a JSON text): `building`, `built` (its diagnostics
    /// and the outline), `source` (a double-click on the pages: a place to
    /// show in the editor), `select` (a selection made on the pages), `note`,
    /// `failed`, `closed`.
    pub async fn next(this: Instance<Engine>) -> Result<String, String> {
        let rx = this.with(|e| e.rx.clone());
        blocking(move || {
            rx.lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .recv()
                .map_err(|_| "the engine is closed".to_owned())
        })
        .await
        .map_err(|e| e.to_string())?
    }

    fn send(&self, cmd: Cmd) -> bool {
        self.tx
            .as_ref()
            .is_some_and(|tx| tx.send(cmd).is_ok())
    }
}

/// The engine thread: the document's session and its viewer, until `Close`.
#[doc(hidden)]
pub fn run(
    dir: PathBuf,
    main: String,
    engine_name: String,
    bundle: Option<PathBuf>,
    cmds: Receiver<Cmd>,
    wake: Sender<Cmd>,
    ev: Sender<String>,
    done: Sender<Result<String, String>>,
) {
    let tell = |v: Value| {
        let _ = ev.send(v.to_string());
    };
    if let Some(b) = &bundle {
        point_kpathsea(b);
    }
    // (PhiTeX's paths are the project's, as `phitex watch` sees them: run there)
    if let Err(e) = std::env::set_current_dir(&dir) {
        let _ = done.send(Err(format!("{}: {e}", dir.display())));
        return;
    }
    let path = dir.join(&main);
    let jobname = path
        .file_stem()
        .map_or_else(|| "main".into(), |s| s.to_string_lossy().into_owned());
    let view = match View::start(None, None, &path) {
        Ok(v) => v,
        Err(e) => {
            let _ = done.send(Err(format!("the viewer's server: {e}")));
            return;
        }
    };
    {
        let root = dir.clone();
        view.viewer()
            .on_read(Box::new(move |file: &str| std::fs::read(root.join(file)).ok()));
    }
    // (the pages' double-click and selection reach the editor as events)
    {
        let ev = ev.clone();
        view.on_source(Box::new(move |file: &str, line: usize, col: usize| {
            let _ = ev.send(
                json!({"type": "source", "file": file, "line": line, "col": col}).to_string(),
            );
            true
        }));
    }
    {
        let ev = ev.clone();
        view.on_select_source(Box::new(move |file: &str, a, b| {
            let _ = ev.send(
                json!({"type": "select", "file": file, "from": [a.0, a.1], "to": [b.0, b.1]})
                    .to_string(),
            );
            true
        }));
    }
    // (a browser's asks are taken by the session's thread: woken for them)
    view.on_ask(Box::new(move || {
        let _ = wake.send(Cmd::Drain);
    }));
    let engine = match resolve_engine(&engine_name, &path) {
        Ok(e) => e,
        Err(e) => {
            let _ = done.send(Err(e));
            return;
        }
    };
    let job = Job {
        engine,
        ini: false,
        etex: false,
        file: main.clone(),
        path: path.clone(),
        jobname,
        out_dir: dir.clone(),
        threads: None,
        spec: None,
        wait_long: true,
        node_records: false,
        synctex: false,
        recorder: false,
        shell_escape: false,
        pdf_date: pdf_date(&engine),
        fixpoint: true,
        cache_limit: None,
        edit_diagnostics: true,
        origins: true,
        inputs: Vec::new(),
    };
    let status = Arc::new(Status::default());
    let mut s = match Session::new(job, Files::TexLive, status, &mut |n: &str| {
        tell(json!({"type": "note", "text": n}))
    }) {
        Ok(s) => s,
        Err(e) => {
            let _ = done.send(Err(e));
            return;
        }
    };
    let _ = done.send(Ok(view.url().to_owned()));
    let mut edits = Edits::new(&main, &path);
    let mut vf = ViewFile::default();
    let mut last = Last::default();
    build(&mut s, &view, &mut vf, &mut last, "cold", None, &ev);
    let mut since: Option<Instant> = None;
    loop {
        let mut why: Option<&'static str> = None;
        match cmds.recv() {
            Ok(Cmd::SetFile { file, text }) => {
                let a = match text {
                    Some(text) => Ask::SetFile { file, text },
                    None => Ask::Closed { file },
                };
                if let Applied::Edited(_) = edits.apply(&mut s, Some(&view), a) {
                    why = Some("edit");
                    since = Some(Instant::now());
                }
            }
            Ok(Cmd::Cursor { file, at, from, to }) => {
                cursor(&view, &edits, &dir, &file, at, from, to);
            }
            Ok(Cmd::Rebuild) => {
                let _ = edits.apply(&mut s, Some(&view), Ask::Rebuild);
                why = Some("rebuild");
            }
            Ok(Cmd::Cold) => {
                let _ = edits.apply(&mut s, Some(&view), Ask::Cold);
                why = Some("cold");
            }
            Ok(Cmd::Drain) => {}
            Ok(Cmd::Close) | Err(_) => break,
        }
        for a in view.take_asks() {
            if let Applied::Edited(_) | Applied::Rebuild | Applied::Cold =
                edits.apply(&mut s, Some(&view), a)
            {
                why = Some("edit");
                since = Some(Instant::now());
            }
        }
        if let Some(w) = why {
            build(&mut s, &view, &mut vf, &mut last, w, since.take(), &ev);
        }
    }
    tell(json!({"type": "closed"}));
}

/// `auto`: the file's `% !TEX program = …` line, else pdflatex.
fn resolve_engine(name: &str, path: &Path) -> Result<phitex_live::tex::Engine, String> {
    let n = name.trim().to_ascii_lowercase();
    if n != "auto" {
        return engine(&n);
    }
    let head = std::fs::read(path)
        .ok()
        .map(|b| String::from_utf8_lossy(&b[..b.len().min(1 << 16)]).into_owned())
        .unwrap_or_default();
    for line in head.lines().take(20) {
        let l = line.trim_start();
        let Some(rest) = l.strip_prefix('%') else {
            continue;
        };
        let rest = rest.trim_start();
        let lower = rest.to_ascii_lowercase();
        if lower.starts_with("!tex program") || lower.starts_with("!tex ts-program") {
            if let Some((_, v)) = rest.split_once('=') {
                return engine(v.trim());
            }
        }
    }
    engine("pdflatex")
}

/// The portable tree at `bundle` as kpathsea's TeX Live (its `texmf.cnf`,
/// found by `TEXMFCNF`; its roots, over the `texmf.cnf`'s `$SELFAUTOPARENT`).
fn point_kpathsea(bundle: &Path) {
    let set = |k: &str, v: PathBuf| {
        if let Some(v) = v.to_str() {
            // (before the session's threads start; the variables are read at lookups)
            unsafe { std::env::set_var(k, v) };
        }
    };
    set("TEXMFCNF", bundle.join("texmf-dist").join("web2c"));
    set("TEXMFROOT", bundle.to_path_buf());
    set("TEXMFDIST", bundle.join("texmf-dist"));
    set("TEXMFMAIN", bundle.join("texmf-dist"));
    set("TEXMFLOCAL", bundle.join("texmf-local"));
    set("TEXMFSYSVAR", bundle.join("texmf-var"));
    set("TEXMFSYSCONFIG", bundle.join("texmf-config"));
}

/// A build: told to the viewer (its pages, problems and parts) and the app.
fn build(
    s: &mut Session,
    view: &View,
    vf: &mut ViewFile,
    last: &mut Last,
    why: &str,
    since: Option<Instant>,
    ev: &Sender<String>,
) {
    let began = Instant::now();
    view.building(true);
    let _ = ev.send(json!({"type": "building", "on": true, "why": why}).to_string());
    let ran = catch(|| s.build());
    s.flush_records();
    let r = match ran {
        Ok(r) => r,
        Err(m) => {
            view.building(false);
            let _ = ev.send(
                json!({"type": "failed", "message": m, "why": why}).to_string(),
            );
            return;
        }
    };
    // (the files pdfTeX would write, in the project's folder)
    let written = if r.internal.is_some() {
        None
    } else {
        s.write(&r, true).ok().and_then(|w| w.main)
    };
    match viewer_pdf(s, &r, Some(vf), || written.as_ref().and_then(|p| std::fs::read(p).ok())) {
        Ok(p) => last.pdf = p,
        Err(e) => {
            let _ = ev.send(json!({"type": "note", "text": format!("the viewer's PDF: {e}")}).to_string());
        }
    }
    let log = s
        .job
        .out_dir
        .join(format!("{}.log", s.job.jobname))
        .display()
        .to_string();
    let d = diagnostics(s, &r, &log);
    let parts = Built::parts_of(s, &r);
    last.hashes.clone_from(&r.out.page_hashes);
    let b = Built {
        pdf: last.pdf.clone(),
        hashes: last.hashes.clone(),
        history: r.history(),
        ms: r.wall.as_secs_f64() * 1e3,
        since_ms: since.map(|t| t.elapsed().as_secs_f64() * 1e3),
        origins: None,
        changed: None,
        diagnostics: Some(d.clone()),
        parts: parts.clone(),
    };
    view.built(&b);
    view.building(false);
    // (the outline from the pages' bookmarks, as the viewer's `outline` op)
    let outline = serde_json::from_str::<Value>(&view.answer(&json!({"id": 0, "op": "outline"})))
        .ok()
        .and_then(|v| v.get("json").cloned())
        .unwrap_or_else(|| json!({"items": []}));
    let _ = ev.send(
        json!({
            "type": "built",
            "why": why,
            "ms": b.ms,
            "sinceMs": b.since_ms,
            "pages": r.pages(),
            "errors": r.out.errors.len(),
            "history": b.history,
            "cold": parts.get("cold").cloned().unwrap_or(Value::Null),
            "ran": parts.get("ran").cloned().unwrap_or(Value::Null),
            "passes": parts.get("passes").cloned().unwrap_or(Value::Null),
            "totalMs": began.elapsed().as_secs_f64() * 1e3,
            "diagnostics": d,
            "outline": outline,
        })
        .to_string(),
    );
}

/// The editor's cursor on the pages: `Viewer::follow` (the word, else the
/// line) and `Viewer::select` (the selection's glyphs). The pages match a
/// glyph by its file's name as the engine recorded it (the main file: the
/// path the job was given; an `\input`: as TeX Live's search names it), so
/// the editor's relative name is resolved against those.
fn cursor(view: &View, edits: &Edits, root: &Path, file: &str, at: usize, from: usize, to: usize) {
    let name = known_name(view, root, file);
    // (the buffer's bytes: the glyph origins' offsets; else the file's)
    let text = edits
        .buffers
        .get(file)
        .cloned()
        .or_else(|| std::fs::read(root.join(file)).ok().map(|b| String::from_utf8_lossy(&b).into_owned()))
        .unwrap_or_default();
    let b = text.as_bytes();
    let at = utf8_at(b, at);
    let line = line_at(b, at);
    let word = word_near(b, at, line);
    view.follow(&name, at, word, line);
    let (from, to) = (utf8_at(b, from), utf8_at(b, to));
    if from != to {
        view.select(&name, from.min(to), from.max(to));
    }
}

/// `file` (a name from the project's folder) as the engine names it: the
/// name in the pages' made glyph origins when it is there, else the path
/// joined to `root` (the job's own name for it).
fn known_name(view: &View, root: &Path, file: &str) -> String {
    let is_name = |f: &str| !f.contains(':') && !f.starts_with('/') && !f.starts_with('\\');
    if !is_name(file) {
        return file.to_owned();
    }
    let joined = root.join(file).to_string_lossy().into_owned();
    let files: Vec<String> = serde_json::from_str::<Value>(&view.answer(&json!({"id": 0, "op": "origins", "page": 0})))
        .ok()
        .and_then(|v| v["json"]["files"].as_array().cloned())
        .unwrap_or_default()
        .iter()
        .filter_map(|f| f.as_str().map(str::to_owned))
        .collect();
    if files.iter().any(|f| f == file) {
        file.to_owned()
    } else {
        joined
    }
}

/// UTF-16 offset `u` of UTF-8 `b` as its byte offset.
fn utf8_at(b: &[u8], u: usize) -> usize {
    let s = String::from_utf8_lossy(b);
    let (mut units, mut bytes) = (0, 0);
    for c in s.chars() {
        if units >= u {
            break;
        }
        units += c.len_utf16();
        bytes += c.len_utf8();
    }
    bytes
}

/// The line of byte `at`, without its end (as PhiTeX's LSP's `line_at`).
fn line_at(b: &[u8], at: usize) -> (usize, usize) {
    let at = at.min(b.len());
    let lo = b[..at]
        .iter()
        .rposition(|&c| c == b'\n')
        .map_or(0, |i| i + 1);
    let hi = b[at..]
        .iter()
        .position(|&c| c == b'\n')
        .map_or(b.len(), |i| at + i);
    (lo, hi)
}

/// The word around byte `at` (as PhiTeX's LSP's `word_at`).
fn word_at(b: &[u8], at: usize) -> Option<(usize, usize)> {
    let w = |c: u8| c >= 0x80 || c.is_ascii_alphanumeric() || c == b'\'' || c == b'-';
    let (mut lo, mut hi) = (at.min(b.len()), at.min(b.len()));
    while lo > 0 && w(b[lo - 1]) {
        lo -= 1;
    }
    while hi < b.len() && w(b[hi]) {
        hi += 1;
    }
    (lo < hi).then_some((lo, hi))
}

/// The word the cursor follows: the one it is in, else the one before it on
/// the line, else the one after (as PhiTeX's LSP's `word_near`).
fn word_near(b: &[u8], at: usize, line: (usize, usize)) -> Option<(usize, usize)> {
    let w = |c: u8| c >= 0x80 || c.is_ascii_alphanumeric() || c == b'\'' || c == b'-';
    if let Some(r) = word_at(b, at) {
        return Some(r);
    }
    let at = at.min(b.len());
    if let Some(i) = (line.0..at).rev().find(|&i| w(b[i])) {
        return word_at(b, i);
    }
    (at..line.1.min(b.len()))
        .find(|&i| w(b[i]))
        .and_then(|i| word_at(b, i))
}
