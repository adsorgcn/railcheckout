// Optional stateless Telegram payment & risk alert notifier (zero dependencies)
// Fires only if TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID secrets are configured.

export async function sendOwnerAlert(env, lines, fetcher = fetch) {
  if (!env?.TELEGRAM_BOT_TOKEN || !env?.TELEGRAM_CHAT_ID) return false;
  try {
    const res = await fetcher(
      `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: env.TELEGRAM_CHAT_ID,
          text: Array.isArray(lines) ? lines.join("\n") : String(lines),
          disable_web_page_preview: true,
        }),
      },
    );
    return res.ok;
  } catch {
    return false;
  }
}
