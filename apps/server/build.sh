#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
pnpm --filter @wengu/runtime build:frame
pnpm --filter @wengu/web build
cd apps/server
rm -rf web
mkdir web
touch web/.gitkeep
cp -R ../web/dist/. web/
CGO_ENABLED=0 go build -trimpath -o wengu-server .
