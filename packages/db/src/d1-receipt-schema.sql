-- SPDX-License-Identifier: AGPL-3.0-only
-- Zero-Card Cloudflare D1 (SQLite) Receipt & C2SP tlog-tiles Schema
-- Default V1/V3 driver: RECEIPT_STORE_DRIVER=d1

CREATE TABLE IF NOT EXISTS receipts (
  receipt_id TEXT PRIMARY KEY,
  model_requested TEXT NOT NULL,
  model_served TEXT NOT NULL,
  upstream_provider TEXT NOT NULL,
  proof_tier TEXT NOT NULL,
  receipt_json TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  merkle_index INTEGER,
  merkle_root TEXT,
  silent_swap_detected INTEGER NOT NULL DEFAULT 0,
  tool_call_safety TEXT,
  ttft_ms REAL,
  latency_ms REAL,
  completion_tokens INTEGER
);

CREATE INDEX IF NOT EXISTS idx_receipts_expires_at ON receipts (expires_at);
CREATE INDEX IF NOT EXISTS idx_receipts_issued_at ON receipts (issued_at DESC, expires_at);
CREATE INDEX IF NOT EXISTS idx_receipts_merkle_null ON receipts (issued_at ASC, created_at ASC) WHERE merkle_index IS NULL;
CREATE INDEX IF NOT EXISTS idx_receipts_incidents ON receipts (issued_at DESC) WHERE silent_swap_detected = 1 OR tool_call_safety IN ('blocked-undeclared', 'malformed-json');

-- Latest public proof per model. The log index breaks equal-time ties.
CREATE TABLE IF NOT EXISTS model_challenge_states (
  model_id TEXT PRIMARY KEY,
  issued_at_ms INTEGER NOT NULL,
  version INTEGER NOT NULL,
  state_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_model_challenge_states_issued ON model_challenge_states (issued_at_ms DESC);

CREATE TABLE IF NOT EXISTS tlog_entries (
  merkle_index INTEGER PRIMARY KEY,
  receipt_id TEXT NOT NULL UNIQUE,
  leaf_hash_hex TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tlog_tiles (
  tile_path TEXT PRIMARY KEY,
  tile_data BLOB NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tlog_checkpoints (
  origin TEXT PRIMARY KEY,
  tree_size INTEGER NOT NULL,
  root_hash_base64 TEXT NOT NULL,
  note TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tlog_checkpoints_updated_at ON tlog_checkpoints (updated_at DESC);
