import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { getCurrentUser, requireAdmin, firstName } from "./lib/auth";

function adminEmails(): string[] {
  return (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

/** Called by the client after sign-in. Upserts the user from the verified JWT claims only. */
export const store = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Called store without authentication");
    const email = identity.email?.toLowerCase();
    const name = identity.name ?? identity.givenName ?? email?.split("@")[0] ?? "Neighbour";
    // Admin bootstrap: only a *verified* email listed in the ADMIN_EMAILS env var can become admin.
    const isBootstrapAdmin = !!email && identity.emailVerified === true && adminEmails().includes(email);

    const existing = await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
      .unique();
    if (existing) {
      const patch: Partial<typeof existing> = {};
      if (existing.name !== name) patch.name = name;
      if (existing.email !== email) patch.email = email;
      if (isBootstrapAdmin && existing.role !== "admin") patch.role = "admin";
      if (Object.keys(patch).length) await ctx.db.patch(existing._id, patch);
      return existing._id;
    }
    return await ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      name,
      email,
      role: isBootstrapAdmin ? "admin" : "user",
      trustedLender: false,
    });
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
    await requireAdmin(ctx);
    const target = await ctx.db.get(userId);
    if (!target) throw new Error("User not found");
    await ctx.db.patch(userId, { trustedLender: trusted });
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
    return { userId: user._id, name: firstName(user.name), role };
  },
});
