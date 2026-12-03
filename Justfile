set positional-arguments

# Obelisk, plus the local browser service when obelisknet-local is available.
serve:
  ./scripts/serve.sh

verify:
  obelisk server verify --dev --server-config server.toml --deployment deployment.toml --app-config app.toml

test: test-js test-e2e

test-js:
  node --test $(find test/unit -name '*.test.js' -o -name '*.test.mjs')

# Every suite runs concurrently, each on its own port range.
test-e2e:
  node --test test/e2e/*.test.mjs
