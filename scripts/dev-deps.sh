#!/usr/bin/env bash

# Collect versions of binaries installed by `nix develop` producing file `dev-deps.txt`.
# This script should be executed after every `nix flake update`.

set -exuo pipefail
cd "$(dirname "$0")/.."

rm -f dev-deps.txt
obelisk --version >> dev-deps.txt
if command -v obelisknet-local >/dev/null; then
    obelisknet-local --version >> dev-deps.txt
fi
