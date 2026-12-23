import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";
import { signPayload } from "./lib/hmac";

const ALICE = { name: "Alice Lender", email: "alice@example.com", subject: "alice", emailVerified: true };
const BOB = { name: "Bob Borrower", email: "bob@example.com", subject: "bob", emailVerified: true };
const CAROL = { name: "Carol Admin", email: "carol@example.com", subject: "carol", emailVerified: true };

function isoDay(offsetDays: number) {
  return new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

async function setup() {
  process.env.ADMIN_EMAILS = "carol@example.com";
  const t = convexTest(schema, modules);
  const alice = t.withIdentity(ALICE);
  const bob = t.withIdentity(BOB);
  const carol = t.withIdentity(CAROL);
  for (const u of [alice, bob, carol]) await u.mutation(api.users.store, {});
  const toolId = await alice.mutation(api.tools.create, {
    name: "Cordless drill",
    category: "power_tools",
    condition: "good",
    description: "18V, two batteries",
  });
  return { t, alice, bob, carol, toolId };
}

beforeEach(() => {
  vi.useFakeTimers();
  delete process.env.N8N_LOAN_EVENTS_WEBHOOK_URL;
  delete process.env.CONVEX_TO_N8N_SECRET;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("public listing", () => {
  it("shows only name and category, hides tools on loan or removed", async () => {
    const { t, alice, bob, toolId } = await setup();
    const pub = await t.query(api.tools.listPublic, {});
    expect(pub).toEqual([{ _id: toolId, name: "Cordless drill", category: "power_tools" }]);

    const loanId = await bob.mutation(api.loans.request, { toolId, startDate: isoDay(0), endDate: isoDay(2) });
    await alice.mutation(api.loans.approve, { loanId });
    expect(await t.query(api.tools.listPublic, {})).toEqual([]);
  });

  it("requires sign-in for the full browse view", async () => {
    const { t } = await setup();
    await expect(t.query(api.tools.listForBorrowers, {})).rejects.toThrow(/Sign in/);
  });
});

describe("listing ownership (RBAC in Convex)", () => {
  it("lets only the owner edit or delete; admin can remove any listing", async () => {
    const { bob, alice, carol, toolId } = await setup();
    const edit = { toolId, name: "Hacked", category: "garden" as const, condition: "worn" as const, description: "" };
    await expect(bob.mutation(api.tools.update, edit)).rejects.toThrow(/own listings/);
    await expect(bob.mutation(api.tools.remove, { toolId })).rejects.toThrow(/own listings/);
    await expect(bob.mutation(api.tools.adminRemove, { toolId })).rejects.toThrow(/Admins only/);
    await alice.mutation(api.tools.update, { ...edit, name: "Drill (18V)" });
    await carol.mutation(api.tools.adminRemove, { toolId });
    expect(await alice.query(api.tools.myListings, {})).toEqual([]);
  });

  it("restricts admin-only data and trusted-lender flag", async () => {
    const { bob, carol } = await setup();
    await expect(bob.query(api.loans.adminListAll, {})).rejects.toThrow(/Admins only/);
    await expect(bob.query(api.users.listLenders, {})).rejects.toThrow(/Admins only/);
    const lenders = await carol.query(api.users.listLenders, {});
    expect(lenders).toHaveLength(1);
    expect(lenders[0]).not.toHaveProperty("email");
    await expect(bob.mutation(api.users.setTrustedLender, { userId: lenders[0]._id, trusted: true })).rejects.toThrow(
      /Admins only/,
    );
    await carol.mutation(api.users.setTrustedLender, { userId: lenders[0]._id, trusted: true });
    const rows = await bob.query(api.tools.listForBorrowers, {});
    expect(rows[0].lender).toEqual({ firstName: "Alice", trusted: true });
  });

  it("does not make an unverified email an admin", async () => {
    process.env.ADMIN_EMAILS = "eve@example.com";
    const t = convexTest(schema, modules);
    const eve = t.withIdentity({ name: "Eve", email: "eve@example.com", subject: "eve", emailVerified: false });
    await eve.mutation(api.users.store, {});
    expect((await eve.query(api.users.me, {}))?.role).toBe("user");
  });
});

describe("loan lifecycle", () => {
  it("validates requests", async () => {
    const { alice, bob, toolId } = await setup();
    await expect(alice.mutation(api.loans.request, { toolId, startDate: isoDay(1), endDate: isoDay(2) })).rejects.toThrow(
      /own tool/,
    );
    await expect(bob.mutation(api.loans.request, { toolId, startDate: isoDay(-1), endDate: isoDay(2) })).rejects.toThrow(
      /past/,
    );
    await expect(bob.mutation(api.loans.request, { toolId, startDate: isoDay(3), endDate: isoDay(1) })).rejects.toThrow(
      /on or after/,
    );
    await expect(bob.mutation(api.loans.request, { toolId, startDate: isoDay(0), endDate: isoDay(40) })).rejects.toThrow(
      /limited/,
    );
    await bob.mutation(api.loans.request, { toolId, startDate: isoDay(1), endDate: isoDay(2) });
    await expect(bob.mutation(api.loans.request, { toolId, startDate: isoDay(1), endDate: isoDay(2) })).rejects.toThrow(
      /already have a pending/,
    );
  });

  it("only the lender approves/declines/marks returned; only the borrower cancels", async () => {
    const { t, alice, bob, carol, toolId } = await setup();
    const loanId = await bob.mutation(api.loans.request, { toolId, startDate: isoDay(0), endDate: isoDay(1) });
    await expect(bob.mutation(api.loans.approve, { loanId })).rejects.toThrow(/owner/);
    await expect(carol.mutation(api.loans.decline, { loanId })).rejects.toThrow(/owner/);
    await expect(alice.mutation(api.loans.cancel, { loanId })).rejects.toThrow(/borrower/);
    await alice.mutation(api.loans.approve, { loanId });
    await expect(alice.mutation(api.loans.decline, { loanId })).rejects.toThrow(/Can't move/);
    await expect(bob.mutation(api.loans.markReturned, { loanId })).rejects.toThrow(/lender/);
    await alice.mutation(api.loans.markReturned, { loanId });

    expect((await bob.query(api.loans.myRequests, {}))[0]).toMatchObject({ status: "returned", lender: "Alice" });
    expect((await alice.query(api.loans.incoming, {}))[0]).toMatchObject({ status: "returned", borrower: "Bob" });
    expect(await carol.query(api.loans.adminListAll, {})).toHaveLength(1);
    expect(await t.query(api.tools.listPublic, {})).toHaveLength(1);
  });

  it("allows only one active loan per tool", async () => {
    const { t, alice, bob, toolId } = await setup();
    const dan = t.withIdentity({ name: "Dan", email: "dan@example.com", subject: "dan" });
    await dan.mutation(api.users.store, {});
    const l1 = await bob.mutation(api.loans.request, { toolId, startDate: isoDay(0), endDate: isoDay(1) });
    const l2 = await dan.mutation(api.loans.request, { toolId, startDate: isoDay(5), endDate: isoDay(6) });
    await alice.mutation(api.loans.approve, { loanId: l1 });
    await expect(alice.mutation(api.loans.approve, { loanId: l2 })).rejects.toThrow(/already lent out/);
  });

  it("removing a listing declines its pending requests", async () => {
    const { alice, bob, toolId } = await setup();
    await bob.mutation(api.loans.request, { toolId, startDate: isoDay(0), endDate: isoDay(1) });
    await alice.mutation(api.tools.remove, { toolId });
    expect((await bob.query(api.loans.myRequests, {}))[0].status).toBe("declined");
  });
});

describe("Convex -> n8n notification", () => {
  it("sends a signed, minimal payload to the lender and records it once", async () => {
    process.env.N8N_LOAN_EVENTS_WEBHOOK_URL = "https://n8n.example/webhook/lendloop-loan-events";
    process.env.CONVEX_TO_N8N_SECRET = "test-secret";
    const calls: { headers: Record<string, string>; body: string }[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      calls.push({ headers: init.headers as Record<string, string>, body: init.body as string });
      return new Response("ok", { status: 200 });
    });
    const { t, bob, toolId } = await setup();
    const loanId = await bob.mutation(api.loans.request, { toolId, startDate: isoDay(0), endDate: isoDay(1) });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(calls).toHaveLength(1);
    const { headers, body } = calls[0];
    const payload = JSON.parse(body);
    expect(payload).toMatchObject({
      event: "loan.requested",
      eventId: `${loanId}:loan.requested`,
      recipient: { firstName: "Alice", email: "alice@example.com" },
      counterpartyFirstName: "Bob",
      tool: { name: "Cordless drill" },
    });
    expect(body).not.toContain("bob@example.com"); // the borrower's email is not shared with the lender's notification
    expect(headers["x-lendloop-signature"]).toBe(
      await signPayload("test-secret", `${headers["x-lendloop-timestamp"]}.${body}`),
    );

    // A duplicate run of the same event (e.g. retry) does not send twice.
    await t.action(internal.notify.sendLoanEvent, { loanId, event: "loan.requested", attempt: 1 });
    expect(calls).toHaveLength(1);
    const row = (await bob.query(api.loans.myRequests, {}))[0];
    expect(row.activity.map((a) => a.kind)).toEqual(["notification_sent"]);
  });

  it("retries with backoff and records a visible failure after the last attempt", async () => {
    process.env.N8N_LOAN_EVENTS_WEBHOOK_URL = "https://n8n.example/webhook/lendloop-loan-events";
    process.env.CONVEX_TO_N8N_SECRET = "test-secret";
    let n = 0;
    vi.stubGlobal("fetch", async () => {
      n++;
      return new Response("down", { status: 503 });
    });
    const { t, bob, toolId } = await setup();
    await bob.mutation(api.loans.request, { toolId, startDate: isoDay(0), endDate: isoDay(1) });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(n).toBe(5);
    const row = (await bob.query(api.loans.myRequests, {}))[0];
    expect(row.activity.map((a) => a.kind)).toEqual(["notification_failed"]);
  });
});

describe("n8n -> Convex HTTP endpoints", () => {
  const SECRET = "inbound-secret";
  async function signed(method: string, path: string, body = "") {
    const ts = Math.floor(Date.now() / 1000).toString();
    return {
      "x-lendloop-timestamp": ts,
      "x-lendloop-signature": await signPayload(SECRET, `${ts}.${method}.${path}.${body}`),
    };
  }

  async function overdueSetup() {
    process.env.N8N_TO_CONVEX_SECRET = SECRET;
    const s = await setup();
    const loanId = await s.bob.mutation(api.loans.request, { toolId: s.toolId, startDate: isoDay(0), endDate: isoDay(1) });
    await s.alice.mutation(api.loans.approve, { loanId });
    vi.setSystemTime(Date.now() + 4 * 86_400_000); // three days past the end date
    return { ...s, loanId };
  }

  it("rejects unsigned, tampered and stale requests", async () => {
    const { t } = await overdueSetup();
    expect((await t.fetch("/automation/overdue-loans", { method: "GET" })).status).toBe(401);
    const h = await signed("GET", "/automation/overdue-loans");
    expect(
      (await t.fetch("/automation/overdue-loans", { headers: { ...h, "x-lendloop-signature": "v1=00" } })).status,
    ).toBe(401);
    vi.setSystemTime(Date.now() + 10 * 60_000);
    expect((await t.fetch("/automation/overdue-loans", { headers: h })).status).toBe(401);
  });

  it("lists overdue loans with minimal fields and records reminders idempotently", async () => {
    const { t, loanId, bob } = await overdueSetup();
    const res = await t.fetch("/automation/overdue-loans", { headers: await signed("GET", "/automation/overdue-loans") });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.loans).toHaveLength(1);
    expect(data.loans[0]).toMatchObject({
      loanId,
      remindedToday: false,
      borrower: { firstName: "Bob", email: "bob@example.com" },
      toolName: "Cordless drill",
      daysOverdue: 3,
    });
    expect(JSON.stringify(data)).not.toContain("alice");

    const body = JSON.stringify({ loanId, reminderDate: data.today, status: "sent", channel: "mock" });
    const post = async () =>
      t.fetch("/automation/reminder-status", {
        method: "POST",
        headers: { "content-type": "application/json", ...(await signed("POST", "/automation/reminder-status", body)) },
        body,
      });
    expect(await (await post()).json()).toMatchObject({ ok: true, duplicate: false });
    expect(await (await post()).json()).toMatchObject({ ok: true, duplicate: true });

    const again = await (
      await t.fetch("/automation/overdue-loans", { headers: await signed("GET", "/automation/overdue-loans") })
    ).json();
    expect(again.loans[0].remindedToday).toBe(true);
    const row = (await bob.query(api.loans.myRequests, {}))[0];
    expect(row.overdue).toBe(true);
    expect(row.activity.filter((a) => a.kind === "reminder_sent")).toHaveLength(1);
  });

  it("rejects a write-back signed for a different path", async () => {
    const { t, loanId } = await overdueSetup();
    const body = JSON.stringify({ loanId, reminderDate: isoDay(0), status: "sent" });
    const res = await t.fetch("/automation/reminder-status", {
      method: "POST",
      headers: await signed("POST", "/automation/other", body),
      body,
    });
    expect(res.status).toBe(401);
  });
});

describe("signature compatibility with n8n", () => {
  it("matches Node's crypto HMAC used in the n8n Code nodes", async () => {
    const { createHmac } = await import("node:crypto");
    const canonical = '1766440000.POST./automation/reminder-status.{"loanId":"x"}';
    expect(await signPayload("s3cret", canonical)).toBe("v1=" + createHmac("sha256", "s3cret").update(canonical).digest("hex"));
  });
});

describe("abuse limits and audit trail", () => {
  it("caps open requests per borrower", async () => {
    const { t, alice, bob } = await setup();
    const ids = [];
    for (let i = 0; i < 6; i++) {
      ids.push(
        await alice.mutation(api.tools.create, { name: `Tool ${i}`, category: "other", condition: "good", description: "" }),
      );
    }
    for (let i = 0; i < 5; i++) await bob.mutation(api.loans.request, { toolId: ids[i], startDate: isoDay(1), endDate: isoDay(2) });
    await expect(bob.mutation(api.loans.request, { toolId: ids[5], startDate: isoDay(1), endDate: isoDay(2) })).rejects.toThrow(
      /at most 5 open requests/,
    );
    expect(t).toBeDefined();
  });

  it("records admin actions and only shows them to admins", async () => {
    const { bob, carol, toolId } = await setup();
    const [lender] = await carol.query(api.users.listLenders, {});
    await carol.mutation(api.users.setTrustedLender, { userId: lender._id, trusted: true });
    await carol.mutation(api.users.setTrustedLender, { userId: lender._id, trusted: true }); // no-op, not logged twice
    await carol.mutation(api.tools.adminRemove, { toolId });
    await expect(bob.query(api.users.auditLog, {})).rejects.toThrow(/Admins only/);
    const log = await carol.query(api.users.auditLog, {});
    expect(log.map((e) => e.action)).toEqual(["listing.removed_by_admin", "lender.trusted", "role.changed"]);
    expect(log[0]).toMatchObject({ actor: "Carol", detail: "Cordless drill" });
  });

  it("seeds local demo data once", async () => {
    const t = convexTest(schema, modules);
    expect(await t.mutation(internal.seed.demo, {})).toEqual({ users: 2, tools: 5 });
    expect(await t.mutation(internal.seed.demo, {})).toEqual({ skipped: "already seeded" });
    expect(await t.query(api.tools.listPublic, {})).toHaveLength(5);
  });
});

describe("profile sync from Clerk's Backend API", () => {
  beforeEach(() => {
    vi.stubEnv("ADMIN_EMAILS", "zoe@example.com");
    vi.stubEnv("CLERK_SECRET_KEY", "sk_test_dummy");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  function clerkUser(verified: boolean) {
    return {
      first_name: "Zoe",
      last_name: "Park",
      primary_email_address_id: "em_1",
      email_addresses: [
        { id: "em_0", email_address: "old@example.com", verification: { status: "verified" } },
        { id: "em_1", email_address: "Zoe@Example.com", verification: { status: verified ? "verified" : "unverified" } },
      ],
    };
  }

  it("fills name and email when the session token has neither, and bootstraps a verified admin", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(clerkUser(true)), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const t = convexTest(schema, modules);
    const zoe = t.withIdentity({ subject: "user_zoe" });
    await zoe.mutation(api.users.store, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.clerk.com/v1/users/user_zoe");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk_test_dummy");
    expect(await zoe.query(api.users.me, {})).toMatchObject({ name: "Zoe Park", role: "admin" });
    const log = await zoe.query(api.users.auditLog, {});
    expect(log[0]).toMatchObject({ action: "role.changed" });

    // A second sign-in within the hour does not call Clerk again and keeps the synced profile.
    await zoe.mutation(api.users.store, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await zoe.query(api.users.me, {})).toMatchObject({ name: "Zoe Park" });
    vi.useRealTimers();
  });

  it("does not grant admin when Clerk reports the email as unverified", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(clerkUser(false)), { status: 200 })));
    const t = convexTest(schema, modules);
    const zoe = t.withIdentity({ subject: "user_zoe" });
    await zoe.mutation(api.users.store, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await zoe.query(api.users.me, {})).toMatchObject({ name: "Zoe Park", role: "user" });
    vi.useRealTimers();
  });
});
