//! The Horizon connection: picks the starting cursor, streams payments, detects dead sockets,
//! and records a heartbeat the API's /health endpoint uses to tell "idle" from "broken".

use crate::{processor, sse, Config};
use anyhow::{bail, Context, Result};
use futures_util::StreamExt;
use sqlx::PgPool;
use std::time::{Duration, Instant};
use tokio::time::timeout;
use tracing::{info, warn};

/// Observed on testnet (2026-12-28): an idle stream sends "hello", then nothing at all until
/// Horizon closes it with "byebye" at ~56s. Silence for longer than READ means a dead socket.
/// Worst healthy heartbeat gap is BEAT + 56s, well inside the API's 120s staleness limit.
const READ: Duration = Duration::from_secs(75);
const CONNECT: Duration = Duration::from_secs(10);
const BEAT: Duration = Duration::from_secs(15);
const MAX_BACKOFF: u64 = 30;

pub struct Streamer<'a> {
    cfg: &'a Config,
    pool: &'a PgPool,
    http: reqwest::Client,
    read_timeout: Duration,
    last_beat: Option<Instant>,
    /// Set when a record could not be processed. Suppresses the heartbeat until records flow
    /// again; otherwise each reconnect's "hello" would report a stuck reconciler as healthy.
    failing: bool,
    /// Whether the current connection delivered at least one frame.
    connected: bool,
}

impl<'a> Streamer<'a> {
    pub fn new(cfg: &'a Config, pool: &'a PgPool) -> Result<Self> {
        Ok(Self {
            cfg,
            pool,
            http: reqwest::Client::builder()
                .connect_timeout(CONNECT)
                .build()?,
            read_timeout: READ,
            last_beat: None,
            failing: false,
            connected: false,
        })
    }

    /// Reconnects forever.
    pub async fn run(&mut self) {
        let mut backoff = 1u64;
        loop {
            let r = self.stream_once().await;
            if self.connected && !self.failing {
                backoff = 1;
            }
            match r {
                Ok(()) => info!(backoff, "horizon stream ended; reconnecting"),
                Err(e) => {
                    warn!(
                        error = format!("{e:#}"),
                        backoff, "horizon stream error; reconnecting"
                    )
                }
            }
            tokio::time::sleep(Duration::from_secs(backoff)).await;
            backoff = (backoff * 2).min(MAX_BACKOFF);
        }
    }

    fn payments_url(&self, query: &str) -> String {
        format!(
            "{}/accounts/{}/payments?{query}",
            self.cfg.horizon_url.trim_end_matches('/'),
            self.cfg.treasury
        )
    }

    /// The saved cursor, or on first run the treasury's latest payment. That is saved before
    /// streaming: with "now", a drop before the first event would skip payments made meanwhile.
    async fn cursor(&self) -> Result<String> {
        if let Some(c) = processor::load_cursor(self.pool).await? {
            return Ok(c);
        }
        let get = async {
            let resp = self
                .http
                .get(self.payments_url("order=desc&limit=1"))
                .send()
                .await?;
            if resp.status() == reqwest::StatusCode::NOT_FOUND {
                return Ok(None); // account not created yet
            }
            let page: serde_json::Value = resp.error_for_status()?.json().await?;
            let records = page["_embedded"]["records"]
                .as_array()
                .context("unexpected Horizon payments page")?;
            match records.first() {
                None => Ok(None),
                Some(r) => Ok::<_, anyhow::Error>(Some(
                    r["paging_token"]
                        .as_str()
                        .context("payment without paging_token")?
                        .to_owned(),
                )),
            }
        };
        let latest = timeout(self.read_timeout, get)
            .await
            .context("timed out fetching the initial cursor")??;
        let cursor = latest.unwrap_or_else(|| "0".into());
        processor::save_cursor(self.pool, &cursor).await?;
        info!(%cursor, "initial cursor saved");
        Ok(cursor)
    }

    /// One connection, until Horizon closes it (Ok) or something goes wrong (Err).
    async fn stream_once(&mut self) -> Result<()> {
        self.connected = false;
        let cursor = self.cursor().await?;
        info!(%cursor, "connecting to horizon");
        let request = self
            .http
            .get(self.payments_url(&format!("cursor={cursor}&join=transactions")))
            .header("Accept", "text/event-stream")
            .send();
        let mut body = timeout(self.read_timeout, request)
            .await
            .context("timed out waiting for Horizon to respond")??
            .error_for_status()?
            .bytes_stream();
        let mut parser = sse::Parser::default();
        while let Some(chunk) = timeout(self.read_timeout, body.next())
            .await
            .context("horizon stream went silent")?
        {
            let events = parser.push(&chunk?)?;
            for data in &events {
                if let Err(e) = self.handle_event(data).await {
                    self.failing = true;
                    return Err(e);
                }
            }
            if !events.is_empty() {
                self.connected = true;
                self.beat().await?;
            }
        }
        if !self.connected {
            bail!("horizon closed the stream without sending anything");
        }
        self.failing = false;
        Ok(())
    }

    async fn handle_event(&mut self, data: &str) -> Result<()> {
        // Horizon also sends "hello" / "byebye" string frames; only objects are records.
        let value: serde_json::Value =
            serde_json::from_str(data).context("horizon sent a non-JSON event")?;
        if value.is_object() {
            // Never skipped on error: it may be someone's money. We retry and /health goes stale.
            let record: processor::Record =
                serde_json::from_value(value).context("unreadable payment record")?;
            processor::handle(self.pool, self.cfg, &record).await?;
            self.failing = false;
        }
        Ok(())
    }

    async fn beat(&mut self) -> Result<()> {
        if self.failing || self.last_beat.is_some_and(|t| t.elapsed() < BEAT) {
            return Ok(());
        }
        sqlx::query(
            "INSERT INTO reconciler_state (key, value, updated_at) VALUES ('heartbeat', 'ok', now())
             ON CONFLICT (key) DO UPDATE SET value = 'ok', updated_at = now()",
        )
        .execute(self.pool)
        .await?;
        self.last_beat = Some(Instant::now());
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_db_url;
    use std::sync::{Arc, Mutex};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    const HELLO: &str = "retry: 1000\nevent: open\ndata: \"hello\"\n\n";
    const EMPTY: &str = r#"{"_embedded":{"records":[]}}"#;

    enum Reply {
        Page(&'static str),
        Status(&'static str),
        /// Stream body, then close.
        Stream(String),
        /// Stream body, then hold the socket open without sending anything.
        Stall(String),
    }

    /// Fake Horizon: answers one connection per reply, in order, and records request paths.
    async fn horizon(replies: Vec<Reply>) -> (String, Arc<Mutex<Vec<String>>>) {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", l.local_addr().unwrap());
        let seen = Arc::new(Mutex::new(Vec::new()));
        let log = seen.clone();
        tokio::spawn(async move {
            let mut held = Vec::new();
            for reply in replies {
                let (mut s, _) = l.accept().await.unwrap();
                let mut req = Vec::new();
                while !req.ends_with(b"\r\n\r\n") {
                    req.push(s.read_u8().await.unwrap());
                }
                let req = String::from_utf8(req).unwrap();
                log.lock()
                    .unwrap()
                    .push(req.split(' ').nth(1).unwrap().to_owned());
                let sse = "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n";
                let (out, hold) = match reply {
                    Reply::Page(b) => (format!("HTTP/1.1 200 OK\r\ncontent-type: application/json\r\nconnection: close\r\n\r\n{b}"), false),
                    Reply::Status(st) => (format!("HTTP/1.1 {st}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n"), false),
                    Reply::Stream(b) => (format!("{sse}{b}"), false),
                    Reply::Stall(b) => (format!("{sse}{b}"), true),
                };
                s.write_all(out.as_bytes()).await.unwrap();
                if hold {
                    held.push(s);
                }
            }
            std::future::pending::<()>().await;
        });
        (url, seen)
    }

    /// reconciler_state is a global table, so each test gets its own schema.
    async fn state_db(name: &str) -> Option<PgPool> {
        let url = test_db_url()?;
        let schema = format!("reconciler_test_{name}_{}", std::process::id());
        let admin = PgPool::connect(&url).await.unwrap();
        for q in [
            format!("DROP SCHEMA IF EXISTS {schema} CASCADE"),
            format!("CREATE SCHEMA {schema}"),
            format!("CREATE TABLE {schema}.reconciler_state (LIKE public.reconciler_state INCLUDING ALL)"),
        ] {
            sqlx::query(&q).execute(&admin).await.unwrap();
        }
        let opts = url
            .parse::<sqlx::postgres::PgConnectOptions>()
            .unwrap()
            .options([("search_path", schema.as_str())]);
        Some(PgPool::connect_with(opts).await.unwrap())
    }

    async fn drop_db(pool: PgPool) {
        sqlx::query(
            "DO $$ BEGIN EXECUTE format('DROP SCHEMA %I CASCADE', current_schema()); END $$",
        )
        .execute(&pool)
        .await
        .unwrap();
    }

    async fn state(pool: &PgPool, key: &str) -> Option<String> {
        sqlx::query_scalar("SELECT value FROM reconciler_state WHERE key = $1")
            .bind(key)
            .fetch_optional(pool)
            .await
            .unwrap()
    }

    fn cfg(horizon_url: String) -> Config {
        Config {
            database_url: String::new(),
            horizon_url,
            treasury: "GT".into(),
            asset_code: "USDC".into(),
            asset_issuer: "GISSUER".into(),
        }
    }

    #[tokio::test]
    async fn first_run_saves_latest_cursor_and_survives_a_drop_before_any_event() {
        let Some(pool) = state_db("latest").await else {
            return;
        };
        let (url, seen) = horizon(vec![
            Reply::Page(r#"{"_embedded":{"records":[{"paging_token":"777"}]}}"#),
            Reply::Stream(String::new()),
            Reply::Stream(HELLO.into()),
        ])
        .await;
        let cfg = cfg(url);
        let mut s = Streamer::new(&cfg, &pool).unwrap();
        assert!(
            s.stream_once().await.is_err(),
            "empty stream is not healthy"
        );
        assert_eq!(state(&pool, "cursor").await.as_deref(), Some("777"));
        assert_eq!(state(&pool, "heartbeat").await, None);

        s.stream_once().await.unwrap();
        assert_eq!(state(&pool, "heartbeat").await.as_deref(), Some("ok"));
        let seen = seen.lock().unwrap().clone();
        assert_eq!(seen[0], "/accounts/GT/payments?order=desc&limit=1");
        for path in &seen[1..] {
            assert_eq!(path, "/accounts/GT/payments?cursor=777&join=transactions");
        }
        drop_db(pool).await;
    }

    #[tokio::test]
    async fn account_without_payments_starts_from_zero() {
        for (name, reply) in [
            ("empty", Reply::Page(EMPTY)),
            ("missing", Reply::Status("404 Not Found")),
        ] {
            let Some(pool) = state_db(name).await else {
                return;
            };
            let (url, _) = horizon(vec![reply]).await;
            let cfg = cfg(url);
            let s = Streamer::new(&cfg, &pool).unwrap();
            assert_eq!(s.cursor().await.unwrap(), "0");
            assert_eq!(state(&pool, "cursor").await.as_deref(), Some("0"));
            drop_db(pool).await;
        }
    }

    #[tokio::test]
    async fn failed_cursor_lookup_saves_nothing() {
        let Some(pool) = state_db("lookup").await else {
            return;
        };
        let (url, _) = horizon(vec![
            Reply::Status("503 Service Unavailable"),
            Reply::Page(r#"{"oops":1}"#),
        ])
        .await;
        let cfg = cfg(url);
        let s = Streamer::new(&cfg, &pool).unwrap();
        assert!(s.cursor().await.is_err());
        assert!(s.cursor().await.is_err());
        assert_eq!(state(&pool, "cursor").await, None);
        drop_db(pool).await;
    }

    #[tokio::test]
    async fn silent_socket_times_out_instead_of_hanging() {
        let Some(pool) = state_db("stall").await else {
            return;
        };
        processor::save_cursor(&pool, "5").await.unwrap();
        let (url, _) = horizon(vec![Reply::Stall(HELLO.into())]).await;
        let cfg = cfg(url);
        let mut s = Streamer::new(&cfg, &pool).unwrap();
        s.read_timeout = Duration::from_millis(200);
        let r = timeout(Duration::from_secs(5), s.stream_once())
            .await
            .expect("stream_once hung on a dead socket");
        assert!(r.unwrap_err().to_string().contains("silent"));
        drop_db(pool).await;
    }

    #[tokio::test]
    async fn stuck_record_keeps_cursor_and_silences_heartbeat_until_it_recovers() {
        let Some(pool) = state_db("stuck").await else {
            return;
        };
        processor::save_cursor(&pool, "5").await.unwrap();
        let good = r#"{"paging_token":"6","type":"create_account","transaction_hash":"h"}"#;
        let (url, _) = horizon(vec![
            Reply::Stream(format!("{HELLO}data: {{\"broken\":true}}\n\n")),
            Reply::Stall(HELLO.into()),
            Reply::Stream(format!("{HELLO}data: {good}\n\n")),
        ])
        .await;
        let cfg = cfg(url);
        let mut s = Streamer::new(&cfg, &pool).unwrap();
        s.read_timeout = Duration::from_millis(200);
        assert!(s.stream_once().await.is_err());
        sqlx::query("DELETE FROM reconciler_state WHERE key = 'heartbeat'")
            .execute(&pool)
            .await
            .unwrap();
        s.last_beat = None;
        assert!(s.stream_once().await.is_err());
        assert_eq!(
            state(&pool, "heartbeat").await,
            None,
            "hello must not mask it"
        );
        assert_eq!(state(&pool, "cursor").await.as_deref(), Some("5"));

        s.stream_once().await.unwrap();
        assert_eq!(state(&pool, "cursor").await.as_deref(), Some("6"));
        assert_eq!(state(&pool, "heartbeat").await.as_deref(), Some("ok"));
        drop_db(pool).await;
    }
}
