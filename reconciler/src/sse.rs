//! Incremental Server-Sent Events parser. Works on bytes, so a UTF-8 character or a line
//! split across two network chunks is reassembled before decoding.

use anyhow::{bail, Context, Result};

/// A single Horizon record is a few KB; anything near this size is a broken peer.
const MAX_PENDING: usize = 4 * 1024 * 1024;

#[derive(Default)]
pub struct Parser {
    line: Vec<u8>,
    data: Option<Vec<u8>>,
}

impl Parser {
    /// Feeds one network chunk; returns the `data` payload of every event it completes.
    pub fn push(&mut self, chunk: &[u8]) -> Result<Vec<String>> {
        let mut events = Vec::new();
        for &b in chunk {
            if b != b'\n' {
                self.line.push(b);
                continue;
            }
            let mut line = std::mem::take(&mut self.line);
            if line.last() == Some(&b'\r') {
                line.pop();
            }
            if line.is_empty() {
                if let Some(d) = self.data.take() {
                    events.push(String::from_utf8(d).context("event is not valid UTF-8")?);
                }
            } else if let Some(v) = line.strip_prefix(b"data:") {
                let v = v.strip_prefix(b" ").unwrap_or(v);
                match &mut self.data {
                    Some(d) => {
                        d.push(b'\n');
                        d.extend_from_slice(v);
                    }
                    None => self.data = Some(v.to_vec()),
                }
            }
        }
        if self.line.len() + self.data.as_ref().map_or(0, Vec::len) > MAX_PENDING {
            bail!("event exceeds {MAX_PENDING} bytes");
        }
        Ok(events)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn horizon_hello_and_byebye() {
        let mut p = Parser::default();
        let e = p
            .push(b"retry: 1000\nevent: open\ndata: \"hello\"\n\nretry: 10\nevent: close\ndata: \"byebye\"\n\n")
            .unwrap();
        assert_eq!(e, ["\"hello\"", "\"byebye\""]);
    }

    #[test]
    fn any_chunking_gives_the_same_events() {
        let raw =
            "id: 1\ndata: {\"memo\":\"café ✓\"}\n\n: ping\n\ndata: a\ndata: b\r\n\r\n".as_bytes();
        for size in 1..raw.len() {
            let mut p = Parser::default();
            let got: Vec<String> = raw.chunks(size).flat_map(|c| p.push(c).unwrap()).collect();
            assert_eq!(got, ["{\"memo\":\"café ✓\"}", "a\nb"], "chunk size {size}");
        }
    }

    #[test]
    fn incomplete_event_is_held_back() {
        let mut p = Parser::default();
        assert!(p.push(b"data: {\"a\":1}\n").unwrap().is_empty());
        assert_eq!(p.push(b"\n").unwrap(), ["{\"a\":1}"]);
    }

    #[test]
    fn invalid_utf8_and_unbounded_events_are_errors() {
        assert!(Parser::default().push(b"data: \xff\n\n").is_err());
        assert!(Parser::default()
            .push(&vec![b'x'; MAX_PENDING + 1])
            .is_err());
    }
}
