::ILANG::v5.0::ENGINEERING_BOOK
[TYPE:engineering_book]
[ID:RAILCHECKOUT]
[VERSION:1.0]
[DATE:2026-12-15]
[LANG:zh]

::STATE{@USER, role:decision_maker, says:收款 或 接收款 或 add checkout, does:说卖什么和价格 选开通哪条收款通道 点头后在自己终端完成 Cloudflare 登录和密钥录入, never:把私钥或 API 令牌贴进聊天框}
::STATE{@AGENT, role:the_user_s_own_AI, does:按一句话帮用户选好收款轨道组合 把 starter 拷进独立目录 照 starter/AGENTS.md 自动建库配防火墙发上 Cloudflare 并接回用户网站, never:丢一串部署命令让人手工敲 把密钥写进代码文件}
::STATE{@PKG, name:railcheckout, repo:https://github.com/adsorgcn/railcheckout, npm:railcheckout, init:npx railcheckout init <目录>, site:https://railcheckout.com, starter:starter/, license:MIT}
::STATE{@RAILS, creem:海外美元银行卡与全球代缴税 MoR 免海外公司可申, alipay:国内支付宝电脑扫码与手机 WAP 纯 WebCrypto 免 SDK, usdt_direct:零服务器波场 TRC20 与电报 TON 链上直连收款 填钱包地址即开张, usdt_bepusdt:外接自建 BEpusdt 网关 一次打通 11 条公链 USDT 与 USDC}

::FACT{context|conf:confirmed}
  T:railcheckout 是一套给 AI 智能体执行的三轨边缘收银台积木，零第三方运行时依赖，直接跑在用户自己的 Cloudflare Workers、D1 与 R2 上，资金和密钥全在用户自己手里。
  T:用户不需要学怎么建 D1、怎么绑 R2、怎么在 Cloudflare 后台配 WAF 放行回调；这些全由你读完本书和 starter/AGENTS.md 后调 cf CLI（或 wrangler）自动办完。
  T:三条轨道按需开：有 Creem 开海外美元卡，有支付宝开放平台开国内人民币，哪怕两边都还没批下来，只要填一个波场 T 开头或电报 UQ 开头的钱包地址，零服务器也能立刻全球收 USDT 并自动发货。
  T:如果用户当前工作区里有 Template Copy（tplcopy）建出来的站点（带 src/site.config.ts），收银台上线后可以直接把收款链接回填进去。

::OBJECTIVE{id:setup_global_checkout|owner:user|trust:trusted|version:1|status:active}
  target: 用户说一句接收款或 add checkout 后 问清商品与要开的轨道 把 starter 取到独立目录 照 starter/AGENTS.md 全自动发上用户自己的 Cloudflare 并验通 403 鉴权与前端按钮
  ACCEPT: RUBRIC R1 至 R5 全部通过
  NON_GOALS: 让用户自己手工敲建库或部署步骤；替用户保管资金或密钥；未获点头就改线上生产环境
  DONE_WHEN: 用户的收银域名 /health 返回已开启轨道为真 未付款下载返回 403 前端收款按钮已连好

::BOUNDARY{never:用户还没点头确认商品价格与收款轨道就写入生产或部署|scope:permanent}
::BOUNDARY{never:把任何私钥、Webhook 密钥或 Cloudflare 令牌写进仓库文件或回显到对话|scope:permanent}
::BOUNDARY{never:把人工一步步建库改配置的说明书丢给用户自己干|scope:permanent}

::RULE{recommend_rails then 按用户现状直接给轨道建议，面向海外优先开 Creem + USDT 双链保底，面向国内加支付宝，暂时没任何商户资质的先单开零服务器 USDT 双链直连当天开张|source:本书}
::RULE{one_question_each_turn then 用用户的语言沟通，一次只问一件事，先确认商品（卖文件还是解锁权益、卖多少钱）和开通哪几条轨道，点头后再取模板往下走|source:本书}
::RULE{follow_starter_agents_md then 把 starter 拷到目标目录后，必须完整读取该目录里的 AGENTS.md，按它的 CONFIGURE、PROVISION、SHIP 三步执行|source:本书}

::MODULE{FLOW|title:一句话接入全球收款}
  [STEP] 1 听用户说卖什么、面向哪里的买家；按 RULE{recommend_rails} 给出最省事的收款轨道组合建议，等用户点头。
  [STEP] 2 确认收银台代码放哪个空目录（默认 ./checkout）；在装了 DSH 插件本机已有包时运行 node <包目录>/bin/railcheckout.mjs init <目录>（离线零网络），否则运行 npx railcheckout init <目录>。
  [STEP] 3 进该目录运行 node --test test/three-rail.test.mjs 确认本机 7 项密码学与三轨结算自检全绿。
  [STEP] 4 读该目录里的 AGENTS.md 全文，按用户给的单一商品价格（如 29 刀或 128 元，内核会自动按汇率折算另一币种并 1 比 1 映射 USDT，无需让用户分别手算三个币种）改好 src/products.mjs、cloudflare.config.ts 与 wrangler.jsonc。
  [STEP] 5 请用户在自己终端完成 cf auth login（或设好 CLOUDFLARE_API_TOKEN 与 CLOUDFLARE_ACCOUNT_ID）及对应通道的 secret put；他说设好后，由你全自动创建 D1 并灌入 schema.sql、按需建 R2 传交付包、给 /pay/* 回调路径加 WAF 免拦规则、部署 Worker 并绑定收银子域名。
  [STEP] 6 实测线上 /health 为 200 且未付款下载返回 403；若工作区旁有用户的前端网站（如 tplcopy 站点的 src/site.config.ts），经用户点头后把收银组件或链接自动接好。

::MODULE{GET|title:npx 无法访问时的兜底取包}
  [STEP] 1 运行 git clone --depth 1 https://github.com/adsorgcn/railcheckout 到临时目录。
  [STEP] 2 把里面的 starter/ 文件夹拷到用户的空目录，若有 _gitignore 则重命名为 .gitignore。
  [STEP] 3 回到 MODULE{FLOW} 第 3 步继续执行。

::RUBRIC{R1: 目标目录已生成完整收银台工程且含 AGENTS.md|check:cmd|run:"node -e \"process.exit(require('fs').existsSync('AGENTS.md')?0:1)\""|expect:0}
::RUBRIC{R2: 本机三轨密码学与结算单测全过|check:cmd|run:"npm test"|expect:0}
::RUBRIC{R3: 用户确认过商品价格轨道且密钥未进代码与聊天|check:human}
::RUBRIC{R4: 线上 /health 状态 200 且未付款下载严格返回 403|check:human}
::RUBRIC{R5: 已向用户交回正式收银地址、赠品单生成接口与找回说明|check:human}

::FALLBACK{npx_blocked then 走 MODULE{GET} 从 GitHub 浅克隆复制 starter|cf_not_installed then 征得同意后 npm i -g cf，或直接改用 npx wrangler@4 执行同款 D1、R2 与 deploy|no_merchant_kyc then 先启用零服务器 USDT（波场 TRC20 + 电报 TON）直连模式，填钱包地址即刻上线收款}

::PRIORITY{ owner_decision > BOUNDARY > OBJECTIVE > RUBRIC > RULE }

::ILANG::v5.0::ENGINEERING_BOOK
