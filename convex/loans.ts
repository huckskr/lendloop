import { v } from "convex/values";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { firstName, forbid, invalid, requireAdmin, requireUser } from "./lib/auth";
import { daysBetween, isValidDate, todayUTC } from "./lib/dates";

export const MAX_LOAN_DAYS = 30;
/** Abuse guard: a borrower can have at most this many open (pending) requests at once. */
export const MAX_PENDING_PER_BORROWER = 5;

export type LoanEvent = "loan.requested" | "loan.approved" | "loan.declined" | "loan.returned" | "loan.cancelled";

const EVENT_FOR_STATUS: Record<Doc<"loans">["status"], LoanEvent> = {
  pending: "loan.requested",
  approved: "loan.approved",
  declined: "loan.declined",
  returned: "loan.returned",
  cancelled: "loan.cancelled",
};

/** Allowed state machine. Anything else is rejected server-side. */
const TRANSITIONS: Record<Doc<"loans">["status"], Doc<"loans">["status"][]> = {
  pending: ["approved", "declined", "cancelled"],
  approved: ["returned"],
  declined: [],
  returned: [],
  cancelled: [],
};

/** Queue the n8n notification after the transaction commits (scheduler is transactional). */
async function queueNotification(ctx: MutationCtx, loanId: Id<"loans">, status: Doc<"loans">["status"]) {
  await ctx.scheduler.runAfter(0, internal.notify.sendLoanEvent, {
    loanId,
    event: EVENT_FOR_STATUS[status],
    attempt: 1,
  });
}

export async function setLoanStatus(ctx: MutationCtx, loan: Doc<"loans">, next: Doc<"loans">["status"]) {
  if (!TRANSITIONS[loan.status].includes(next)) invalid(`Can't move a ${loan.status} request to ${next}.`);
  const now = Date.now();
  await ctx.db.patch(loan._id, {
    status: next,
    ...(next === "approved" || next === "declined" ? { decidedAt: now } : {}),
    ...(next === "returned" ? { returnedAt: now } : {}),
  });
  await queueNotification(ctx, loan._id, next);
}

export const request = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  handler: async (ctx, { toolId, startDate, endDate }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool || tool.removedAt) invalid("This tool is no longer listed.");
    if (tool.ownerId === me._id) invalid("You can't borrow your own tool.");
    if (!isValidDate(startDate) || !isValidDate(endDate)) invalid("Dates must be YYYY-MM-DD.");
    if (startDate < todayUTC()) invalid("Start date can't be in the past.");
    if (endDate < startDate) invalid("End date must be on or after the start date.");
    if (daysBetween(startDate, endDate) + 1 > MAX_LOAN_DAYS) invalid(`Loans are limited to ${MAX_LOAN_DAYS} days.`);

    const duplicate = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "pending"))
      .filter((q) => q.eq(q.field("borrowerId"), me._id))
      .first();
    if (duplicate) invalid("You already have a pending request for this tool.");

    const myPending = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", me._id))
      .filter((q) => q.eq(q.field("status"), "pending"))
      .take(MAX_PENDING_PER_BORROWER);
    if (myPending.length >= MAX_PENDING_PER_BORROWER)
      invalid(`You can have at most ${MAX_PENDING_PER_BORROWER} open requests. Cancel one or wait for an answer.`);

    const loanId = await ctx.db.insert("loans", {
      toolId,
      borrowerId: me._id,
      lenderId: tool.ownerId,
      startDate,
      endDate,
      status: "pending",
    });
    await queueNotification(ctx, loanId, "pending");
    return loanId;
  },
});

async function loadLoan(ctx: MutationCtx, loanId: Id<"loans">) {
  const loan = await ctx.db.get(loanId);
  if (!loan) invalid("Request not found.");
  return loan;
}

export const approve = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await loadLoan(ctx, loanId);
    if (loan.lenderId !== me._id) forbid("Only the tool's owner can approve this request.");
    const tool = await ctx.db.get(loan.toolId);
    if (!tool || tool.removedAt) invalid("This listing was removed.");
    // One physical item: only one active loan at a time.
    const active = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) => q.eq("toolId", loan.toolId).eq("status", "approved"))
      .first();
    if (active) invalid("This tool is already lent out. Mark it returned first.");
    await setLoanStatus(ctx, loan, "approved");
  },
});

export const decline = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await loadLoan(ctx, loanId);
    if (loan.lenderId !== me._id) forbid("Only the tool's owner can decline this request.");
    await setLoanStatus(ctx, loan, "declined");
  },
});

export const cancel = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await loadLoan(ctx, loanId);
    if (loan.borrowerId !== me._id) forbid("Only the borrower can cancel this request.");
    await setLoanStatus(ctx, loan, "cancelled");
  },
});

/** The lender confirms the tool came back (they are the one who can verify it). */
export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await loadLoan(ctx, loanId);
    if (loan.lenderId !== me._id) forbid("Only the lender can mark this loan returned.");
    await setLoanStatus(ctx, loan, "returned");
  },
});

async function activity(ctx: QueryCtx, loanId: Id<"loans">) {
  const events = await ctx.db
    .query("automationEvents")
    .withIndex("by_loan", (q) => q.eq("loanId", loanId))
    .order("desc")
    .take(5);
  return events.map((e) => ({ kind: e.kind, at: e._creationTime }));
}

async function loanRow(ctx: QueryCtx, loan: Doc<"loans">, viewer: "borrower" | "lender" | "admin") {
  const [tool, borrower, lender] = await Promise.all([
    ctx.db.get(loan.toolId),
    ctx.db.get(loan.borrowerId),
    ctx.db.get(loan.lenderId),
  ]);
  return {
    _id: loan._id,
    status: loan.status,
    startDate: loan.startDate,
    endDate: loan.endDate,
    overdue: loan.status === "approved" && loan.endDate < todayUTC(),
    tool: tool ? { _id: tool._id, name: tool.name, removed: !!tool.removedAt } : null,
    // The counterparty is shown by first name only; emails never leave the backend except to n8n.
    borrower: viewer !== "borrower" && borrower ? firstName(borrower.name) : undefined,
    lender: viewer !== "lender" && lender ? firstName(lender.name) : undefined,
    activity: await activity(ctx, loan._id),
    createdAt: loan._creationTime,
  };
}

export const myRequests = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const loans = await ctx.db.query("loans").withIndex("by_borrower", (q) => q.eq("borrowerId", me._id)).order("desc").collect();
    return await Promise.all(loans.map((l) => loanRow(ctx, l, "borrower")));
  },
});

export const incoming = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const loans = await ctx.db.query("loans").withIndex("by_lender", (q) => q.eq("lenderId", me._id)).order("desc").collect();
    return await Promise.all(loans.map((l) => loanRow(ctx, l, "lender")));
  },
});

export const adminListAll = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const loans = await ctx.db.query("loans").order("desc").take(500);
    return await Promise.all(loans.map((l) => loanRow(ctx, l, "admin")));
  },
});
