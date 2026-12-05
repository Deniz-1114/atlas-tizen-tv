#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ $# -gt 0 ]]; then
  OUTPUT="$1"
elif [[ -d "$PROJECT_DIR/../core" ]]; then
  # Inside the Atlas Android repository: place the WGT beside that repository.
  OUTPUT="$PROJECT_DIR/../../atlas-tizen-tv-unsigned.wgt"
else
  # Standalone GitHub project: place the WGT beside this project folder.
  OUTPUT="$PROJECT_DIR/../atlas-tizen-tv-unsigned.wgt"
fi

python3 - "$PROJECT_DIR" "$OUTPUT" <<'PY'
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile
import sys

project = Path(sys.argv[1]).resolve()
output = Path(sys.argv[2]).expanduser().resolve()
files = [
    "config.xml",
    "index.html",
    "icon.png",
    "css/app.css",
    "js/app.js",
]
missing = [name for name in files if not (project / name).is_file()]
if missing:
    raise SystemExit("Missing Tizen app files: " + ", ".join(missing))
output.parent.mkdir(parents=True, exist_ok=True)
with ZipFile(output, "w", compression=ZIP_DEFLATED, compresslevel=9) as package:
    for name in files:
        package.write(project / name, arcname=name)

with ZipFile(output, "r") as package:
    names = package.namelist()
    if "config.xml" not in names:
        raise SystemExit("WGT is missing config.xml at its root")
    signatures = [name for name in names if "signature" in name.lower() or name.lower().startswith("meta-inf/")]
    if signatures:
        raise SystemExit("Unexpected signature metadata in unsigned WGT: " + ", ".join(signatures))
    bad_member = package.testzip()
    if bad_member:
        raise SystemExit("Corrupt WGT member: " + bad_member)

print(f"Created unsigned WGT: {output}")
print(f"Included {len(files)} runtime files; no signing metadata was added.")
PY
