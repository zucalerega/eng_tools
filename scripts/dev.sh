#!/usr/bin/env bash
# Run the site on your laptop to work on it: the server at http://localhost:8000, with the development sign-in, and the
# web app at http://localhost:5173, which reloads as you edit. Both in this terminal; Ctrl+C stops both.
#
#   bash scripts/dev.sh             # your own local data, in server/data
#   bash scripts/dev.sh --seed      # the made-up team's data (the demo's), in server/data/seeded, made the first time
#   bash scripts/dev.sh --reseed    # the made-up team's data, made again from nothing
#
# Sign in at http://localhost:8000 first, as the admin it names, then work at http://localhost:5173. Python changes
# need a restart (Ctrl+C, and run it again). Your server/.env is read as usual (server/.env.example lists every
# setting); YJSP_BOOTSTRAP_ADMINS, if neither it nor the environment sets it, is you@example.com.
#
# Never put this server on Tailscale (serve or Funnel) or anywhere else: its sign-in lets anyone be anyone, an admin
# included. To show your work to others, use scripts/demo.sh.
set -euo pipefail
# shellcheck source=scripts/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

data=""
case "${1:-}" in
    "") ;;
    --seed) data=seeded ;;
    --reseed) data=seeded reseed=1 ;;
    -h | --help)
        sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'
        exit 0
        ;;
    *) die "unknown option $1 (try --help)" ;;
esac

need_tools
port_free 8000
port_free 5173

echo "Installing what the server and the web app need..."
(cd "$repo/server" && uv sync --quiet)
[ -d "$repo/web/node_modules" ] || (cd "$repo/web" && npm ci)

if [ -n "$data" ]; then
    folder="$repo/server/data/$data"
    if [ -n "${reseed:-}" ] || [ ! -f "$folder/yjsp.db" ]; then
        seed "$folder"
    fi
    use_data "$folder"
fi

export YJSP_DEV_AUTH=1
if [ -z "${YJSP_BOOTSTRAP_ADMINS:-}" ] && ! grep -qs '^YJSP_BOOTSTRAP_ADMINS=' "$repo/server/.env"; then
    export YJSP_BOOTSTRAP_ADMINS=you@example.com
fi
admin=${YJSP_BOOTSTRAP_ADMINS:-$(grep -s '^YJSP_BOOTSTRAP_ADMINS=' "$repo/server/.env" | tail -1 | cut -d= -f2-)}

cd "$repo/server"
start server server
pids+=("$started")
wait_for 8000 "$started"

cd "$repo/web"
# Vite itself, not through npm, for the same reason as the server.
start web node node_modules/vite/bin/vite.js --port 5173 --strictPort
pids+=("$started")

cat <<MSG

  Sign in at  http://localhost:8000  as ${admin%%,*} (an admin)
  Then work at http://localhost:5173  (it reloads as you edit)
  API docs    http://localhost:8000/docs
  Data        server/data${data:+/$data}

  Ctrl+C stops both.

MSG

# Ends when either stops, and then stops the other.
wait_any
