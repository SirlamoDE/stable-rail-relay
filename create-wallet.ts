import { initiateDeveloperControlledWalletsClient } from "@circle-fin/developer-controlled-wallets";

const client = initiateDeveloperControlledWalletsClient({
  apiKey: process.env.CIRCLE_API_KEY!,
  entitySecret: process.env.CIRCLE_ENTITY_SECRET!,
});

async function getOrCreateWalletSet(name: string): Promise<string> {
  const existing = await client.listWalletSets();
  const found = existing.data?.walletSets?.find((ws) => ws.name === name);

  if (found?.id) {
    console.log("Reusing existing Wallet Set:", found.id);
    return found.id;
  }

  const created = await client.createWalletSet({ name });
  const newId = created.data?.walletSet?.id;
  if (!newId) {
    throw new Error("Wallet set creation failed: no ID returned");
  }

  console.log("Created new Wallet Set:", newId);
  return newId;
}

async function main() {
  const walletSetId = await getOrCreateWalletSet("My First Dev-Controlled Wallet Set");

  const walletResponse = await client.createWallets({
    walletSetId,
    blockchains: ["MATIC-AMOY"], // Can be any supported blockchain
    count: 1,
    accountType: "SCA", // Can be EOA or SCA
  });

  console.log("Wallet response:", JSON.stringify(walletResponse.data, null, 2));  
}

main().catch((err) => {
  console.error("Error:", err.message || err);
  process.exit(1);
});
