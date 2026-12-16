// RailCheckout Drop-In Three-Rail Frontend Widget (<4.5 KB, zero dependencies, XSS-safe)
// Auto-orders payment rails by visitor locale, guards WeChat/QQ in-app browsers on Alipay clicks,
// and provides a built-in receipt/txHash recovery drawer.

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function mountRailCheckout({
  target,
  apiBase,
  productId,
  usdLabel = "$29",
  cnyLabel = "¥209",
  usdtLabel = "29 USDT",
  lang = (navigator.language || "en").toLowerCase().startsWith("zh") ? "zh" : "en",
}) {
  const host = typeof target === "string" ? document.querySelector(target) : target;
  if (!host) return;

  const isZh = lang === "zh";
  const ua = navigator.userAgent || "";
  const isInAppBlocked = /MicroMessenger|QQ\/|TIM\//i.test(ua);

  const primaryRail = isZh
    ? `<button type="button" class="rc-btn rc-primary" data-rail="alipay">支付宝付款 · ${esc(cnyLabel)}</button>`
    : `<button type="button" class="rc-btn rc-primary" data-rail="creem">Pay with Card · ${esc(usdLabel)}</button>`;

  const altCardOrAlipay = isZh
    ? `<button type="button" class="rc-btn rc-alt" data-rail="creem">海外银行卡（${esc(usdLabel)}）</button>`
    : `<button type="button" class="rc-btn rc-alt" data-rail="alipay">Alipay (${esc(cnyLabel)})</button>`;

  const cryptoRail = `<button type="button" class="rc-btn rc-alt" data-rail="usdt">USDT · ${esc(usdtLabel)}</button>`;

  host.innerHTML = `
    <div class="rc-widget">
      ${primaryRail}
      <div class="rc-grid">${altCardOrAlipay}${cryptoRail}</div>
      <div class="rc-foot">
        <button type="button" class="rc-link" data-act="toggle-recover">${isZh ? "已付款？凭单号或链上哈希找回" : "Restore purchase by receipt / tx hash"}</button>
      </div>
      <div class="rc-drawer" data-box="recover" hidden>
        <input type="text" class="rc-input" placeholder="${isZh ? "输入 Creem 单号 / 支付宝交易号 / USDT 哈希" : "Creem order ID, Alipay trade no., or USDT tx hash"}" />
        <button type="button" class="rc-btn rc-small" data-act="recover">${isZh ? "验证并找回" : "Restore"}</button>
        <p class="rc-note" data-box="msg"></p>
      </div>
      <div class="rc-drawer" data-box="inapp" hidden>
        <p class="rc-note">${isZh ? "微信或 QQ 内置浏览器会拦截支付宝跳转，请复制网址到系统浏览器打开：" : "In-app browser blocks Alipay redirects. Copy URL and open in Safari or Chrome:"}</p>
        <button type="button" class="rc-btn rc-small" data-act="copy">${isZh ? "一键复制当前网址" : "Copy URL"}</button>
      </div>
    </div>
  `;

  host.addEventListener("click", async (ev) => {
    const btn = ev.target.closest("button");
    if (!btn) return;
    const rail = btn.dataset.rail;
    if (rail) {
      if (rail === "alipay" && isInAppBlocked) {
        host.querySelector('[data-box="inapp"]').hidden = false;
        return;
      }
      btn.disabled = true;
      try {
        const res = await fetch(`${apiBase.replace(/\/+$/, "")}/v1/checkout`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ productId, rail }),
        });
        const data = await res.json();
        if (res.ok && data?.url) {
          window.location.href = data.url;
          return;
        }
        alert(isZh ? "当前通道未启用或下单失败，可切换其他付款方式" : "Rail unavailable. Please try another payment option.");
      } finally {
        btn.disabled = false;
      }
      return;
    }

    const act = btn.dataset.act;
    if (act === "toggle-recover") {
      const box = host.querySelector('[data-box="recover"]');
      box.hidden = !box.hidden;
    } else if (act === "copy") {
      await navigator.clipboard?.writeText(window.location.href).catch(() => {});
      btn.textContent = isZh ? "已复制，去浏览器粘贴打开" : "Copied!";
    } else if (act === "recover") {
      const receiptRef = host.querySelector(".rc-input").value.trim();
      const msg = host.querySelector('[data-box="msg"]');
      if (!receiptRef) return;
      const res = await fetch(`${apiBase.replace(/\/+$/, "")}/v1/recover`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId, receiptRef }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        msg.textContent = "";
        if (data.downloadUrl) {
          const a = document.createElement("a");
          a.href = data.downloadUrl;
          a.textContent = isZh ? "点击重新下载文件" : "Download file";
          msg.appendChild(a);
        } else {
          msg.textContent = isZh ? "订单已核实，权益已恢复。" : "Purchase verified and restored.";
        }
      } else {
        msg.textContent = isZh ? "未查到对应已付款记录，请核对单号或哈希。" : "No matching paid order found.";
      }
    }
  });
}
