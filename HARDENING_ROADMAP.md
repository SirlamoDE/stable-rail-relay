# 2-Week Production Hardening Roadmap (28 Hours)

## Module 1: Direct On-Chain Indexing & RPC Resilience (`viem`) — 8 Hours
- **Docs:** viem `createPublicClient`, `fallback()` transport, `getLogs` (`ERC-20 Transfer`), `waitForTransactionReceipt` confirmations.
- **Deliverable:** `src/chain-verifier.ts` verifying on-chain `Transfer` logs and block finality against D1 `transfers`.

## Module 2: Asynchronous Queues & Dead-Letter Recovery — 8 Hours
- **Docs:** Cloudflare Queues & Dead-Letter Queues (`DLQ`), exponential backoff retry patterns.
- **Deliverable:** `dead_letter_events` D1 table + authenticated `POST /admin/replay/:id` endpoint in `src/worker.ts`.

## Module 3: Automated Treasury & Ledger Reconciliation — 7 Hours
- **Docs:** Cloudflare Workers Cron Triggers (`scheduled()`), viem `readContract` (`ERC-20 balanceOf`).
- **Deliverable:** Hourly Cron auditor comparing D1 double-entry totals against live on-chain `balanceOf`.

## Module 4: Smart Contract & `ERC-4337` Revert Debugging — 5 Hours
- **Docs:** viem `decodeErrorResult`, JiffyScan `UserOperation` traces, USDC `FiatTokenV2_2` (`isBlacklisted`, `paused`).
- **Deliverable:** `GET /preflight/check?address=0x...` compliance preflight check + Tier-2 debugging runbook.
