import { escapeHtml } from "./sign.mjs";

const STRINGS = {
  en: {
    waitingTitle: "Confirming payment",
    waitingText: "Waiting for payment confirmation. This page refreshes automatically.",
    paidTitle: "Payment confirmed",
    paidText: "Keep your receipt code below so you can restore access anytime.",
    paidBtn: "Continue",
    inactiveTitle: "Access unavailable",
    inactiveText: "This order is no longer active due to a refund or payment dispute.",
    refundedTitle: "Order refunded",
    refundedText: "This payment has been refunded and access has been closed.",
    confirmTitle: "Review order",
    confirmText: "Check the order summary below and continue to the payment page.",
    confirmBtn: "Proceed to payment",
    usdtTitle: "Transfer exact USDT",
    usdtText: "Send the exact locked two-decimal USDT amount to the wallet address below.",
    usdtPollText: "Checking on-chain confirmations every 5 seconds.",
    copyBtn: "Copy wallet address",
    copiedBtn: "Copied",
    expiredTitle: "Checkout expired",
    expiredText: "This payment window has closed. Return to the site and start a new order.",
    rowItem: "Item",
    rowOrder: "Order",
    rowAmount: "Amount",
    rowRef: "Receipt",
    rowChain: "Network",
    rowAddress: "Address",
  },
  zh: {
    waitingTitle: "正在确认支付结果",
    waitingText: "正在等待支付通道回执，页面会自动刷新。",
    paidTitle: "支付已完成",
    paidText: "请保存下方凭证编号，日后换设备可凭此找回权益。",
    paidBtn: "继续",
    inactiveTitle: "订单已失效",
    inactiveText: "该笔订单已退款或处于争议冻结状态，无法继续访问。",
    refundedTitle: "订单已退款",
    refundedText: "该笔订单已完成退款，对应权益已关闭。",
    confirmTitle: "确认订单信息",
    confirmText: "请核对商品与金额，点击下方按钮前往支付宝完成付款。",
    confirmBtn: "前往支付宝付款",
    usdtTitle: "按锁定金额转入 USDT",
    usdtText: "请按下方锁定的两位小数金额转入对应链地址，链上确认后自动放行。",
    usdtPollText: "每 5 秒自动查询一次链上入账状态。",
    copyBtn: "复制收款地址",
    copiedBtn: "已复制",
    expiredTitle: "支付链接已过期",
    expiredText: "当前收银会话已超时关闭，请返回商品页重新发起付款。",
    rowItem: "商品",
    rowOrder: "单号",
    rowAmount: "金额",
    rowRef: "凭证",
    rowChain: "网络",
    rowAddress: "地址",
  },
};

function rowHtml(label, valueHtml) {
  if (!valueHtml) return "";
  return `<div class="row"><span class="lbl">${escapeHtml(label)}</span><span class="val">${valueHtml}</span></div>`;
}

// Render a light-theme bilingual HTML checkout response for the given page kind.
export function page(kind, lang = "en", data = {}) {
  const locale = lang === "zh" ? "zh" : "en";
  const copy = STRINGS[locale];
  const validKind = Object.hasOwn(
    { waiting: 1, paid: 1, inactive: 1, refunded: 1, confirm: 1, expired: 1 },
    kind,
  )
    ? kind
    : "waiting";

  const isUsdtConfirm = validKind === "confirm" && Boolean(data.qrSvg);
  const heading = isUsdtConfirm
    ? copy.usdtTitle
    : copy[`${validKind}Title`];
  const lead = isUsdtConfirm
    ? copy.usdtText
    : copy[`${validKind}Text`];
  const docTitle = data.title ? `${heading} · ${data.title}` : heading;
  const refreshTag = validKind === "waiting" ? '<meta http-equiv="refresh" content="3">' : "";

  const rows = [];
  if (data.itemTitle) rows.push(rowHtml(copy.rowItem, escapeHtml(data.itemTitle)));
  if (data.orderId) rows.push(rowHtml(copy.rowOrder, `<code>${escapeHtml(data.orderId)}</code>`));
  if (data.amount) rows.push(rowHtml(copy.rowAmount, `<strong id="amtVal">${escapeHtml(data.amount)}</strong>`));
  if (data.ref) rows.push(rowHtml(copy.rowRef, `<code>${escapeHtml(data.ref)}</code>`));

  let extraHtml = "";
  let scriptHtml = "";

  if (validKind === "paid" && data.ctaUrl) {
    const label = data.ctaLabel || copy.paidBtn;
    extraHtml = `<a class="act" href="${escapeHtml(data.ctaUrl)}">${escapeHtml(label)}</a>`;
  } else if (validKind === "confirm" && data.formAction) {
    const inputs = Object.entries(data.fields || {})
      .filter(([, v]) => v !== undefined && v !== null && v !== "")
      .map(([k, v]) => `<input type="hidden" name="${escapeHtml(k)}" value="${escapeHtml(v)}">`)
      .join("");
    const btnText = data.ctaLabel || copy.confirmBtn;
    extraHtml = `<form method="post" action="${escapeHtml(data.formAction)}">${inputs}<button type="submit" class="act">${escapeHtml(btnText)}</button></form>`;
  } else if (isUsdtConfirm) {
    if (Array.isArray(data.chains) && data.chains.length > 1) {
      const opts = data.chains
        .map(
          (c) =>
            `<option value="${escapeHtml(c.chain)}"${c.chain === data.chain ? " selected" : ""}>${escapeHtml(c.label)}</option>`,
        )
        .join("");
      rows.push(rowHtml(copy.rowChain, `<select id="netSel" class="sel">${opts}</select>`));
    } else if (data.chainLabel) {
      rows.push(rowHtml(copy.rowChain, escapeHtml(data.chainLabel)));
    }
    if (data.address) {
      rows.push(rowHtml(copy.rowAddress, `<code id="addrVal">${escapeHtml(data.address)}</code>`));
    }
    extraHtml = `<div class="qr">${data.qrSvg}</div><button type="button" class="act" id="cpBtn">${escapeHtml(copy.copyBtn)}</button><p class="hint">${escapeHtml(copy.usdtPollText)}</p>`;
    const cfg = JSON.stringify({
      addr: data.address || "",
      key: data.accessKey || "",
      switchUrl: data.switchUrl || "",
      pollUrl: data.pollUrl || "",
      doneUrl: data.doneUrl || "",
      copied: copy.copiedBtn,
      copy: copy.copyBtn,
    }).replace(/</g, "\\u003c");
    scriptHtml = `<script>const C=${cfg};const cb=document.getElementById("cpBtn");if(cb){cb.onclick=async()=>{try{await navigator.clipboard.writeText(C.addr);cb.textContent=C.copied;setTimeout(()=>{cb.textContent=C.copy;},1200);}catch{}};}const ns=document.getElementById("netSel");if(ns&&C.switchUrl){ns.onchange=async()=>{const r=await fetch(C.switchUrl,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({key:C.key,chain:ns.value})});if(r.ok)location.reload();};}async function tick(){if(!C.pollUrl)return;try{const r=await fetch(C.pollUrl,{method:"POST"});const j=await r.json();if(j&&j.settled&&C.doneUrl){location.href=C.doneUrl;return;}}catch{}setTimeout(tick,5000);}setTimeout(tick,4000);</script>`;
  }

  const html = `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${refreshTag}<title>${escapeHtml(docTitle)}</title><style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px;background:#ffffff;color:#1f2937;font:15px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif}.card{width:100%;max-width:440px;background:#ffffff;border:1px solid #e5e7eb;border-radius:14px;padding:26px}h1{margin:0 0 8px;font-size:20px;line-height:1.35;color:#1f2937}p.lead{margin:0 0 18px;color:#4b5563;font-size:14px}.rows{border-top:1px solid #f3f4f6;margin-bottom:18px}.row{display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:10px 0;border-bottom:1px solid #f3f4f6;font-size:14px}.lbl{color:#6b7280;flex-shrink:0}.val{text-align:right;word-break:break-all;color:#1f2937}code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px}.sel{border:1px solid #d1d5db;border-radius:8px;padding:4px 8px;background:#ffffff;color:#1f2937;font:inherit}.qr{display:flex;justify-content:center;padding:12px;margin:0 auto 16px;border:1px solid #e5e7eb;border-radius:12px;width:fit-content;background:#ffffff}.act{display:block;width:100%;padding:11px 16px;border:0;border-radius:10px;background:#0f766e;color:#ffffff;font:600 15px/1.4 inherit;text-align:center;text-decoration:none;cursor:pointer}.hint{margin:12px 0 0;text-align:center;font-size:13px;color:#6b7280}</style></head><body><main class="card"><h1>${escapeHtml(heading)}</h1><p class="lead">${escapeHtml(lead)}</p>${rows.length ? `<div class="rows">${rows.join("")}</div>` : ""}${extraHtml}</main>${scriptHtml}</body></html>`;

  const status = data.status ?? (validKind === "expired" ? 410 : 200);
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
