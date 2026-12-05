//! 檔案的串流傳送（支援 Range，影片可以拖進度）與串流接收（不整個讀進記憶體）。

use std::path::Path;

use axum::body::Body;
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::Response;
use futures_util::StreamExt;
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};

use crate::error::{Error, R, bad, internal, not_found};

const MIME: &[(&str, &str)] = &[
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("gif", "image/gif"),
    ("webp", "image/webp"),
    ("avif", "image/avif"),
    ("mp4", "video/mp4"),
    ("webm", "video/webm"),
    ("mov", "video/quicktime"),
    ("mp3", "audio/mpeg"),
    ("m4a", "audio/mp4"),
    ("wav", "audio/wav"),
    ("ogg", "audio/ogg"),
    ("pdf", "application/pdf"),
    ("epub", "application/epub+zip"),
    ("txt", "text/plain; charset=utf-8"),
    ("md", "text/plain; charset=utf-8"),
    ("json", "application/json"),
];

/// 內容類型；svg 可以帶腳本，一律當成下載（不在伺服器的網域上執行）
pub fn mime_of(name: &str) -> &'static str {
    let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    MIME.iter().find(|(e, _)| *e == ext).map(|(_, m)| *m).unwrap_or("application/octet-stream")
}

pub enum Range {
    All,
    Part(u64, u64),
    Invalid,
}

/// Range 標頭 → [start, end]（含）
pub fn parse_range(h: Option<&str>, total: u64) -> Range {
    let Some(h) = h else { return Range::All };
    let Some(spec) = h.trim().strip_prefix("bytes=") else { return Range::Invalid };
    let Some((a, b)) = spec.split_once('-') else { return Range::Invalid };
    let num = |s: &str| if s.is_empty() { Some(None) } else { s.parse::<u64>().ok().map(Some) };
    let (Some(a), Some(b)) = (num(a), num(b)) else { return Range::Invalid };
    let (start, end) = match (a, b) {
        (None, None) => return Range::Invalid,
        (None, Some(n)) => (total.saturating_sub(n), total.saturating_sub(1)),
        (Some(s), None) => (s, total.saturating_sub(1)),
        (Some(s), Some(e)) => (s, e.min(total.saturating_sub(1))),
    };
    if total == 0 || start > end || start >= total { Range::Invalid } else { Range::Part(start, end) }
}

pub struct SendOpts<'a> {
    pub range: Option<&'a str>,
    pub head: bool,
    pub mime: &'a str,
    /// 下載的檔名（attachment）；None 是直接顯示
    pub download: Option<&'a str>,
    pub cache: &'a str,
}

pub async fn send_file(path: &Path, o: SendOpts<'_>) -> R<Response> {
    let mut file = tokio::fs::File::open(path).await.map_err(|e| if e.kind() == std::io::ErrorKind::NotFound { not_found("not found") } else { e.into() })?;
    let meta = file.metadata().await?;
    if !meta.is_file() {
        return Err(bad("Not a file"));
    }
    let size = meta.len();
    let mut b = Response::builder()
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_TYPE, o.mime)
        .header(header::CACHE_CONTROL, o.cache)
        .header("x-content-type-options", "nosniff");
    if let Some(name) = o.download {
        b = b.header(header::CONTENT_DISPOSITION, content_disposition(name));
    }
    let (status, start, len) = match parse_range(o.range, size) {
        Range::Invalid if o.range.is_some() => {
            return Ok(b.status(StatusCode::RANGE_NOT_SATISFIABLE).header(header::CONTENT_RANGE, format!("bytes */{size}")).body(Body::empty()).map_err(|e| internal(e.to_string()))?);
        }
        Range::Part(a, e) => {
            b = b.header(header::CONTENT_RANGE, format!("bytes {a}-{e}/{size}"));
            (StatusCode::PARTIAL_CONTENT, a, e - a + 1)
        }
        _ => (StatusCode::OK, 0, size),
    };
    b = b.status(status).header(header::CONTENT_LENGTH, len);
    if o.head {
        return b.body(Body::empty()).map_err(|e| internal(e.to_string()));
    }
    file.seek(std::io::SeekFrom::Start(start)).await?;
    let stream = tokio_util::io::ReaderStream::with_capacity(file.take(len), 256 * 1024);
    b.body(Body::from_stream(stream)).map_err(|e| internal(e.to_string()))
}

/// RFC 6266：ASCII 的後備檔名＋UTF-8 的檔名
fn content_disposition(name: &str) -> HeaderValue {
    let ascii: String = name.chars().map(|c| if c.is_ascii_graphic() && c != '"' && c != '\\' || c == ' ' { c } else { '_' }).collect();
    let mut enc = String::new();
    for b in name.bytes() {
        if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
            enc.push(b as char);
        } else {
            enc.push_str(&format!("%{b:02X}"));
        }
    }
    HeaderValue::from_str(&format!("attachment; filename=\"{ascii}\"; filename*=UTF-8''{enc}")).unwrap_or(HeaderValue::from_static("attachment"))
}

/// 把請求的內容一段一段寫進檔案，回傳寫了幾個位元組；超過 `max` 就停
pub async fn write_body(body: Body, file: &mut tokio::fs::File, max: u64) -> R<u64> {
    let mut stream = body.into_data_stream();
    let mut n: u64 = 0;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| bad(format!("Upload interrupted: {e}")))?;
        n += chunk.len() as u64;
        if n > max {
            return Err(Error::new(StatusCode::PAYLOAD_TOO_LARGE, "The file is too big"));
        }
        file.write_all(&chunk).await?;
    }
    file.flush().await?;
    Ok(n)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranges() {
        assert!(matches!(parse_range(Some("bytes=0-9"), 100), Range::Part(0, 9)));
        assert!(matches!(parse_range(Some("bytes=90-"), 100), Range::Part(90, 99)));
        assert!(matches!(parse_range(Some("bytes=-10"), 100), Range::Part(90, 99)));
        assert!(matches!(parse_range(Some("bytes=100-"), 100), Range::Invalid));
        assert!(matches!(parse_range(Some("bytes=5-1"), 100), Range::Invalid));
        assert!(matches!(parse_range(None, 100), Range::All));
        assert_eq!(mime_of("x.SVG"), "application/octet-stream");
        assert_eq!(mime_of("a.mp4"), "video/mp4");
    }
}
