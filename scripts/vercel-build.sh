#!/usr/bin/env bash
# Vercel build: push Convex functions to the production deployment, then build Next.js
# with NEXT_PUBLIC_CONVEX_URL pointing at it. Secrets come from Vercel project env vars.
set -euo pipefail
echo "[lendloop] Vercel build starting"

if [ -z "${CONVEX_DEPLOY_KEY:-}" ]; then
  echo "CONVEX_DEPLOY_KEY is not set in the Vercel project. Add it under Settings > Environment Variables." >&2
  exit 1
fi
# The Convex Vercel integration provides both a deploy key and a short-lived-token config.
# Prefer the deploy key: it doesn't depend on minting a Vercel OIDC token during the build.
if [ -n "${CONVEX_DEPLOY_CONFIG:-}" ]; then
  echo "[lendloop] Using CONVEX_DEPLOY_KEY (ignoring CONVEX_DEPLOY_CONFIG)"
  unset CONVEX_DEPLOY_CONFIG
fi

# The Clerk issuer (Frontend API) is encoded in the publishable key: pk_<env>_<base64("domain$")>.
# Deriving it means the Clerk Vercel integration's two env vars are all that's needed.
if [ -z "${CLERK_JWT_ISSUER_DOMAIN:-}" ] && [ -n "${NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:-}" ]; then
  host=$(node -e 'const k=process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY.split("_").slice(2).join("_");process.stdout.write(Buffer.from(k,"base64").toString("utf8").replace(/\$$/,""))' || true)
  if [ -n "$host" ]; then CLERK_JWT_ISSUER_DOMAIN="https://$host"; fi
fi
if [ -z "${CLERK_JWT_ISSUER_DOMAIN:-}" ]; then
  echo "Clerk is not configured: set NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY (or CLERK_JWT_ISSUER_DOMAIN)." >&2
  exit 1
fi
echo "Using Clerk issuer $CLERK_JWT_ISSUER_DOMAIN"

# Convex reads these at runtime; keep them in sync from the single place they are configured.
npx convex env set CLERK_JWT_ISSUER_DOMAIN "$CLERK_JWT_ISSUER_DOMAIN"
if [ -n "${ADMIN_EMAILS:-}" ]; then npx convex env set ADMIN_EMAILS "$ADMIN_EMAILS"; fi
# Lets Convex read name/email from Clerk's Backend API (the default session token carries neither).
if [ -n "${CLERK_SECRET_KEY:-}" ]; then npx convex env set CLERK_SECRET_KEY "$CLERK_SECRET_KEY" >/dev/null && echo "Set CLERK_SECRET_KEY on Convex"; fi

npx convex deploy --cmd 'npm run build'
