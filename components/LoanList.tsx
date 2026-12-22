"use client";

import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import { ACTIVITY_LABELS, timeAgo } from "@/lib/labels";

type LoanRow = FunctionReturnType<typeof api.loans.myRequests>[number];
export type LoanAction = { label: string; danger?: boolean; when: (l: LoanRow) => boolean; run: (l: LoanRow) => void };

export function LoanList({ loans, empty, actions = [] }: { loans: LoanRow[] | undefined; empty: string; actions?: LoanAction[] }) {
  if (loans === undefined) return <p className="muted">Loading…</p>;
  if (loans.length === 0) return <p className="muted">{empty}</p>;
  return (
    <ul className="list">
      {loans.map((l) => (
        <li key={l._id} className="card loan">
          <div>
            <strong>{l.tool?.name ?? "Removed tool"}</strong>{" "}
            <span className={`status status-${l.overdue ? "overdue" : l.status}`}>{l.overdue ? "overdue" : l.status}</span>
            <div className="muted small">
              {l.startDate} → {l.endDate}
              {l.borrower && <> · borrower: {l.borrower}</>}
              {l.lender && <> · lender: {l.lender}</>}
            </div>
            {l.activity.length > 0 && (
              <div className="activity small">
                {ACTIVITY_LABELS[l.activity[0].kind] ?? l.activity[0].kind} {timeAgo(l.activity[0].at)}
              </div>
            )}
          </div>
          <div className="row">
            {actions.filter((a) => a.when(l)).map((a) => (
              <button key={a.label} className={`btn ${a.danger ? "btn-danger" : ""}`} onClick={() => a.run(l)}>
                {a.label}
              </button>
            ))}
          </div>
        </li>
      ))}
    </ul>
  );
}
