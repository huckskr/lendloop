"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { Header } from "@/components/Header";
import { LoanList } from "@/components/LoanList";
import { ToolForm } from "@/components/ToolForm";
import { useStoreUser } from "@/components/useStoreUser";
import { CATEGORY_LABELS, CONDITION_LABELS, errorMessage, timeAgo, type Category } from "@/lib/labels";

const AUDIT_LABELS: Record<string, string> = {
  "listing.removed_by_admin": "Listing removed",
  "lender.trusted": "Marked Trusted Lender",
  "lender.untrusted": "Trusted Lender removed",
  "role.changed": "Role changed",
};

type Tab = "browse" | "listings" | "requests" | "incoming" | "admin";

export default function Dashboard() {
  const { isLoading, me, error } = useStoreUser();
  const [tab, setTab] = useState<Tab>("browse");
  const incomingLoans = useQuery(api.loans.incoming, me ? {} : "skip");
  const pendingIncoming = incomingLoans?.filter((l) => l.status === "pending").length ?? 0;
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  // Wraps every mutation so server-side rule violations show up as a friendly message.
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn();
      if (ok) setNotice({ kind: "ok", text: ok });
    } catch (e) {
      setNotice({ kind: "error", text: errorMessage(e) });
    }
  };

  const tabs: [Tab, string, number?][] = [
    ["browse", "All tools"],
    ["listings", "My listings"],
    ["requests", "My requests"],
    ["incoming", "Incoming requests", pendingIncoming],
  ];
  if (me?.role === "admin") tabs.push(["admin", "Admin"]);

  return (
    <>
      <Header />
      <main className="container" style={{ paddingBottom: 48 }}>
        {error ? (
          <div className="notice notice-error">{error}</div>
        ) : isLoading || !me ? (
          <p className="muted">Loading…</p>
        ) : (
          <>
            <div className="dash-head">
              <h1>
                Hi {me.name.split(" ")[0]}
                {me.trustedLender && <span className="badge">Trusted Lender</span>}
                {me.role === "admin" && <span className="badge badge-admin">Admin</span>}
              </h1>
              {pendingIncoming > 0 && (
                <span className="muted small">
                  {pendingIncoming} request{pendingIncoming === 1 ? "" : "s"} waiting for you
                </span>
              )}
            </div>
            <div className="tabs" role="tablist">
              {tabs.map(([key, label, count]) => (
                <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? "tab active" : "tab"} onClick={() => setTab(key)}>
                  {label}
                  {count ? <span className="count">{count}</span> : null}
                </button>
              ))}
            </div>
            {notice && (
              <div role="status" aria-live="polite" className={`notice notice-${notice.kind}`} onClick={() => setNotice(null)}>
                {notice.text}
              </div>
            )}
            {tab === "browse" && <Browse run={run} isAdmin={me.role === "admin"} />}
            {tab === "listings" && <Listings run={run} />}
            {tab === "requests" && <Requests run={run} />}
            {tab === "incoming" && <Incoming run={run} />}
            {tab === "admin" && me.role === "admin" && <Admin run={run} />}
          </>
        )}
      </main>
    </>
  );
}

type Run = (fn: () => Promise<unknown>, ok?: string) => Promise<void>;

function Browse({ run, isAdmin }: { run: Run; isAdmin: boolean }) {
  const [category, setCategory] = useState<Category | "">("");
  const tools = useQuery(api.tools.listForBorrowers, category ? { category } : {});
  const request = useMutation(api.loans.request);
  const adminRemove = useMutation(api.tools.adminRemove);
  const [openFor, setOpenFor] = useState<Id<"tools"> | null>(null);
  const today = new Date().toISOString().slice(0, 10);
  const [dates, setDates] = useState({ start: today, end: today });

  return (
    <section>
      <div className="row" style={{ marginBottom: 14 }}>
        <label className="small muted" htmlFor="cat">Category</label>
        <select id="cat" value={category} onChange={(e) => setCategory(e.target.value as Category | "")}>
          <option value="">All</option>
          {Object.entries(CATEGORY_LABELS).map(([k, l]) => (
            <option key={k} value={k}>{l}</option>
          ))}
        </select>
      </div>
      {tools === undefined ? (
        <p className="muted">Loading…</p>
      ) : tools.length === 0 ? (
        <p className="muted">No tools in this category yet.</p>
      ) : (
        <ul className="grid">
          {tools.map((t) => (
            <li key={t._id} className="card tool-card">
              <span className={`cat-dot cat-${t.category}`} aria-hidden />
              <div className="row between">
                <strong>{t.name}</strong>
                <span className={t.available ? "status status-approved" : "status status-pending"}>
                  {t.available ? "available" : "on loan"}
                </span>
              </div>
              <div className="small muted">
                {CATEGORY_LABELS[t.category]} · {CONDITION_LABELS[t.condition]}
                {t.lender && <> · {t.isMine ? "you" : t.lender.firstName}</>}
                {t.lender?.trusted && <span className="badge">Trusted Lender</span>}
              </div>
              {t.description && <p className="small">{t.description}</p>}
              {!t.isMine && !t.hasPendingRequest && openFor !== t._id && (
                <button className="btn" onClick={() => setOpenFor(t._id)}>Request to borrow</button>
              )}
              {t.hasPendingRequest && <p className="small muted">Request sent, waiting for the owner.</p>}
              {openFor === t._id && (
                <form
                  className="form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    run(async () => {
                      await request({ toolId: t._id, startDate: dates.start, endDate: dates.end });
                      setOpenFor(null);
                    }, "Request sent.");
                  }}
                >
                  <div className="row">
                    <input type="date" required min={today} value={dates.start} onChange={(e) => setDates({ ...dates, start: e.target.value })} />
                    <input type="date" required min={dates.start} value={dates.end} onChange={(e) => setDates({ ...dates, end: e.target.value })} />
                  </div>
                  <div className="row">
                    <button className="btn btn-primary">Send request</button>
                    <button type="button" className="btn" onClick={() => setOpenFor(null)}>Cancel</button>
                  </div>
                </form>
              )}
              {isAdmin && !t.isMine && (
                <button className="btn btn-danger" onClick={() => confirm(`Remove "${t.name}"?`) && run(() => adminRemove({ toolId: t._id }), "Listing removed.")}>
                  Remove listing (admin)
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Listings({ run }: { run: Run }) {
  const tools = useQuery(api.tools.myListings);
  const create = useMutation(api.tools.create);
  const update = useMutation(api.tools.update);
  const remove = useMutation(api.tools.remove);
  const [editing, setEditing] = useState<Id<"tools"> | null>(null);

  return (
    <section className="two-col">
      <div className="panel">
        <h3>List a tool</h3>
        <ToolForm submitLabel="Add listing" onSubmit={(v) => run(() => create(v), "Listing added.")} />
      </div>
      <div>
        <h3>Your listings</h3>
        {tools === undefined ? (
          <p className="muted">Loading…</p>
        ) : tools.length === 0 ? (
          <p className="muted">You haven&apos;t listed anything yet.</p>
        ) : (
          <ul className="list">
            {tools.map((t) =>
              editing === t._id ? (
                <li key={t._id} className="card">
                  <ToolForm
                    initial={{ name: t.name, category: t.category, condition: t.condition, description: t.description }}
                    submitLabel="Save"
                    onCancel={() => setEditing(null)}
                    onSubmit={(v) => run(async () => { await update({ toolId: t._id, ...v }); setEditing(null); }, "Saved.")}
                  />
                </li>
              ) : (
                <li key={t._id} className="card">
                  <div className="row between">
                    <strong>{t.name}</strong>
                    <span className={t.available ? "status status-approved" : "status status-pending"}>{t.available ? "available" : "on loan"}</span>
                  </div>
                  <div className="small muted">{CATEGORY_LABELS[t.category]} · {CONDITION_LABELS[t.condition]}</div>
                  <div className="row">
                    <button className="btn" onClick={() => setEditing(t._id)}>Edit</button>
                    <button className="btn btn-danger" onClick={() => confirm(`Delete "${t.name}"?`) && run(() => remove({ toolId: t._id }), "Listing deleted.")}>Delete</button>
                  </div>
                </li>
              ),
            )}
          </ul>
        )}
      </div>
    </section>
  );
}

function Requests({ run }: { run: Run }) {
  const loans = useQuery(api.loans.myRequests);
  const cancel = useMutation(api.loans.cancel);
  return (
    <LoanList
      loans={loans}
      empty="You haven't asked to borrow anything yet."
      actions={[{ label: "Cancel", danger: true, when: (l) => l.status === "pending", run: (l) => run(() => cancel({ loanId: l._id }), "Request cancelled.") }]}
    />
  );
}

function Incoming({ run }: { run: Run }) {
  const loans = useQuery(api.loans.incoming);
  const approve = useMutation(api.loans.approve);
  const decline = useMutation(api.loans.decline);
  const markReturned = useMutation(api.loans.markReturned);
  return (
    <LoanList
      loans={loans}
      empty="No requests for your tools yet."
      actions={[
        { label: "Approve", when: (l) => l.status === "pending", run: (l) => run(() => approve({ loanId: l._id }), "Approved.") },
        { label: "Decline", danger: true, when: (l) => l.status === "pending", run: (l) => run(() => decline({ loanId: l._id }), "Declined.") },
        { label: "Mark returned", when: (l) => l.status === "approved", run: (l) => run(() => markReturned({ loanId: l._id }), "Marked as returned.") },
      ]}
    />
  );
}

function Admin({ run }: { run: Run }) {
  const loans = useQuery(api.loans.adminListAll);
  const lenders = useQuery(api.users.listLenders);
  const auditLog = useQuery(api.users.auditLog);
  const setTrusted = useMutation(api.users.setTrustedLender);
  return (
    <section className="two-col">
      <div>
        <h3>Lenders</h3>
        {lenders === undefined ? (
          <p className="muted">Loading…</p>
        ) : (
          <ul className="list">
            {lenders.map((u) => (
              <li key={u._id} className="card row between">
                <span>
                  {u.name} <span className="small muted">({u.activeListings} listings)</span>
                  {u.trustedLender && <span className="badge">Trusted Lender</span>}
                </span>
                <button className="btn" onClick={() => run(() => setTrusted({ userId: u._id, trusted: !u.trustedLender }))}>
                  {u.trustedLender ? "Remove trusted" : "Mark trusted"}
                </button>
              </li>
            ))}
          </ul>
        )}
        <h3 style={{ marginTop: 24 }}>Audit log</h3>
        {auditLog === undefined ? (
          <p className="muted">Loading…</p>
        ) : auditLog.length === 0 ? (
          <p className="muted small">No admin actions yet.</p>
        ) : (
          <ul className="list">
            {auditLog.map((e) => (
              <li key={e._id} className="card small">
                <span>
                  <strong>{AUDIT_LABELS[e.action] ?? e.action}</strong>
                  {e.detail && <> · {e.detail}</>}
                </span>
                <span className="muted">
                  by {e.actor} · {timeAgo(e.at)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <h3>All loans</h3>
        <LoanList loans={loans} empty="No loans yet." />
      </div>
    </section>
  );
}
