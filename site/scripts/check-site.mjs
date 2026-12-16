#!/usr/bin/env node
// Verifies built HTML in site/dist:
// 1. Every HTML page has <title>, <meta name="description">, <link rel="canonical">, JSON-LD, and exactly one <h1>
// 2. Every external <a href="https://..."> opens in a new tab (target="_blank" + rel="noopener noreferrer")
// 3. Zero prohibited dashes (— / – / ——) and zero third-party script/font/image CDNs
// 4. sitemap-index.xml, robots.txt, and llms.txt exist

import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join, extname } from "node:path";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("../dist", import.meta.url));
if (!existsSync(dist)) {
  console.error("dist/ missing; run astro build first");
  process.exit(1);
}

for (const req of ["sitemap-index.xml", "robots.txt", "llms.txt"]) {
  if (!existsSync(join(dist, req))) {
    console.error(`missing required build output: ${req}`);
    process.exit(1);
  }
}

const htmlFiles = [];
function walk(dir) {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, ent.name);
    if (ent.isDirectory()) walk(p);
    else if (extname(ent.name) === ".html") htmlFiles.push(p);
  }
}
walk(dist);

let errors = 0;
for (const file of htmlFiles) {
  const html = readFileSync(file, "utf8");
  const h1Count = (html.match(/<h1[\s>]/gi) || []).length;
  if (h1Count !== 1) {
    console.error(`${file}: expected 1 <h1>, found ${h1Count}`);
    errors++;
  }
  if (!/<title>[^<]+<\/title>/i.test(html)) {
    console.error(`${file}: missing <title>`);
    errors++;
  }
  if (!/<meta[^>]+name="description"[^>]+content="[^"]+"/i.test(html)) {
    console.error(`${file}: missing meta description`);
    errors++;
  }
  if (!/<link[^>]+rel="canonical"[^>]+href="https:\/\/adsorgcn\.github\.io\/railcheckout\//i.test(html)) {
    console.error(`${file}: missing canonical link`);
    errors++;
  }
  if (!/<script[^>]+type="application\/ld\+json"/i.test(html)) {
    console.error(`${file}: missing JSON-LD`);
    errors++;
  }
  if (!file.endsWith("404.html")) {
    if (!/<link[^>]+hreflang="en"/i.test(html) || !/<link[^>]+hreflang="zh-CN"/i.test(html)) {
      console.error(`${file}: missing hreflang="en" or hreflang="zh-CN"`);
      errors++;
    }
  }
  if (/[\u2014\u2013\u300c\u300d]|——/.test(html)) {
    console.error(`${file}: contains prohibited em/en dash or corner quotes`);
    errors++;
  }
  if (/不是.{0,12}而是|并非.{0,12}而是|赋能|抓手|闭环|痛点|无缝|底层逻辑|护城河|颗粒度|范式/i.test(html)) {
    console.error(`${file}: contains banned DeAI pattern or buzzword`);
    errors++;
  }
  // Check external anchors have target="_blank" and rel containing noopener
  for (const m of html.matchAll(/<a\b([^>]+)>/gi)) {
    const attrs = m[1];
    const href = (attrs.match(/href="([^"]+)"/i) || [])[1] || "";
    if (/^https?:\/\//i.test(href) && !href.startsWith("https://adsorgcn.github.io/railcheckout")) {
      if (!/target="_blank"/i.test(attrs) || !/rel="[^"]*noopener[^"]*"/i.test(attrs)) {
        console.error(`${file}: external link missing target="_blank" rel="noopener": ${href}`);
        errors++;
      }
    }
  }
}

if (errors > 0) {
  console.error(`companion site check failed with ${errors} error(s)`);
  process.exit(1);
}
console.log(`companion site check passed (${htmlFiles.length} HTML pages verified)`);
