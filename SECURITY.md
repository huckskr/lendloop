# Security and data-minimization decisions

## Threat model (what this protects against)

| Threat | Mitigation |
| --- | --- |
| A signed-in user edits, deletes or approves something that isn't theirs by calling Convex directly | Every mutation loads the record and compares `ownerId` / `lenderId` / `borrowerId` with the caller's own record (`convex/lib/auth.ts`). Tested in `convex/lendloop.test.ts`. |
| Privilege escalation to admin | Role is stored server-side. It can only be set by (a) a **verified** email listed in the `ADMIN_EMAILS` env var, or (b) the internal mutation `users:setRole`, which clients can't call. |
| Impersonation through arguments | No function takes "acting user" as an argument. Identity comes from `ctx.auth.getUserIdentity()` (Clerk JWT verified by Convex). |
| Forged or replayed webhooks (either direction) | HMAC-SHA256, separate secret per direction, timestamp within ±5 minutes, constant-time compare. Inbound requests to Convex sign `timestamp.METHOD.path.body`, so a signature for one endpoint can't be reused on another. Bodies over 10 KB are rejected. |
| Duplicate side effects from retries | Idempotency keys: `notify:<loan>:<event>` (Convex side), delivered-event memory (n8n side), `reminder:<loan>:<date>` (write-back). Checked before every insert, and covered by tests. |
| Silent automation failure | Convex retries with exponential backoff, then records `notification_failed` on the loan. n8n answers 500 on delivery errors, HTTP nodes retry, and every failed execution triggers the error workflow. |
| Leaking personal data | See below. Error responses are generic (`unauthorized`). The reason is logged server-side only. |
| Secrets in source control | Secrets only in Convex env vars and the n8n container env. Workflows reference `$env` names. `.env*` are git-ignored. |
| Spam or abuse by a signed-in user | At most 5 open requests per borrower, 30-day maximum loans, length limits on every text field. |
| Untraceable admin actions | Every privileged action is written to `auditLog` in the same transaction as the change. |
| Information disclosure via the UI | Errors shown to users are the `ConvexError` messages written for users, never stack traces. |

## Data minimization

- **Users table** keeps only the Clerk subject, a display name, an email (needed to send notifications) and role flags. No phone, address or avatar.
- **Public page**: only `name` + `category` of tools that are available now. No owner, no description, no counts per person.
- **Signed-in views**: the counterparty is shown by **first name** only. Emails never reach the browser.
- **Admin views**: lender list without emails. Admins can moderate without seeing contact data.
- **n8n payloads** carry one recipient's first name and email, the counterparty's first name, the tool name and dates. The overdue endpoint returns the borrower's first name and email, the tool name and how many days overdue, and nothing about the lender.
- **Logs**: mock delivery nodes mask emails (`b***@example.com`), and the error workflow logs metadata only. The compose file prunes n8n execution data after 7 days.
- **Soft delete** keeps loan history consistent for audit while removing the listing from every view.

## Known trade-offs (documented on purpose)

- The n8n Code nodes read secrets with `$env`, which needs `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`. That's acceptable for a single-tenant n8n that only runs our own workflows. In a shared n8n I would move verification behind a small signing proxy, or use an external secrets store and n8n credentials.
- n8n-side de-duplication uses workflow static data (production executions only). Convex-side keys are the source of truth, so a lost cache can at worst cause one duplicate message, never a duplicate record.
- Clerk's session token is the only auth factor. MFA policy is a Clerk dashboard setting.
