import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { firstName } from "./lib/auth";
import { daysBetween, isValidDate, todayUTC } from "./lib/dates";

/** Approved loans past their end date. Only what a reminder needs. */
export const overdueLoans = internalQuery({
  args: { today: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const today = args.today ?? todayUTC();
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_status_end", (q) => q.eq("status", "approved").lt("endDate", today))
      .take(500);
    const out = [];
    for (const loan of loans) {
      const [tool, borrower] = await Promise.all([ctx.db.get(loan.toolId), ctx.db.get(loan.borrowerId)]);
      if (!tool || !borrower?.email) continue;
      const remindedToday = !!(await ctx.db
        .query("automationEvents")
        .withIndex("by_key", (q) => q.eq("idempotencyKey", `reminder:${loan._id}:${today}`))
        .first());
      out.push({
        loanId: loan._id,
        reminderKey: `reminder:${loan._id}:${today}`,
        remindedToday,
        borrower: { firstName: firstName(borrower.name), email: borrower.email },
        toolName: tool.name,
        endDate: loan.endDate,
        daysOverdue: daysBetween(loan.endDate, today),
      });
    }
    return { today, loans: out };
  },
});

/**
 * Write-back from n8n. Idempotent on idempotencyKey (one reminder record per loan per day),
 * so n8n retries or a re-run of the daily workflow never create duplicates.
 */
export const recordReminder = internalMutation({
  args: {
    loanId: v.string(),
    reminderDate: v.string(),
    status: v.union(v.literal("sent"), v.literal("failed")),
    channel: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const loanId = ctx.db.normalizeId("loans", args.loanId);
    if (!loanId) return { ok: false as const, error: "unknown loan" };
    if (!isValidDate(args.reminderDate)) return { ok: false as const, error: "bad reminderDate" };
    const loan = await ctx.db.get(loanId);
    if (!loan) return { ok: false as const, error: "unknown loan" };

    const idempotencyKey = `reminder:${loanId}:${args.reminderDate}`;
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_key", (q) => q.eq("idempotencyKey", idempotencyKey))
      .first();
    if (existing) {
      // A later "sent" may upgrade an earlier "failed" for the same day; nothing else changes.
      if (existing.kind === "reminder_failed" && args.status === "sent") {
        await ctx.db.patch(existing._id, { kind: "reminder_sent", detail: args.channel });
        await ctx.db.patch(loanId, { lastReminderAt: Date.now() });
        return { ok: true as const, duplicate: false, upgraded: true };
      }
      return { ok: true as const, duplicate: true };
    }
    await ctx.db.insert("automationEvents", {
      loanId,
      kind: args.status === "sent" ? "reminder_sent" : "reminder_failed",
      idempotencyKey,
      detail: args.channel?.slice(0, 40),
    });
    if (args.status === "sent") await ctx.db.patch(loanId, { lastReminderAt: Date.now() });
    return { ok: true as const, duplicate: false };
  },
});
