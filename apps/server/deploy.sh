#!/bin/sh
# One private instance. Keep the secret outside the source tree and reuse it on upgrades.
set -eu
cd "$(dirname "$0")/../.."
docker compose version >/dev/null
umask 077
config="${XDG_CONFIG_HOME:-$HOME/.config}/wengu"
mkdir -p "$config"
secret="$config/sync.key"
if [ ! -e "$secret" ]; then
  (set -C; openssl rand -hex 32 > "$secret")
fi
WENGU_TOKEN=$(cat "$secret")
if [ "${#WENGU_TOKEN}" -lt 24 ]; then
  echo "Check $secret before deploying." >&2
  exit 1
fi
export WENGU_TOKEN
docker compose -p wengu up -d --build
curl --fail --silent --show-error --retry 10 --retry-connrefused --retry-delay 1 http://127.0.0.1:8080/healthz
printf 'Wengu is ready at http://127.0.0.1:8080/\nAccess key file: %s\n' "$secret"
