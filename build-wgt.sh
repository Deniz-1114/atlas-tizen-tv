#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TIZEN_CLI="${TIZEN_CLI:-tizen}"
PROFILE="${1:-${TIZEN_PROFILE:-}}"

if ! command -v "$TIZEN_CLI" >/dev/null 2>&1; then
  echo "Tizen CLI not found. Install Tizen Studio with the TV extension and add its tools to PATH." >&2
  exit 1
fi

if [[ -z "$PROFILE" ]]; then
  echo "Usage: $0 <tizen-security-profile>" >&2
  echo "Or set TIZEN_PROFILE to the name of your Tizen Studio security profile." >&2
  exit 2
fi

"$TIZEN_CLI" build-web -- "$PROJECT_DIR"
"$TIZEN_CLI" package -t wgt -s "$PROFILE" -- "$PROJECT_DIR"

echo "Signed WGT packaging complete. Check the Tizen CLI output above for the package path."
