# Multi-Rail Cross-Border Payment & Verified Webhook Relay

Production reference architecture for orchestrating cross-border fiat-to-stablecoin corridors (NGN/GBP/USD <-> USDC/USDT <-> BRL/MXN) with cryptographic webhook verification, FATF Travel Rule & ISO 20022 compliance mapping, and double-entry financial reconciliation.

## Architecture Overview

1. **Unified Compliance Mapper (`src/types/compliance.ts`)**
   - Maps canonical customer/transfer intents into both **ISO 20022 (`pacs.008`)** bank wire structures (`UETR`, Debtor/Creditor identifiers) and **FATF Travel Rule** payloads (`BVN`, `NIN`, `CPF`, `CNPJ`, `CURP`, `RFC`, wallet custody classification).
2. **Local Settlement Orchestrator (`src/orchestrator.ts`)**
   - Executes gasless `ERC-4337` Smart Contract Account (`SCA`) USDC transfers via Circle Programmable Wallets.
   - Records balanced 3-leg double-entry journal rows (`DEBIT === CREDIT`) in SQLite (`node:sqlite`), automatically skimming platform fees and clearing House Float to `0.00`.
3. **Edge Webhook Receiver & Reconciliation API (`src/worker.ts`)**
   - Deployed on **Cloudflare Workers + D1** (`relay.axonforgesystems.tech`).
   - Validates `X-Circle-Signature` (`ECDSA P-256` / `SHA-256` with DER-to-P1363 conversion) via Web Crypto (`crypto.subtle`) in `<1ms` CPU time.
   - Enforces atomic idempotency (`INSERT OR IGNORE`) and exposes `GET /audit/reconcile` for real-time balance verification.

## Quick Start

    # 1. Run local end-to-end settlement & double-entry reconciliation
    npm run orchestrate

    # 2. Apply schema & deploy to Cloudflare Workers + D1
    npx wrangler d1 execute axonforge-ledger --remote --file=./schema.sql
    npx wrangler deploy
