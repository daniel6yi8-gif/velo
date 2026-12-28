-- Bumped on password change/reset: every session issued before it stops working.
ALTER TABLE merchants ADD COLUMN token_version INT NOT NULL DEFAULT 0;

CREATE TABLE password_resets (
  merchant_id UUID PRIMARY KEY REFERENCES merchants(id) ON DELETE CASCADE,  -- one live token per merchant
  token_hash  TEXT NOT NULL UNIQUE,    -- sha256; the plaintext exists only in the email
  expires_at  TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE invoices ADD COLUMN idempotency_key TEXT;
CREATE UNIQUE INDEX invoices_idempotency ON invoices (merchant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- After this time the signed payout can no longer enter a ledger, so "not on chain" is a final answer.
ALTER TABLE settlements ADD COLUMN tx_valid_until TIMESTAMPTZ;
CREATE INDEX settlements_submitting ON settlements (created_at) WHERE status = 'submitting';
