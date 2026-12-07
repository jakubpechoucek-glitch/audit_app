#!/usr/bin/env bash
# Produces a CycloneDX SBOM (JSON) of production dependencies into ./sbom. Requires network for npx on first run.
set -euo pipefail
mkdir -p sbom
pnpm dlx @cyclonedx/cdxgen -r -t js --no-install-deps -o sbom/sbom.cdx.json . >/dev/null 2>&1 || {
  echo "cdxgen unavailable; falling back to 'pnpm list' inventory" >&2
  pnpm -r list --prod --depth Infinity --json > sbom/dependencies.json
}
ls -l sbom
