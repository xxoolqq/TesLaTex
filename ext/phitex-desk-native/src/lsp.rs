//! A language server (texlab) beside the engine: JSON-RPC over the server's
//! stdio, framed as LSP frames them (`Content-Length` headers).
//!
//! [`Lsp::start`] spawns the server and reads its stdout on a thread of its
//! own: answers to requests go to whoever waits for them ([`Lsp::request`]),
//! the server's notifications (diagnostics) to the app's event channel, its
//! requests (`workspace/configuration`) are answered with `null`s right here.
//! Text documents are the app's to open and change ([`Lsp::notify`]).

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{Value, json};

/// How long a request waits for its answer.
const TIMEOUT: Duration = Duration::from_secs(8);

/// Notes every frame (in and out) to `$TEMP/phitex-lsp-trace.log` when
/// `PHITEX_LSP_TRACE` is set (and the server's stderr goes there too).
fn trace(what: &str) {
    if std::env::var_os("PHITEX_LSP_TRACE").is_none() {
        return;
    }
    use std::io::Write as _;
    let path = std::env::temp_dir().join("phitex-lsp-trace.log");
    if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let head: String = what.chars().take(300).collect();
        let _ = writeln!(file, "{} {head}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis()));
    }
}

/// The server's process and its two ends.
struct Server {
    child: Child,
    stdin: Mutex<ChildStdin>,
}

/// The language server, running.
pub struct Lsp {
    server: Arc<Mutex<Option<Server>>>,
    pending: Arc<Mutex<HashMap<i64, Sender<Result<String, String>>>>>,
    next_id: Arc<Mutex<i64>>,
}

impl Lsp {
    /// Spawns `exe` (its folder as the working directory, `root` the
    /// workspace) and initializes it with defaults (texlab builds nothing on
    /// its own unless asked: the engine builds and reports; the server
    /// completes, defines, hovers, and publishes its own quick diagnostics).
    pub fn start(exe: &str, root: &str, events: Sender<String>) -> Result<Lsp, String> {
        // The packaged app is a GUI process without a console: without this
        // Windows gives texlab (and anything it starts) a terminal window.
        #[cfg(windows)]
        let mut command = {
            use std::os::windows::process::CommandExt as _;
            let mut c = Command::new(exe);
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            c.creation_flags(CREATE_NO_WINDOW);
            c
        };
        #[cfg(not(windows))]
        let mut command = Command::new(exe);
        command
            .current_dir(root)
            .env("TEXLAB_SKIP_PROMPTS", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped());
        if std::env::var_os("PHITEX_LSP_TRACE").is_some() {
            let file = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(std::env::temp_dir().join("phitex-texlab-stderr.log"));
            if let Ok(file) = file {
                command.stderr(Stdio::from(file));
            } else {
                command.stderr(Stdio::null());
            }
        } else {
            command.stderr(Stdio::null());
        }
        let mut child = command.spawn().map_err(|e| format!("{exe}: {e}"))?;
        let stdin = child.stdin.take().ok_or("the server's stdin")?;
        let stdout = child.stdout.take().ok_or("the server's stdout")?;
        let server = Arc::new(Mutex::new(Some(Server { child, stdin: Mutex::new(stdin) })));
        let pending: Arc<Mutex<HashMap<i64, Sender<Result<String, String>>>>> =
            Arc::new(Mutex::new(HashMap::new()));
        let next_id = Arc::new(Mutex::new(0i64));
        let (tx, rx) = channel::<String>();
        let reader_server = server.clone();
        let reader_pending = pending.clone();
        std::thread::Builder::new()
            .name("texlab-reader".into())
            .spawn(move || read(stdout, reader_server, reader_pending, events, tx))
            .map_err(|e| format!("the server's reader thread: {e}"))?;
        let lsp = Lsp { server, pending, next_id };
        let _ = rx.recv_timeout(Duration::from_secs(10));
        let root_uri = uri(root);
        lsp.request(
            "initialize",
            json!({
                "processId": null,
                "rootUri": root_uri,
                "workspaceFolders": [{ "uri": root_uri, "name": "phitex-desk" }],
                "capabilities": {
                    "textDocument": {
                        "hover": { "contentFormat": ["plaintext"] },
                        "completion": {
                            "completionItem": { "snippetSupport": false, "documentationFormat": ["plaintext"] },
                            "completionItemKind": { "valueSet": (1..=25).collect::<Vec<i64>>() }
                        },
                        "definition": { "linkSupport": true },
                        "publishDiagnostics": { "relatedInformation": true },
                        "semanticTokens": {
                            "requests": { "full": { "delta": false }, "range": false },
                            "tokenTypes": [], "tokenModifiers": [], "formats": []
                        }
                    },
                    "workspace": { "configuration": true, "workspaceFolders": true }
                },
                "initializationOptions": {}
            }),
        )?;
        let _ = lsp.notify("initialized", json!({}));
        Ok(lsp)
    }

    /// Writes a message to the server.
    fn write(&self, text: &str) -> Result<(), String> {
        let guard = self.server.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let server = guard.as_ref().ok_or("the language server is stopped")?;
        let mut stdin = server.stdin.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        write!(stdin, "Content-Length: {}\r\n\r\n{text}", text.len())
            .and_then(|_| stdin.flush())
            .map_err(|e| format!("the language server's stdin: {e}"))?;
        trace(&format!(">> {text}"));
        Ok(())
    }

    /// Sends a notification (no answer).
    pub fn notify(&self, method: &str, params: Value) -> Result<(), String> {
        let text = json!({ "jsonrpc": "2.0", "method": method, "params": params }).to_string();
        self.write(&text)
    }

    /// Sends a request and waits `TIMEOUT` for its answer: the `result` as
    /// a JSON text (`"null"` for none).
    pub fn request(&self, method: &str, params: Value) -> Result<String, String> {
        let id = {
            let mut n = self.next_id.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            *n += 1;
            *n
        };
        let (tx, rx) = channel();
        self.pending
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .insert(id, tx);
        let text = json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }).to_string();
        if let Err(e) = self.write(&text) {
            self.pending
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .remove(&id);
            return Err(e);
        }
        let answer = rx
            .recv_timeout(TIMEOUT)
            .map_err(|_| format!("{method}: no answer in {} s", TIMEOUT.as_secs()))?;
        self.pending
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .remove(&id);
        answer
    }

    /// Stops the server (its exit waits for nothing).
    pub fn stop(&self) {
        let _ = self.request("shutdown", json!(null));
        let _ = self.notify("exit", json!(null));
        if let Some(server) = self
            .server
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take()
        {
            let mut child = server.child;
            for _ in 0..20 {
                if child.try_wait().ok().flatten().is_some() {
                    return;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

/// The server's stdout: frames in, each message dispatched.
fn read(
    stdout: std::process::ChildStdout,
    server: Arc<Mutex<Option<Server>>>,
    pending: Arc<Mutex<HashMap<i64, Sender<Result<String, String>>>>>,
    events: Sender<String>,
    ready: Sender<String>,
) {
    let _ = ready.send(String::new());
    let mut reader = BufReader::new(stdout);
    trace("reader: started");
    loop {
        let mut line = String::new();
        let mut length: Option<usize> = None;
        // (the headers end at an empty line; the body is `length` bytes)
        loop {
            line.clear();
            match reader.read_line(&mut line) {
                Ok(0) | Err(_) => {
                    trace("reader: stdout closed");
                    return;
                }
                Ok(_) => {}
            }
            if line == "\r\n" || line == "\n" {
                break;
            }
            if let Some((_, v)) = line.split_once(':') {
                if line.to_ascii_lowercase().starts_with("content-length") {
                    length = v.trim().parse().ok();
                }
            }
        }
        let Some(length) = length else { continue };
        let mut body = vec![0u8; length];
        if std::io::Read::read_exact(&mut reader, &mut body).is_err() {
            return;
        }
        let Ok(text) = String::from_utf8(body) else { continue };
        trace(&format!("<< {text}"));
        let Ok(msg) = serde_json::from_str::<Value>(&text) else { continue };
        let method = msg.get("method").and_then(Value::as_str);
        let id = msg.get("id");
        match (method, id) {
            // (an answer to one of ours)
            (None, Some(id)) => {
                let key = id.as_i64().unwrap_or(i64::MIN);
                let tx = pending
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner)
                    .remove(&key);
                if let Some(tx) = tx {
                    let answer = match (msg.get("error"), msg.get("result")) {
                        (Some(e), _) => Err(e.to_string()),
                        (_, r) => Ok(r.map_or_else(|| "null".into(), Value::to_string)),
                    };
                    let _ = tx.send(answer);
                }
            }
            // (the server asks: configuration, workspace folders; it gets nulls)
            (Some(_), Some(_)) => {
                let n = msg
                    .get("params")
                    .and_then(|p| p.get("items"))
                    .and_then(Value::as_array)
                    .map_or(1, Vec::len);
                let reply = json!({
                    "jsonrpc": "2.0", "id": id,
                    "result": if method == Some("workspace/configuration") {
                        Value::Array(vec![Value::Null; n])
                    } else {
                        Value::Null
                    }
                })
                .to_string();
                let guard = server.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
                if let Some(s) = guard.as_ref() {
                    match s.stdin.lock() {
                        Ok(mut stdin) => {
                            let written = write!(stdin, "Content-Length: {}\r\n\r\n{reply}", reply.len())
                                .and_then(|_| stdin.flush());
                            trace(&format!(">> (reply) {reply} -> {written:?}"));
                        }
                        Err(_) => trace("!! the server's stdin lock is poisoned"),
                    }
                }
            }
            // (a notification: the diagnostics reach the app; the rest is dropped)
            (Some(m), None) => {
                if m == "textDocument/publishDiagnostics" {
                    let file = msg
                        .get("params")
                        .and_then(|p| p.get("uri"))
                        .and_then(Value::as_str)
                        .map_or_else(String::new, path_of);
                    let items = msg
                        .get("params")
                        .and_then(|p| p.get("diagnostics"))
                        .cloned()
                        .unwrap_or(Value::Array(Vec::new()));
                    let _ = events.send(
                        json!({ "type": "diagnostics", "file": file, "source": "texlab", "items": items })
                            .to_string(),
                    );
                }
            }
            _ => {}
        }
    }
}

/// A folder's file URI.
pub fn uri(path: &str) -> String {
    format!("file:///{}", path.replace('\\', "/").replace(' ', "%20"))
}

/// The path of a file URI.
pub fn path_of(uri: &str) -> String {
    let rest = uri
        .strip_prefix("file:///")
        .or_else(|| uri.strip_prefix("file://"))
        .unwrap_or(uri);
    rest.replace("%20", " ").replace('/', "\\")
}
