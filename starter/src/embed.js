const COPY = {
  en: { card: "Pay by Card", alipay: "Alipay CNY", usdt: "Pay USDT", toggle: "Restore order", hint: "Order or receipt ID", send: "Restore", done: "Restored.", dl: "Download", miss: "Not found.", inapp: "Open in browser for Alipay.", copy: "Copy link", copied: "Copied", off: "Unavailable." },
  zh: { card: "海外卡", alipay: "支付宝", usdt: "USDT", toggle: "找回订单", hint: "单号或凭证", send: "找回", done: "已恢复。", dl: "下载文件", miss: "未找到。", inapp: "请复制网址到浏览器打开。", copy: "复制网址", copied: "已复制", off: "暂不可用。" },
};

const CSS = `.rck-box{max-width:380px;font:14px/1.5 system-ui,sans-serif;color:#1f2937}.rck-main{width:100%;padding:11px;border:0;border-radius:10px;background:#0f766e;color:#fff;font:600 15px inherit;cursor:pointer}.rck-row,.rck-bar{display:flex;gap:8px;margin-top:8px}.rck-sub,.rck-btn{padding:8px;border:1px solid #d1d5db;border-radius:8px;background:#fff;color:#1f2937;font:500 13px inherit;cursor:pointer}.rck-sub{flex:1}.rck-fold{margin-top:10px;padding:10px;border:1px solid #e5e7eb;border-radius:9px;background:#f9fafb}.rck-link{display:block;margin:10px auto 0;border:0;background:0;color:#6b7280;font:13px inherit;text-decoration:underline;cursor:pointer}.rck-in{flex:1;padding:7px;border:1px solid #d1d5db;border-radius:7px;font:inherit}.rck-msg,.rck-cp{margin-top:8px}.rck-dl{color:#0f766e;font-weight:600}.rck-err{color:#b91c1c}`;

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const post = async (u, b) => {
  const r = await fetch(u, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });
  return [r.ok, await r.json().catch(() => ({}))];
};

// Mount the three-rail checkout widget into target.
export function attachRailCheckout(opts = {}) {
  const el = typeof opts.target === "string" ? document.querySelector(opts.target) : opts.target;
  if (!el) return null;
  const zh = opts.lang === "zh" || (!opts.lang && typeof navigator !== "undefined" && /^zh/i.test(navigator.language || ""));
  const t = COPY[zh ? "zh" : "en"];
  const base = String(opts.apiBase || "").trim().replace(/\/+$/, "");
  const sku = String(opts.sku || "").trim();
  const p = { card: opts.usdLabel ?? opts.usd, alipay: opts.cnyLabel ?? opts.cny, usdt: opts.usdtLabel ?? opts.usdt };
  const lbl = (r) => (p[r] ? `${t[r]} · ${String(p[r]).trim()}` : t[r]);
  const [main, alt] = zh ? ["alipay", "card"] : ["card", "alipay"];

  el.innerHTML = `<style>${CSS}</style><div class="rck-box"><button type="button" class="rck-main" data-rail="${esc(main)}">${esc(lbl(main))}</button><div class="rck-row"><button type="button" class="rck-sub" data-rail="${esc(alt)}">${esc(lbl(alt))}</button><button type="button" class="rck-sub" data-rail="usdt">${esc(lbl("usdt"))}</button></div><div class="rck-fold rck-wx" hidden><div>${esc(t.inapp)}</div><button type="button" class="rck-btn rck-cp">${esc(t.copy)}</button></div><button type="button" class="rck-link">${esc(t.toggle)}</button><div class="rck-fold rck-rs" hidden><div class="rck-bar" style="margin:0"><input type="text" class="rck-in" placeholder="${esc(t.hint)}"><button type="button" class="rck-btn rck-go">${esc(t.send)}</button></div><div class="rck-msg"></div></div></div>`;

  const btns = [...el.querySelectorAll("[data-rail]")];
  const [wx, cp, rs, inp, go, msg] = [".rck-wx", ".rck-cp", ".rck-rs", ".rck-in", ".rck-go", ".rck-msg"].map((s) => el.querySelector(s));
  const copy = async () => { try { await navigator.clipboard.writeText(location.href); cp.textContent = t.copied; } catch {} };
  cp.onclick = copy;
  el.querySelector(".rck-link").onclick = () => (rs.hidden = !rs.hidden);

  for (const b of btns) {
    b.onclick = async () => {
      const rail = b.dataset.rail;
      if (rail === "alipay" && /(MicroMessenger|QQ\/|TIM\/)/i.test(globalThis.navigator?.userAgent || "")) {
        wx.hidden = false;
        return copy();
      }
      btns.forEach((x) => (x.disabled = true));
      try {
        const [ok, d] = await post(`${base}/api/checkout`, { sku, rail });
        if (ok && d?.url) location.href = d.url;
        else alert(t.off);
      } catch { alert(t.off); } finally { btns.forEach((x) => (x.disabled = false)); }
    };
  }

  go.onclick = async () => {
    const ref = inp.value.trim();
    if (!ref) return;
    go.disabled = true;
    msg.innerHTML = "";
    try {
      const [ok, d] = await post(`${base}/api/restore`, { sku, ref });
      msg.innerHTML = ok && d?.ok
        ? (typeof d.fileUrl === "string" && /^(https?:\/\/|\/)/i.test(d.fileUrl) ? `<a class="rck-dl" href="${esc(d.fileUrl)}">${esc(t.dl)}</a>` : `<span>${esc(t.done)}</span>`)
        : `<span class="rck-err">${esc(t.miss)}</span>`;
    } catch { msg.innerHTML = `<span class="rck-err">${esc(t.miss)}</span>`; } finally { go.disabled = false; }
  };
  return el;
}
