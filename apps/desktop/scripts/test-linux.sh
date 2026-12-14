#!/usr/bin/env bash
# Install as /usr/local/bin/wengu-desktop-test on the test host. Only use a disposable clone.
set -euo pipefail
base=${1:-main}
if [[ $base != main && ! $base =~ ^[0-9a-f]{40}$ ]]; then
  echo "Expected main or a full Git commit ID" >&2
  exit 2
fi
if (( $# )); then shift; fi

exec 9>/run/wengu-desktop-test.lock
flock -n 9 || { echo "Another desktop suite is running" >&2; exit 75; }
home=/var/lib/wengu-test
job=(systemd-run --quiet --wait --collect --pipe --expand-environment=no --uid=wengu-test
  -p PrivateTmp=yes -p ProtectHome=yes -p NoNewPrivileges=yes -p MemoryMax=5G -p RuntimeMaxSec=30min
  -E "PATH=$home/node/bin:/usr/lib/go-1.25/bin:/usr/bin:/bin" -E LANG=C.UTF-8 -E CI=1
  --working-directory="$home/repo")

# Keep build tooling, downloaded dependencies and all repository code unprivileged.
run_suite() {
  "${job[@]}" /bin/bash -euc '
    base=$1
    [[ $(git rev-parse --show-toplevel) == "$HOME/repo" ]]
    git fetch --depth=1 https://github.com/wengu-app/wengu.git "$base" </dev/null
    git reset --hard FETCH_HEAD
    git clean -ffdx -e node_modules/
    if [[ $base != main ]]; then git apply --index --allow-empty --binary -; fi
    git diff --stat HEAD
    corepack pnpm install --frozen-lockfile --filter "@wengu/desktop..."
    corepack pnpm --filter @wengu/desktop run build
    cd apps/desktop
    node -p "require(\"electron\")"
    corepack pnpm exec playwright install chromium
    uptime
  ' bash "$base" || return $?

  # Test listeners and the virtual display are private to this job.
  "${job[@]}" -p PrivateNetwork=yes -E WENGU_TEST_NO_SANDBOX=1 \
    /usr/bin/xvfb-run -a -s "-screen 0 1440x900x24 -nolisten tcp" dbus-run-session -- \
    /bin/bash -ec 'cd apps/desktop; exec ./node_modules/.bin/playwright test "$@" --workers=1' bash "$@" </dev/null
}
run_suite "$@" 2>&1 | sudo -n -Hu wengu-test tee "$home/latest.log"
