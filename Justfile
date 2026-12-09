set positional-arguments

# Obelisk with the session database, plus the local browser service.
serve:
  ./scripts/serve.sh

verify:
  #!/usr/bin/env bash
  set -euo pipefail
  # verify resolves env but opens no connection: any URL fits.
  export DATABASE_URL=${DATABASE_URL:-http://127.0.0.1:9198}
  obelisk server verify --dev --server-config server.toml --deployment deployment.toml --app-config app.toml

test: test-js test-e2e

test-js:
  node --test $(find test/unit -name '*.test.js' -o -name '*.test.mjs')

# Every suite runs concurrently, each on its own port range.
test-e2e:
  node --test test/e2e/*.test.mjs
