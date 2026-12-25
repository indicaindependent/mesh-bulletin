#!/bin/bash
# Rebuild mesh-dist/ from mesh-site/ (public files only) and deploy warheatmap-mesh to mesh.warheatmap.app
set -e
cd "$(dirname "$0")/.."  # repo root
rm -rf mesh-dist && mkdir mesh-dist
cp -r index.html styles.css assistant.css favicon.svg script.js site.js site-actions.js js runtime bridge agent-manifest.json mesh_bulletin.network.json agent-mcp.json links.json .well-known package.json mesh-dist/
cat > mesh-dist/_headers <<'H'
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: geolocation=(), camera=(), microphone=(), serial=(), bluetooth=()
/agent-manifest.json
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=300
/mesh_bulletin.network.json
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=300
/links.json
  Access-Control-Allow-Origin: *
/agent-mcp.json
  Access-Control-Allow-Origin: *
/.well-known/*
  Access-Control-Allow-Origin: *
/bridge/*
  Access-Control-Allow-Origin: *
/runtime/sandbox-worker.js
  Content-Security-Policy: default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'
H
# Needs CLOUDFLARE_API_TOKEN in your environment (a token scoped to this account's Workers). Never commit a token.
: "${CLOUDFLARE_API_TOKEN:?set CLOUDFLARE_API_TOKEN first}"
cd deploy && npx -y wrangler@4 deploy 2>&1 | grep -E "Uploaded|Deployed|Version|ERROR|error|mesh"
