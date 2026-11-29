#!/usr/bin/env bash
# Copies the canonical API error, Canton id, agreement-signing, approval-rule, operation and push fixtures from daml-escrow-commons (the Go
# source of truth) into test/fixtures/api-error, and records the commit
# they came from in SOURCE -- CI checks the copies still match that commit.
#
#   scripts/sync-api-error-fixtures.sh [path-to-daml-escrow-commons]
set -euo pipefail
src="${1:-../daml-escrow-commons}"
dst="$(cd "$(dirname "$0")/.." && pwd)/test/fixtures/api-error"
rm -rf "$dst"
mkdir -p "$dst/canonical" "$dst/logfields" "$dst/classify"
cp "$src"/apierror/testdata/canonical/*.json "$dst/canonical/"
cp "$src"/apierror/testdata/logfields/*.json "$dst/logfields/"
cp "$src"/apierror/canton/testdata/classify/*.json "$dst/classify/"
cp "$src"/apierror/schema/error.schema.json "$dst/error.schema.json"
# The schema also ships in the package (exported as ./schema/api-error.json).
mkdir -p "$dst/../../../src/schema"
cp "$src"/apierror/schema/error.schema.json "$dst/../../../src/schema/api-error.schema.json"
# Typed id parsing (cantonid) -- same source commit.
ids="$dst/../canton-id"
rm -rf "$ids" && mkdir -p "$ids"
cp "$src"/cantonid/testdata/parse.json "$ids/parse.json"
# Agreement-version signing (agreementsig) -- same source commit.
sigs="$dst/../agreement-sig"
rm -rf "$sigs" && mkdir -p "$sigs"
cp "$src"/agreementsig/testdata/*.json "$sigs/"
# Who may decide a pending approval (approval) -- same source commit.
rule="$dst/../approval"
rm -rf "$rule" && mkdir -p "$rule"
cp "$src"/approval/testdata/decisions.json "$rule/decisions.json"
# Long-running writes (operation) and the push channel (push) -- same source commit.
ops="$dst/../operation"
rm -rf "$ops" && mkdir -p "$ops"
cp "$src"/operation/testdata/operation.json "$ops/operation.json"
pushd_="$dst/../push"
rm -rf "$pushd_" && mkdir -p "$pushd_"
cp "$src"/push/testdata/events.json "$pushd_/events.json"
git -C "$src" rev-parse HEAD > "$dst/SOURCE"
echo "synced api-error fixtures from $(cat "$dst/SOURCE")"
