# shellcheck shell=bash
# Shared by scripts/dev.sh and scripts/demo.sh: sourced, not run. Plain bash, so they run in Git Bash on Windows and in
# a terminal on macOS and Linux alike.

repo=$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)

# Stop with a message that says what to do.
die() {
    echo "$(basename "$0"): $*" >&2
    exit 1
}

need() {
    command -v "$1" >/dev/null || die "$1 is not on PATH. $2"
}

need_tools() {
    need uv "Install it: https://docs.astral.sh/uv/getting-started/installation/ (then open a new terminal)."
    need npm "Install Node.js 24: https://nodejs.org/ (in Git Bash: export PATH=\"/c/Program Files/nodejs:\$PATH\")."
    need curl "Install curl."
}

# A path as the server's Python reads it: in Git Bash, /c/Users/... is C:/Users/... to a Windows program.
native() {
    if command -v cygpath >/dev/null; then cygpath -m "$1"; else printf '%s\n' "$1"; fi
}

# Exports the settings for data kept in one folder of its own: the database, and Vault's and Yorg's folders, in it.
use_data() {
    local folder
    folder=$(native "$1")
    export YJSP_DATABASE_URL="sqlite:///$folder/yjsp.db" YJSP_VAULT_DIR="$folder/vault" YJSP_YORG_DIR="$folder/yorg"
}

# Makes the demo's made-up team (`yjsp-demo seed`: Vault's files, Yorg's tests, Piper's P&IDs, Buildflow's programs,
# Yansys's analyses) in a folder of its own, replacing what a seed made there before. It runs from server/data, not
# server/, so a .env with keys of your own (which the demo refuses) isn't read.
seed() {
    echo "Making the made-up team's data in ${1#"$repo"/}..."
    mkdir -p "$repo/server/data"
    (
        use_data "$1"
        cd "$repo/server/data" || exit
        YJSP_DEMO=1 YJSP_DEV_AUTH=0 uv run --project "$repo/server" yjsp-demo seed
    )
}

# The server, run by its environment's own Python rather than through `uv run`, so stopping it stops the server itself
# (on Windows, stopping a program doesn't stop what it started). After `uv sync`.
server() {
    local py="$repo/server/.venv/bin/python"
    [ -x "$py" ] || py="$repo/server/.venv/Scripts/python.exe"
    PYTHONUNBUFFERED=1 exec "$py" -m yjsp_server
}

# Whether something answers on a port.
answers() {
    curl -fsS -o /dev/null --max-time 2 "http://127.0.0.1:$1/healthz" 2>/dev/null
}

port_free() {
    if curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$1/" 2>/dev/null; then
        die "something is already running on port $1. Stop it (or the other script) first."
    fi
}

# Waits for the server on a port to answer, as long as the process it's in is still running.
wait_for() {
    local port=$1 pid=$2
    for _ in $(seq 1 120); do
        answers "$port" && return 0
        kill -0 "$pid" 2>/dev/null || die "the server stopped before it answered: its output above says why."
        sleep 0.5
    done
    die "the server didn't answer on port $port within a minute."
}

# Runs a command in the background with each line of its output marked with a name, and sets `started` to its pid.
start() {
    local name=$1
    shift
    "$@" > >(while IFS= read -r line; do printf '[%s] %s\n' "$name" "$line"; done) 2>&1 &
    # shellcheck disable=SC2034 # read by the script that sources this
    started=$!
}

# Waits until any of what the script started stops (`wait -n` needs a newer bash than macOS has).
wait_any() {
    while :; do
        for pid in "${pids[@]}"; do
            kill -0 "$pid" 2>/dev/null || return 0
        done
        sleep 1
    done
}

# Stops everything the script started when it ends, however it ends (Ctrl+C included).
pids=()
stop_all() {
    trap - INT TERM EXIT
    if [ ${#pids[@]} -gt 0 ]; then
        kill "${pids[@]}" 2>/dev/null || true
        wait "${pids[@]}" 2>/dev/null || true
    fi
}
trap 'stop_all; exit 130' INT TERM
trap stop_all EXIT
