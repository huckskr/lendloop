import { v } from "convex/values";
import { internalMutation, mutation, query, type MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { getCurrentUser, requireAdmin, firstName } from "./lib/auth";
import { audit } from "./lib/audit";

function adminEmails(): string[] {
  return (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

/** Profile changes come from two trusted places only: the verified JWT, or Clerk's Backend API (see clerkSync.ts). */
async function applyProfile(
  ctx: MutationCtx,
  user: Doc<"users">,
  profile: { name?: string; email?: string; emailVerified?: boolean },
) {
  const patch: Partial<Doc<"users">> = {};
  if (profile.name && profile.name !== user.name) patch.name = profile.name.slice(0, 80);
  const email = profile.email?.toLowerCase();
  if (email && email !== user.email) patch.email = email;
  // Admin bootstrap: only a *verified* email listed in the ADMIN_EMAILS env var can become admin.
  if (email && profile.emailVerified === true && adminEmails().includes(email) && user.role !== "admin") {
    patch.role = "admin";
    await audit(ctx, { action: "role.changed", targetType: "user", targetId: user._id, detail: "user -> admin (ADMIN_EMAILS)" });
  }
  if (Object.keys(patch).length) await ctx.db.patch(user._id, patch);
}

const PROFILE_SYNC_EVERY_MS = 60 * 60 * 1000;

/** Called by the client after sign-in. Upserts the user from the verified JWT claims only. */
export const store = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Called store without authentication");
    const profile = { name: identity.name ?? identity.givenName, email: identity.email, emailVerified: identity.emailVerified };

    let user = await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
      .unique();
    if (!user) {
      const userId = await ctx.db.insert("users", {
        tokenIdentifier: identity.tokenIdentifier,
        name: "Neighbour",
        role: "user",
        trustedLender: false,
      });
      user = (await ctx.db.get(userId))!;
    }
    await applyProfile(ctx, user, profile);

    // Clerk's default session token carries no name or email (data minimization), so we fetch them
    // server-side from Clerk's Backend API, at most once an hour per user.
    const missing = !profile.email || !profile.name;
    const stale = !user.profileSyncedAt || Date.now() - user.profileSyncedAt > PROFILE_SYNC_EVERY_MS;
    if (missing && stale && process.env.CLERK_SECRET_KEY) {
      await ctx.db.patch(user._id, { profileSyncedAt: Date.now() });
      await ctx.scheduler.runAfter(0, internal.clerkSync.syncProfile, { userId: user._id, clerkUserId: identity.subject });
    }
    return user._id;
  },
});

/** Internal: apply a profile fetched from Clerk's Backend API. */
export const applyClerkProfile = internalMutation({
  args: { userId: v.id("users"), name: v.optional(v.string()), email: v.optional(v.string()), emailVerified: v.boolean() },
  handler: async (ctx, { userId, ...profile }) => {
    const user = await ctx.db.get(userId);
    if (user) await applyProfile(ctx, user, profile);
  },
});

/** The current user's own profile (never exposes tokenIdentifier). */
export const me = query({
  args: {},
  handler: async (ctx) => {
    const user = await getCurrentUser(ctx);
    if (!user) return null;
    return { _id: user._id, name: user.name, role: user.role, trustedLender: user.trustedLender };
  },
});

/** Admin: lenders who have listed tools, for the "Trusted Lender" control. Email is not returned. */
export const listLenders = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const tools = await ctx.db.query("tools").collect();
    const ownerIds = [...new Set(tools.map((t) => t.ownerId))];
    const owners = await Promise.all(ownerIds.map((id) => ctx.db.get(id)));
    return owners
      .filter((u) => u !== null)
      .map((u) => ({
        _id: u._id,
        name: u.name,
        trustedLender: u.trustedLender,
        activeListings: tools.filter((t) => t.ownerId === u._id && !t.removedAt).length,
      }));
  },
});

export const setTrustedLender = mutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  handler: async (ctx, { userId, trusted }) => {
    const admin = await requireAdmin(ctx);
    const target = await ctx.db.get(userId);
    if (!target) throw new Error("User not found");
    if (target.trustedLender === trusted) return;
    await ctx.db.patch(userId, { trustedLender: trusted });
    await audit(ctx, {
      actorId: admin._id,
      action: trusted ? "lender.trusted" : "lender.untrusted",
      targetType: "user",
      targetId: userId,
      detail: firstName(target.name),
    });
  },
});

/** Ops-only (not callable from clients): `npx convex run users:setRole '{"email":"x@y.z","role":"admin"}'` */
export const setRole = internalMutation({
  args: { email: v.string(), role: v.union(v.literal("user"), v.literal("admin")) },
  handler: async (ctx, { email, role }) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", email.toLowerCase()))
      .unique();
    if (!user) throw new Error("No user with that email has signed in yet");
    await ctx.db.patch(user._id, { role });
    await audit(ctx, { action: "role.changed", targetType: "user", targetId: user._id, detail: `${user.role} -> ${role} (ops)` });
    return { userId: user._id, name: firstName(user.name), role };
  },
});

/** Admin: the most recent privileged actions, newest first. */
export const auditLog = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const entries = await ctx.db.query("auditLog").order("desc").take(50);
    return await Promise.all(
      entries.map(async (e) => {
        const actor = e.actorId ? await ctx.db.get(e.actorId) : null;
        return {
          _id: e._id,
          at: e._creationTime,
          action: e.action,
          actor: actor ? firstName(actor.name) : "ops (CLI)",
          detail: e.detail,
        };
      }),
    );
  },
});
