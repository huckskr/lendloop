import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";

type ClerkEmail = { id: string; email_address: string; verification?: { status?: string } | null };
type ClerkUser = {
  first_name?: string | null;
  last_name?: string | null;
  username?: string | null;
  primary_email_address_id?: string | null;
  email_addresses?: ClerkEmail[];
};

/**
 * Reads the signed-in user's name and primary email from Clerk's Backend API.
 * The user id comes from the verified JWT subject, never from the client, and only
 * the fields we need (name, email, verified flag) are kept.
 */
export const syncProfile = internalAction({
  args: { userId: v.id("users"), clerkUserId: v.string() },
  handler: async (ctx, { userId, clerkUserId }) => {
    const secret = process.env.CLERK_SECRET_KEY;
    if (!secret) return;
    const res = await fetch(`https://api.clerk.com/v1/users/${encodeURIComponent(clerkUserId)}`, {
      headers: { Authorization: `Bearer ${secret}` },
    });
    if (!res.ok) {
      console.warn(`Clerk profile sync failed with HTTP ${res.status}`);
      return;
    }
    const u = (await res.json()) as ClerkUser;
    const primary = u.email_addresses?.find((e) => e.id === u.primary_email_address_id);
    const name = [u.first_name, u.last_name].filter(Boolean).join(" ").trim() || u.username || undefined;
    await ctx.runMutation(internal.users.applyClerkProfile, {
      userId,
      name,
      email: primary?.email_address,
      emailVerified: primary?.verification?.status === "verified",
    });
  },
});
