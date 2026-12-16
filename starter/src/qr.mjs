// Zero-dependency ISO/IEC 18004 Byte-mode QR Code SVG renderer (Versions 1..6, ECC Level L)
// Renders crisp inline <svg> QR codes inside Cloudflare Workers for TRC-20 & TON wallet addresses
// without calling any external image API or loading third-party scripts.

const enc = new TextEncoder();

// Capacities (bytes) for ECC-L, Total Codewords, and ECC Codewords per block for QR Versions 1..6
const VERSIONS = [
  null,
  { v: 1, size: 21, cap: 17, total: 26, ec: 7, align: [] },
  { v: 2, size: 25, cap: 32, total: 44, ec: 10, align: [6, 18] },
  { v: 3, size: 29, cap: 53, total: 70, ec: 15, align: [6, 22] },
  { v: 4, size: 33, cap: 78, total: 100, ec: 20, align: [6, 26] },
  { v: 5, size: 37, cap: 106, total: 134, ec: 26, align: [6, 30] },
  { v: 6, size: 41, cap: 134, total: 172, ec: 18, blocks: 2, align: [6, 34] },
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecLen - 1] = 0;
    for (let j = 0; j < ecLen; j++) {
      rem[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return rem;
}

function encodeCodewords(bytes, spec) {
  const blocks = spec.blocks || 1;
  const dataTotal = spec.total - spec.ec * blocks;
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  const maxBits = dataTotal * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const data = new Uint8Array(dataTotal);
  for (let i = 0; i < bits.length / 8; i++) {
    let byte = 0;
    for (let b = 0; b < 8; b++) byte = (byte << 1) | bits[i * 8 + b];
    data[i] = byte;
  }
  let padIdx = bits.length / 8;
  for (let toggle = 0; padIdx < dataTotal; padIdx++, toggle ^= 1) {
    data[padIdx] = toggle ? 0x11 : 0xec;
  }

  if (blocks === 1) {
    const ec = rsRemainder(data, spec.ec);
    const all = new Uint8Array(spec.total);
    all.set(data, 0);
    all.set(ec, data.length);
    return all;
  }

  const perBlock = dataTotal / blocks;
  const dBlocks = [];
  const eBlocks = [];
  for (let b = 0; b < blocks; b++) {
    const slice = data.subarray(b * perBlock, (b + 1) * perBlock);
    dBlocks.push(slice);
    eBlocks.push(rsRemainder(slice, spec.ec));
  }
  const out = new Uint8Array(spec.total);
  let p = 0;
  for (let i = 0; i < perBlock; i++) for (let b = 0; b < blocks; b++) out[p++] = dBlocks[b][i];
  for (let i = 0; i < spec.ec; i++) for (let b = 0; b < blocks; b++) out[p++] = eBlocks[b][i];
  return out;
}

function buildMatrix(codewords, spec) {
  const n = spec.size;
  const mat = Array.from({ length: n }, () => new Uint8Array(n));
  const used = Array.from({ length: n }, () => new Uint8Array(n));

  const setMod = (r, c, dark) => {
    if (r >= 0 && r < n && c >= 0 && c < n) {
      mat[r][c] = dark ? 1 : 0;
      used[r][c] = 1;
    }
  };

  const placeFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onRing = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setMod(r0 + dr, c0 + dc, inOuter && (onRing || inCore));
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, n - 7);
  placeFinder(n - 7, 0);

  for (let i = 8; i < n - 8; i++) {
    if (!used[6][i]) setMod(6, i, i % 2 === 0);
    if (!used[i][6]) setMod(i, 6, i % 2 === 0);
  }

  if (spec.align.length) {
    for (const r of spec.align) {
      for (const c of spec.align) {
        if (used[r][c]) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            setMod(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
          }
        }
      }
    }
  }

  // Reserve format info bits & dark module
  for (let i = 0; i < 9; i++) {
    if (!used[8][i]) used[8][i] = 1;
    if (!used[i][8]) used[i][8] = 1;
  }
  for (let i = 0; i < 8; i++) {
    used[8][n - 1 - i] = 1;
    used[n - 1 - i][8] = 1;
  }
  setMod(n - 8, 8, true);

  // Place data bits (mask 0: (r + c) % 2 === 0)
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let col = n - 1; col >= 1; col -= 2) {
    if (col === 6) col = 5;
    for (let step = 0; step < n; step++) {
      const r = upward ? n - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (used[r][c]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        if ((r + c) % 2 === 0) bit ^= 1;
        mat[r][c] = bit;
      }
    }
    upward = !upward;
  }

  // Format bits for ECC-L (01) + Mask 0 (000) => BCH + XOR mask 101010000010010 = 0x77c4
  const fmt = 0x77c4;
  const fBit = (i) => (fmt >>> i) & 1;
  const posA = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  for (let i = 0; i < 15; i++) {
    const [r, c] = posA[i];
    mat[r][c] = fBit(14 - i);
  }
  for (let i = 0; i < 7; i++) mat[n - 1 - i][8] = fBit(14 - i);
  for (let i = 7; i < 15; i++) mat[8][n - 15 + i] = fBit(14 - i);

  return mat;
}

export function renderQrSvg(text, sizePx = 184) {
  const bytes = enc.encode(String(text || ""));
  const spec = VERSIONS.find((s) => s && bytes.length <= s.cap);
  if (!spec) return "";
  const codewords = encodeCodewords(bytes, spec);
  const mat = buildMatrix(codewords, spec);
  const n = spec.size;
  const margin = 2;
  const dim = n + margin * 2;
  let d = "";
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (mat[r][c]) d += `M${c + margin},${r + margin}h1v1h-1z`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" width="${sizePx}" height="${sizePx}" shape-rendering="crispEdges" role="img" aria-label="Payment QR Code"><rect width="${dim}" height="${dim}" fill="#ffffff"/><path d="${d}" fill="#111318"/></svg>`;
}
