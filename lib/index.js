/**
 * RailCheckout as a DeepSeek Harness (DSH) Cordis plugin.
 *
 * Registers:
 *  - Skill `railcheckout` (activated when the user says 收款, 接收款, 收银台, add checkout, or accept payments)
 *  - Tool `railcheckout_book` (paginates books/BOOK.md in <= 8000-character slices so DSH never truncates at 8192)
 *
 * The engineering book, the three-rail Cloudflare Worker starter, and the CLI all ship inside this package:
 * zero network calls at load time, zero access to user secrets.
 * MIT, Copyright (c) 2026 Eastsoft Inc.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PACKAGE, NPX } from "./names.js";

export const name = "railcheckout";
export const inject = ["skills", "tools"];

export const SKILL_NAME = "railcheckout";
export const TOOL_NAME = "railcheckout_book";
export const PART_LIMIT = 8000;
const MARKER = "::ILANG::v5.0::ENGINEERING_BOOK";
const TAG = "railcheckout";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const VERSION = readJson("package.json")?.version ?? "0.0.0";

function readJson(rel) {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));
  } catch {
    return undefined;
  }
}

export function pkgRoot() {
  return ROOT;
}

export function bookPath() {
  return path.join(ROOT, "books", "BOOK.md");
}

export function bookText() {
  return fs.readFileSync(bookPath(), "utf8");
}

export function skillPath() {
  return path.join(ROOT, "skills", SKILL_NAME, "SKILL.md");
}

export function cliPath() {
  return path.join(ROOT, "bin", "railcheckout.mjs");
}

export function sha256Lf(text) {
  return createHash("sha256").update(String(text).replace(/\r\n/g, "\n"), "utf8").digest("hex");
}

export function parseSkill(raw) {
  const text = String(raw).replace(/\r\n/g, "\n");
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!m) return { meta: {}, body: text };
  const meta = {};
  for (const line of m[1].split("\n")) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (!kv) continue;
    let v = kv[2].trim();
    if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
      try {
        v = JSON.parse(v);
      } catch {
        v = v.slice(1, -1);
      }
    } else if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) {
      v = v.slice(1, -1).replace(/''/g, "'");
    }
    meta[kv[1]] = v;
  }
  return { meta, body: text.slice(m[0].length).replace(/^\n+/, "") };
}

export function skillDefinition() {
  const { meta, body } = parseSkill(fs.readFileSync(skillPath(), "utf8"));
  return {
    name: SKILL_NAME,
    description:
      meta.description ||
      "收款：用户说“收款”“接收款”“加收银台”或 add checkout 时加载，把零依赖三轨收银台（海外卡 Creem + 支付宝 + 自托管 USDT）自动部署到用户的 Cloudflare。",
    whenToUse:
      meta.whenToUse ||
      "用户说收款、接收款、收银台、接支付、收美元、收支付宝、收 USDT，或说 add checkout、accept payments 时。",
    source: "runtime",
    content: body,
    metadata: { plugin: PACKAGE, version: VERSION },
  };
}

export function splitBook(text) {
  const lines = String(text).replace(/\r\n/g, "\n").split("\n");
  const starts = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith("::") && !lines[i].startsWith(MARKER)) starts.push(i);
  }
  const blocks = starts.map((s, k) => {
    const end = k + 1 < starts.length ? starts[k + 1] : lines.length;
    const m = /^::([A-Z_]+)\{([^|}]*)/.exec(lines[s]);
    return {
      kind: m ? m[1] : "BLOCK",
      id: m ? m[2].trim() : lines[s].slice(2, 40),
      text: lines.slice(s, end).join("\n").replace(/\n+$/, ""),
    };
  });
  const first = blocks.findIndex((b) => b.kind === "MODULE");
  const last = blocks.map((b) => b.kind).lastIndexOf("MODULE");
  const preamble = lines.slice(0, starts.length ? starts[0] : lines.length).join("\n").replace(/\n+$/, "");
  const headBlocks = first < 0 ? blocks : blocks.slice(0, first);
  const modules = first < 0 ? [] : blocks.slice(first, last + 1).filter((b) => b.kind === "MODULE");
  const tailBlocks = first < 0 ? [] : blocks.slice(last + 1);
  return {
    title: (/^\[ID:([^\]]+)\]/m.exec(text) || [])[1] || "",
    version: (/^\[VERSION:([^\]]+)\]/m.exec(text) || [])[1] || "",
    head: [preamble, ...headBlocks.map((b) => b.text)].filter(Boolean).join("\n\n"),
    modules,
    tail: tailBlocks.map((b) => b.text).join("\n\n"),
    chars: String(text).length,
  };
}

export function pages(text) {
  if (text.length <= PART_LIMIT) return [text];
  const out = [];
  let cur = [];
  let len = 0;
  const flush = () => {
    if (cur.length) out.push(cur.join("\n"));
    cur = [];
    len = 0;
  };
  for (const line of text.split("\n")) {
    if (cur.length && len + line.length + 1 > PART_LIMIT) {
      if (line.startsWith("::") || line.trim() === "") {
        flush();
      } else {
        let k = cur.length - 1;
        while (k > 0 && cur[k].trim() !== "") k--;
        if (k > 0) {
          const carry = cur.slice(k);
          cur = cur.slice(0, k);
          flush();
          cur = carry;
          len = carry.reduce((a, l) => a + l.length + 1, 0);
        } else {
          flush();
        }
      }
    }
    cur.push(line);
    len += line.length + 1;
  }
  flush();
  return out;
}

function moduleTitle(b) {
  const m = /\|title:([^|}]*)/.exec(b.text.split("\n")[0]);
  return m ? m[1].trim() : "";
}

function pageNote(label, text) {
  const n = pages(text).length;
  return n > 1 ? `，${n} 页 ${label}#1 到 ${label}#${n}` : "";
}

export function toc(book, extra = []) {
  const out = [`书：${book.title || "?"}  版本 ${book.version || "?"}  共 ${book.chars} 字符；一次取一段，part 填下面的名字。`];
  out.push(`- head  （${book.head.length} 字符${pageNote("head", book.head)}）：角色、三轨说明、目标、边界、规矩。先读它。`);
  for (const b of book.modules) {
    const t = moduleTitle(b);
    out.push(`- ${b.id}  （${b.text.length} 字符${pageNote(b.id, b.text)}）${t ? "：" + t : ""}`);
  }
  out.push(`- tail  （${book.tail.length} 字符${pageNote("tail", book.tail)}）：验收项（RUBRIC）、兜底（FALLBACK）、优先级。`);
  out.push("顺序：head -> 各模块 -> tail。");
  for (const line of extra) out.push(line);
  return out.join("\n");
}

export function part(book, which) {
  const w = String(which ?? "toc").trim() || "toc";
  if (w === "toc") return null;
  const hash = w.indexOf("#");
  const base = (hash < 0 ? w : w.slice(0, hash)).trim();
  const pageNo = hash < 0 ? null : Number(w.slice(hash + 1).trim());
  let full;
  if (base === "head") full = book.head;
  else if (base === "tail") full = book.tail;
  else full = book.modules.find((x) => x.id === base || x.id.toLowerCase() === base.toLowerCase())?.text;
  if (full === undefined) {
    throw new Error(`${TAG}: 没有叫“${w}”的段。可取的是 toc、head、tail 和模块：${book.modules.map((x) => x.id).join("、")}`);
  }
  const ps = pages(full);
  if (pageNo !== null) {
    if (!Number.isInteger(pageNo) || pageNo < 1 || pageNo > ps.length) {
      throw new Error(`${TAG}: 没有第 ${w.slice(hash + 1).trim()} 页。可取的是 ${base}#1 到 ${base}#${ps.length}。`);
    }
    return ps[pageNo - 1];
  }
  return ps.length > 1 ? `${ps[0]}\n[${TAG}: 这段共 ${ps.length} 页 接着取 ${base}#2]` : ps[0];
}

function render(text, label) {
  if (text.length > PART_LIMIT + 100) {
    return `${text.slice(0, PART_LIMIT)}\n\n[${TAG}: ${label} 超过 ${PART_LIMIT} 字符，这里截断了；请按 toc 一段一段取]`;
  }
  return text;
}

export function localFacts(book) {
  const cli = cliPath();
  return [
    `- 这本书随插件 ${PACKAGE} ${VERSION} 本地携带（版本 ${book.version || "?"}），离线读取，不联网。`,
    `- 三轨收银台源码（starter/）随包自带。书里初始化目录那一步（${NPX} init <目录>）在本机直接运行下面这条，零联网：`,
    `  node "${cli}" init <目录>`,
    `- 查看三轨能力与接口摘要 JSON：node "${cli}" --json`,
  ];
}

export function toolDefinition() {
  return {
    name: TOOL_NAME,
    description:
      "取“收款”工程书 RAILCHECKOUT（帮用户按一句话配齐海外卡 Creem、国内支付宝或零服务器双链 USDT 收银台，自动建库、配 WAF 回调放行并发上用户自己的 Cloudflare）。书和 starter 随插件携带，不联网。先 part=toc 看目录，再按 head、各模块、tail 分段读取。只在 railcheckout 技能要求时调用。",
    parameters: {
      type: "object",
      properties: {
        part: {
          type: "string",
          description: "toc（目录，默认）、head、tail，或模块名（如 FLOW、GET）；分多页时写 段名#页号",
        },
      },
      additionalProperties: false,
    },
    output: {
      schema: {
        type: "object",
        properties: { content: { type: "array", items: {} } },
        required: ["content"],
        additionalProperties: false,
      },
      render(_args, value) {
        return value.content;
      },
    },
    async execute(args) {
      const book = splitBook(bookText());
      const which = args?.part;
      const text = part(book, which);
      return {
        content: [
          {
            type: "text",
            text: text === null ? render(toc(book, localFacts(book)), "toc") : render(text, String(which)),
          },
        ],
      };
    },
  };
}

export function apply(ctx) {
  ctx.effect(() => {
    const disposers = [];
    const disposeAll = () => {
      for (const d of disposers.splice(0)) {
        try {
          d?.();
        } catch {
          /* already disposed */
        }
      }
    };
    try {
      disposers.push(ctx.skills.register(skillDefinition()));
      disposers.push(ctx.tools.register(toolDefinition()));
      ctx.logger?.info?.(`${TAG}: skill ${SKILL_NAME} and tool ${TOOL_NAME} registered`);
    } catch (err) {
      disposeAll();
      throw err;
    }
    return disposeAll;
  });
}
