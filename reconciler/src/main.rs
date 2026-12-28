//! Velo reconciler: streams treasury payments from Horizon and marks invoices paid.
//! Every effect of one payment (event row, invoice status, ledger credit, webhook outbox rows,
//! NOTIFY, cursor) commits in ONE transaction, keyed by Horizon's paging_token, so replays are no-ops.

mod processor;
mod sse;
mod stream;

use anyhow::{Context, Result};
use tokio::signal::unix::{signal, SignalKind};
use tracing::info;

#[derive(Clone, Debug)]
pub struct Config {
    pub database_url: String,
    pub horizon_url: String,
    pub treasury: String,
    pub asset_code: String,
    pub asset_issuer: String,
}

fn env(k: &str) -> Result<String> {
    std::env::var(k).with_context(|| format!("missing env {k}"))
}

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .json()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()),
        )
        .init();
    let cfg = Config {
        database_url: env("DATABASE_URL")?,
        horizon_url: std::env::var("HORIZON_URL")
            .unwrap_or_else(|_| "https://horizon-testnet.stellar.org".into()),
        treasury: env("TREASURY_PUBLIC_KEY")?,
        asset_code: std::env::var("USDC_ASSET_CODE").unwrap_or_else(|_| "USDC".into()),
        asset_issuer: env("USDC_ASSET_ISSUER")?,
    };
    let pool = sqlx::postgres::PgPoolOptions::new()
        .max_connections(4)
        .connect(&cfg.database_url)
        .await?;
    info!(treasury = %cfg.treasury, "reconciler starting");

    // Cancelling mid-payment is safe: its transaction rolls back and the saved cursor replays it.
    let mut sigterm = signal(SignalKind::terminate())?;
    let mut streamer = stream::Streamer::new(&cfg, &pool)?;
    tokio::select! {
        _ = streamer.run() => {}
        _ = tokio::signal::ctrl_c() => {}
        _ = sigterm.recv() => {}
    }
    info!("shutting down");
    Ok(())
}

/// Database tests are skipped locally without TEST_DATABASE_URL, but must never silently skip in CI.
#[cfg(test)]
fn test_db_url() -> Option<String> {
    let url = std::env::var("TEST_DATABASE_URL").ok();
    assert!(
        url.is_some() || std::env::var_os("CI").is_none(),
        "TEST_DATABASE_URL must be set in CI"
    );
    url
}
