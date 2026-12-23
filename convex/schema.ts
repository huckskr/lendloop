import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const CATEGORIES = ["power_tools", "hand_tools", "garden", "kitchen", "camping", "other"] as const;
export const CONDITIONS = ["new", "good", "fair", "worn"] as const;
export const LOAN_STATUSES = ["pending", "approved", "declined", "returned", "cancelled"] as const;

export const categoryValidator = v.union(...CATEGORIES.map((c) => v.literal(c)));
export const conditionValidator = v.union(...CONDITIONS.map((c) => v.literal(c)));
export const loanStatusValidator = v.union(...LOAN_STATUSES.map((s) => v.literal(s)));

export default defineSchema({
  // Only what the app needs: a stable auth subject, a display name and an email for notifications.
  users: defineTable({
    tokenIdentifier: v.string(),
    name: v.string(),
    email: v.optional(v.string()),
    role: v.union(v.literal("user"), v.literal("admin")),
    trustedLender: v.boolean(),
    profileSyncedAt: v.optional(v.number()),
  })
    .index("by_token", ["tokenIdentifier"])
    .index("by_email", ["email"]),

  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category: categoryValidator,
    condition: conditionValidator,
    description: v.string(),
    // Soft delete keeps loan history consistent and auditable.
    removedAt: v.optional(v.number()),
    removedBy: v.optional(v.union(v.literal("owner"), v.literal("admin"))),
  })
    .index("by_owner", ["ownerId"])
    .index("by_category", ["category"]),

  loans: defineTable({
    toolId: v.id("tools"),
    borrowerId: v.id("users"),
    lenderId: v.id("users"),
    startDate: v.string(), // YYYY-MM-DD
    endDate: v.string(), // YYYY-MM-DD, inclusive
    status: loanStatusValidator,
    decidedAt: v.optional(v.number()),
    returnedAt: v.optional(v.number()),
    lastReminderAt: v.optional(v.number()),
  })
    .index("by_tool", ["toolId"])
    .index("by_tool_status", ["toolId", "status"])
    .index("by_borrower", ["borrowerId"])
    .index("by_lender", ["lenderId"])
    .index("by_status_end", ["status", "endDate"]),

  // Append-only record of privileged (admin/ops) actions: who did what to which record, and when.
  auditLog: defineTable({
    actorId: v.optional(v.id("users")), // undefined = ops via CLI (internal mutation)
    action: v.union(
      v.literal("listing.removed_by_admin"),
      v.literal("lender.trusted"),
      v.literal("lender.untrusted"),
      v.literal("role.changed"),
    ),
    targetType: v.union(v.literal("tool"), v.literal("user")),
    targetId: v.string(),
    detail: v.optional(v.string()),
  }),

  // Audit trail of automation activity. idempotencyKey is unique by convention:
  // every writer checks the index first, so retries never create duplicates.
  automationEvents: defineTable({
    loanId: v.id("loans"),
    kind: v.union(
      v.literal("notification_sent"),
      v.literal("notification_failed"),
      v.literal("notification_skipped"),
      v.literal("reminder_sent"),
      v.literal("reminder_failed"),
    ),
    idempotencyKey: v.string(),
    detail: v.optional(v.string()),
  })
    .index("by_key", ["idempotencyKey"])
    .index("by_loan", ["loanId"]),
});
