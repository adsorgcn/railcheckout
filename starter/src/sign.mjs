const enc = new TextEncoder();
const dec = new TextDecoder();

const MD5_K = Uint32Array.from({ length: 64 }, (_, i) =>
  Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0,
);
const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

const RSA_ALG_ID = new Uint8Array([
  0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00,
]);

let cachedFallbackSecret = "";

function encodeDerLength(len) {
  if (len < 128) return [len];
  const octets = [];
  let rem = len;
  while (rem > 0) {
    octets.unshift(rem & 0xff);
    rem >>>= 8;
  }
  return [0x80 | octets.length, ...octets];
}

function randomBytes(size) {
  const out = new Uint8Array(size);
  crypto.getRandomValues(out);
  return out;
}

// Encode a Uint8Array as a lowercase hexadecimal string.
export function bytesToHex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

// Decode an even-length hexadecimal string into a Uint8Array.
export function hexToBytes(hex) {
  const clean = String(hex || "").trim();
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error("invalid_hex");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

// Encode a Uint8Array as standard Base64.
export function bytesToBase64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

// Decode standard Base64 text into a Uint8Array.
export function base64ToBytes(text) {
  const bin = atob(String(text || "").replace(/\s+/g, ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

// Encode a Uint8Array as URL-safe Base64 without padding.
export function bytesToBase64Url(bytes) {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

// Decode URL-safe Base64 text into a Uint8Array.
export function base64UrlToBytes(text) {
  const norm = String(text || "").replace(/-/g, "+").replace(/_/g, "/");
  const pad = norm.length % 4 === 0 ? "" : "=".repeat(4 - (norm.length % 4));
  return base64ToBytes(norm + pad);
}

// Strip PEM headers, footers, and whitespace and decode Base64 DER bytes.
export function decodePem(text) {
  const body = String(text || "")
    .replace(/-----BEGIN [^-]+-----/g, "")
    .replace(/-----END [^-]+-----/g, "")
    .replace(/\s+/g, "");
  return base64ToBytes(body);
}

// Compare two strings in constant time by XORing their SHA-256 digests.
export async function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const [da, db] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const ua = new Uint8Array(da);
  const ub = new Uint8Array(db);
  let diff = 0;
  for (let i = 0; i < 32; i++) {
    diff |= ua[i] ^ ub[i];
  }
  return diff === 0;
}

// Wrap raw PKCS#1 RSAPrivateKey DER bytes into a PKCS#8 PrivateKeyInfo DER structure.
export function wrapPkcs1AsPkcs8(derBytes) {
  const version = new Uint8Array([0x02, 0x01, 0x00]);
  const keyLen = encodeDerLength(derBytes.length);
  const octetHeader = new Uint8Array([0x04, ...keyLen]);
  const innerLen = version.length + RSA_ALG_ID.length + octetHeader.length + derBytes.length;
  const seqHeader = new Uint8Array([0x30, ...encodeDerLength(innerLen)]);
  const out = new Uint8Array(seqHeader.length + innerLen);
  let offset = 0;
  for (const part of [seqHeader, version, RSA_ALG_ID, octetHeader, derBytes]) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

// Import an Alipay merchant private key from PKCS#1 or PKCS#8 PEM or raw Base64.
export async function importAlipayPrivateKey(text) {
  const algo = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const raw = decodePem(text);
  if (String(text || "").includes("BEGIN RSA PRIVATE KEY")) {
    return crypto.subtle.importKey("pkcs8", wrapPkcs1AsPkcs8(raw), algo, false, ["sign"]);
  }
  try {
    return await crypto.subtle.importKey("pkcs8", raw, algo, false, ["sign"]);
  } catch {
    return crypto.subtle.importKey("pkcs8", wrapPkcs1AsPkcs8(raw), algo, false, ["sign"]);
  }
}

// Import an Alipay platform public key in SPKI format for signature verification.
export async function importAlipayPublicKey(text) {
  const algo = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  return crypto.subtle.importKey("spki", decodePem(text), algo, false, ["verify"]);
}

// Build the sorted canonical key=value query string for Alipay signing.
export function alipaySignString(params, omit = []) {
  const skip = new Set(Array.isArray(omit) ? omit : [omit]);
  const names = [];
  for (const name in params || {}) {
    if (skip.has(name)) continue;
    const value = params[name];
    if (value === undefined || value === null || value === "") continue;
    names.push(name);
  }
  names.sort();
  let out = "";
  for (const name of names) {
    if (out) out += "&";
    out += name + "=" + params[name];
  }
  return out;
}

// Sign Alipay request parameters with RSA-SHA256 and return a Base64 signature.
export async function signAlipay(params, privateKeyText) {
  const content = alipaySignString(params, ["sign"]);
  const key = await importAlipayPrivateKey(privateKeyText);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(content));
  return bytesToBase64(new Uint8Array(sig));
}

// Verify an Alipay notification signature excluding sign and sign_type.
export async function verifyAlipay(params, publicKeyText) {
  try {
    const sigText = params?.sign;
    if (typeof sigText !== "string" || !sigText.trim()) return false;
    const content = alipaySignString(params, ["sign", "sign_type"]);
    const key = await importAlipayPublicKey(publicKeyText);
    const sigBytes = base64ToBytes(sigText);
    return await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, sigBytes, enc.encode(content));
  } catch {
    return false;
  }
}

// Compute lowercase HMAC-SHA256 hex digest of text under secret.
export async function hmacHex(secret, text) {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(String(secret)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", cryptoKey, enc.encode(String(text)));
  return bytesToHex(new Uint8Array(mac));
}

// Verify a card webhook HMAC-SHA256 header against rawBody, supporting whsec_ secrets with or without prefix.
export async function verifyCardWebhook(rawBody, headerValue, secret) {
  if (typeof rawBody !== "string" || typeof headerValue !== "string" || typeof secret !== "string") {
    return false;
  }
  const cleanHeader = headerValue.trim();
  if (!/^[0-9a-fA-F]{64}$/.test(cleanHeader)) return false;
  const target = cleanHeader.toLowerCase();
  const cleanSecret = secret.trim();
  if (!cleanSecret) return false;

  const fullMac = await hmacHex(cleanSecret, rawBody);
  let matched = await constantTimeEqual(fullMac, target);
  if (cleanSecret.startsWith("whsec_") && cleanSecret.length > 6) {
    const bareMac = await hmacHex(cleanSecret.slice(6), rawBody);
    const bareMatched = await constantTimeEqual(bareMac, target);
    matched = matched || bareMatched;
  }
  return matched;
}

// Compute lowercase RFC 1321 MD5 hex digest of a string or Uint8Array.
export function md5Hex(input) {
  const src = typeof input === "string" ? enc.encode(input) : Uint8Array.from(input || []);
  const bitLen = BigInt(src.length) * 8n;
  const rem = (src.length + 1) % 64;
  const zeroPad = rem <= 56 ? 56 - rem : 120 - rem;
  const buf = new Uint8Array(src.length + 1 + zeroPad + 8);
  buf.set(src, 0);
  buf[src.length] = 0x80;
  const view = new DataView(buf.buffer);
  for (let i = 0; i < 8; i++) {
    buf[buf.length - 8 + i] = Number((bitLen >> BigInt(i * 8)) & 0xffn);
  }

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const words = new Uint32Array(16);

  for (let offset = 0; offset < buf.length; offset += 64) {
    for (let j = 0; j < 16; j++) {
      words[j] = view.getUint32(offset + j * 4, true);
    }
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;
    for (let i = 0; i < 64; i++) {
      let f;
      let g;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) & 15;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) & 15;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) & 15;
      }
      const sum = (a + f + MD5_K[i] + words[g]) >>> 0;
      const shift = MD5_S[i];
      const rotated = ((sum << shift) | (sum >>> (32 - shift))) >>> 0;
      a = d;
      d = c;
      c = b;
      b = (b + rotated) >>> 0;
    }
    a0 = (a0 + a) >>> 0;
    b0 = (b0 + b) >>> 0;
    c0 = (c0 + c) >>> 0;
    d0 = (d0 + d) >>> 0;
  }

  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, a0, true);
  outView.setUint32(4, b0, true);
  outView.setUint32(8, c0, true);
  outView.setUint32(12, d0, true);
  return bytesToHex(out);
}

// Compute BEpusdt lowercase MD5 signature over non-empty sorted ASCII params plus token.
export function signBepusdt(params, token) {
  const keys = Object.keys(params || {})
    .filter((k) => {
      if (k === "signature") return false;
      const v = params[k];
      if (v === undefined || v === null || v === "") return false;
      if (typeof v === "number" && Number.isNaN(v)) return false;
      return true;
    })
    .sort();
  const joined = keys
    .map((k) => {
      const v = params[k];
      const text = typeof v === "boolean" ? (v ? "true" : "false") : String(v);
      return `${k}=${text}`;
    })
    .join("&");
  return md5Hex(`${joined}${String(token || "")}`);
}

// Verify a BEpusdt payload signature in constant time.
export async function verifyBepusdt(params, token) {
  const given = typeof params?.signature === "string" ? params.signature.trim().toLowerCase() : "";
  if (!given || !token) return false;
  const expected = signBepusdt(params, token);
  return constantTimeEqual(expected, given);
}

// Generate an order ID with prefix rc, 14 UTC digits, and 12 lowercase random hex characters.
export function newOrderId() {
  const now = new Date();
  const stamp =
    String(now.getUTCFullYear()).padStart(4, "0") +
    String(now.getUTCMonth() + 1).padStart(2, "0") +
    String(now.getUTCDate()).padStart(2, "0") +
    String(now.getUTCHours()).padStart(2, "0") +
    String(now.getUTCMinutes()).padStart(2, "0") +
    String(now.getUTCSeconds()).padStart(2, "0");
  return `rc${stamp}${bytesToHex(randomBytes(6))}`;
}

// Generate an access key with prefix ak_ and 48 lowercase random hex characters.
export function newAccessKey() {
  return `ak_${bytesToHex(randomBytes(24))}`;
}

// Return SIGNING_SECRET if at least 16 chars, otherwise generate and cache a 32-byte process secret.
export function signingSecret(env) {
  const configured = typeof env?.SIGNING_SECRET === "string" ? env.SIGNING_SECRET.trim() : "";
  if (configured.length >= 16) return configured;
  if (!cachedFallbackSecret) {
    cachedFallbackSecret = bytesToHex(randomBytes(32));
  }
  return cachedFallbackSecret;
}

// Create a signed base64url(json).hmac_sha256_hex stateless ticket.
export async function makeTicket(secret, obj) {
  const encoded = bytesToBase64Url(enc.encode(JSON.stringify(obj)));
  const mac = await hmacHex(secret, encoded);
  return `${encoded}.${mac}`;
}

// Verify and parse a signed ticket, returning null if invalid, missing fields, or expired.
export async function openTicket(secret, text) {
  if (typeof text !== "string" || !secret) return null;
  const dot = text.indexOf(".");
  if (dot <= 0 || text.indexOf(".", dot + 1) !== -1) return null;
  const body = text.slice(0, dot);
  const mac = text.slice(dot + 1);
  if (!/^[0-9a-f]{64}$/.test(mac)) return null;
  const expected = await hmacHex(secret, body);
  if (!(await constantTimeEqual(expected, mac))) return null;
  let parsed;
  try {
    parsed = JSON.parse(dec.decode(base64UrlToBytes(body)));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  for (const field of ["o", "sku", "amount", "key"]) {
    if (typeof parsed[field] !== "string" || !parsed[field]) return null;
  }
  if (typeof parsed.exp !== "number" || !Number.isFinite(parsed.exp) || parsed.exp <= Date.now()) {
    return null;
  }
  return parsed;
}

// Compute the first 32 hex characters of SHA-256 over salt and IP address.
export async function ipDigest(ip, salt) {
  const addr = typeof ip === "string" && ip.trim() ? ip.trim() : "0.0.0.0";
  const buf = await crypto.subtle.digest("SHA-256", enc.encode(`${String(salt || "")}:${addr}`));
  return bytesToHex(new Uint8Array(buf)).slice(0, 32);
}

// Escape &, <, >, double quote, and single quote for safe HTML interpolation.
export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
