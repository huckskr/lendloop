import { v } from "convex/values";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { firstName } from "./lib/auth";
import { signPayload } from "./lib/hmac";

export const MAX_ATTEMPTS = 5;
const eventValidator = v.union(
  v.literal("loan.requested"),
  v.literal("loan.approved"),
  v.literal("loan.declined"),
  v.literal("loan.returned"),
  v.literal("loan.cancelled"),
);

export function backoffMs(attempt: number): number {
  return 30_000 * 2 ** (attempt - 1); // 30s, 1m, 2m, 4m
}

/**
 * Builds the smallest payload n8n needs to notify ONE person: who to tell, and what about.
 * No user IDs, no counterparty email, no tool description.
 */
export const buildPayload = internalQuery({
  args: { loanId: v.id("loans"), event: eventValidator },
  handler: async (ctx, { loanId, event }) => {
    const loan = await ctx.db.get(loanId);
    if (!loan) return null;
    const [tool, borrower, lender] = await Promise.all([
      ctx.db.get(loan.toolId),
      ctx.db.get(loan.borrowerId),
      ctx.db.get(loan.lenderId),
    ]);
    if (!tool || !borrower || !lender) return null;
    // Requests and cancellations go to the lender; decisions and returns go to the borrower.
    const toLender = event === "loan.requested" || event === "loan.cancelled";
    const recipient = toLender ? lender : borrower;
    const counterparty = toLender ? borrower : lender;
    if (!recipient.email) return null;
    return {
      eventId: `${loanId}:${event}`,
      event,
      occurredAt: new Date().toISOString(),
      recipient: { firstName: firstName(recipient.name), email: recipient.email },
      counterpartyFirstName: firstName(counterparty.name),
      tool: { name: tool.name },
      loan: { id: loanId, startDate: loan.startDate, endDate: loan.endDate, status: loan.status },
    };
  },
});

/** Insert-if-absent keyed by idempotencyKey: safe to call any number of times. */
export const recordEvent = internalMutation({
  args: {
    loanId: v.id("loans"),
    kind: v.union(
      v.literal("notification_sent"),
      v.literal("notification_failed"),
      v.literal("notification_skipped"),
    ),
    idempotencyKey: v.string(),
    detail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_key", (q) => q.eq("idempotencyKey", args.idempotencyKey))
      .first();
    if (existing) return { duplicate: true };
    await ctx.db.insert("automationEvents", args);
    return { duplicate: false };
  },
});

export const alreadySent = internalQuery({
  args: { idempotencyKey: v.string() },
  handler: async (ctx, { idempotencyKey }) => {
    const e = await ctx.db
      .query("automationEvents")
      .withIndex("by_key", (q) => q.eq("idempotencyKey", idempotencyKey))
      .first();
    return e !== null;
  },
});

/** Convex -> n8n: signed webhook with retries and exponential backoff. Failures end up visible on the loan. */
export const sendLoanEvent = internalAction({
  args: { loanId: v.id("loans"), event: eventValidator, attempt: v.number() },
  handler: async (ctx, { loanId, event, attempt }) => {
    const url = process.env.N8N_LOAN_EVENTS_WEBHOOK_URL;
    const secret = process.env.CONVEX_TO_N8N_SECRET;
    const sentKey = `notify:${loanId}:${event}`;

    if (await ctx.runQuery(internal.notify.alreadySent, { idempotencyKey: sentKey })) return;

    if (!url || !secret) {
      console.warn(`[notify] n8n not configured; skipping ${event} for ${loanId}`);
      await ctx.runMutation(internal.notify.recordEvent, {
        loanId,
        kind: "notification_skipped",
        idempotencyKey: `skipped:${loanId}:${event}`,
        detail: "n8n webhook not configured",
      });
      return;
    }

    const payload = await ctx.runQuery(internal.notify.buildPayload, { loanId, event });
    if (!payload) return;

    const body = JSON.stringify(payload);
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const signature = await signPayload(secret, `${timestamp}.${body}`);

    let error: string | null = null;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-lendloop-timestamp": timestamp,
          "x-lendloop-signature": signature,
          "x-lendloop-event-id": payload.eventId,
        },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) error = `n8n responded ${res.status}`;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }

    if (!error) {
      await ctx.runMutation(internal.notify.recordEvent, { loanId, kind: "notification_sent", idempotencyKey: sentKey });
      return;
    }

    console.error(`[notify] ${event} for ${loanId} failed (attempt ${attempt}/${MAX_ATTEMPTS}): ${error}`);
    if (attempt < MAX_ATTEMPTS) {
      await ctx.scheduler.runAfter(backoffMs(attempt), internal.notify.sendLoanEvent, {
        loanId,
        event,
        attempt: attempt + 1,
      });
    } else {
      await ctx.runMutation(internal.notify.recordEvent, {
        loanId,
        kind: "notification_failed",
        idempotencyKey: `failed:${loanId}:${event}`,
        detail: error.slice(0, 200),
      });
    }
  },
});
