#!/usr/bin/env bash
# Show the site as your branch has it to others on the tailnet, safely: the demo (docs/design.md, "The demo"), with the
# made-up team's data, made fresh each time, and no sign-in at all. Everyone is a guest who can look around and change
# nothing, so it's safe to share; it shows admin-only pages to no one. Ctrl+C stops it, and takes it off the tailnet.
#
#   bash scripts/demo.sh             # build, seed, serve at http://localhost:8200 and on the tailnet
#   bash scripts/demo.sh --local     # the same, at http://localhost:8200 only
#
# It builds the web app from your working copy (web/dist), and keeps its data in server/data/demo. Your server/.env
# isn't read. On the tailnet it's https://<this computer's name>.<the tailnet>.ts.net, which `tailscale serve` prints:
# only people on the tailnet reach it, never the internet (that would be Funnel, which this never uses). It shows only
# what the made-up team's data has, so a feature that needs data of its own needs it in the seed
# (server/src/yjsp_server/demo/seed.py). On Linux, `tailscale serve` needs `sudo tailscale set --operator=$USER` once.
set -euo pipefail
# shellcheck source=scripts/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

port=8200
tailnet=1
case "${1:-}" in
    "") ;;
    --local) tailnet="" ;;
    -h | --help)
        sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'
        exit 0
        ;;
    *) die "unknown option $1 (try --help)" ;;
esac

need_tools
if [ -n "$tailnet" ]; then
    # On a Mac, the app's command line isn't on PATH unless it was installed.
    mac_cli=/Applications/Tailscale.app/Contents/MacOS/Tailscale
    if command -v tailscale >/dev/null; then
        ts=tailscale
    elif [ -x "$mac_cli" ]; then
        ts=$mac_cli
    else
        die "tailscale is not on PATH. Install Tailscale (https://tailscale.com/download), or use --local."
    fi
    "$ts" status >/dev/null 2>&1 || die "Tailscale isn't connected on this computer. Connect it, or use --local."
fi
port_free "$port"

echo "Installing what the server and the web app need..."
(cd "$repo/server" && uv sync --quiet)
[ -d "$repo/web/node_modules" ] || (cd "$repo/web" && npm ci)

echo "Building the web app..."
(cd "$repo/web" && npm run build)

folder="$repo/server/data/demo"
seed "$folder"

# The demo's own settings, and nothing else: it refuses any way to sign in, and any key.
use_data "$folder"
export YJSP_DEMO=1 YJSP_DEV_AUTH=0 YJSP_PORT=$port
cd "$folder"
start demo server
pids+=("$started")
wait_for "$port" "$started"

echo
echo "  The demo answers at http://localhost:$port"
if [ -n "$tailnet" ]; then
    # In the foreground, so it's served only while this runs: Ctrl+C takes it off the tailnet.
    echo "  Putting it on the tailnet (only while this runs). Ctrl+C stops it."
    echo
    start tailscale "$ts" serve "$port"
    pids+=("$started")
else
    echo "  Ctrl+C stops it."
    echo
fi

wait_any
