#!/bin/bash
# Pushes the theme, mk-core, the checkout plugin, mu-plugins, scripts and data
# from this repo to a site on the VPS. Run from the repo root on a machine that is on the tailnet.
#
#   bash scripts/deploy.sh staging           # staging.melindaskitchen.co.za
#   bash scripts/deploy.sh interim           # melindaskitchen.operandis.co.za
#   bash scripts/deploy.sh staging --dry-run # show what would change
#
# Code goes into wp-content. Scripts and data go to ~/melinda-ops in the site
# user's home, so import scripts can be run from the WordPress root with:
#   wp eval-file ~/melinda-ops/scripts/<name>.php
#
# Production is deliberately not a target until launch.

set -euo pipefail

HOST="root@100.66.152.34"
TARGET="${1:-}"
DRY=""
[ "${2:-}" = "--dry-run" ] && DRY="--dry-run"

case "$TARGET" in
	staging) USER_="melindaskitchen-staging";    DOMAIN="staging.melindaskitchen.co.za"; GUARD=1 ;;
	interim) USER_="operandis-melindaskitchen";  DOMAIN="melindaskitchen.operandis.co.za"; GUARD=0 ;;
	*) sed -n '2,13p' "$0"; exit 1 ;;
esac

[ -f HANDOVER.md ] || { echo "Run from the repo root."; exit 1; }

ROOT="/home/$USER_/htdocs/$DOMAIN"
OPS="/home/$USER_/melinda-ops"
EXCLUDES=(--exclude node_modules --exclude .DS_Store --exclude src)

# push <local dir> <remote dir>: make the remote dir an exact copy, owned by
# the site user. Uses rsync where installed (macOS, Linux, WSL). Git Bash on
# Windows has no rsync, so it falls back to tar over ssh, which swaps in the
# new copy in one move.
push() {
	local src="$1" dest="$2" excl=("${EXCLUDES[@]}")
	# Only the theme drops src/ (Vite sources). Plugins have no src/.
	[[ "$src" == *themes/* ]] || excl=(--exclude node_modules --exclude .DS_Store)
	if command -v rsync >/dev/null 2>&1; then
		rsync -az $DRY --delete --chown="$USER_:$USER_" "${excl[@]}" "$src/" "$HOST:$dest/"
	elif [ -n "$DRY" ]; then
		echo "[dry run] would replace $dest with $(tar -C "$src" "${excl[@]}" -cf - . | tar -tf - | grep -vc '/$') files from $src"
	else
		tar -C "$src" "${excl[@]}" -cf - . | ssh "$HOST" "set -e; rm -rf '$dest.new'; mkdir -p '$dest.new'; tar -C '$dest.new' -xf -; chown -R $USER_:$USER_ '$dest.new'; rm -rf '$dest.old'; if [ -d '$dest' ]; then mv '$dest' '$dest.old'; fi; mv '$dest.new' '$dest'; rm -rf '$dest.old'"
	fi
}

echo "Deploying to $DOMAIN ($TARGET)${DRY:+ [dry run]}"
ssh -o ConnectTimeout=10 "$HOST" "test -d $ROOT" || { echo "Cannot reach $ROOT on the server. Is Tailscale on, and has setup-staging.sh site been run?"; exit 1; }

# dist/ is gitignored, so always build from source before shipping the theme.
command -v npm >/dev/null 2>&1 || { echo "npm not found. Install Node.js 20 LTS or newer, then reopen the terminal."; exit 1; }
( cd wordpress/themes/melindas-kitchen && npm ci --silent && npm run build --silent )
[ -f wordpress/themes/melindas-kitchen/dist/.vite/manifest.json ] || { echo "Theme build produced no manifest."; exit 1; }

push wordpress/themes/melindas-kitchen "$ROOT/wp-content/themes/melindas-kitchen"
push wordpress/plugins/mk-core "$ROOT/wp-content/plugins/mk-core"
push wordpress/plugins/melindas-kitchen-checkout "$ROOT/wp-content/plugins/melindas-kitchen-checkout"

if [ "$GUARD" = 1 ] && [ -z "$DRY" ]; then
	ssh "$HOST" "install -d -o $USER_ -g $USER_ $ROOT/wp-content/mu-plugins && cat > $ROOT/wp-content/mu-plugins/mk-staging-guard.php && chown $USER_:$USER_ $ROOT/wp-content/mu-plugins/mk-staging-guard.php" < wordpress/mu-plugins/mk-staging-guard.php
fi

ssh "$HOST" "install -d -o $USER_ -g $USER_ $OPS"
push scripts "$OPS/scripts"
push data "$OPS/data"

if [ -z "$DRY" ]; then
	ssh "$HOST" "sudo -u $USER_ -H bash -c 'cd $ROOT && wp plugin activate mk-core melindas-kitchen-checkout --quiet; wp cache flush --quiet'"
fi
echo "Done."
