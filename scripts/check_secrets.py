from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parent.parent
SKIP_DIRS = {"node_modules", ".git"}
PATTERNS = [
    re.compile(r"(?:sk_live|creem_live|whsec_)_?[A-Za-z0-9]{20,}"),
    re.compile(r"AKIA[A-Z0-9]{16}"),
    re.compile(r"PRIVATE KEY-----[\r\n\s]*[A-Za-z0-9+/=\r\n]{100,}"),
]

hits = 0
for path in sorted(ROOT.rglob("*")):
    if not path.is_file():
        continue
    rel = path.relative_to(ROOT)
    if any(part in SKIP_DIRS for part in rel.parts):
        continue
    try:
        text = path.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        continue
    for pat in PATTERNS:
        if pat.search(text):
            print(f"{rel.as_posix()}: secret pattern matched")
            hits += 1

sys.exit(1 if hits else 0)
