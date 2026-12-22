#!/usr/bin/env bash
# Vercel build: push Convex functions to the production deployment, then build Next.js
# with NEXT_PUBLIC_CONVEX_URL pointing at it. Secrets come from Vercel project env vars.
set -euo pipefail

if [ -z "${CONVEX_DEPLOY_KEY:-}" ]; then
  echo "CONVEX_DEPLOY_KEY is not set in the Vercel project. Add it under Settings > Environment Variables." >&2
  exit 1
fi
# The Clerk issuer (Frontend API) is encoded in the publishable key: pk_<env>_<base64("domain$")>.
# Deriving it means the Clerk Vercel integration's two env vars are all that's needed.
if [ -z "${CLERK_JWT_ISSUER_DOMAIN:-}" ] && [ -n "${NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:-}" ]; then
  host=$(printf '%s' "${NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY#pk_*_}" | base64 -d 2>/dev/null | tr -d '$')
  [ -n "$host" ] && CLERK_JWT_ISSUER_DOMAIN="https://$host"
fi
if [ -z "${CLERK_JWT_ISSUER_DOMAIN:-}" ]; then
  echo "Clerk is not configured: set NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY (or CLERK_JWT_ISSUER_DOMAIN)." >&2
  exit 1
fi
echo "Using Clerk issuer $CLERK_JWT_ISSUER_DOMAIN"

# Convex reads these at runtime; keep them in sync from the single place they are configured.
npx convex env set CLERK_JWT_ISSUER_DOMAIN "$CLERK_JWT_ISSUER_DOMAIN"
if [ -n "${ADMIN_EMAILS:-}" ]; then npx convex env set ADMIN_EMAILS "$ADMIN_EMAILS"; fi

npx convex deploy --cmd 'npm run build'
