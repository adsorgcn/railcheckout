from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parent.parent
SKIP_DIRS = {"node_modules", ".git", "site"}
EXTS = {".mjs", ".js", ".ts", ".sql", ".jsonc", ".json", ".md"}
OLD_NAMES = [
    "/pay/creem", "/pay/alipay", "/pay/usdt", "/v1/checkout", "/v1/download",
    "/v1/recover", "/v1/entitlement", "/v1/catalog", "/admin/summary",
    "rail_orders", "rail_events", "rail_refunds", "rail_recovery_limiter",
    "download_token", "external_tx_id", "CREEM_API_KEY", "CREEM_WEBHOOK_SECRET",
    "CREEM_PRODUCTS", "CREEM_MODE", "CREEM_API_BASE", "PUBLIC_BASE",
    "ALLOWED_ORIGINS", "ALIPAY_PRIVATE_KEY", "ALIPAY_PUBLIC_KEY",
    "ALIPAY_NOTIFY_URL", "TICKET_SECRET", "ADMIN_TOKEN", "payment_required",
    "not_downloadable", "settlement_conflict", "product_mismatch",
    "unknown_order", "mountRailCheckout", "three-rail.test",
]
PATTERN = re.compile("|".join([*(re.escape(s) for s in OLD_NAMES), r"rc_[0-9a-fA-F]{48}"]))

hits = 0
for path in sorted(ROOT.rglob("*")):
    if not path.is_file() or path.suffix not in EXTS:
        continue
    rel = path.relative_to(ROOT)
    if any(part in SKIP_DIRS for part in rel.parts):
        continue
    text = path.read_text(encoding="utf-8", errors="replace")
    for match in PATTERN.finditer(text):
        print(f"{rel.as_posix()}: {match.group(0)}")
        hits += 1

sys.exit(1 if hits else 0)
