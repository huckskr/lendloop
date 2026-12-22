# What would change for production

**Infrastructure and secrets**
- Separate dev, staging and prod Convex deployments and Clerk instances. Secrets in a manager (AWS Secrets Manager / SSM, or the Doppler/1Password integrations), rotated on a schedule, with two valid secrets during rotation (`v1=` header versioning already allows that).
- n8n behind TLS (reverse proxy or a load balancer), on Postgres instead of SQLite, queue mode with Redis and workers. Webhook path only exposed publicly, and the editor behind SSO/VPN.
- Next.js on Vercel or AWS (Amplify / CloudFront + Lambda), with security headers (CSP, HSTS, frame-ancestors).

**Reliability**
- Move the Convex → n8n retry loop to a durable outbox table (or the Convex Workpool component), so retries survive deploys and can be replayed from an admin screen.
- A dead-letter view for failed notifications and reminders, with a "retry now" button.
- Alerts in Slack/PagerDuty from the error workflow. Sentry for the frontend and Convex. Datadog dashboards for webhook latency and failure rate.

**Security and compliance** (a must for a healthcare context)
- Audit log of admin actions (who removed which listing, who changed trust status, when).
- Data retention and deletion: a user-deletion flow that anonymizes loans, plus a Clerk `user.deleted` webhook to sync.
- Rate limiting on mutations (e.g. the Convex rate-limiter component) to stop request spam.
- Real email delivery through a provider with a DPA (Postmark/SES), templates without personal data in subjects, and unsubscribe/notification preferences.
- Pen test and dependency scanning in CI (npm audit / Dependabot, CodeQL), with branch protection.

**Product**
- Calendar-based availability instead of "one active loan", plus lender-side pickup notes.
- Pagination and search on lists. Email-verified neighbourhood groups instead of one global pool.
- E2E tests (Playwright) against a staging Clerk + Convex deployment.
