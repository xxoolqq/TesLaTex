//! The engine thread, end to end without the app: a document opened, built,
//! its viewer served; a browser's asks for the pages' glyph origins answered
//! (made by the thread, woken by the viewer); the editor's cursor asked for
//! → the pages' `follow` event (and the selection's `select`), under the
//! name the engine gave the file.
//!
//!     cargo test --offline

use std::path::Path;
use std::sync::mpsc::channel;
use std::time::{Duration, Instant};

use phitex_desk_native::{Cmd, run};
use serde_json::Value;
use tungstenite::{Message, WebSocket, connect, stream::MaybeTlsStream};

type Ws = WebSocket<MaybeTlsStream<std::net::TcpStream>>;

const DOC: &str = r"% !TEX program = pdflatex
\documentclass{article}
\begin{document}
Hello incremental typesetting. PhiTeX.
\end{document}
";

fn connect_ws(url: &str) -> Ws {
    let ws_url = url.replacen("http://", "ws://", 1).to_owned() + "ws";
    let (ws, _) = connect(ws_url).expect("the viewer's WebSocket");
    ws
}

/// The next text frame as JSON (pings and the like skipped).
fn next_json(ws: &mut Ws) -> Value {
    loop {
        match ws.read().expect("a frame") {
            Message::Text(t) => return serde_json::from_str(&t).expect("JSON"),
            Message::Ping(_) | Message::Pong(_) | Message::Frame(_) | Message::Binary(_) => {}
            Message::Close(c) => panic!("closed: {c:?}"),
        }
    }
}

/// Reads until an event of `kind` arrives.
fn until(ws: &mut Ws, kind: &str) -> Value {
    loop {
        let v = next_json(ws);
        if v.get("event").and_then(|e| e.as_str()) == Some(kind) {
            return v;
        }
    }
}

/// Asks for page 0's glyph origins: the answer's `json` (`pending` until the
/// session's owner made them).
fn ask_origins(ws: &mut Ws) -> Value {
    ws.send(Message::Text(format!(r#"{{"id":1,"op":"origins","page":0}}"#).into())).unwrap();
    loop {
        let v = next_json(ws);
        if v.get("id").and_then(|i| i.as_u64()) == Some(1) {
            assert_eq!(v["ok"], true, "{v}");
            return v["json"].clone();
        }
    }
}

#[test]
fn cursor_follows_on_the_pages() {
    let dir = std::env::temp_dir().join("phitex-desk-native-test");
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("main.tex"), DOC).unwrap();
    let (tx, cmds) = channel::<Cmd>();
    let (ev, events) = channel::<String>();
    let (done, opened) = channel::<Result<String, String>>();
    let d = dir.clone();
    let wake = tx.clone();
    std::thread::spawn(move || {
        run(d, "main.tex".into(), "auto".into(), None, cmds, wake, ev, done)
    });
    let url = opened.recv().expect("opened").expect("the viewer's address");
    assert!(url.starts_with("http://127.0.0.1:"), "{url}");

    // The events: notes, building, then `built` (the first build).
    let mut built = None;
    let deadline = Instant::now() + Duration::from_secs(120);
    while built.is_none() {
        assert!(Instant::now() < deadline, "no build in 2 min");
        let raw = match events.recv_timeout(Duration::from_millis(200)) {
            Ok(r) => r,
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
            Err(e) => panic!("the engine thread ended before `built`: {e}"),
        };
        eprintln!("event {raw}");
        let e: Value = serde_json::from_str(&raw).unwrap();
        match e["type"].as_str() {
            Some("built") => built = Some(e),
            Some("failed") => panic!("the build failed: {e}"),
            _ => {}
        }
    }
    let built = built.unwrap();
    assert_eq!(built["pages"], 1, "{built}");
    assert_eq!(built["errors"], 0, "{built}");
    assert!(built["diagnostics"].as_array().is_some_and(|d| d.is_empty()), "{built}");
    assert!(built["outline"]["items"].is_array(), "{built}");

    // A browser on the viewer asks for the page's glyph origins: `pending`
    // until our thread (woken by the viewer) makes them; then the pages' data.
    let mut ws = connect_ws(&url);
    let first = ask_origins(&mut ws);
    assert_eq!(first["pending"], true, "{first}");
    let deadline = Instant::now() + Duration::from_secs(30);
    let made = loop {
        std::thread::sleep(Duration::from_millis(200));
        let v = ask_origins(&mut ws);
        if v.get("pending").is_none() {
            break v;
        }
        assert!(Instant::now() < deadline, "origins never made");
    };
    eprintln!("origins {}", &made.to_string()[..made.to_string().len().min(400)]);
    let name = made["files"][0].as_str().expect("the main file's name").to_owned();
    assert!(name.replace('\\', "/").ends_with("/main.tex") || name == "main.tex", "{name}");

    // The editor's cursor in "incremental" (the buffer as the editor has it):
    // the pages' `follow` with the word and the line, as the engine names the file.
    let word = DOC.find("incremental").unwrap();
    let at = word + 3;
    tx.send(Cmd::Cursor {
        file: "main.tex".into(),
        at,
        from: word,
        to: word + "incremental".len(),
    })
    .unwrap();
    let follow = until(&mut ws, "follow");
    assert_eq!(follow["file"], name, "{follow}");
    assert_eq!(follow["at"], at, "{follow}");
    assert_eq!(follow["word"], serde_json::json!([word, word + "incremental".len()]), "{follow}");
    let line_lo = DOC[..at].rfind('\n').unwrap() + 1;
    let line_hi = DOC[at..].find('\n').map_or(DOC.len(), |i| at + i);
    assert_eq!(follow["line"], serde_json::json!([line_lo, line_hi]), "{follow}");
    let select = until(&mut ws, "select");
    assert_eq!(select["file"], name, "{select}");
    assert_eq!(select["from"], word, "{select}");
    assert_eq!(select["to"], word + "incremental".len(), "{select}");

    tx.send(Cmd::Close).unwrap();
    assert_eq!(events.recv().unwrap(), r#"{"type":"closed"}"#);
    let _ = std::fs::remove_dir_all(Path::new(&dir));
}
