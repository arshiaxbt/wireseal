-- Wireseal V3.5 Cost Hardening: Drop redundant secondary indexes on D1 receipts
-- Reduces per-INSERT D1 row-write amplification from 7 -> 5 writes (-28.6%)
-- Safe and idempotent to run on existing Cloudflare D1 databases.

DROP INDEX IF EXISTS idx_receipts_model_issued;
DROP INDEX IF EXISTS idx_receipts_model_created;
