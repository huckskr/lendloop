# LendLoop

**Borrow what you need. Lend what you don't.** A small neighbourhood tool-lending app built for the Fluence International full-stack take-home.

Stack: **Next.js 16 (App Router) · TypeScript · Clerk · Convex · n8n (self-hosted, Docker)**

**Live demo:** https://lendloop-blush-gamma.vercel.app (Vercel + Convex + Clerk development instance; sign up with any email). The hosted demo has no public n8n instance attached, so loans there show "Notification skipped (automation off)". The workflows are exercised locally with Docker as described below.

- Public landing page with a read-only list of available tools (name + category only, no owner data).
- Signed-in users list tools, request them for a date range, approve/decline requests on their own tools, and mark loans returned.
- Admins remove any listing, see all loans, and mark lenders as **Trusted Lender**.
- Authorization lives in Convex functions, not in the UI.
- Two signed n8n workflows (loan notifications and daily overdue reminders) plus an error workflow. Write-backs are idempotent and every loan shows its recent automation activity ("Reminder sent 2 h ago").

---

## Architecture

```mermaid
flowchart LR
  B["Browser<br/>Next.js App Router"] -- "Clerk JWT (template: convex)" --> C["Convex<br/>queries & mutations<br/>RBAC in every function"]
  C -- "scheduler → notify.sendLoanEvent<br/>HMAC-signed POST, retries + backoff" --> N1["n8n: Loan request notifications"]
  N1 --> M["Email / Slack / mock"]
  N2["n8n: Daily overdue reminders<br/>09:00 UTC"] -- "signed GET /automation/overdue-loans" --> H["Convex HTTP actions"]
  N2 -- "signed POST /automation/reminder-status<br/>(idempotent)" --> H
  H --> C
  C --> A[("automationEvents<br/>auditLog")]
  N1 -. "on failure" .-> E["n8n: Error handler"]
  N2 -. "on failure" .-> E
```

| Path | What it is |
| --- | --- |
| `app/page.tsx` | Public landing page and available-tools list |
| `app/dashboard/page.tsx` | Signed-in app: All tools (category filter), My listings, My requests, Incoming requests, Admin |
| `proxy.ts` | Clerk middleware (Next 16 `proxy`) redirecting signed-out users away from `/dashboard` (UX only) |
| `convex/schema.ts` | `users`, `tools`, `loans`, `automationEvents` |
| `convex/lib/auth.ts` | `requireUser` / `requireAdmin`. Identity always comes from the verified JWT, never from arguments |
| `convex/tools.ts`, `convex/loans.ts`, `convex/users.ts` | Business logic + authorization |
| `convex/notify.ts` | Convex → n8n signed webhook with retries and visible failure |
| `convex/automation.ts`, `convex/http.ts` | n8n → Convex signed endpoints, idempotent write-back |
| `convex/lib/audit.ts`, `convex/seed.ts` | Admin audit trail; local demo data |
| `convex/lib/hmac.ts` | Shared HMAC-SHA256 sign/verify (Web Crypto, constant-time compare, 5-min replay window) |
| `n8n/workflows/*.json` | Exported workflows (no secrets inside) |
| `n8n/docker-compose.yml` | Self-hosted n8n |
| `.github/workflows/ci.yml` | Typecheck, tests and a check that workflow JSON holds no inline secrets |
| `convex/lendloop.test.ts` | 20 tests: RBAC, loan state machine, payload minimization, signatures, retries, idempotency |

### Data model

- **users**: `tokenIdentifier` (Clerk subject), `name`, `email`, `role` (`user` / `admin`), `trustedLender`.
- **tools**: `ownerId`, `name`, `category`, `condition`, `description`, soft-delete fields `removedAt` / `removedBy`.
- **loans**: `toolId`, `borrowerId`, `lenderId`, `startDate`, `endDate` (inclusive, `YYYY-MM-DD`), `status`, timestamps.
- **automationEvents**: per-loan audit trail of notifications and reminders, keyed by a unique `idempotencyKey`.

Convex runs every mutation as a serializable transaction, so two lenders' clicks or a double-submitted request can't race past these checks (for example, two approvals for the same tool).

Loan state machine (enforced server-side): `pending → approved | declined | cancelled`, `approved → returned`. One active loan per tool. Requests can't start in the past, can't exceed 30 days, and you can't borrow your own tool or send duplicate pending requests.

### Roles and rules

| Action | user | admin |
| --- | --- | --- |
| Create / edit / delete **own** listings | ✅ | ✅ |
| Request to borrow, cancel **own** pending request | ✅ | ✅ |
| Approve / decline requests and mark loans returned on **own** tools (the lender confirms the return) | ✅ | ✅ (own tools only) |
| Remove **any** listing (not while it's out on loan) | ❌ | ✅ |
| View **all** loans | ❌ | ✅ |
| Mark a lender **Trusted Lender** | ❌ | ✅ |

Admins are bootstrapped from the `ADMIN_EMAILS` Convex env var, and only when Clerk reports the email as **verified** (from the JWT, or from Clerk's Backend API when the token doesn't carry it). They can also be set from the CLI with the internal mutation `users:setRole`, which no client can call.

### Extras beyond the brief

- **Automation activity on every loan** (the bonus): "Notification sent 3 min ago", "Reminder sent 2 h ago", or a visible failure.
- **Admin audit log**: removing a listing, changing Trusted Lender status and role changes are written to an append-only `auditLog` in the same transaction, and shown on the Admin tab.
- **Abuse guard**: a borrower can hold at most 5 open requests; requests are capped at 30 days and validated server-side.
- **Pending-request badge** on the Incoming tab, so lenders see what waits for them.
- **Live deployment** on Vercel with Convex and Clerk, and CI on every push (typecheck, tests, a check that workflow JSON holds no inline secrets).
- **Local demo data**: `npx convex run seed:demo` adds two demo neighbours and five tools.

---

## Local setup

Requirements: Node 20+, Docker, a free Clerk account and a free Convex account.

### 1. App + Convex

```bash
npm install
npx convex dev            # creates a dev deployment, writes NEXT_PUBLIC_CONVEX_URL to .env.local, regenerates convex/_generated
npx convex run seed:demo  # optional: demo neighbours and tools
```

### 2. Clerk

1. Create a Clerk application and enable email sign-in.
2. Activate the **Convex integration** in the Clerk dashboard, or create a JWT template named **`convex`** that includes the `email`, `email_verified` and `name` claims.
3. Add to `.env.local` (see `.env.example`): `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`.
4. Tell Convex who issues tokens, and who the admins are:

```bash
npx convex env set CLERK_JWT_ISSUER_DOMAIN https://<your-app>.clerk.accounts.dev
npx convex env set ADMIN_EMAILS you@example.com
```

### 3. n8n (Docker)

```bash
cd n8n
cp .env.example .env                       # fill in values; secrets: openssl rand -hex 32
docker compose up -d
docker compose exec n8n n8n import:workflow --separate --input=/workflows
docker compose exec n8n n8n publish:workflow --id=LLerrorHandler01
docker compose exec n8n n8n publish:workflow --id=LLloanEvents0001
docker compose exec n8n n8n publish:workflow --id=LLoverdueRemind1
docker compose restart n8n
```

Point Convex at n8n with the same secrets:

```bash
npx convex env set N8N_LOAN_EVENTS_WEBHOOK_URL https://<public-n8n-url>/webhook/lendloop-loan-events
npx convex env set CONVEX_TO_N8N_SECRET <same as LENDLOOP_CONVEX_TO_N8N_SECRET>
npx convex env set N8N_TO_CONVEX_SECRET <same as LENDLOOP_N8N_TO_CONVEX_SECRET>
```

> A Convex cloud deployment can't reach `localhost`. For local testing, expose n8n with a tunnel (for example `cloudflared tunnel --url http://localhost:5678`) and set `WEBHOOK_URL` in `n8n/.env` to that URL. If n8n isn't configured, the app still works: loans just show "Notification skipped (automation off)".

To try reminders without waiting for 09:00, open **LendLoop - Daily overdue reminders** in n8n and run it from the **Run now (manual test)** trigger.

### 4. Run

```bash
npm run dev               # http://localhost:3000 (keep `npx convex dev` running in another terminal)
npm test                  # Convex tests (convex-test + vitest)
npm run typecheck
```

`convex/_generated` is committed so typecheck and tests work right after `npm install`. `npx convex dev` regenerates it.

### Deploying to Vercel

`vercel.json` runs `scripts/vercel-build.sh`, which pushes the Convex functions to the production deployment and then builds Next.js against it. The quickest path is the Convex and Clerk integrations from the Vercel Marketplace, which add `CONVEX_DEPLOY_KEY`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` to the project. In Clerk, activate the Convex integration. The script derives the Clerk issuer from the publishable key (or uses `CLERK_JWT_ISSUER_DOMAIN` if set) and copies it, plus `CLERK_SECRET_KEY` and the optional `ADMIN_EMAILS`, into the Convex deployment.

### Environment variables

| Where | Name | Purpose |
| --- | --- | --- |
| `.env.local` | `NEXT_PUBLIC_CONVEX_URL` | Convex client URL (written by `npx convex dev`) |
| `.env.local` | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | Clerk |
| Convex env | `CLERK_JWT_ISSUER_DOMAIN` | Clerk issuer used to verify JWTs |
| Convex env | `ADMIN_EMAILS` | Verified emails that become admin |
| Convex env | `CLERK_SECRET_KEY` | Optional. Clerk's default session token has no name or email, so Convex reads them server-side from Clerk's Backend API (at most hourly per user, `convex/clerkSync.ts`) |
| Convex env | `N8N_LOAN_EVENTS_WEBHOOK_URL` | n8n production webhook URL |
| Convex env | `CONVEX_TO_N8N_SECRET` | HMAC secret, Convex → n8n |
| Convex env | `N8N_TO_CONVEX_SECRET` | HMAC secret, n8n → Convex |
| `n8n/.env` | `LENDLOOP_CONVEX_TO_N8N_SECRET`, `LENDLOOP_N8N_TO_CONVEX_SECRET` | Same two secrets, read by the Code nodes |
| `n8n/.env` | `LENDLOOP_CONVEX_SITE_URL` | `https://<deployment>.convex.site` (HTTP actions) |
| `n8n/.env` | `N8N_ENCRYPTION_KEY`, `WEBHOOK_URL` | n8n itself |

---

## n8n workflows

### 1. Loan request notifications (`loan-request-notifications.json`)

`Webhook (raw body)` → `Verify signature` → valid? → new event? → `Compose message` → `Send notification (mock)` → `Remember delivery` → `200`

- Convex calls it on every loan event: requested, cancelled (sent to the lender), approved, declined, returned (sent to the borrower).
- Payload: `eventId`, `event`, the **recipient's** first name and email, the counterparty's first name, tool name and loan dates. No user IDs, no counterparty email, no description.
- The signature is checked over the **raw** request body, with a constant-time compare and a 5-minute timestamp window. Bad or stale signatures get `401`.
- Idempotent: delivered `eventId`s are remembered for 7 days, so a retry from Convex answers `200 {"status":"duplicate"}` without sending twice. An event is only marked delivered **after** the send succeeds.
- Failures don't look like success: the workflow answers `500` so Convex retries (30s, 1m, 2m, 4m; 5 attempts in total), then fails the execution so the error workflow alerts. After the last attempt Convex records `notification_failed` on the loan, which the UI shows.
- The delivery node is a logged mock with masked email. Swap it for **Send Email** (SMTP credential), Slack or Discord.

### 2. Daily overdue reminders (`overdue-reminders.json`)

`Schedule 09:00 UTC` (or `Run now`) → `Sign request` → `GET /automation/overdue-loans` → one item per loan (skips loans already reminded today) → `Send reminder (mock)` → `Sign write-back` → `POST /automation/reminder-status` → `Check write-back`

- Both HTTP calls are signed over `timestamp.METHOD.path.body` and retry 3 times.
- The write-back is idempotent on `(loanId, date)`. Re-running the workflow, or n8n retrying a POST, never creates a second reminder record. A later `sent` can upgrade an earlier `failed` for the same day.
- Any rejected write-back fails the execution, which triggers the error workflow.

### 3. Error handler (`error-handler.json`)

Set as the error workflow of the other two. It logs workflow, node, message and execution link, but no payload, as a mock alert. Replace it with Slack/email to whoever is on call.

**Tested locally against n8n 2.50.18:** valid event → `200 sent`; replay → `200 duplicate`; wrong secret or tampered body → `401`; delivery error → `500` and the error workflow ran. Reminders: signed GET/POST accepted, a second run skipped loans already reminded and got `duplicate` from the write-back; a wrong secret → 3 retries → error workflow ran.

---

## Security and data minimization

See [SECURITY.md](./SECURITY.md) for the full reasoning. In short:

- **Authorization in Convex.** Every public function starts with `requireUser` / `requireAdmin` and checks ownership against the record in the database. The UI hides buttons for convenience only. Tests call functions directly as the wrong user to prove they are rejected.
- **Identity from the token only.** No function accepts a user ID for "who am I". Admin rights need a verified email on an allowlist, or a CLI-only internal mutation.
- **Least data.** The public list returns only `name` and `category` of available tools. Signed-in users see the lender's first name and trust badge, never emails. n8n receives only what one message needs.
- **Signed both ways.** HMAC-SHA256 with separate secrets per direction, timestamp window, constant-time comparison, path and method bound into the inbound signature, and request size limits.
- **Secrets** live in Convex env vars and the n8n container environment. Exported workflow JSON holds only env var *names*. `.env*` files are git-ignored.
- **Reliable, not silent.** Retries with backoff in both directions, idempotency keys on every write-back, an error workflow, and failures shown on the loan.
- **Auditability.** Soft-deleted listings, loan timestamps (`decidedAt`, `returnedAt`), an `automationEvents` trail per loan, and an admin `auditLog`.

## What I'd change for production

See [PRODUCTION.md](./PRODUCTION.md).

## Use of AI

Built with the help of AI coding assistants, as the brief allows. The design decisions are written down here and in `SECURITY.md`, and the behaviour is covered by the test suite.
