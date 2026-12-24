import fs from "node:fs";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { initiateDeveloperControlledWalletsClient } from "@circle-fin/developer-controlled-wallets";
import {
  type CrossBorderIntent,
  toIso20022Pacs008,
  toTravelRulePayload,
} from "./types/compliance.ts";

// 1. Initialize Local SQLite Double-Entry Database
const db = new DatabaseSync("./ledger.db");
const schemaSql = fs.readFileSync("./schema.sql", "utf-8");
db.exec(schemaSql);

// 2. Initialize Circle SDK Client
const circle = initiateDeveloperControlledWalletsClient({
  apiKey: process.env.CIRCLE_API_KEY!,
  entitySecret: process.env.CIRCLE_ENTITY_SECRET!,
});

// Your live Polygon Amoy SCA & EOA wallets from Day 1-2
const SOURCE_SCA_WALLET = "0x14e3124e87c82f06ea889af17e165b3916241c77";
const DEST_EOA_WALLET = "0x31199eec03e16725b49918991d60bc37c731eb82";
const POLYGON_AMOY_USDC = "0x8b0180f2101c8260d49339abfee87927412494b4";

function seedChartOfAccounts() {
  const insertAcct = db.prepare(`
    INSERT OR IGNORE INTO accounts (id, owner_id, account_type, currency, rail)
    VALUES (?, ?, ?, ?, ?)
  `);

  insertAcct.run("acct_merchant_ngn", "cust_lagos_agro_ltd", "MERCHANT_WALLET", "USDC", "NIP_TO_POLYGON");
  insertAcct.run("acct_house_float", "axonforge_treasury", "HOUSE_FLOAT", "USDC", "POLYGON_AMOY");
  insertAcct.run("acct_fee_revenue", "axonforge_revenue", "FEE_REVENUE", "USDC", "INTERNAL");
  insertAcct.run("acct_external_settlement","external_beneficial_rail","SUSPENSE","USDC","POLYGON_AMOY");
}

function postDoubleEntry(
  transferId: string,
  debitAccountId: string,
  creditAccountId: string,
  amount: string,
  currency: string
) {
  const insertEntry = db.prepare(`
    INSERT INTO ledger_entries (id, transfer_id, account_id, direction, amount, currency)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  insertEntry.run(crypto.randomUUID(), transferId, debitAccountId, "DEBIT", amount, currency);
  insertEntry.run(crypto.randomUUID(), transferId, creditAccountId, "CREDIT", amount, currency);
}

async function executeCrossBorderSettlement(intent: CrossBorderIntent) {
  console.log(`\n🚀 Starting Cross-Border Settlement [${intent.correlationId}]`);

  // Step A: Idempotency Check
  const existing = db
    .prepare("SELECT id, status, external_trace_id FROM transfers WHERE idempotency_key = ?")
    .get(intent.correlationId) as any;

  if (existing) {
    console.log(`🔁 Idempotent hit: Transfer ${existing.id} already in state ${existing.status}`);
    return existing;
  }

  // Step B: Generate Unified Compliance Payloads (ISO 20022 + Travel Rule)
  const travelRule = toTravelRulePayload(intent);
  const iso20022 = toIso20022Pacs008(intent);
  console.log("📋 Travel Rule Originator ID:", JSON.stringify(travelRule?.originator.identifying_information));
  console.log("🏦 ISO 20022 UETR:", iso20022.CdtTrfTxInf.PmtId.UETR);

  // Step C: Calculate Fee Waterfall (Gross 0.30 USDC -> 0.05 Dev Fee -> 0.25 Net Settlement)
  const initialAmount = "0.30";
  const developerFee = "0.05";
  const finalAmount = "0.25";
  const transferId = `tx_${crypto.randomUUID().slice(0, 8)}`;

  // Record initial transfer in AWAITING_FUNDS / SUBMITTED state
  db.prepare(`
    INSERT INTO transfers (
      id, idempotency_key, customer_id, source_rail, source_currency,
      destination_rail, destination_currency, initial_amount, developer_fee,
      exchange_fee, gas_fee, final_amount, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    transferId,
    intent.correlationId,
    intent.originator.customerId,
    "NIP",
    "NGN",
    "POLYGON_AMOY",
    "USDC",
    initialAmount,
    developerFee,
    "0.00",
    "0.00",
    finalAmount,
    "SUBMITTED"
  );

  // Step D: Post Balanced Double-Entry Journal Rows (Debits == Credits)
  // 1. Merchant funds gross 0.30 USDC -> House Float
  postDoubleEntry(transferId, "acct_merchant_ngn", "acct_house_float", initialAmount, "USDC");
  // 2. House Float skims 0.05 USDC -> AxonForge Fee Revenue
  postDoubleEntry(transferId, "acct_house_float", "acct_fee_revenue", developerFee, "USDC");

  // Step E: Broadcast Live Gasless USDC Transfer via Circle SCA Wallet
  console.log(`⛓️  Broadcasting ${finalAmount} USDC on Polygon Amoy via Circle SCA...`);
  const circleRes = await circle.createTransaction({
    blockchain: "MATIC-AMOY",
    walletAddress: SOURCE_SCA_WALLET,
    tokenAddress: POLYGON_AMOY_USDC,
    destinationAddress: DEST_EOA_WALLET,
    amount: [finalAmount],
    refId: transferId, // Links Circle transaction directly back to our ledger ID!
    fee: { type: "level", config: { feeLevel: "MEDIUM" } },
  });

  const circleTxId = circleRes.data?.id;
  if (!circleTxId) throw new Error("Circle failed to return transaction ID");

  // Poll until on-chain confirmation (or let webhook-server.ts update asynchronously)
  let txHash = "";
  while (true) {
    await new Promise((r) => setTimeout(r, 3000));
    const check = await circle.getTransaction({ id: circleTxId });
    const state = check.data?.transaction?.state;
    if (state === "COMPLETE") {
      txHash = check.data?.transaction?.txHash ?? "";
      break;
    }
    if (state === "FAILED" || state === "DENIED" || state === "CANCELLED") {
      db.prepare("UPDATE transfers SET status = ?, updated_at = datetime('now') WHERE id = ?").run(state, transferId);
      throw new Error(`Settlement halted in terminal state: ${state}`);
    }
  }

  // Step F: Mark Transfer COMPLETE with On-Chain TxHash
  db.prepare(`
    UPDATE transfers
    SET status = 'COMPLETE', external_trace_id = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(txHash, transferId);

    // Leg 3: Clear House Float once funds leave on-chain (Zeroes out House Float to 0.00)
   postDoubleEntry(transferId, "acct_house_float", "acct_external_settlement", finalAmount, "USDC");


  console.log(`✅ Settlement COMPLETE! On-Chain TxHash: ${txHash}`);
}

function runReconciliationAudit() {
  const totals = db
    .prepare(`
      SELECT
        ROUND(SUM(CASE WHEN direction = 'DEBIT' THEN CAST(amount AS REAL) ELSE 0 END), 6) AS total_debits,
        ROUND(SUM(CASE WHEN direction = 'CREDIT' THEN CAST(amount AS REAL) ELSE 0 END), 6) AS total_credits
      FROM ledger_entries
    `)
    .get() as { total_debits: number; total_credits: number };

  const revenue = db
    .prepare(`
      SELECT ROUND(SUM(CAST(amount AS REAL)), 6) AS earned
      FROM ledger_entries
      WHERE account_id = 'acct_fee_revenue' AND direction = 'CREDIT'
    `)
    .get() as { earned: number };

     const floatBalance = db
    .prepare(`
      SELECT ROUND(
        COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN CAST(amount AS REAL) ELSE 0 END), 0) -
        COALESCE(SUM(CASE WHEN direction = 'DEBIT' THEN CAST(amount AS REAL) ELSE 0 END), 0),
      6) AS net_float
      FROM ledger_entries
      WHERE account_id = 'acct_house_float'
    `)
    .get() as { net_float: number };

  console.log(`   House Float    : ${floatBalance.net_float} USDC ${floatBalance.net_float === 0 ? "(Cleared ✅)" : "(Stuck Funds ⚠️)"}`);

  console.log("\n📊 DOUBLE-ENTRY RECONCILIATION AUDIT:");
  console.log(`   Total Debits   : ${totals.total_debits} USDC`);
  console.log(`   Total Credits  : ${totals.total_credits} USDC`);
  console.log(`   Balanced?      : ${totals.total_debits === totals.total_credits ? "YES ✅ (Zero Variance)" : "NO 🚨"}`);
  console.log(`   Platform Fees  : ${revenue.earned} USDC`);
  console.log(`   House Float    : ${floatBalance.net_float} USDC ${floatBalance.net_float === 0 ? "(Cleared ✅)" : "(Stuck Funds ⚠️)"}`);
}

async function main() {
  seedChartOfAccounts();

  const sampleB2BIntent: CrossBorderIntent = {
    correlationId: crypto.randomUUID(),
    amount: "0.25",
    sourceCurrency: "NGN",
    destinationCurrency: "BRL",
    hasOnChainLeg: true,
    isInternalEcosystem: false,
    originator: {
      customerId: "cust_lagos_agro_ltd",
      isSelf: true,
      legalName: "Lagos Agro Exports Ltd",
      accountOrWallet: SOURCE_SCA_WALLET,
      walletType: "hosted",
      address: {
        streetLine1: "14 Adeola Odeku St, Victoria Island",
        city: "Lagos",
        state: "LA",
        postalCode: "106104",
        countryIso3: "NGA",
      },
      idDocument: {
        type: "bvn",
        number: "22198765432",
        issuingCountryIso3: "NGA",
      },
    },
    beneficiary: {
      customerId: "ext_sao_paulo_foods",
      isSelf: false,
      legalName: "Sao Paulo Alimentos LTDA",
      accountOrWallet: DEST_EOA_WALLET,
      walletType: "external",
      address: {
        streetLine1: "Av. Paulista 1000",
        city: "Sao Paulo",
        countryIso3: "BRA",
      },
      idDocument: {
        type: "cnpj",
        number: "12345678000199",
        issuingCountryIso3: "BRA",
      },
    },
  };

  await executeCrossBorderSettlement(sampleB2BIntent);
  runReconciliationAudit();
}

main().catch((err) => {
  console.error("Orchestrator Error:", err.message || err);
  process.exit(1);
});
