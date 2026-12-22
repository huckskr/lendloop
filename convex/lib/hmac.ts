// HMAC-SHA256 request signing shared by both integration directions.
//   Convex -> n8n : signature over `${timestamp}.${body}`
//   n8n -> Convex : signature over `${timestamp}.${METHOD}.${path}.${body}`
// Header format: x-lendloop-timestamp: <unix seconds>, x-lendloop-signature: v1=<hex>

export const MAX_SKEW_SECONDS = 300;

const enc = new TextEncoder();

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function signPayload(secret: string, canonical: string): Promise<string> {
  return `v1=${await hmacHex(secret, canonical)}`;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export type VerifyResult = { ok: true } | { ok: false; reason: string };

export async function verifySignature(opts: {
  secret: string | undefined;
  timestamp: string | null;
  signature: string | null;
  canonical: (timestamp: string) => string;
  nowSeconds?: number;
}): Promise<VerifyResult> {
  const { secret, timestamp, signature } = opts;
  if (!secret) return { ok: false, reason: "server not configured" };
  if (!timestamp || !signature) return { ok: false, reason: "missing signature headers" };
  if (!/^\d{9,11}$/.test(timestamp)) return { ok: false, reason: "bad timestamp" };
  const now = opts.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(timestamp)) > MAX_SKEW_SECONDS) return { ok: false, reason: "stale timestamp" };
  const expected = await signPayload(secret, opts.canonical(timestamp));
  return timingSafeEqual(expected, signature) ? { ok: true } : { ok: false, reason: "bad signature" };
}
