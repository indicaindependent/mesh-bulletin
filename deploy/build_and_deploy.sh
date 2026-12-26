#!/bin/bash
# Rebuild mesh-dist/ from mesh-site/ (public files only) and deploy warheatmap-mesh to mesh.warheatmap.com
set -e
cd "$(dirname "$0")/.."  # repo root
rm -rf mesh-dist && mkdir mesh-dist
cp -r index.html styles.css assistant.css favicon.svg script.js site.js site-actions.js js runtime bridge agent-manifest.json mesh_bulletin.network.json agent-mcp.json links.json .well-known package.json mesh-dist/
cp _headers mesh-dist/_headers
# Needs CLOUDFLARE_API_TOKEN in your environment (a token scoped to this account's Workers). Never commit a token.
: "${CLOUDFLARE_API_TOKEN:?set CLOUDFLARE_API_TOKEN first}"
cd deploy && npx -y wrangler@4 deploy 2>&1 | grep -E "Uploaded|Deployed|Version|ERROR|error|mesh"
