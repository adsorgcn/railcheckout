#!/usr/bin/env node
// railcheckout CLI: copy the zero-dependency three-rail Cloudflare Workers checkout starter,
// inspect capabilities as JSON for coding agents, or print the bundled engineering book.
//   npx railcheckout                 overview of the three payment rails & AI setup
//   npx railcheckout init [dir]      copy starter/ into an empty folder (default ./checkout)
//   npx railcheckout --json          machine-readable manifest for coding agents
//   npx railcheckout book            print books/BOOK.md to stdout
// Zero runtime dependencies. MIT, Copyright (c) 2026 Eastsoft Inc.

import { readFileSync, readdirSync, statSync, mkdirSync, copyFileSync, existsSync } from "node:fs";
import { join, resolve, relative, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { PACKAGE, NPX, HOMEPAGE, REPO_URL } from "../lib/names.js";
import { PROVIDERS } from "../lib/partners.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const starterDir = join(root, "starter");

const SKIP = new Set(["node_modules", "dist", ".wrangler", ".cloudflare", ".DS_Store"]);
const PACKED_GITIGNORE = "_gitignore";

const out = (s = "") => process.stdout.write(s + "\n");
const fail = (msg) => {
  process.stderr.write(`${PACKAGE}: ${msg}\n`);
  process.exit(1);
};

const MANIFEST = {
  name: PACKAGE,
  version: pkg.version,
  homepage: HOMEPAGE,
  repository: REPO_URL,
  runtime: "Cloudflare Workers + D1 + R2 (zero runtime dependencies)",
  configs: ["cloudflare.config.ts", "wrangler.jsonc"],
  rails: [
    {
      id: "creem",
      currency: "USD",
      summaryEn: PROVIDERS.creem.roleEn,
      summaryZh: PROVIDERS.creem.roleZh,
      providerUrl: PROVIDERS.creem.url,
    },
    {
      id: "alipay",
      currency: "CNY",
      summaryEn: PROVIDERS.alipay.roleEn,
      summaryZh: PROVIDERS.alipay.roleZh,
      providerUrl: PROVIDERS.alipay.url,
    },
    {
      id: "usdt",
      currency: "USDT",
      modes: ["direct-tron-ton-zero-vps", "bepusdt-11-chain-gateway"],
      summaryEn: "Zero-VPS Tron TRC-20 & Telegram TON direct verification, or 11-chain BEpusdt gateway",
      summaryZh: "零服务器波场 TRC-20 与电报 TON 链上直连核验，或外接 BEpusdt 11 链收银网关",
      providerUrl: PROVIDERS.bepusdt.url,
    },
  ],
};

function printOverview() {
  out(`${PACKAGE} ${pkg.version}: zero-dependency three-rail checkout for Cloudflare Workers + D1 + R2.`);
  out();
  out("  Rail 1 · USD Card    Creem Merchant of Record (VAT handled, dispute freeze, refund revoke)");
  out("  Rail 2 · CNY Alipay  Pure WebCrypto RSA2 PCWEB + WAP (raw PKCS#1 key auto-wrap, refund revoke)");
  out("  Rail 3 · Self USDT   Zero-VPS Tron TRC-20 & TON direct on-chain, or 11-chain BEpusdt gateway");
  out();
  out(`Copy starter:  ${NPX} init [dir]       (default ./checkout)`);
  out(`For agents:    ${NPX} --json           ${NPX} book`);
  out(`Website:       ${HOMEPAGE}`);
}

function copyTree(from, to) {
  mkdirSync(to, { recursive: true });
  const entries = readdirSync(from);
  const hasRealGitignore = entries.includes(".gitignore");
  let count = 0;
  for (const entry of entries) {
    if (SKIP.has(entry) || entry.startsWith(".tmp")) continue;
    const src = join(from, entry);
    if (statSync(src).isDirectory()) {
      count += copyTree(src, join(to, entry));
      continue;
    }
    if (entry === PACKED_GITIGNORE) {
      if (!hasRealGitignore) {
        copyFileSync(src, join(to, ".gitignore"));
        count += 1;
      }
      continue;
    }
    copyFileSync(src, join(to, entry));
    count += 1;
  }
  return count;
}

function initStarter(dirArg) {
  if (!existsSync(join(starterDir, "package.json"))) {
    fail(`starter files missing at ${starterDir}`);
  }
  const dest = resolve(dirArg || "checkout");
  if (existsSync(dest)) {
    if (!statSync(dest).isDirectory()) fail(`${dest} exists and is not a folder`);
    if (readdirSync(dest).length > 0) {
      fail(`${dest} is not empty. Choose an empty folder first.`);
    }
  }
  const count = copyTree(starterDir, dest);
  const rel = relative(process.cwd(), dest);
  const shown = rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : dest;
  out(`Copied RailCheckout three-rail Worker starter to ${dest}  [${count} files]`);
  out();
  out("Hand AGENTS.md inside that folder to your AI coding agent and tell it:");
  out('  "Read AGENTS.md and deploy my checkout for [your product and price]."');
  out(`Verify locally anytime: cd ${/\s/.test(shown) ? `"${shown}"` : shown} && npm test`);
}

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith("-")));
const words = args.filter((a) => !a.startsWith("-"));

if (flags.has("--version") || flags.has("-v")) {
  out(pkg.version);
} else if (flags.has("--json")) {
  out(JSON.stringify(MANIFEST, null, 2));
} else if (flags.has("--help") || flags.has("-h")) {
  printOverview();
} else if (words[0] === "book") {
  process.stdout.write(readFileSync(join(root, "books", "BOOK.md"), "utf8"));
} else if (words[0] === "init") {
  initStarter(words[1]);
} else if (words.length === 1) {
  initStarter(words[0]);
} else if (words.length === 0) {
  printOverview();
} else {
  fail(`unknown arguments: ${args.join(" ")}. Run ${NPX} --help.`);
}
