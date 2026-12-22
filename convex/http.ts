import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { verifySignature } from "./lib/hmac";

const http = httpRouter();

const json = (status: number, data: unknown) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

async function verify(request: Request, body: string) {
  const path = new URL(request.url).pathname;
  return await verifySignature({
    secret: process.env.N8N_TO_CONVEX_SECRET,
    timestamp: request.headers.get("x-lendloop-timestamp"),
    signature: request.headers.get("x-lendloop-signature"),
    canonical: (ts) => `${ts}.${request.method}.${path}.${body}`,
  });
}

/** n8n daily workflow: list overdue loans. Signed GET (empty body). */
http.route({
  path: "/automation/overdue-loans",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const check = await verify(request, "");
    if (!check.ok) {
      console.warn(`[http] rejected overdue-loans: ${check.reason}`);
      return json(401, { error: "unauthorized" });
    }
    const result = await ctx.runQuery(internal.automation.overdueLoans, {});
    return json(200, result);
  }),
});

/** n8n write-back: reminder status, idempotent on (loanId, reminderDate). */
http.route({
  path: "/automation/reminder-status",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const body = await request.text();
    if (body.length > 10_000) return json(413, { error: "too large" });
    const check = await verify(request, body);
    if (!check.ok) {
      console.warn(`[http] rejected reminder-status: ${check.reason}`);
      return json(401, { error: "unauthorized" });
    }
    let data: { loanId?: unknown; reminderDate?: unknown; status?: unknown; channel?: unknown };
    try {
      data = JSON.parse(body);
    } catch {
      return json(400, { error: "invalid json" });
    }
    if (
      typeof data.loanId !== "string" ||
      typeof data.reminderDate !== "string" ||
      (data.status !== "sent" && data.status !== "failed") ||
      (data.channel !== undefined && typeof data.channel !== "string")
    ) {
      return json(400, { error: "invalid body" });
    }
    const result = await ctx.runMutation(internal.automation.recordReminder, {
      loanId: data.loanId,
      reminderDate: data.reminderDate,
      status: data.status,
      channel: data.channel as string | undefined,
    });
    return json(result.ok ? 200 : 422, result);
  }),
});

export default http;
