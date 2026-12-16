#!/usr/bin/env bash
# The development hostname in one command (ORACLE_CLOUD_DEPLOYMENT.md, section
# 15; decision 0038): the local-dev bot, the built site through `vite preview`,
# then the tunnel once both answer, so the hostname never shows a 502. Ctrl-C
# stops the tunnel first, so nothing answers for the name while the rest stops.
# Run it from the checkout or worktree whose branch you're trying.
set -euo pipefail

cd "$(dirname "$0")/.."

readonly URL='https://shrimp-dev.alexle.dev'
readonly TUNNEL='shrimp-dev'
readonly PREVIEW_PORT=4173

fail() {
	echo "dev-hostname: $*" >&2
	exit 1
}

# A value as the bot sees it: dotenv leaves a variable already in the
# environment alone, and the last line of .env wins. Like dotenv, it allows
# `export `, spaces around =, quotes, and a # comment after an unquoted value.
setting() {
	local name=$1 value
	if [ -n "${!name:-}" ]; then
		printf '%s' "${!name}"
		return
	fi
	value=$(sed -n -E "s/^[[:space:]]*(export[[:space:]]+)?$name[[:space:]]*=[[:space:]]*//p" .env | tail -n 1 | tr -d '\r')
	case $value in
	\"*) value=${value#\"} && value=${value%%\"*} ;;
	\'*) value=${value#\'} && value=${value%%\'*} ;;
	*) value=${value%%#*} && value=${value%"${value##*[![:space:]]}"} ;;
	esac
	printf '%s' "$value"
}

listening() { lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }

[ -f .env ] || fail "no .env here: copy the main checkout's"
[ -n "$(setting DISCORD_CLIENT_SECRET)" ] || fail "DISCORD_CLIENT_SECRET isn't set in .env, so sign-in is off"
port=$(setting DASHBOARD_PORT)
[ -n "$port" ] || fail "DASHBOARD_PORT isn't set in .env, so the bot has no dashboard"
[ -d node_modules ] && [ -d web/node_modules ] || fail "packages missing: run npm ci && npm --prefix web ci"
command -v cloudflared >/dev/null || fail "cloudflared not found: run mise install"

# Two processes on one token double every reminder (README's warning).
if pgrep -f 'node .*src/index\.ts' >/dev/null; then
	fail "a bot is already running on this machine: $(pgrep -fl 'node .*src/index\.ts' | head -n 1)"
fi
listening "$port" && fail "something already listens on $port (DASHBOARD_PORT)"
listening "$PREVIEW_PORT" && fail "something already listens on $PREVIEW_PORT, the preview's port"
pgrep -f "tunnel run $TUNNEL" >/dev/null && fail "the $TUNNEL tunnel is already running"

# Each process in its own group, so stopping one stops its children (npm's
# node, node --watch's child) and Ctrl-C reaches only this script, which stops
# them in order. The prefixers ignore Ctrl-C, or the bot's shutdown lines
# would go to a closed pipe.
set -m
prefix() {
	trap '' INT
	awk -v p="[$1] " '{ print p $0; fflush() }'
}
bot= site= tunnel=
# Once stopping, further signals are ignored: a second Ctrl-C would otherwise
# end this script alone, leaving the bot logged in where Ctrl-C can't reach.
stop() {
	trap - EXIT
	trap '' INT TERM HUP
	echo 'dev-hostname: stopping (the tunnel, the preview, then the bot)…' >&2
	local pid
	for pid in "$tunnel" "$site" "$bot"; do
		[ -n "$pid" ] || continue
		kill -TERM -- "-$pid" 2>/dev/null || true
		wait "$pid" 2>/dev/null || true
	done
}
trap stop EXIT
trap 'exit 130' INT TERM
trap 'exit 129' HUP

waitFor() {
	local name=$1 url=$2 pid=$3 seconds=$4
	for _ in $(seq "$seconds"); do
		curl -fsS -o /dev/null "$url" 2>/dev/null && return 0
		kill -0 "$pid" 2>/dev/null || fail "the $name stopped before answering $url"
		sleep 1
	done
	fail "the $name didn't answer $url within $seconds s"
}

# The bot's DASHBOARD_URL is the hostname here alone (dotenv leaves a variable
# already set alone), so .env keeps http://127.0.0.1:8787 for local work.
DASHBOARD_URL=$URL npm run dev </dev/null > >(prefix bot) 2>&1 &
bot=$!
DASHBOARD_PORT=$port npm --prefix web run preview </dev/null > >(prefix site) 2>&1 &
site=$!
waitFor bot "http://127.0.0.1:$port/health" "$bot" 90
waitFor site "http://127.0.0.1:$PREVIEW_PORT/app/" "$site" 90

cloudflared tunnel run "$TUNNEL" </dev/null > >(prefix tunnel) 2>&1 &
tunnel=$!
waitFor tunnel "$URL/health" "$tunnel" 60
echo "dev-hostname: ready at $URL/app/ (Ctrl-C stops it, the tunnel first)"

# bash 3.2 (macOS's) has no `wait -n`: stop everything once any one exits.
while kill -0 "$bot" 2>/dev/null && kill -0 "$site" 2>/dev/null && kill -0 "$tunnel" 2>/dev/null; do
	sleep 1
done
fail "one of the three stopped, so the others are stopping too"
