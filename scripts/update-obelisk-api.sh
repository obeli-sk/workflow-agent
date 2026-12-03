#!/usr/bin/env bash
# Vendors the Obelisk API client from the `obelisk` flake input, so one pin covers the runtime and the API.
set -euo pipefail
cd "$(dirname "$0")/.."
mode=update
if [[ "${1:-}" == --check ]]; then
    mode=check
    shift
fi
if [[ $# -gt 0 ]]; then
    echo "Usage: $0 [--check]" >&2
    exit 2
fi
kind=$(cat assets/schemas/obelisk-api.language)
# Only runtime files are vendored: src/ is exactly what gets deployed.
case "$kind" in
    rust) artifact=crates/api-types; files=(.) ;;
    javascript) artifact=clients/javascript; files=(index.js) ;;
    *) echo "Unknown API client language: $kind" >&2; exit 2 ;;
esac
dest=src/vendor/obelisk-api
source=$(nix eval --raw --impure --expr \
    '(builtins.fetchTree (builtins.fromJSON (builtins.readFile ./flake.lock)).nodes.obelisk.locked).outPath')
if [[ "$mode" == check ]]; then
    status=0
    for f in "${files[@]}"; do
        diff -ru "$source/$artifact/$f" "$dest/$f" || status=1
    done
    diff -u "$source/assets/openapi/lifecycle.json" assets/schemas/obelisk-openapi.json || status=1
    exit "$status"
else
    mkdir -p "$dest" assets/schemas
    rm -rf "$dest"
    mkdir "$dest"
    for f in "${files[@]}"; do
        cp -R "$source/$artifact/$f" "$dest/"
    done
    chmod -R u+w "$dest"
    cp "$source/assets/openapi/lifecycle.json" assets/schemas/obelisk-openapi.json
    chmod u+w assets/schemas/obelisk-openapi.json
fi
