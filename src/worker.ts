export interface Env {
  DB: D1Database;
  CIRCLE_API_KEY: string;
}

const publicKeyCache = new Map<string, CryptoKey>();

function pemToArrayBuffer(pemOrBase64: string): ArrayBuffer {
  const clean = pemOrBase64
    .replace(/-----BEGIN PUBLIC KEY-----/g, "")
    .replace(/-----END PUBLIC KEY-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function base64ToUint8Array(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

// Converts DER-encoded ECDSA signature from Circle into IEEE P1363 (r || s) format for Web Crypto
function derToP1363(der: Uint8Array): Uint8Array {
  if (der[0] !== 0x30) throw new Error("Invalid DER signature");
  let offset = 2;
  if (der[1] & 0x80) offset += der[1] & 0x7f;

  if (der[offset] !== 0x02) throw new Error("Invalid DER integer r");
  const rLen = der[offset + 1];
  const rBytes = der.slice(offset + 2, offset + 2 + rLen);
  offset += 2 + rLen;

  if (der[offset] !== 0x02) throw new Error("Invalid DER integer s");
  const sLen = der[offset + 1];
  const sBytes = der.slice(offset + 2, offset + 2 + sLen);

  const out = new Uint8Array(64);
  out.set(rBytes.length > 32 ? rBytes.slice(-32) : rBytes, 32 - Math.min(32, rBytes.length));
  out.set(sBytes.length > 32 ? sBytes.slice(-32) : sBytes, 64 - Math.min(32, sBytes.length));
  return out;
}

async function getCircleCryptoKey(keyId: string, apiKey: string): Promise<CryptoKey> {
  if (publicKeyCache.has(keyId)) return publicKeyCache.get(keyId)!;

  const host = "api.circle.com";
  const endpoint = `https://${host}/v2/notifications/publicKey/${keyId}`;

  const res = await fetch(endpoint, {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`Public key lookup failed: ${res.status}`);

  const json = (await res.json()) as { data?: { publicKey?: string } };
  const rawKey = json.data?.publicKey;
  if (!rawKey) throw new Error("Public key missing in response");

  const cryptoKey = await crypto.subtle.importKey(
    "spki",
    pemToArrayBuffer(rawKey),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"]
  );
  publicKeyCache.set(keyId, cryptoKey);
  return cryptoKey;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // 1. Health & Service Identity
    if (url.pathname === "/health") {
      return Response.json({
        service: "AxonForge Systems — Multi-Rail Payment & Webhook Relay",
        status: "operational",
        edge_region: request.cf?.colo ?? "global",
      });
    }

    if (url.pathname === "/" && request.method === "GET") {
      const colo = String(request.cf?.colo ?? "EDGE");
      return new Response(
        `<!doctype html><html><head><meta charset="utf-8"><title>AxonForge Relay</title></head>
        <body style="background:#0b0f19;color:#f8fafc;font-family:system-ui;max-width:680px;margin:60px auto;padding:20px">
          <div style="color:#38bdf8;font-size:12px;letter-spacing:1px">AXONFORGE SYSTEMS · EDGE NODE ${colo}</div>
          <h1 style="margin:8px 0">Multi-Rail Payment &amp; Webhook Relay</h1>
          <p style="color:#94a3b8">ECDSA P-256 signature verification, atomic D1 idempotency, and double-entry reconciliation.</p>
          <pre id="stats" style="background:#111827;border:1px solid #1f2937;padding:16px;border-radius:10px;color:#34d399">Loading live D1 ledger...</pre>
          <p style="font-size:13px;color:#64748b">Endpoints: <code>GET /health</code> · <code>GET /audit/reconcile</code> · <code>POST /webhooks/circle</code></p>
          <script>fetch('/audit/reconcile').then(r=>r.json()).then(d=>{document.getElementById('stats').textContent=JSON.stringify(d,null,2)})</script>
        </body></html>`,
        { headers: { "content-type": "text/html;charset=UTF-8" } }
      );
    }

    // 2. Live Double-Entry Reconciliation Audit Endpoint
    if (url.pathname === "/audit/reconcile" && request.method === "GET") {
      const totals = await env.DB.prepare(`
        SELECT
          ROUND(COALESCE(SUM(CASE WHEN direction = 'DEBIT' THEN CAST(amount AS REAL) ELSE 0 END), 0), 6) AS total_debits,
          ROUND(COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN CAST(amount AS REAL) ELSE 0 END), 0), 6) AS total_credits
        FROM ledger_entries
      `).first<{ total_debits: number; total_credits: number }>();

      const floatBal = await env.DB.prepare(`
        SELECT ROUND(
          COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN CAST(amount AS REAL) ELSE 0 END), 0) -
          COALESCE(SUM(CASE WHEN direction = 'DEBIT' THEN CAST(amount AS REAL) ELSE 0 END), 0),
        6) AS net_float
        FROM ledger_entries
        WHERE account_id = 'acct_house_float'
      `).first<{ net_float: number }>();

      const eventCount = await env.DB.prepare("SELECT COUNT(*) AS count FROM webhook_events").first<{ count: number }>();

      return Response.json({
        balanced: totals?.total_debits === totals?.total_credits,
        total_debits: totals?.total_debits ?? 0,
        total_credits: totals?.total_credits ?? 0,
        house_float_balance: floatBal?.net_float ?? 0,
        verified_webhooks_stored: eventCount?.count ?? 0,
      });
    }

    // 3. Circle Verified Webhook Receiver (HEAD ping + POST events)
    if (url.pathname === "/webhooks/circle") {
      if (request.method === "HEAD") return new Response(null, { status: 200 });
      if (request.method !== "POST") return new Response("Method Not Allowed", { status: 405 });

      try {
        const signature = request.headers.get("X-Circle-Signature");
        const keyId = request.headers.get("X-Circle-Key-Id");
        const rawBody = await request.text();

        if (!signature || !keyId) {
          return Response.json({ error: "Missing signature headers" }, { status: 401 });
        }

        const key = await getCircleCryptoKey(keyId, env.CIRCLE_API_KEY);
        const rawSig = base64ToUint8Array(signature);
        const p1363Sig = rawSig.length === 64 ? rawSig : derToP1363(rawSig);

        const isValid = await crypto.subtle.verify(
          { name: "ECDSA", hash: "SHA-256" },
          key,
          p1363Sig,
          new TextEncoder().encode(rawBody)
        );

        if (!isValid) {
          return Response.json({ error: "Invalid ECDSA signature" }, { status: 401 });
        }

        const event = JSON.parse(rawBody);
        const notificationId: string = event.notificationId ?? crypto.randomUUID();

        // Atomic Idempotency Insert into Cloudflare D1
        const insertRes = await env.DB.prepare(`
          INSERT OR IGNORE INTO webhook_events (notification_id, provider, event_type, signature_valid, raw_payload)
          VALUES (?, 'CIRCLE', ?, 1, ?)
        `)
          .bind(notificationId, event.notificationType ?? "unknown", rawBody)
          .run();

        if (insertRes.meta.changes === 0) {
          return Response.json({ status: "already_processed", notificationId }, { status: 200 });
        }

        // Update transfer record if refId matches an orchestrated transfer
        const tx = event.notification;
        if (tx?.refId && tx?.state) {
          await env.DB.prepare(`
            UPDATE transfers
            SET status = ?, external_trace_id = COALESCE(?, external_trace_id), updated_at = datetime('now')
            WHERE id = ?
          `)
            .bind(tx.state, tx.txHash ?? null, tx.refId)
            .run();
        }

        return Response.json({ received: true, notificationId }, { status: 200 });
      } catch (err: any) {
        return Response.json({ error: err.message }, { status: 500 });
      }
    }

    return new Response("Not Found", { status: 404 });
  },
};
