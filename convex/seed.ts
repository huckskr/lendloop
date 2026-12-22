import { internalMutation } from "./_generated/server";

/**
 * Local demo data: `npx convex run seed:demo`. Internal, so no client can call it.
 * Seeded neighbours have fake identities and can't sign in; sign in yourself to borrow from them.
 */
export const demo = internalMutation({
  args: {},
  handler: async (ctx) => {
    const existing = await ctx.db.query("users").withIndex("by_token", (q) => q.eq("tokenIdentifier", "seed|maya")).unique();
    if (existing) return { skipped: "already seeded" };
    const maya = await ctx.db.insert("users", { tokenIdentifier: "seed|maya", name: "Maya Demo", email: "maya@example.com", role: "user", trustedLender: true });
    const omar = await ctx.db.insert("users", { tokenIdentifier: "seed|omar", name: "Omar Demo", email: "omar@example.com", role: "user", trustedLender: false });
    const tools = [
      { ownerId: maya, name: "Cordless drill (18V)", category: "power_tools", condition: "good", description: "Two batteries and a bit set." },
      { ownerId: maya, name: "Hedge trimmer", category: "garden", condition: "fair", description: "Electric, 10 m cable." },
      { ownerId: omar, name: "4-person tent", category: "camping", condition: "good", description: "Packs down small. Pegs included." },
      { ownerId: omar, name: "Stand mixer", category: "kitchen", condition: "new", description: "Dough hook and whisk." },
      { ownerId: omar, name: "Socket wrench set", category: "hand_tools", condition: "worn", description: "Metric, 8-19 mm." },
    ] as const;
    for (const t of tools) await ctx.db.insert("tools", { ...t });
    return { users: 2, tools: tools.length };
  },
});
