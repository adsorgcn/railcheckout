::ILANG::v5.0
[TYPE:agents_entry]
[ID:RAILCHECKOUT-REPO]
[VERSION:1.0]
[DATE:2026-12-15]
[LANG:zh]

::STATE{@REPO, name:railcheckout, what:零依赖 Cloudflare Workers 三轨边缘收银台与 AI 智能体插件, npm:railcheckout, book:books/BOOK.md, starter:starter/, cli:bin/railcheckout.mjs, skill:skills/railcheckout/SKILL.md, dsh_plugin:lib/index.js 与 cordis.patch.yml, companion:site/ 对应 https://adsorgcn.github.io/railcheckout/, homepage:https://railcheckout.com, license:MIT Eastsoft Inc.}

::FACT{context|conf:confirmed}
  T:这是一个收银台脚手架与智能体插件仓库，不是单个商户的线上实例。给用户接支付时，必须用 npx railcheckout init <目录>（或 node bin/railcheckout.mjs init <目录>）把 starter/ 复制到用户自己的目录再改，保持本仓库 starter/ 原样干净。
  T:怎么替用户全自动建库、配 WAF、部署上线全写在 books/BOOK.md 与 starter/AGENTS.md 里。

::RULE{setup_checkout then 用户说“收款”“接收款”“加收银台”或“add checkout”时，读 books/BOOK.md 全文照做|source:本仓库}
::RULE{keep_starter_clean then 严禁直接在 starter/ 里写某个具体商户的域名、钱包或商品；一律复制出去再改|source:本仓库}
::RULE{repin_book_hash then 修改 books/BOOK.md 后必须更新 test/run.mjs 里的 BOOK_SHA256_LF 并运行 npm test 全绿|source:本仓库}

::BOUNDARY{never:把任何密钥、令牌、私钥或私人邮箱提交进仓库|scope:permanent}
::BOUNDARY{never:在 starter 运行时引入第三方 npm 依赖或加载外部 CDN 脚本字体|scope:permanent}
