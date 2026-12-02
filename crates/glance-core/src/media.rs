//! Guarded image reads (for the Markdown preview) and external-URL validation.
use crate::fs::resolve_inside;
use std::path::Path;

pub const MAX_IMAGE: u64 = 10 * 1024 * 1024;

/// Read a repo image and return it as a `data:` URL. The path must resolve inside
/// `root`, have an image extension, and its bytes must match that type.
pub fn read_image(root: &Path, rel: &str) -> Result<String, String> {
    let ext = Path::new(rel)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    let mime = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        _ => return Err(format!("Not an image: {rel}")),
    };
    let abs = resolve_inside(root, rel)?.ok_or_else(|| format!("Image not found: {rel}"))?;
    let meta = std::fs::metadata(&abs).map_err(|e| format!("{rel}: {e}"))?;
    if !meta.is_file() {
        return Err(format!("Not a file: {rel}"));
    }
    if meta.len() > MAX_IMAGE {
        return Err(format!("Image too large (over 10 MB): {rel}"));
    }
    let bytes = std::fs::read(&abs).map_err(|e| format!("{rel}: {e}"))?;
    if bytes.len() as u64 > MAX_IMAGE {
        return Err(format!("Image too large (over 10 MB): {rel}"));
    }
    if !sniff_ok(mime, &bytes) {
        return Err(format!("File content is not a valid image: {rel}"));
    }
    Ok(format!("data:{mime};base64,{}", base64(&bytes)))
}

fn sniff_ok(mime: &str, b: &[u8]) -> bool {
    match mime {
        "image/png" => b.starts_with(b"\x89PNG\r\n\x1a\n"),
        "image/jpeg" => b.starts_with(&[0xFF, 0xD8, 0xFF]),
        "image/gif" => b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a"),
        "image/webp" => b.len() >= 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP",
        "image/avif" => b.len() >= 12 && &b[4..8] == b"ftyp" && (&b[8..12] == b"avif" || &b[8..12] == b"avis"),
        "image/bmp" => b.starts_with(b"BM"),
        "image/x-icon" => b.starts_with(&[0, 0, 1, 0]) || b.starts_with(&[0, 0, 2, 0]),
        "image/svg+xml" => match std::str::from_utf8(b) {
            Ok(s) => {
                let t = s.trim_start_matches('\u{feff}').trim_start();
                t.starts_with("<svg") || t.starts_with("<?xml")
            }
            Err(_) => false,
        },
        _ => false,
    }
}

fn base64(b: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(b.len().div_ceil(3) * 4);
    for c in b.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    out
}

/// Accept only plain `http://` / `https://` URLs with a host and no whitespace or
/// control characters. Returns the URL unchanged when valid.
pub fn validate_url(url: &str) -> Result<&str, String> {
    let bad = || Err(format!("Refusing to open URL: {}", url.chars().take(200).collect::<String>()));
    if url.len() > 8192 || url.chars().any(|c| c.is_control() || c.is_whitespace() || c == '\\') {
        return bad();
    }
    let lower = url.to_ascii_lowercase();
    let rest = if let Some(r) = lower.strip_prefix("https://") {
        r
    } else if let Some(r) = lower.strip_prefix("http://") {
        r
    } else {
        return bad();
    };
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host = host.rsplit('@').next().unwrap_or("");
    if host.is_empty() || host.starts_with(':') || host.starts_with('-') {
        return bad();
    }
    Ok(url)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn b64() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
    }
    #[test]
    fn urls() {
        assert!(validate_url("https://example.com/a?b=c#d").is_ok());
        assert!(validate_url("http://localhost:3000").is_ok());
        assert!(validate_url("HTTPS://Example.com").is_ok());
        for u in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "cursor://file/x",
            "data:text/html,hi",
            "mailto:a@b.c",
            "https://",
            "http:///x",
            "https://a b",
            "https://a\nb",
            "https://a\\b",
            "-a https://x",
            "https://-a",
            "ftp://x",
            "",
        ] {
            assert!(validate_url(u).is_err(), "{u}");
        }
    }
}
