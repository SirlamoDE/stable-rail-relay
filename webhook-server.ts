import express, { type Request, type Response } from "express";

import crypto from "crypto";

const app = express();
const PORT = 3000;

// Capture raw body buffer so signature verification matches exact bytes sent by Circle
app.use(
  express.json({
    verify: (req: any, _res, buf) => {
      req.rawBody = buf;
    },
  })
);

// In-memory idempotency store & public key cache (use Redis/Postgres in production)
const processedNotifications = new Set<string>();
const publicKeyCache = new Map<string, string>();

async function getCirclePublicKey(keyId: string): Promise<string> {
  if (publicKeyCache.has(keyId)) {
    return publicKeyCache.get(keyId)!;
  }

  let response = await fetch(
    `https://api.circle.com/v2/notifications/publicKey/${keyId}`,
    {
      headers: {
        Authorization: `Bearer ${process.env.CIRCLE_API_KEY}`,
        Accept: "application/json",
      },
    }
  );

  if (!response.ok) {
    response = await fetch(
      `https://api.circle.com/v2/notifications/publicKey/${keyId}`,
      {
        headers: {
          Authorization: `Bearer ${process.env.CIRCLE_API_KEY}`,
          Accept: "application/json",
        },
      }
    );
  }

  if (!response.ok) {
    throw new Error(`Failed to fetch Circle public key: ${response.status}`);
  }

  const json = (await response.json()) as { data?: { publicKey?: string } };
  const rawKey = json.data?.publicKey;
  if (!rawKey) {
    throw new Error("Public key missing in Circle response");
  }

  const pem = rawKey.includes("BEGIN PUBLIC KEY")
    ? rawKey
    : `-----BEGIN PUBLIC KEY-----\n${rawKey.match(/.{1,64}/g)?.join("\n")}\n-----END PUBLIC KEY-----`;

  publicKeyCache.set(keyId, pem);
  return pem;
}


function verifyCircleSignature(
  rawBody: Buffer,
  signatureBase64: string,
  publicKeyPem: string
): boolean {
  const verifier = crypto.createVerify("SHA256");
  verifier.update(rawBody);
  verifier.end();
  return verifier.verify(publicKeyPem, Buffer.from(signatureBase64, "base64"));
}

// Health / HEAD check (Circle sends a HEAD or test ping when registering an endpoint)
app.head("/webhooks/circle", (_req: Request, res: Response) => {
  res.status(200).end();
});

app.post("/webhooks/circle", async (req: any, res: Response) => {
  try {
    const signature = req.header("X-Circle-Signature");
    const keyId = req.header("X-Circle-Key-Id");

    if (!signature || !keyId || !req.rawBody) {
      console.warn("⚠️ Rejected unsigned or malformed webhook request");
      return res.status(401).json({ error: "Missing signature headers" });
    }

    // 1. Cryptographically verify authenticity
    const publicKeyPem = await getCirclePublicKey(keyId);
    const isValid = verifyCircleSignature(req.rawBody, signature, publicKeyPem);

    if (!isValid) {
      console.error("🚨 SECURITY ALERT: Invalid X-Circle-Signature!");
      return res.status(401).json({ error: "Invalid signature" });
    }

    const event = req.body;
    const notificationId: string = event.notificationId;

    // 2. Idempotency check (Prevent double-crediting duplicate deliveries)
    if (processedNotifications.has(notificationId)) {
      console.log(`🔁 Duplicate notification ignored: ${notificationId}`);
      return res.status(200).json({ status: "already_processed" });
    }
    processedNotifications.add(notificationId);

    // 3. Process Payment Event
    const tx = event.notification;
    console.log("\n✅ VERIFIED CIRCLE WEBHOOK RECEIVED:");
    console.log(`   Event Type : ${event.notificationType}`);
    console.log(`   Tx ID      : ${tx?.id}`);
    console.log(`   Direction  : ${tx?.transactionType}`);
    console.log(`   State      : ${tx?.state}`);
    console.log(`   Amount     : ${tx?.amounts?.join(", ")}`);
    console.log(`   Tx Hash    : ${tx?.txHash || "Pending on-chain broadcast"}`);

    // Always return 200 OK quickly before running heavy downstream DB/bank jobs
    return res.status(200).json({ received: true });
  } catch (err: any) {
    console.error("Webhook processing error:", err.message);
    return res.status(500).json({ error: "Internal server error" });
  }
});

app.listen(PORT, () => {
  console.log(`🚀 Circle Webhook Listener running on http://localhost:${PORT}/webhooks/circle`);
});
