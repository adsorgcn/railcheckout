// Zero-dependency cryptographic primitives for Cloudflare Workers & Node 22+:
// 1. Constant-time byte comparison (no length-timing leak via SHA-256 digest normalization)
// 2. Alipay RSA2 (RSASSA-PKCS1-v1_5 + SHA-256) with ASN.1 DER PKCS#1 -> PKCS#8 wrapping
// 3. Creem & Webhook HMAC-SHA256 verification (raw & whsec_-stripped tolerant)
// 4. Pure-JS RFC 1321 MD5 for BEpusdt & EPAY protocol compatibility across Workers & Node
// 5. Dedicated HMAC-SHA256 stateless pre-order tickets (never reuses RSA private keys)

const enc = new TextEncoder();
const dec = new TextDecoder();

export function bytesToHex(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

export async function timingSafeEqualStr(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const aBytes = enc.encode(a);
  const bBytes = enc.encode(b);
  const [da, db] = await Promise.all([
    crypto.subtle.digest("SHA-256", aBytes),
    crypto.subtle.digest("SHA-256", bBytes),
  ]);
  const ua = new Uint8Array(da);
  const ub = new Uint8Array(db);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < ua.length; i++) {
    diff |= ua[i] ^ ub[i];
  }
  return diff === 0;
}

export function pemOrBase64ToBytes(input) {
  const clean = String(input || "")
    .replace(/-----BEGIN [A-Z0-9 ]+-----/g, "")
    .replace(/-----END [A-Z0-9 ]+-----/g, "")
    .replace(/\s+/g, "");
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
  return btoa(s);
}

export function toBase64Url(bytes) {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(str) {
  const pad = "=".repeat((4 - (str.length % 4)) % 4);
  return pemOrBase64ToBytes(str.replace(/-/g, "+").replace(/_/g, "/") + pad);
}

// ---------- ASN.1 DER PKCS#1 -> PKCS#8 PrivateKeyInfo Wrapper ----------

function encodeDerLen(len) {
  if (len < 0x80) return new Uint8Array([len]);
  const stack = [];
  let rem = len;
  while (rem > 0) {
    stack.unshift(rem & 0xff);
    rem >>= 8;
  }
  return new Uint8Array([0x80 | stack.length, ...stack]);
}

function encodeDerNode(tag, body) {
  const lenBytes = encodeDerLen(body.length);
  const out = new Uint8Array(1 + lenBytes.length + body.length);
  out[0] = tag;
  out.set(lenBytes, 1);
  out.set(body, 1 + lenBytes.length);
  return out;
}

function joinBytes(...parts) {
  const len = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(len);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

// rsaEncryption OID 1.2.840.113549.1.1.1 + NULL
const RSA_OID_SEQ = new Uint8Array([
  0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00,
]);
const INT_ZERO = new Uint8Array([0x02, 0x01, 0x00]);

export function pkcs1ToPkcs8(pkcs1Der) {
  const wrappedKey = encodeDerNode(0x04, pkcs1Der);
  return encodeDerNode(0x30, joinBytes(INT_ZERO, RSA_OID_SEQ, wrappedKey));
}

export async function loadAlipayPrivateKey(rawKey) {
  const text = String(rawKey || "").trim();
  const forcePkcs1 = text.includes("BEGIN RSA PRIVATE KEY");
  const der = pemOrBase64ToBytes(text);
  const alg = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  if (!forcePkcs1) {
    try {
      return await crypto.subtle.importKey("pkcs8", der, alg, false, ["sign"]);
    } catch {
      // Alipay key generator defaults to bare PKCS#1 Base64
    }
  }
  return crypto.subtle.importKey("pkcs8", pkcs1ToPkcs8(der), alg, false, ["sign"]);
}

export async function loadAlipayPublicKey(rawKey) {
  return crypto.subtle.importKey(
    "spki",
    pemOrBase64ToBytes(rawKey),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
}

export function buildAlipaySignContent(params, omittedKeys = ["sign"]) {
  const blocked = new Set(omittedKeys);
  return Object.keys(params || {})
    .filter((k) => !blocked.has(k) && params[k] !== undefined && params[k] !== null && String(params[k]) !== "")
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("&");
}

export async function signAlipayParams(params, privateKeyStr) {
  const key = await loadAlipayPrivateKey(privateKeyStr);
  const content = buildAlipaySignContent(params, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(content));
  return bytesToBase64(sig);
}

export async function verifyAlipayNotifySig(params, alipayPublicKeyStr) {
  const sig = params?.sign;
  if (!sig || !alipayPublicKeyStr) return false;
  try {
    const key = await loadAlipayPublicKey(alipayPublicKeyStr);
    const content = buildAlipaySignContent(params, ["sign", "sign_type"]);
    return await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      pemOrBase64ToBytes(sig),
      enc.encode(content),
    );
  } catch {
    return false;
  }
}

// ---------- HMAC-SHA256 (Creem Webhooks, Stateless Tickets & Gateway Callbacks) ----------

export async function hmacSha256Hex(secret, payload) {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  return bytesToHex(mac);
}

export async function verifyCreemWebhookSig(rawBody, headerSig, webhookSecret) {
  if (!headerSig || !webhookSecret || !/^[0-9a-f]{64}$/i.test(headerSig)) return false;
  const target = headerSig.toLowerCase();
  const cleanSecret = webhookSecret.trim();
  const candidates = cleanSecret.startsWith("whsec_")
    ? [cleanSecret, cleanSecret.slice(6)]
    : [cleanSecret];
  let ok = false;
  for (const candidate of candidates) {
    const mac = await hmacSha256Hex(candidate, rawBody);
    if (await timingSafeEqualStr(mac, target)) ok = true;
  }
  return ok;
}

// ---------- Pure-JS RFC 1321 MD5 (for BEpusdt & EPAY signatures) ----------

const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5,  9, 14, 20, 5,  9, 14, 20, 5,  9, 14, 20, 5,  9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];
const MD5_K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0);

function rotl32(x, c) {
  return ((x << c) | (x >>> (32 - c))) >>> 0;
}

export function md5Hex(input) {
  const msg = typeof input === "string" ? enc.encode(input) : new Uint8Array(input);
  const bitLen = msg.length * 8;
  const padLen = (((55 - msg.length) % 64) + 64) % 64;
  const buf = new Uint8Array(msg.length + 1 + padLen + 8);
  buf.set(msg, 0);
  buf[msg.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(buf.length - 8, bitLen >>> 0, true);
  view.setUint32(buf.length - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  for (let off = 0; off < buf.length; off += 64) {
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      const word = view.getUint32(off + g * 4, true);
      const sum = (A + F + MD5_K[i] + word) >>> 0;
      A = D;
      D = C;
      C = B;
      B = (B + rotl32(sum, MD5_S[i])) >>> 0;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, a0, true);
  outView.setUint32(4, b0, true);
  outView.setUint32(8, c0, true);
  outView.setUint32(12, d0, true);
  return bytesToHex(out);
}

// Official BEpusdt signature: sort non-empty non-signature keys by ASCII, join k=v with &, append apiToken directly (no &), lowercase MD5
export function signBepusdtParams(params, apiToken) {
  const keys = Object.keys(params || {})
    .filter((k) => k !== "signature" && params[k] !== undefined && params[k] !== null && String(params[k]) !== "")
    .sort();
  const base = keys
    .map((k) => `${k}=${typeof params[k] === "boolean" ? (params[k] ? "true" : "false") : params[k]}`)
    .join("&");
  return md5Hex(`${base}${apiToken}`);
}

export async function verifyBepusdtSig(params, apiToken) {
  if (!params?.signature || !apiToken) return false;
  const expected = signBepusdtParams(params, apiToken);
  return timingSafeEqualStr(expected, String(params.signature).toLowerCase());
}

// ---------- Order IDs, Tokens & Isolate-Safe Stateless Tickets ----------

let ephemeralTicketKey = null;
export function resolveTicketSecret(env) {
  if (env?.TICKET_SECRET && String(env.TICKET_SECRET).trim().length >= 16) {
    return String(env.TICKET_SECRET).trim();
  }
  if (!ephemeralTicketKey) {
    const rnd = new Uint8Array(32);
    crypto.getRandomValues(rnd);
    ephemeralTicketKey = bytesToHex(rnd);
  }
  return ephemeralTicketKey;
}

export function generateOrderId(prefix = "RC") {
  const rnd = new Uint8Array(6);
  crypto.getRandomValues(rnd);
  const ts = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
  return `${prefix}${ts}${bytesToHex(rnd)}`;
}

export function generateAccessToken() {
  const rnd = new Uint8Array(24);
  crypto.getRandomValues(rnd);
  return `rc_${bytesToHex(rnd)}`;
}

export async function digestClientIp(ip, salt = "railcheckout") {
  const buf = await crypto.subtle.digest("SHA-256", enc.encode(`${salt}:${ip || "0.0.0.0"}`));
  return bytesToHex(buf).slice(0, 32);
}

export async function createSignedTicket(secret, payloadObj) {
  const json = JSON.stringify(payloadObj);
  const mac = await hmacSha256Hex(secret, json);
  return `${toBase64Url(enc.encode(json))}.${mac}`;
}

export async function openSignedTicket(secret, tokenStr) {
  if (!tokenStr || typeof tokenStr !== "string" || !tokenStr.includes(".")) return null;
  const dot = tokenStr.lastIndexOf(".");
  let json;
  try {
    json = dec.decode(fromBase64Url(tokenStr.slice(0, dot)));
  } catch {
    return null;
  }
  const mac = tokenStr.slice(dot + 1);
  const expected = await hmacSha256Hex(secret, json);
  if (!(await timingSafeEqualStr(expected, mac))) return null;
  try {
    const data = JSON.parse(json);
    if (!data?.o || !data?.item || !data?.amount || !data?.exp || data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
