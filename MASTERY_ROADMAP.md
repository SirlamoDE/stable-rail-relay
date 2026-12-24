# Enterprise Payment Infrastructure & Multi-Rail Integration Mastery Roadmap (60+ Hours)

**Engineer:** Mesh (SirlamoDE / AxonForge Systems)
**Target Mandate:** IT Support & API Integration Specialist (Multi-Entity Fintech Ecosystem: Banks, PSP, Trading Houses, Crypto Exchange) & Enterprise Payment Consulting
**Stack:** TypeScript, Node.js (node:sqlite, Web Crypto), Cloudflare Workers & D1, Currencycloud, Circle Web3 Services & CCTP, Bridge by Stripe, Fireblocks, ISO 20022 & FATF Travel Rule

---

## Phase 1: Traditional Banking, FX & Virtual Account Rails (Currencycloud)
- **House Account vs. Sub-Account (`on_behalf_of`):** Master Omnibus House Accounts hold liquidity float and skimmed fee revenue; segregated Sub-Accounts hold individual customer/merchant balances and virtual IBANs (`vIBANs`). Write operations authenticate with the master key and scope execution via `on_behalf_of`.
- **Multi-Rail Fiat Routing:** UK Faster Payments (`FPS` - 6-digit Sort Code + 8-digit Account Number embedded inside UK IBANs), SEPA, US FedWire (`IMAD`), US ACH (`trace_number`), Nigeria (`NIBSS NIP`), Brazil (`Pix`), and Mexico (`SPEI`).
- **FX Treasury & Cut-Off Mechanics:** Booking `Tom` (`T+1`) vs. `Spot` (`T+2`) FX conversions; handling Friday market cut-off rollovers (settlement rolls to Monday `15:00 UTC`).
- **Authentication & Strict Idempotency:** Managing 30-minute rolling `X-Auth-Token` sessions (avoiding 4-strike lockouts) plus enforcing client-generated `UUID v4` idempotency keys on all funding/conversion calls.
- **Hands-On Completed:** Provisioned UK Virtual Named Account (`vIBAN`), executed `Tom` (`T+1`) `GBP -> CAD` conversion quote, simulated inbound Faster Payments deposit with `UUID` idempotency, and verified ledger posting.

---

## Phase 2: Institutional Stablecoin Custody, Account Abstraction & CCTP (Circle)
- **Custody Architectures (`EOA` vs. `SCA` vs. `MSCA`):**
  - `EOA`: Single private key; required on Solana, Aptos, and NEAR; ideal on Ethereum L1 to avoid contract deployment gas.
  - `SCA` (`ERC-4337`): Uses lazy deployment (deploys on first outbound transaction) and unlocks Circle Gas Station sponsorship on EVM L2s (`Polygon`, `Arbitrum`, `Base`) so deposit wallets never hold native gas tokens.
  - `MSCA`: Extends `SCA` with plug-in modules (multisig governance, passkeys).
- **Gas Abstraction (`Gas Station` vs. `Paymaster`):**
  - **Gas Station:** Platform sponsors gas within `0:00 UTC` (`1:00 AM WAT`) daily spending limits (monitoring billing thresholds to prevent policy pauses).
  - **Circle Paymaster:** End-users pay gas directly in `USDC` (+10% surcharge) via off-chain `EIP-2612` `permit()` signatures.
- **Chain-Specific Operational Constraints:**
  - **Solana (`SPL`):** Requires initialized Associated Token Accounts (`ATAs`, ~0.002 SOL rent) per token mint before receiving USDC; no Replace-By-Fee (wait ~90s blockhash expiry before retrying).
  - **6-Decimal Subunit Precision:** USDC/USDT use 6 atomic decimals (`1_000_000n = 1 USDC`).
- **Cross-Chain Transfer Protocol (`CCTP`):** Native burn-and-mint (`depositForBurn` -> Circle Iris Attestation API `40 req/sec` limit -> `receiveMessage`) vs. `Forwarding Service` (`depositForBurnWithHook`), eliminating wrapped-token fragmentation (`USDC.e` vs. native `USDC`) across numeric Domain IDs (`0` Ethereum, `5` Solana, `7` Polygon, `26` Arc).
- **Hands-On Completed:** Registered RSA-encrypted 32-byte Entity Secret, built idempotent `create-wallet.ts` and `send-tokens.ts` scripts across `ARC-TESTNET` and `MATIC-AMOY`, and executed live gasless `USDC` transfers.

---

## Phase 3: Fiat-to-Stablecoin Orchestration & Cross-Border Corridors (Bridge by Stripe)
- **Four Orchestration Primitives:**
  1. **Transfers:** Single API-triggered on-ramps, off-ramps, or crypto-to-crypto conversions.
  2. **Static Template Transfers:** Persistent deposit instructions for recurring B2B trade routes.
  3. **Virtual Accounts:** Virtual bank accounts (`ACH`, `Wire`, `SEPA`, `FPS`, `SPEI`, `Pix`) that auto-convert incoming fiat into on-chain stablecoins.
  4. **Liquidation Addresses:** Permanent blockchain addresses (`chain: "evm"`, `currency: "all_supported"`) that auto-liquidate incoming crypto into local fiat bank payouts (`NIP` NGN, `Pix` BRL, `SPEI` MXN).
- **Corridor Minimums & Edge Cases:** Handling regional minimums (`NIP NGN -> Solana USDC` `min: 4,500 NGN`), `funds_below_threshold` escrow accrual (`combined_from`), `microdeposit` sub-$1 verification events, and EEA MiCA restrictions (`USDC` & `EURC` only; `USDT` blocked in EEA).
- **Safe Crypto Return Policies & Memo Chains:** Never use `refund_to_sender` on deposits originating from shared exchange omnibus hot wallets (always use `strategy: "static_address"`), configure `ERC-20` fallbacks for `Tron (TRC-20)` USDT deposits, and enforce `blockchain_memo` tags on Stellar/XRP/TON.

---

## Phase 4: Institutional Custody Governance (Fireblocks)
- **Vault Segmentation:** Separating Customer Deposit Vaults (segregated merchant addresses) from Omnibus Treasury / Withdrawal Vaults (pooled liquidity managed by trading desks).
- **Transaction Authorization Policies (`TAP`):** Multi-approver governance rules enforcing threshold sign-offs (e.g., 2-of-3 Treasury Signers + KYT pass on high-value sweeps).
- **Tron (`TRC-20`) Energy & Bandwidth:** Managing TRX staking/Energy vs. Gas Station auto-fueling so high-frequency `USDT (TRC-20)` sweeps do not burn excessive native TRX fees.

---

## Phase 5: Compliance, Travel Rule, ISO 20022 & Double-Entry Correctness
- **KYT & Terminal State Triage:** Distinguish technical/RPC failures (`FAILED` -> safe to diagnose and retry idempotently) from automated AML/sanctions blocks (`DENIED` / `in_review` -> never retry; escalate to Compliance/MLRO).
- **FATF Travel Rule & ISO 20022 (`pacs.008`) Unification:** Mapping canonical customer records (`BVN`, `NIN`, `TIN` for Nigeria; `CPF`, `CNPJ` for Brazil; `CURP`, `RFC` for Mexico) plus `wallet_type` (`hosted`, `self_custodied`, `external`) and ownership attestation timestamps across both bank wires (`UETR`, `Dbtr`, `Cdtr`) and on-chain transfers.
- **Double-Entry Financial Accounting:** Enforcing `SUM(DEBIT) === SUM(CREDIT)` across every leg of a cross-border transaction (`initial_amount` gross -> `developer_fee` skim -> `final_amount` external settlement) so `House Float` clears cleanly to `0.00` upon finality.
- **Hands-On Completed:** Built `src/types/compliance.ts`, `schema.sql`, and `src/orchestrator.ts` (`node:sqlite`), executing a live Nigeria (`BVN`) -> Brazil (`CNPJ`) settlement on Polygon Amoy and verifying `Total Debits: 0.6 USDC === Total Credits: 0.6 USDC` and `House Float: 0 USDC (Cleared)`.

---

## Phase 6: Edge Cryptographic Webhook Infrastructure (Cloudflare Workers + D1)
- **Zero-Trust Cryptographic Verification:** Validating `X-Circle-Signature` (`ECDSA P-256` + `SHA-256` with DER-to-IEEE-P1363 conversion) against Circle's dynamic public keys using Web Crypto (`crypto.subtle`) in `< 500 microseconds` CPU time.
- **Out-of-Order & Idempotent Event Processing:** Handling asynchronous `QUEUED -> CLEARED -> SENT -> CONFIRMED -> COMPLETE` events even when `inbound` arrives before `outbound`, deduplicating deliveries atomically via `INSERT OR IGNORE INTO webhook_events`, and parsing external schemas forward-compatibly.
- **Production Deployment Completed:** Deployed `axonforge-payment-relay` to Cloudflare Workers + D1 (`axonforge-ledger`) on custom domain `relay.axonforgesystems.tech`, connected live Circle webhooks, verified live signature ingestion (`verified_webhooks_stored: 1`), built a live HTML reconciliation dashboard at `/`, and published the full public reference repository at `github.com`.
