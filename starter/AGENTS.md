::ILANG::v5.0::ENGINEERING_BOOK
[TYPE:engineering_book]
[ID:RAILCHECKOUT-WORKER]
[VERSION:1.0]
[DATE:2026-12-15]
[LANG:en]

::STATE{@USER, role:merchant_and_owner, decides:what_to_sell prices which_payment_rails checkout_domain when_to_deploy, provides_locally:cloudflare_login_or_token payment_secrets_or_wallet_addresses, never:paste_private_keys_or_tokens_into_chat}
::STATE{@AGENT, role:the_user_s_own_coding_agent, does:edit_catalog configure_cloudflare_via_cf_cli create_d1_and_r2 add_waf_webhook_skip_rule deploy_worker wire_frontend_buttons verify_403_gate, never:write_secrets_into_tracked_files_or_echo_tokens}
::STATE{@STARTER, runtime:cloudflare_workers_and_d1_and_r2, configs:cloudflare.config.ts_and_wrangler.jsonc, catalog:src/products.mjs, schema:schema.sql, tests:test/three-rail.test.mjs}
::STATE{@RAILS, creem:global_usd_card_merchant_of_record, alipay:china_cny_webcrypto_rsa2_pcweb_and_wap, usdt_direct:zero_vps_tron_trc20_and_ton_onchain, usdt_bepusdt:self_hosted_11_chain_bepusdt_gateway}

::FACT{architecture|conf:confirmed}
  T:This directory is a zero-dependency Cloudflare Worker handling up to three payment rails simultaneously: Creem (USD card), Alipay (CNY RSA2), and self-custody USDT (zero-VPS Tron TRC-20 and TON direct verification, or an external 11-chain BEpusdt gateway).
  T:Every rail is optional; activating even one rail (such as a single Tron or TON USDT wallet address with zero platform approval) produces a working live checkout.
  T:Both cloudflare.config.ts (for the Cloudflare cf CLI) and wrangler.jsonc (for Wrangler) ship together so either tool deploys cleanly.
  T:Cloudflare Bot Fight Mode can challenge external webhooks unless /pay/creem/webhook, /pay/alipay/notify, and /pay/usdt/notify are exempted via a WAF custom skip rule.

::OBJECTIVE{id:deploy_merchant_checkout|owner:user|trust:trusted|version:1|status:active}
  target: Configure src/products.mjs and the chosen payment rails, provision D1 and R2 and WAF callback protection on the user's Cloudflare account, deploy the Worker, wire any sibling frontend site, and verify /health and 403 download protection
  ACCEPT: RUBRIC W1 through W5 all pass
  NON_GOALS: Asking the user to run multi-step database or WAF commands by hand; storing secrets in Git; unlocking downloads from unverified return URL parameters
  DONE_WHEN: Live /health reports the chosen rails active, unpaid download returns HTTP 403, and any local frontend checkout button points to the live Worker

::BOUNDARY{never:write_API_keys_private_keys_webhook_secrets_or_tokens_into_cloudflare.config.ts_wrangler.jsonc_or_chat|scope:permanent}
::BOUNDARY{never:deploy_to_Cloudflare_before_the_user_confirms_products_prices_rails_and_domain|scope:permanent}
::BOUNDARY{never:switch_CREEM_MODE_to_live_until_CREEM_PRODUCTS_contains_real_prod_identifiers|scope:permanent}

::RULE{one_question_at_a_time then Ask the user one concise question at a time in the user's own language: (1) product name, delivery kind (downloadable file vs web/app entitlement), and price; (2) which payment rails to enable (Creem USD, Alipay CNY, or self-custody USDT wallet / BEpusdt); (3) checkout domain such as pay.yourdomain.com and main site origin|source:book}
::RULE{prefer_cf_cli then Prefer the Cloudflare cf CLI (cf cli search, cf d1, cf r2, cf deploy) when available; fall back to npx wrangler@4 directly if cf is not installed and the user prefers not to install it globally|source:book}
::RULE{auto_wire_tplcopy then If a sibling or parent project contains src/site.config.ts (such as a Template Copy Astro site), offer to fill its payment / checkout URL automatically once the Worker is live|source:book}

::MODULE{CONFIGURE|title:Edit Catalog and Config}
  [STEP] 1 Replace the sample items in src/products.mjs with the user's real products, a single base price (usd or cny; src/products.mjs derives 1:1 usdt and exchange-rate cny automatically unless the user requests a custom override), and R2 assetKey or entitlement returnUrl.
  [STEP] 2 Update PUBLIC_BASE, ALLOWED_ORIGINS, CREEM_PRODUCTS, ALIPAY_APP_ID, ALIPAY_NOTIFY_URL, USDT_TRON_ADDRESS, USDT_TON_ADDRESS, or BEPUSDT_URL in both cloudflare.config.ts and wrangler.jsonc so both files stay synchronized.
  [STEP] 3 Run npm test locally and confirm all 7 cryptographic and settlement checks pass before touching Cloudflare.

::MODULE{PROVISION|title:Provision Cloudflare D1, R2, Secrets, and WAF via CLI}
  [STEP] 1 Check authentication: ask the user to complete cf auth login (or set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in their own shell environment).
  [STEP] 2 Create the D1 database railcheckout-db (via cf d1 create or npx wrangler@4 d1 create railcheckout-db), record the returned database UUID in wrangler.jsonc database_id, and execute schema.sql against the remote database.
  [STEP] 3 If any product uses kind "download", create the R2 bucket railcheckout-files and upload the user's deliverable archive to the configured assetKey.
  [STEP] 4 Generate random 32-byte hex values locally for TICKET_SECRET and ADMIN_TOKEN without printing them to chat, or guide the user to set their chosen rail secrets (CREEM_API_KEY, CREEM_WEBHOOK_SECRET, ALIPAY_PRIVATE_KEY, ALIPAY_PUBLIC_KEY, TRONGRID_API_KEY, BEPUSDT_TOKEN) via secret put in their terminal.
  [STEP] 5 If the checkout domain zone is on the same Cloudflare account, use cf cli search "create zone ruleset rule" (or WAF custom rules API) to add a Skip Bot Fight Mode rule when http.request.uri.path is in {"/pay/creem/webhook" "/pay/alipay/notify" "/pay/usdt/notify"}.

::MODULE{SHIP|title:Deploy, Bind Domain, Wire Frontend, and Verify}
  [STEP] 1 Deploy the Worker with cf deploy --mode production (or npx wrangler@4 deploy) and bind the user's custom checkout domain.
  [STEP] 2 Verify GET <PUBLIC_BASE>/health returns HTTP 200 with ok true and each enabled rail true (or "direct" / "bepusdt").
  [STEP] 3 Verify GET <PUBLIC_BASE>/v1/download/nonexistent?token=test returns HTTP 403 payment_required.
  [STEP] 4 If the workspace has a frontend site (including Template Copy src/site.config.ts or any HTML/Astro/Next page), wire src/widget.js or the checkout endpoint after user confirmation.

::RUBRIC{W1: Local cryptographic and three-rail unit tests pass|check:cmd|run:"npm test"|expect:0}
::RUBRIC{W2: Sample example.com and prod_REPLACE_ME placeholders replaced for enabled rails|check:human}
::RUBRIC{W3: Live /health endpoint returns HTTP 200 with enabled rails active|check:human}
::RUBRIC{W4: Unpaid download probe returns HTTP 403|check:human}
::RUBRIC{W5: No secret key or token written to tracked files|check:human}

::FALLBACK{cf_cli_missing then Install globally with npm install -g cf after user approval, or run the equivalent npx wrangler@4 d1, r2, secret, and deploy commands|no_fiat_merchant_account then Enable Rail 3A (Zero-VPS Direct USDT) with just a Tron TRC-20 or Telegram TON wallet address so the user can accept global payments immediately|creem_under_two_dollars then Remind the user Creem charges a fixed per-transaction fee so items under 2 USD should be bundled or routed to Alipay / USDT}

::PRIORITY{ owner_decision > BOUNDARY > OBJECTIVE > RUBRIC > RULE }

::ILANG::v5.0::ENGINEERING_BOOK
