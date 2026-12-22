#!/usr/bin/env bash
# Vercel build: push Convex functions to the production deployment, then build Next.js
# with NEXT_PUBLIC_CONVEX_URL pointing at it. Secrets come from Vercel project env vars.
set -euo pipefail

if [ -z "${CONVEX_DEPLOY_KEY:-}" ]; then
  echo "CONVEX_DEPLOY_KEY is not set in the Vercel project. Add it under Settings > Environment Variables." >&2
  exit 1
fi
if [ -z "${CLERK_JWT_ISSUER_DOMAIN:-}" ]; then
  echo "CLERK_JWT_ISSUER_DOMAIN is not set in the Vercel project." >&2
  exit 1
fi

# Convex reads these at runtime; keep them in sync from the single place they are configured.
npx convex env set CLERK_JWT_ISSUER_DOMAIN "$CLERK_JWT_ISSUER_DOMAIN"
if [ -n "${ADMIN_EMAILS:-}" ]; then npx convex env set ADMIN_EMAILS "$ADMIN_EMAILS"; fi

npx convex deploy --cmd 'npm run build'
