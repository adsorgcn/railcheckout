---
name: railcheckout
description: "收款：用户说“收款”“接收款”“加收银台”“收美元”“收支付宝”“收 USDT”，或说 add checkout、accept payments 时加载。按一句话帮用户选好收款轨道组合（海外美元卡 Creem + 国内支付宝直连 + 零服务器波场 TRC-20 与电报 TON 自托管 USDT / 11 链 BEpusdt），用户点头后把零依赖 Worker 拷进工作区，照 starter/AGENTS.md 自动建库、配 WAF 放行回调、发上用户自己的 Cloudflare 并接回网站。Deploy a zero-dependency three-rail Cloudflare Workers checkout (Creem USD, Alipay CNY, and self-custody USDT) from one user sentence."
whenToUse: "用户说收款、接收款、收银台、接支付、收美元、收人民币、收支付宝、收加密货币、收 USDT，或说 add checkout、accept payments、set up payment gateway 时。"
license: MIT
metadata:
  author: Eastsoft Inc.
  version: "1.1.0"
  homepage: https://railcheckout.com
  repository: https://github.com/adsorgcn/railcheckout
---

# railcheckout · 一句话接入全球收款

用户说“收款”“接收款”或 add checkout 时，照工程书 RAILCHECKOUT 执行：按用户卖什么和面向哪里的买家选好收款轨道组合，经用户点头后把三轨收银台 starter 拷进空目录，再照 `starter/AGENTS.md` 用 Cloudflare `cf` CLI（或 `wrangler`）全自动建 D1、建 R2、加 `/hooks/*` 回调 WAF 免拦规则、部署上线并接回前端网站（支持自动回填 `tplcopy` 站点的 `src/site.config.ts`）。不要丢一串部署命令让人手工敲。

## 工程书在哪

按顺序找，找到第一处即读取：

1. 在 DeepSeek Harness 里（已装插件 `railcheckout`）：调用工具 `railcheckout_book`，先传 `part=toc` 看目录，再按 `head` -> 各模块（`FLOW`、`GET`）-> `tail` 分段读取。目录末尾附有随包携带的本机离线复制命令 `node "<包目录>/bin/railcheckout.mjs" init <目录>`，直接用它，零联网。
2. 本文件往上两级目录的 `books/BOOK.md`，读全文。
3. 运行 `npx railcheckout book`，直接把整本书打印到标准输出。
4. 读取 `https://github.com/adsorgcn/railcheckout/blob/main/books/BOOK.md`。

四处都取不到时，把原始报错如实告诉用户，绝不自己编造部署步骤。

## 怎么走

1. 听用户一句话说清卖什么、收多少钱；直接给出轨道建议（海外用 Creem + USDT 保底，国内加支付宝，暂时没任何商户号的直接单开零服务器波场/TON 双链 USDT 当天收款），一次只问一件事，等用户点头。
2. 点头后运行 `npx railcheckout init <目录>`（在 DSH 内用工具目录给的离线 `node` 命令）把 starter 拷进空目录。
3. 进目录跑 `npm test` 确认 9 项密码学与三轨结算自检全过，随后完整阅读该目录里的 `AGENTS.md`，改好 `src/goods.mjs` 与双配置文件（`SITE_BASE`、`ORIGIN_ALLOWLIST`、`CARD_SKU_MAP`、`ALIPAY_CALLBACK_URL` 等）。
4. 请用户在自己终端完成 Cloudflare 登录授权和对应通道密钥录入（密钥绝不贴进聊天框）；他说好后，你全自动完成建库、灌表、R2 上传、WAF 回调白名单、部署、绑域名、线上 `/health` 与未付款 `403` 验权，并把收银入口接回他的网站。

## 技能基因

```ilang
::ILANG::v5.0
::GENE{railcheckout|v:1.0|spec:ilang-v5.0}
  T:read_RAILCHECKOUT_book_first_in_dsh_call_railcheckout_book_part_toc_then_sections
  T:recommend_rails_from_one_sentence_with_zero_vps_usdt_as_unstoppable_fallback
  T:ask_one_question_at_a_time_and_wait_for_user_approval_before_copying_or_deploying
  T:copy_starter_into_empty_folder_and_follow_starter_AGENTS_md_end_to_end
  T:provision_d1_r2_waf_skip_and_deploy_automatically_via_cf_cli_or_wrangler
  T:wire_live_checkout_into_sibling_frontend_including_tplcopy_site_config_ts
  A:dump_manual_deployment_steps_onto_the_human=>agent_must_execute_for_them
  A:write_private_keys_or_tokens_into_files_or_chat=>credential_leak
  A:unlock_downloads_from_return_url_params_without_signed_webhook_or_chain_tx=>free_theft
```
