import { v } from "convex/values";
import { mutation, query, type QueryCtx, type MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { categoryValidator, conditionValidator } from "./schema";
import { firstName, forbid, invalid, requireAdmin, requireUser } from "./lib/auth";
import { setLoanStatus } from "./loans";
import { audit } from "./lib/audit";

async function isOnLoan(ctx: QueryCtx, toolId: Id<"tools">): Promise<boolean> {
  const active = await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .first();
  return active !== null;
}

function cleanText(value: string, field: string, max: number, required = true): string {
  const s = value.trim().replace(/\s+/g, " ");
  if (required && !s) invalid(`${field} is required.`);
  if (s.length > max) invalid(`${field} must be at most ${max} characters.`);
  return s;
}

/** Public, unauthenticated: only name + category of tools that are listed and currently available. */
export const listPublic = query({
  args: {},
  handler: async (ctx) => {
    const tools = await ctx.db.query("tools").order("desc").take(200);
    const out: { _id: Id<"tools">; name: string; category: Doc<"tools">["category"] }[] = [];
    for (const t of tools) {
      if (t.removedAt) continue;
      if (await isOnLoan(ctx, t._id)) continue;
      out.push({ _id: t._id, name: t.name, category: t.category });
    }
    return out;
  },
});

/** Signed-in browse view: all listed tools with availability, optional category filter. */
export const listForBorrowers = query({
  args: { category: v.optional(categoryValidator) },
  handler: async (ctx, { category }) => {
    const me = await requireUser(ctx);
    const tools = category
      ? await ctx.db.query("tools").withIndex("by_category", (q) => q.eq("category", category)).collect()
      : await ctx.db.query("tools").order("desc").collect();
    const rows = [];
    for (const t of tools) {
      if (t.removedAt) continue;
      const owner = await ctx.db.get(t.ownerId);
      const myPending = await ctx.db
        .query("loans")
        .withIndex("by_tool_status", (q) => q.eq("toolId", t._id).eq("status", "pending"))
        .filter((q) => q.eq(q.field("borrowerId"), me._id))
        .first();
      rows.push({
        _id: t._id,
        name: t.name,
        category: t.category,
        condition: t.condition,
        description: t.description,
        available: !(await isOnLoan(ctx, t._id)),
        isMine: t.ownerId === me._id,
        hasPendingRequest: myPending !== null,
        // Minimal lender info for borrowers: first name + trust badge, no contact details.
        lender: owner ? { firstName: firstName(owner.name), trusted: owner.trustedLender } : null,
      });
    }
    return rows;
  },
});

export const myListings = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const tools = await ctx.db.query("tools").withIndex("by_owner", (q) => q.eq("ownerId", me._id)).collect();
    const rows = [];
    for (const t of tools) {
      if (t.removedAt) continue;
      rows.push({ ...t, available: !(await isOnLoan(ctx, t._id)) });
    }
    return rows;
  },
});

const toolFields = {
  name: v.string(),
  category: categoryValidator,
  condition: conditionValidator,
  description: v.string(),
};

export const create = mutation({
  args: toolFields,
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    return await ctx.db.insert("tools", {
      ownerId: me._id,
      name: cleanText(args.name, "Name", 80),
      category: args.category,
      condition: args.condition,
      description: cleanText(args.description, "Description", 500, false),
    });
  },
});

export const update = mutation({
  args: { toolId: v.id("tools"), ...toolFields },
  handler: async (ctx, { toolId, ...args }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool || tool.removedAt) invalid("Listing not found.");
    if (tool.ownerId !== me._id) forbid("You can only edit your own listings.");
    await ctx.db.patch(toolId, {
      name: cleanText(args.name, "Name", 80),
      category: args.category,
      condition: args.condition,
      description: cleanText(args.description, "Description", 500, false),
    });
  },
});

async function softRemove(ctx: MutationCtx, tool: Doc<"tools">, by: "owner" | "admin") {
  if (await isOnLoan(ctx, tool._id)) invalid("This tool is out on loan. Mark it returned first.");
  await ctx.db.patch(tool._id, { removedAt: Date.now(), removedBy: by });
  // Pending requests can no longer be fulfilled: decline them (borrowers get notified).
  const pending = await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", tool._id).eq("status", "pending"))
    .collect();
  for (const loan of pending) await setLoanStatus(ctx, loan, "declined");
}

export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool || tool.removedAt) invalid("Listing not found.");
    if (tool.ownerId !== me._id) forbid("You can only delete your own listings.");
    await softRemove(ctx, tool, "owner");
  },
});

export const adminRemove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const admin = await requireAdmin(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool || tool.removedAt) invalid("Listing not found.");
    await softRemove(ctx, tool, "admin");
    await audit(ctx, {
      actorId: admin._id,
      action: "listing.removed_by_admin",
      targetType: "tool",
      targetId: toolId,
      detail: tool.name,
    });
  },
});
