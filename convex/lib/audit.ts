import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";

/** Records a privileged action. Called inside the same transaction as the change itself. */
export async function audit(
  ctx: MutationCtx,
  entry: {
    actorId?: Id<"users">;
    action: Doc<"auditLog">["action"];
    targetType: Doc<"auditLog">["targetType"];
    targetId: string;
    detail?: string;
  },
) {
  await ctx.db.insert("auditLog", { ...entry, detail: entry.detail?.slice(0, 200) });
}
