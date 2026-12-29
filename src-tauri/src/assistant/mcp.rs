//! A local MCP server ("streamable HTTP"). It only guards the door: requests
//! must come from this computer, from a program and not a web page, and carry
//! the token. What they ask is answered by the page, which has the tools and
//! asks the person (src/lib/modules/assistant/mcp.ts).

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::ipc::Channel;

use crate::error::{AppError, AppResult};

const MOST_HEAD: u64 = 32 * 1024;
const MOST_BODY: usize = 20 * 1024 * 1024;
const MOST_CONNECTIONS: usize = 32;
/// How often a waiting program hears that its answer is still coming.
const BEAT: Duration = Duration::from_secs(10);
const TOKEN_NAME: &str = "mcp-token";

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum McpEvent {
    /// A JSON-RPC message. `call` is answered with `answer`; without it none is expected.
    Message { call: Option<u64>, body: String },
    /// The program no longer waits for this call.
    Gone { call: u64 },
}

type Tell = Arc<dyn Fn(McpEvent) -> bool + Send + Sync>;

struct Shared {
    token: [u8; 32],
    port: u16,
    stop: AtomicBool,
    calls: AtomicU64,
    open: AtomicUsize,
    waiting: Mutex<HashMap<u64, mpsc::Sender<String>>>,
    tell: Tell,
}

struct Server {
    shared: Arc<Shared>,
    token: String,
    owner: String,
}

#[derive(Default)]
pub struct McpServers {
    servers: Mutex<HashMap<u32, Server>>,
    next: AtomicU32,
}

#[derive(Serialize)]
pub struct Started {
    pub id: u32,
    pub port: u16,
}

fn new_token() -> AppResult<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| AppError::Internal(e.to_string()))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

/// The token of the server for other programs; made the first time.
fn lasting_token() -> AppResult<String> {
    if let Some(token) = super::read_secret(TOKEN_NAME)?.filter(|t| t.len() == 64) {
        return Ok(token);
    }
    renew_token()
}

/// From now on only programs that are set up again get in.
pub fn renew_token() -> AppResult<String> {
    let token = new_token()?;
    super::write_secret(TOKEN_NAME, &token)?;
    Ok(token)
}

impl McpServers {
    /// `lasting`: for other programs, with a token that stays. Otherwise for one program started here.
    pub fn start(&self, owner: &str, port: u16, lasting: bool, events: Channel<McpEvent>) -> AppResult<Started> {
        let token = if lasting { lasting_token()? } else { new_token()? };
        self.open(owner, port, token, Arc::new(move |event| events.send(event).is_ok()))
    }

    fn open(&self, owner: &str, port: u16, token: String, tell: Tell) -> AppResult<Started> {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port)).map_err(|e| AppError::Command(format!("port {port} cannot be used: {e}")))?;
        let port = listener.local_addr()?.port();
        let shared = Arc::new(Shared {
            token: Sha256::digest(token.as_bytes()).into(),
            port,
            stop: AtomicBool::new(false),
            calls: AtomicU64::new(1),
            open: AtomicUsize::new(0),
            waiting: Mutex::default(),
            tell,
        });
        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        self.servers.lock().map_err(|_| AppError::Internal("lock".into()))?.insert(id, Server { shared: shared.clone(), token, owner: owner.to_string() });
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                if shared.stop.load(Ordering::Relaxed) {
                    break;
                }
                let Ok(stream) = stream else { continue };
                if shared.open.load(Ordering::Relaxed) >= MOST_CONNECTIONS {
                    continue;
                }
                shared.open.fetch_add(1, Ordering::Relaxed);
                let shared = shared.clone();
                std::thread::spawn(move || {
                    let _ = serve(&shared, stream);
                    shared.open.fetch_sub(1, Ordering::Relaxed);
                });
            }
        });
        Ok(Started { id, port })
    }

    pub fn answer(&self, id: u32, call: u64, body: String) {
        let sender = self.servers.lock().ok().and_then(|s| s.get(&id)?.shared.waiting.lock().ok()?.remove(&call));
        if let Some(sender) = sender {
            let _ = sender.send(body);
        }
    }

    pub fn stop(&self, id: u32) {
        let server = self.servers.lock().ok().and_then(|mut s| s.remove(&id));
        if let Some(server) = server {
            server.shared.stop.store(true, Ordering::Relaxed);
            // Those that wait hear that nobody answers any more.
            if let Ok(mut waiting) = server.shared.waiting.lock() {
                waiting.clear();
            }
            // Wakes the listener, which then ends.
            let _ = TcpStream::connect_timeout(&(Ipv4Addr::LOCALHOST, server.shared.port).into(), Duration::from_secs(1));
        }
    }

    pub fn stop_window(&self, owner: &str) {
        let ids: Vec<u32> = self.servers.lock().map(|s| s.iter().filter(|(_, s)| s.owner == owner).map(|(id, _)| *id).collect()).unwrap_or_default();
        ids.into_iter().for_each(|id| self.stop(id));
    }

    /// Address and token, for a program started from here or a setup text.
    pub fn access(&self, id: u32) -> AppResult<(String, String)> {
        let servers = self.servers.lock().map_err(|_| AppError::Internal("lock".into()))?;
        let server = servers.get(&id).ok_or_else(|| AppError::InvalidArgument("the server is not on".into()))?;
        Ok((format!("http://127.0.0.1:{}/mcp", server.shared.port), server.token.clone()))
    }
}

/// What to paste to let another program in. It holds the token, so it goes to the clipboard and not to the page.
pub fn setup_text(program: &str, url: &str, token: &str) -> AppResult<String> {
    let pretty = |value: Value| serde_json::to_string_pretty(&value).unwrap_or_default();
    Ok(match program {
        "claude" => format!("claude mcp add --transport http creacore {url} --header \"Authorization: Bearer {token}\""),
        "codex" => format!("[mcp_servers.creacore]\nurl = \"{url}\"\nhttp_headers = {{ Authorization = \"Bearer {token}\" }}\ntool_timeout_sec = 1800\n"),
        "gemini" => pretty(json!({ "mcpServers": { "creacore": { "httpUrl": url, "headers": { "Authorization": format!("Bearer {token}") }, "timeout": 1_800_000 } } })),
        "other" => pretty(json!({ "mcpServers": { "creacore": { "type": "http", "url": url, "headers": { "Authorization": format!("Bearer {token}") } } } })),
        _ => return Err(AppError::InvalidArgument("unknown program".into())),
    })
}

struct Asked {
    method: String,
    path: String,
    headers: HashMap<String, String>,
}

fn read_head(reader: &mut impl BufRead) -> Option<Asked> {
    let mut head = reader.take(MOST_HEAD);
    let mut line = String::new();
    head.read_line(&mut line).ok()?;
    let mut first = line.split_whitespace();
    let (method, path) = (first.next()?.to_string(), first.next()?.to_string());
    let mut headers = HashMap::new();
    loop {
        let mut line = String::new();
        // Ends without the empty line: cut off, or too long.
        if head.read_line(&mut line).ok()? == 0 {
            return None;
        }
        let line = line.trim_end();
        if line.is_empty() {
            return Some(Asked { method, path, headers });
        }
        let (name, value) = line.split_once(':')?;
        // Twice the same header could mean something else to another program in between.
        if headers.insert(name.to_ascii_lowercase(), value.trim().to_string()).is_some() && name.eq_ignore_ascii_case("content-length") {
            return None;
        }
    }
}

fn reply(stream: &mut TcpStream, status: &str, body: &str) -> std::io::Result<()> {
    write!(stream, "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\ncache-control: no-store\r\nconnection: close\r\n\r\n{body}", body.len())?;
    stream.flush()
}

/// Why a request is not let in.
fn refusal(shared: &Shared, asked: &Asked) -> Option<&'static str> {
    let header = |name: &str| asked.headers.get(name).map(String::as_str);
    // A web page that found the port, by its own name or one that points here.
    if header("origin").is_some() || !matches!(header("host"), Some(h) if h == format!("127.0.0.1:{}", shared.port) || h == format!("localhost:{}", shared.port)) {
        return Some("403 Forbidden");
    }
    let given = header("authorization").and_then(|a| a.split_once(' ')).filter(|(kind, _)| kind.eq_ignore_ascii_case("bearer")).map(|(_, t)| t.trim()).unwrap_or_default();
    // Hashes are compared, so the time it takes tells nothing about the token.
    let given: [u8; 32] = Sha256::digest(given.as_bytes()).into();
    let same = given.iter().zip(shared.token).fold(0u8, |d, (a, b)| d | (a ^ b)) == 0;
    if !same {
        return Some("401 Unauthorized");
    }
    if asked.path.split('?').next() != Some("/mcp") {
        return Some("404 Not Found");
    }
    if asked.method != "POST" {
        return Some("405 Method Not Allowed");
    }
    None
}

fn serve(shared: &Shared, mut stream: TcpStream) -> std::io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(15)))?;
    stream.set_write_timeout(Some(Duration::from_secs(15)))?;
    let mut reader = BufReader::new(stream.try_clone()?);
    let Some(asked) = read_head(&mut reader) else { return reply(&mut stream, "400 Bad Request", "{}") };
    if let Some(status) = refusal(shared, &asked) {
        return reply(&mut stream, status, "{}");
    }
    if asked.headers.get("expect").is_some_and(|e| e.eq_ignore_ascii_case("100-continue")) {
        stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n")?;
    }
    let mut body = vec![];
    if asked.headers.get("transfer-encoding").is_some_and(|t| t.eq_ignore_ascii_case("chunked")) {
        if read_chunks(&mut reader, &mut body).is_none() {
            return reply(&mut stream, "400 Bad Request", "{}");
        }
    } else {
        let Some(length) = asked.headers.get("content-length").and_then(|l| l.parse::<usize>().ok()) else { return reply(&mut stream, "411 Length Required", "{}") };
        if length > MOST_BODY {
            return reply(&mut stream, "413 Content Too Large", "{}");
        }
        body.resize(length, 0);
        reader.read_exact(&mut body)?;
    }
    let Some(message) = String::from_utf8(body).ok().and_then(|text| serde_json::from_str::<Value>(&text).ok()).filter(Value::is_object) else {
        return reply(&mut stream, "400 Bad Request", r#"{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"one JSON-RPC message is expected"}}"#);
    };
    let text = message.to_string();
    if message.get("method").is_none() || message.get("id").is_none() {
        (shared.tell)(McpEvent::Message { call: None, body: text });
        return reply(&mut stream, "202 Accepted", "");
    }

    let call = shared.calls.fetch_add(1, Ordering::Relaxed);
    let (sender, answers) = mpsc::channel();
    if let Ok(mut waiting) = shared.waiting.lock() {
        waiting.insert(call, sender);
    }
    let forget = || shared.waiting.lock().map(|mut w| w.remove(&call)).is_ok();
    if shared.stop.load(Ordering::Relaxed) || !(shared.tell)(McpEvent::Message { call: Some(call), body: text }) {
        forget();
        return reply(&mut stream, "503 Service Unavailable", "{}");
    }
    // A person may take their time to answer: the program hears that it goes on.
    let streams = message["method"] == "tools/call" && asked.headers.get("accept").is_some_and(|a| a.contains("text/event-stream"));
    if !streams {
        return match answers.recv_timeout(Duration::from_secs(1800)) {
            Ok(answer) => reply(&mut stream, "200 OK", &answer),
            Err(_) => {
                forget();
                (shared.tell)(McpEvent::Gone { call });
                reply(&mut stream, "503 Service Unavailable", "{}")
            }
        };
    }
    let progress = message.pointer("/params/_meta/progressToken").cloned();
    let mut follow = || -> std::io::Result<()> {
        stream.write_all(b"HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ncache-control: no-store\r\nconnection: close\r\n\r\n")?;
        for beat in 1u64.. {
            match answers.recv_timeout(BEAT) {
                Ok(answer) => {
                    // JSON has no line breaks of its own, but the page wrote it.
                    write!(stream, "event: message\ndata: {}\n\n", answer.replace(['\r', '\n'], " "))?;
                    return stream.flush();
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => return Ok(()),
                Err(mpsc::RecvTimeoutError::Timeout) => match &progress {
                    Some(token) => write!(stream, "event: message\ndata: {}\n\n", json!({ "jsonrpc": "2.0", "method": "notifications/progress", "params": { "progressToken": token, "progress": beat } }))?,
                    None => stream.write_all(b": waiting\n\n")?,
                },
            }
            stream.flush()?;
        }
        Ok(())
    };
    let result = follow();
    if result.is_err() {
        forget();
        (shared.tell)(McpEvent::Gone { call });
    }
    result
}

fn read_chunks(reader: &mut impl BufRead, body: &mut Vec<u8>) -> Option<()> {
    loop {
        let mut line = String::new();
        reader.by_ref().take(1024).read_line(&mut line).ok()?;
        let size = usize::from_str_radix(line.trim().split(';').next()?, 16).ok()?;
        if size > MOST_BODY || body.len() + size > MOST_BODY {
            return None;
        }
        let from = body.len();
        body.resize(from + size, 0);
        reader.read_exact(&mut body[from..]).ok()?;
        let mut end = String::new();
        reader.by_ref().take(1024).read_line(&mut end).ok()?;
        if size == 0 {
            return Some(());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TOKEN: &str = "secret";

    fn ask(port: u16, head: &str, body: &str) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        write!(stream, "{head}\r\ncontent-length: {}\r\n\r\n{body}", body.len()).unwrap();
        let mut answer = String::new();
        let _ = stream.read_to_string(&mut answer);
        answer
    }

    #[test]
    fn only_lets_programs_with_the_token_in() {
        let servers = Arc::new(McpServers::default());
        let heard = Arc::new(Mutex::new(vec![]));
        let (calls, incoming) = mpsc::channel();
        let list = heard.clone();
        let started = servers
            .open("main", 0, TOKEN.into(), Arc::new(move |event| {
                if let McpEvent::Message { call, body } = event {
                    list.lock().unwrap().push(body);
                    if let Some(call) = call {
                        calls.send(call).unwrap();
                    }
                }
                true
            }))
            .unwrap();
        let answering = servers.clone();
        std::thread::spawn(move || {
            for call in incoming {
                answering.answer(started.id, call, "{\"ok\":1}".into());
            }
        });
        let port = started.port;
        let host = format!("Host: 127.0.0.1:{port}");
        let key = "Authorization: Bearer secret";
        let list = r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#;
        for (head, status) in [
            (format!("POST /mcp HTTP/1.1\r\n{host}"), 401),
            (format!("POST /mcp HTTP/1.1\r\n{host}\r\nAuthorization: Bearer secre"), 401),
            (format!("POST /mcp HTTP/1.1\r\n{host}\r\n{key}\r\nOrigin: http://127.0.0.1:{port}"), 403),
            (format!("POST /mcp HTTP/1.1\r\nHost: evil.test:{port}\r\n{key}"), 403),
            (format!("POST /mcp HTTP/1.1\r\n{key}"), 403),
            (format!("GET /mcp HTTP/1.1\r\n{host}\r\n{key}"), 405),
            (format!("POST /other HTTP/1.1\r\n{host}\r\n{key}"), 404),
        ] {
            assert!(ask(port, &head, list).starts_with(&format!("HTTP/1.1 {status}")), "{head}");
        }
        assert!(heard.lock().unwrap().is_empty());

        let good = format!("POST /mcp HTTP/1.1\r\n{host}\r\n{key}");
        let answer = ask(port, &good, list);
        assert!(answer.starts_with("HTTP/1.1 200") && answer.ends_with("{\"ok\":1}"), "{answer}");
        assert!(ask(port, &good, r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#).starts_with("HTTP/1.1 202"));
        assert!(ask(port, &good, "[1]").starts_with("HTTP/1.1 400"));
        let streamed = ask(port, &format!("{good}\r\nAccept: application/json, text/event-stream"), r#"{"jsonrpc":"2.0","id":"a","method":"tools/call","params":{}}"#);
        assert!(streamed.contains("text/event-stream") && streamed.contains("data: {\"ok\":1}\n\n"), "{streamed}");
        assert_eq!(heard.lock().unwrap().len(), 3);

        servers.stop(started.id);
        std::thread::sleep(Duration::from_millis(200));
        assert!(TcpStream::connect_timeout(&(Ipv4Addr::LOCALHOST, port).into(), Duration::from_millis(500)).is_err());
    }

    #[test]
    fn reads_chunks() {
        let mut body = vec![];
        read_chunks(&mut BufReader::new(&b"3\r\nabc\r\n2;x\r\nde\r\n0\r\n\r\n"[..]), &mut body).unwrap();
        assert_eq!(body, b"abcde");
        assert!(read_chunks(&mut BufReader::new(&b"ffffffffff\r\n"[..]), &mut vec![]).is_none());
    }
}
