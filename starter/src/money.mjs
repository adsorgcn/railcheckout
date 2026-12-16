// Format a number or string into a two-decimal money string, or null if invalid.
export function toMoney2(raw) {
  let text;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return null;
    text = String(raw);
  } else if (typeof raw === "string") {
    text = raw.trim();
  } else {
    return null;
  }
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  const whole = BigInt(match[1]).toString();
  const cents = (match[2] || "").padEnd(2, "0");
  return `${whole}.${cents}`;
}

// Convert a money value into integer cents, or null if invalid.
export function toCents(raw) {
  const formatted = toMoney2(raw);
  if (!formatted) return null;
  const dot = formatted.indexOf(".");
  const whole = BigInt(formatted.slice(0, dot));
  const frac = BigInt(formatted.slice(dot + 1));
  const total = whole * 100n + frac;
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(total);
}

// Check if 6-decimal on-chain integer units match the expected 2-decimal amount after truncating 4 trailing digits.
export function sameTwoDecimalPrefix(expected2dec, chainUnits6dec) {
  const formatted = toMoney2(expected2dec);
  if (!formatted) return false;
  const dot = formatted.indexOf(".");
  const expectedCents = BigInt(formatted.slice(0, dot)) * 100n + BigInt(formatted.slice(dot + 1));
  if (expectedCents <= 0n) return false;

  let units;
  if (typeof chainUnits6dec === "bigint") {
    units = chainUnits6dec;
  } else if (typeof chainUnits6dec === "number") {
    if (!Number.isSafeInteger(chainUnits6dec)) return false;
    units = BigInt(chainUnits6dec);
  } else if (typeof chainUnits6dec === "string") {
    const trimmed = chainUnits6dec.trim();
    if (!/^\d+$/.test(trimmed)) return false;
    units = BigInt(trimmed);
  } else {
    return false;
  }
  if (units <= 0n) return false;
  return units / 10000n === expectedCents;
}

// Render an integer amount of cents as a two-decimal money string.
export function fromCents(cents) {
  const whole = Math.trunc(Math.max(0, Number(cents) || 0));
  const units = Math.floor(whole / 100);
  const rest = whole - units * 100;
  return units + "." + (rest < 10 ? "0" + rest : String(rest));
}
