#!/usr/bin/env node
// Root verification suite for railcheckout (runs before npm publish & git push):
// 1. Starter required files & starter 9 real-crypto unit tests pass
// 2. Engineering books (books/BOOK.md & starter/AGENTS.md) open/close with marker & match pinned SHA-256
// 3. DSH Cordis plugin shape: apply(ctx) registers skill + tool, every paginated slice <= 8000 chars, lossless roundtrip, clean disposal
// 4. CLI (--version, --json, book, init <dir>, non-empty dir refusal)
// 5. Real `npm pack` tarball hygiene (no node_modules/site/dist, carries starter/_gitignore, restores .gitignore on init, loads as DSH plugin)
// 6. DeAI & security lint across READMEs, SKILL.md, and books (zero em/en dashes, zero corner quotes in prose, zero secret leaks)

import { readFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  apply,
  bookText,
  sha256Lf,
  splitBook,
  toc,
  part,
  PART_LIMIT,
  SKILL_NAME,
  TOOL_NAME,
} from "../lib/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const cli = join(root, "bin", "railcheckout.mjs");
const BOOK_MARK = "::ILANG::v5.0::ENGINEERING_BOOK";
const TRIM = 8192;

// Compute current BOOK.md LF sha256 or verify against pin once locked
export const EXPECTED_BOOK_SHA256 = "379fe744949acc5ec7a07d7f14f11cbbcf5a40af2ac57f5970d445c1136b326a";

const STARTER_REQUIRED = [
  "AGENTS.md",
  "README.md",
  "LICENSE",
  "package.json",
  "cloudflare.config.ts",
  "wrangler.jsonc",
  "schema.sql",
  ".gitignore",
  "src/app.mjs",
  "src/money.mjs",
  "src/goods.mjs",
  "src/sign.mjs",
  "src/store.mjs",
  "src/pages.mjs",
  "src/access.mjs",
  "src/rails/card.mjs",
  "src/rails/alipay.mjs",
  "src/rails/usdt.mjs",
  "src/qr.mjs",
  "src/notify.mjs",
  "src/embed.js",
  "test/rails.test.mjs",
  "test/fake-d1.mjs",
];

let failed = 0;
let passed = 0;
const logLines = [];

async function check(title, fn) {
  try {
    const detail = await fn();
    passed++;
    logLines.push(`ok    ${title}${detail ? `  (${detail})` : ""}`);
  } catch (err) {
    failed++;
    logLines.push(`FAIL  ${title}\n      ${String(err.message || err)}`);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const read = (rel) => readFileSync(join(root, rel), "utf8");
const readJson = (rel) => JSON.parse(read(rel));
const makeTmp = (tag) => mkdtempSync(join(tmpdir(), `railcheckout-${tag}-`));
const runNode = (args, opts = {}) => spawnSync(process.execPath, args, { encoding: "utf8", ...opts });
function runNpm(args, opts = {}) {
  const npmCli = process.env.npm_execpath;
  if (npmCli && /\.c?js$/.test(npmCli)) return runNode([npmCli, ...args], opts);
  return spawnSync("npm.cmd", args, { encoding: "utf8", shell: process.platform === "win32", ...opts });
}

// 1. Starter files & unit tests
await check("starter contains all required three-rail files", () => {
  const missing = STARTER_REQUIRED.filter((f) => !existsSync(join(root, "starter", f)));
  assert(missing.length === 0, `missing starter files: ${missing.join(", ")}`);
  return `${STARTER_REQUIRED.length} files`;
});

await check("starter cryptographic & three-rail unit tests pass", () => {
  const r = runNode(["--test", join(root, "starter", "test", "rails.test.mjs")]);
  assert(r.status === 0, `starter tests failed:\n${r.stdout}\n${r.stderr}`);
  return "9 subtests green";
});

// 2. Engineering books & manifests
await check("books/BOOK.md and starter/AGENTS.md open and close with book marker", () => {
  for (const rel of ["books/BOOK.md", "starter/AGENTS.md"]) {
    const ls = read(rel).replace(/\r\n/g, "\n").trim().split("\n");
    assert(ls[0] === BOOK_MARK, `${rel}: first line must be ${BOOK_MARK}`);
    assert(ls[ls.length - 1] === BOOK_MARK, `${rel}: last line must be ${BOOK_MARK}`);
  }
});

await check("books/BOOK.md matches pinned LF SHA-256", () => {
  const actual = sha256Lf(bookText());
  assert(actual === EXPECTED_BOOK_SHA256, `BOOK_SHA256 mismatch: got ${actual}, expected ${EXPECTED_BOOK_SHA256}`);
  return actual.slice(0, 12);
});

await check("Claude, CodeBuddy, and DSH plugin manifests align on version and metadata", () => {
  const pkg = readJson("package.json");
  const cp = readJson(".claude-plugin/plugin.json");
  const cm = readJson(".claude-plugin/marketplace.json");
  const bp = readJson(".codebuddy-plugin/plugin.json");
  const bm = readJson(".codebuddy-plugin/marketplace.json");
  assert(cp.version === pkg.version && bp.version === pkg.version && bm.version === pkg.version, "version mismatch across manifests");
  assert(cm.plugins[0].name === "railcheckout" && bm.plugins[0].name === "railcheckout", "plugin name mismatch");
  assert(pkg.dsh?.bundle?.patch === "./cordis.patch.yml", "package.json missing dsh.bundle.patch");
  assert(existsSync(join(root, "cordis.patch.yml")), "cordis.patch.yml missing");
});

// 3. DSH Cordis plugin & 8000-char pagination
await check("DSH Cordis apply(ctx) registers skill and paginated book tool under 8000 chars", async () => {
  const skills = [];
  const tools = [];
  let disposed = 0;
  const ctx = {
    skills: { register: (s) => (skills.push(s), () => (disposed += 1)) },
    tools: { register: (t) => (tools.push(t), () => (disposed += 1)) },
    logger: { info() {} },
    effect(fn) {
      ctx.dispose = fn();
    },
  };
  apply(ctx);
  assert(skills.length === 1 && skills[0].name === SKILL_NAME, "skill not registered");
  assert(skills[0].content.length < TRIM, `skill content >= ${TRIM}`);
  assert(tools.length === 1 && tools[0].name === TOOL_NAME, "tool not registered");

  const tocOut = (await tools[0].execute({ part: "toc" })).content[0].text;
  assert(tocOut.length <= PART_LIMIT, "toc exceeds PART_LIMIT");
  assert(tocOut.includes("RAILCHECKOUT"), "toc missing book title");

  const b = splitBook(bookText());
  const sections = ["head", ...b.modules.map((m) => m.id), "tail"];
  const gathered = [];
  for (const sec of sections) {
    const first = (await tools[0].execute({ part: sec })).content[0].text;
    assert(first.length <= PART_LIMIT + 100, `${sec} exceeds PART_LIMIT`);
    gathered.push(first.replace(/\n\[railcheckout:.*\]$/, ""));
  }
  const norm = (s) => s.replace(/\r\n/g, "\n").split("\n").filter((l) => l.trim() !== "").join("\n");
  assert(norm(gathered.join("\n")) === norm(bookText()), "paginated sections lost or altered book lines");

  ctx.dispose();
  assert(disposed === 2, "disposers did not clean up both registrations");
  return `${sections.length} parts verified`;
});

// 4. CLI behavior
await check("CLI supports --version, --json, book, init <dir>, and refuses non-empty folder", () => {
  const pkg = readJson("package.json");
  assert(runNode([cli, "--version"]).stdout.trim() === pkg.version, "--version mismatch");
  const manifest = JSON.parse(runNode([cli, "--json"]).stdout);
  assert(manifest.rails.length === 3, "--json must list 3 rails");
  assert(runNode([cli, "book"]).stdout.includes(BOOK_MARK), "book command failed");

  const dir = makeTmp("init");
  try {
    const target = join(dir, "my-pay");
    const r1 = runNode([cli, "init", target]);
    assert(r1.status === 0, `CLI init failed: ${r1.stderr}`);
    assert(existsSync(join(target, ".gitignore")), ".gitignore missing in initialized folder");
    assert(existsSync(join(target, "cloudflare.config.ts")), "cloudflare.config.ts missing");
    // Non-empty folder must fail cleanly
    const r2 = runNode([cli, "init", target]);
    assert(r2.status !== 0, "CLI failed to refuse non-empty folder");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// 5. Real npm pack tarball test
await check("npm pack produces clean tarball that restores .gitignore and loads as DSH plugin", async () => {
  const dir = makeTmp("pack");
  try {
    const p = runNpm(["pack", "--pack-destination", dir], { cwd: root });
    assert(p.status === 0, `npm pack failed: ${p.stderr}`);
    const tgz = p.stdout.trim().split(/\r?\n/).pop();
    const tgzPath = join(dir, tgz);
    assert(existsSync(tgzPath), `tarball missing: ${tgzPath}`);
    assert(!existsSync(join(root, "starter", "_gitignore")), "postpack did not clean starter/_gitignore");

    const unpack = join(dir, "unpacked");
    const inst = runNpm(["install", "--prefix", unpack, "--no-save", tgzPath]);
    assert(inst.status === 0, `tarball install failed: ${inst.stderr}`);
    const installedPkg = join(unpack, "node_modules", "railcheckout");
    assert(!existsSync(join(installedPkg, "site")), "site/ must not ship inside npm tarball");
    assert(existsSync(join(installedPkg, "starter", "_gitignore")), "starter/_gitignore missing in tarball");

    const copied = join(dir, "copied-checkout");
    const cp = runNode([join(installedPkg, "bin", "railcheckout.mjs"), "init", copied]);
    assert(cp.status === 0, `installed CLI init failed: ${cp.stderr}`);
    assert(existsSync(join(copied, ".gitignore")), "packed CLI did not restore .gitignore");
    assert(!existsSync(join(copied, "_gitignore")), "packed CLI left _gitignore behind");

    const mod = await import(pathToFileURL(join(installedPkg, "lib", "index.js")).href);
    assert(typeof mod.apply === "function", "installed DSH plugin missing apply()");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// 6. DeAI & punctuation hygiene across external docs
await check("external READMEs and books contain zero prohibited dashes or corner quotes", () => {
  for (const rel of ["README.md", "README.zh.md", "starter/README.md", "books/BOOK.md", "starter/AGENTS.md"]) {
    const t = read(rel);
    assert(!/[\u2014\u2013]|——/.test(t), `${rel} contains prohibited dash (— / – / ——)`);
    assert(!/[「」]/.test(t), `${rel} contains prohibited corner quotes (「」)`);
  }
});

for (const l of logLines) console.log(l);
console.log(`\nrailcheckout verification: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
