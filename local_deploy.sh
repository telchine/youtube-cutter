#!/bin/bash
# Runs the whole app locally on macOS. No AWS or Docker needed.
set -euo pipefail
cd "$(dirname "$0")"

for tool in ffmpeg deno npm; do
    if ! command -v "$tool" >/dev/null; then
        echo "Missing $tool. Install everything with: brew install ffmpeg deno node python"
        exit 1
    fi
done

if [[ ! -x venv/bin/python ]]; then
    # yt-dlp needs a newer Python than the one Apple ships
    for py in python3.14 python3.13 python3.12 python3.11 python3; do
        if command -v "$py" >/dev/null && "$py" -c 'import sys; sys.exit(sys.version_info < (3, 11))'; then
            "$py" -m venv venv
            break
        fi
    done
    [[ -x venv/bin/python ]] || { echo "Python 3.11+ is needed: brew install python"; exit 1; }
fi

# YouTube changes often, so keep yt-dlp current. Offline is fine if already installed.
venv/bin/python -m pip install -q --disable-pip-version-check --upgrade -r requirements-local.txt \
    || echo "Could not update Python packages, trying the installed ones"

(
    cd frontend
    if [[ ! -d node_modules || package-lock.json -nt node_modules ]]; then
        npm ci --no-audit --no-fund
    fi
    npm run build
)

exec venv/bin/python local_app.py
