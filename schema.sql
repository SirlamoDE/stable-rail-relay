-- 1. Chart of Accounts (House Float, Merchant Sub-Accounts, Fee Revenue, Suspense)
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  account_type TEXT NOT NULL CHECK (account_type IN ('HOUSE_FLOAT', 'MERCHANT_WALLET', 'FEE_REVENUE', 'SUSPENSE')),
  currency TEXT NOT NULL,
  rail TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 2. Master Cross-Border Transfers (State Machine + Fee Waterfall)
CREATE TABLE IF NOT EXISTS transfers (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT UNIQUE NOT NULL,
  customer_id TEXT NOT NULL,
  source_rail TEXT NOT NULL,
  source_currency TEXT NOT NULL,
  destination_rail TEXT NOT NULL,
  destination_currency TEXT NOT NULL,
  initial_amount TEXT NOT NULL,
  developer_fee TEXT NOT NULL DEFAULT '0.00',
  exchange_fee TEXT NOT NULL DEFAULT '0.00',
  gas_fee TEXT NOT NULL DEFAULT '0.00',
  final_amount TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('AWAITING_FUNDS', 'FUNDS_RECEIVED', 'IN_REVIEW', 'SUBMITTED', 'COMPLETE', 'FAILED', 'DENIED', 'REFUNDED')),
  external_trace_id TEXT, -- UETR, IMAD, or Blockchain txHash
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 3. Immutable Double-Entry Journal (Every movement = balanced DEBIT + CREDIT rows)
CREATE TABLE IF NOT EXISTS ledger_entries (
  id TEXT PRIMARY KEY,
  transfer_id TEXT NOT NULL REFERENCES transfers(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  direction TEXT NOT NULL CHECK (direction IN ('DEBIT', 'CREDIT')),
  amount TEXT NOT NULL,
  currency TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 4. Webhook Event Inbox (Idempotency & Replay Audit Log)
CREATE TABLE IF NOT EXISTS webhook_events (
  notification_id TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('CIRCLE', 'CURRENCYCLOUD', 'BRIDGE')),
  event_type TEXT NOT NULL,
  signature_valid INTEGER NOT NULL CHECK (signature_valid IN (0, 1)),
  raw_payload TEXT NOT NULL,
  processed_at TEXT NOT NULL DEFAULT (datetime('now'))
);
