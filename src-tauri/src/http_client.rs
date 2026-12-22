//! Sends one request of the API client. Only what the user wrote is sent:
//! no cookies are kept and no accounts are used.

use std::io::Read;
use std::time::Duration;

use base64::Engine;
use serde::{Deserialize, Serialize};
use ureq::http::Request;
use ureq::ResponseExt;

use crate::error::{AppError, AppResult};

const MAX_BODY: u64 = 25 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpRequest {
    pub method: String,
    pub url: String,
    pub headers: Vec<(String, String)>,
    /// Base64.
    pub body: Option<String>,
    #[serde(default)]
    pub no_redirect: bool,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct HttpResponse {
    pub status: u16,
    pub status_text: String,
    pub headers: Vec<(String, String)>,
    pub url: String,
    /// Base64, at most 25 MB.
    pub body: String,
    pub cut: bool,
}

pub fn send(request: HttpRequest) -> AppResult<HttpResponse> {
    let lower = request.url.to_ascii_lowercase();
    if !lower.starts_with("http://") && !lower.starts_with("https://") {
        return Err(AppError::InvalidArgument("only http and https addresses can be used".into()));
    }
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(120)))
        .http_status_as_error(false)
        .allow_non_standard_methods(true)
        .max_redirects(if request.no_redirect { 0 } else { 10 })
        .max_redirects_will_error(!request.no_redirect)
        .user_agent("CreaCore")
        .build()
        .into();
    let mut builder = Request::builder().method(request.method.as_str()).uri(&request.url);
    for (name, value) in &request.headers {
        builder = builder.header(name, value);
    }
    let wrong = |e: ureq::http::Error| AppError::InvalidArgument(format!("the request is not valid: {e}"));
    let failed = |e: ureq::Error| AppError::Command(format!("no answer: {e}"));
    let mut response = match request.body {
        Some(body) => {
            let bytes = base64::engine::general_purpose::STANDARD.decode(body).map_err(|e| AppError::InvalidArgument(e.to_string()))?;
            agent.run(builder.body(bytes).map_err(wrong)?).map_err(failed)?
        }
        None => agent.run(builder.body(()).map_err(wrong)?).map_err(failed)?,
    };
    let headers = response.headers().iter().map(|(k, v)| (k.to_string(), String::from_utf8_lossy(v.as_bytes()).into_owned())).collect();
    let url = response.get_uri().to_string();
    let status = response.status();
    let mut bytes = Vec::new();
    response.body_mut().as_reader().take(MAX_BODY + 1).read_to_end(&mut bytes).map_err(|e| AppError::Command(format!("the answer stopped early: {e}")))?;
    let cut = bytes.len() as u64 > MAX_BODY;
    bytes.truncate(MAX_BODY as usize);
    Ok(HttpResponse {
        status: status.as_u16(),
        status_text: status.canonical_reason().unwrap_or_default().to_string(),
        headers,
        url,
        body: base64::engine::general_purpose::STANDARD.encode(bytes),
        cut,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;

    /// Answers each connection with the given text and hands back what was asked.
    fn server(answers: Vec<&'static str>) -> (String, std::thread::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let thread = std::thread::spawn(move || {
            answers
                .into_iter()
                .map(|answer| {
                    let (mut stream, _) = listener.accept().unwrap();
                    let mut reader = BufReader::new(stream.try_clone().unwrap());
                    let (mut asked, mut length) = (String::new(), 0);
                    loop {
                        let mut line = String::new();
                        reader.read_line(&mut line).unwrap();
                        if let Some(n) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                            length = n.trim().parse().unwrap();
                        }
                        asked += &line;
                        if line == "\r\n" || line.is_empty() {
                            break;
                        }
                    }
                    let mut body = vec![0; length];
                    reader.read_exact(&mut body).unwrap();
                    asked += &String::from_utf8(body).unwrap();
                    stream.write_all(answer.as_bytes()).unwrap();
                    asked
                })
                .collect()
        });
        (url, thread)
    }
    fn request(method: &str, url: String) -> HttpRequest {
        HttpRequest { method: method.into(), url, headers: vec![("X-Test".into(), "1".into())], body: None, no_redirect: false }
    }

    #[test]
    fn sends_and_reads() {
        let (url, thread) = server(vec!["HTTP/1.1 404 Not Found\r\nX-A: b\r\nContent-Length: 2\r\nConnection: close\r\n\r\nno"]);
        let mut r = request("POST", format!("{url}/a?b=1"));
        r.body = Some(base64::engine::general_purpose::STANDARD.encode("hello"));
        let answer = send(r).unwrap();
        assert_eq!((answer.status, answer.status_text.as_str(), answer.body.as_str(), answer.cut), (404, "Not Found", "bm8=", false));
        assert!(answer.headers.contains(&("x-a".into(), "b".into())));
        let asked = thread.join().unwrap().remove(0);
        assert!(asked.starts_with("POST /a?b=1 HTTP/1.1") && asked.ends_with("\r\n\r\nhello"), "{asked}");
        assert!(asked.to_ascii_lowercase().contains("x-test: 1"));
    }

    #[test]
    fn follows_redirects_unless_told_not_to() {
        const MOVED: &str = "HTTP/1.1 302 Found\r\nLocation: /next\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        let (url, thread) = server(vec![MOVED, "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok", MOVED]);
        let answer = send(request("GET", url.clone())).unwrap();
        assert_eq!((answer.status, answer.url), (200, format!("{url}/next")));
        let mut r = request("GET", url.clone());
        r.no_redirect = true;
        assert_eq!(send(r).unwrap().status, 302);
        thread.join().unwrap();
        assert!(send(request("GET", "file:///c:/x".into())).is_err());
    }
}
