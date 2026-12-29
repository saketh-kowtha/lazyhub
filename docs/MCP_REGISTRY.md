# MCP registry listings

Metadata for listing the lazyhub MCP server (`lazyhub --mcp`, stdio, read-only) in public registries.
Submitting a listing is a public action. The maintainer does it; nothing here publishes anything.

## Files

| File | Read by | Notes |
|---|---|---|
| `server.json` | Official MCP registry; PulseMCP and others ingest the official registry | Schema `2025-12-11`. npm package `lazyhub`, stdio, argument `--mcp`. |
| `package.json` `mcpName` | Official registry | Must equal `server.json` `name` (`io.github.saketh-kowtha/lazyhub`). It proves npm ownership, so it has to be in a published tarball before the registry accepts the listing. |
| `glama.json` | Glama | Claims the repo for the listed maintainers. |

## Versions

`server.json` carries the version twice (server and npm package). `npm version <bump>` runs the
`version` script in `package.json`, which calls `scripts/sync-server-json.mjs` and stages
`server.json`, so both files land in the same release commit. `src/cli/mcp-manifest.test.js` fails
if they ever differ.

## Validate

```
npx -y -p ajv-cli@5.0.0 -p ajv-formats@2.1.1 ajv validate --spec=draft7 -c ajv-formats --strict=false \
  -s <(curl -sL https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json) -d server.json
```

Or use `mcp-publisher validate` from the registry's release builds.

## Manual submission (maintainer)

1. Release a version whose npm tarball contains `mcpName` (see `docs/RELEASING.md`), and promote it.
2. Official registry: install `mcp-publisher`, run `mcp-publisher login github` (namespace
   `io.github.saketh-kowtha`), then `mcp-publisher publish` from the repo root.
3. PulseMCP: lists servers from the official registry; submit at pulsemcp.com/submit only if it does not appear.
4. Glama: add the repo at glama.ai/mcp/servers and claim it with `glama.json`.
5. Smithery: not listed from a repo file. Its stdio flow needs an account and its own build config;
   decide whether to publish there before adding `smithery.yaml`.

No telemetry, credentials or write tools are part of the listing. The server uses the user's own `gh` login.
