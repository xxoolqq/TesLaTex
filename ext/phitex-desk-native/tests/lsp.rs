//! texlab through `Lsp`: initialize, open a document, complete, define, and
//! the diagnostics notification reaching the app's channel.
//!   cargo test --offline --test lsp

use std::path::PathBuf;
use std::sync::mpsc::channel;
use std::time::Duration;

use phitex_desk_native::lsp::{Lsp, path_of, uri};
use serde_json::{Value, json};

fn texlab() -> PathBuf {
    let exe = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../vendor/texlab/texlab.exe");
    assert!(exe.is_file(), "texlab.exe missing: {}", exe.display());
    exe
}

fn find(list: &[Value], label: &str) -> bool {
    list.iter().any(|v| v["label"] == label)
}

#[test]
fn completes_defines_and_reports() {
    let dir = std::env::temp_dir().join("phitex-desk-lsp-test");
    let _ = std::fs::create_dir_all(&dir);
    let main = dir.join("main.tex");
    std::fs::write(
        &main,
        "\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\n\\section{Intro}\n\\label{sec:intro}\nSee \\ref{sec:intro}.\n\\ref{nope}\n\\usepackage{ams}\n\\end{document}\n",
    )
    .unwrap();
    let (tx, rx) = channel::<String>();
    let lsp = Lsp::start(&texlab().to_string_lossy(), &dir.to_string_lossy(), tx).expect("texlab started");
    let uri = uri(&main.to_string_lossy());
    assert_eq!(path_of(&uri), main.to_string_lossy());
    lsp.notify(
        "textDocument/didOpen",
        json!({ "textDocument": { "uri": uri, "languageId": "latex", "version": 1,
                                   "text": std::fs::read_to_string(&main).unwrap() } }),
    )
    .unwrap();

    // \usepackage{ams}  → package names
    let r: Value = serde_json::from_str(
        &lsp.request("textDocument/completion", json!({ "textDocument": { "uri": uri }, "position": { "line": 7, "character": 14 } }))
            .unwrap(),
    )
    .unwrap();
    let items = r["items"].as_array().cloned().unwrap_or_default();
    assert!(find(&items, "amsmath"), "packages: {items:?}");

    // \ref{sec:intro} → the label itself (texlab's LocationLink: targetSelectionRange is the
    // `\label{..}`, targetRange the whole paragraph), line 4
    let r: Value = serde_json::from_str(
        &lsp.request("textDocument/definition", json!({ "textDocument": { "uri": uri }, "position": { "line": 5, "character": 6 } }))
            .unwrap(),
    )
    .unwrap();
    let loc = r.as_array().and_then(|a| a.first().cloned()).unwrap_or(r);
    let target = loc.get("targetSelectionRange").or_else(|| loc.get("range")).expect("a definition");
    assert_eq!(target["start"]["line"], 4, "{loc}");

    // the server's diagnostics (\ref{nope} is undefined) come through the app's channel
    let deadline = std::time::Instant::now() + Duration::from_secs(10);
    loop {
        let left = deadline.saturating_duration_since(std::time::Instant::now());
        let ev = rx.recv_timeout(left).expect("a diagnostics event");
        let v: Value = serde_json::from_str(&ev).unwrap();
        assert_eq!(v["type"], "diagnostics");
        assert_eq!(v["source"], "texlab");
        assert_eq!(v["file"], json!(main.to_string_lossy()));
        if !v["items"].as_array().unwrap().is_empty() {
            break;
        }
    }
    lsp.stop();
}
