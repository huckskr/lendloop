"use client";

import { useState } from "react";
import { CATEGORY_LABELS, CONDITION_LABELS, type Category, type Condition } from "@/lib/labels";

export type ToolInput = { name: string; category: Category; condition: Condition; description: string };

export function ToolForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial?: ToolInput;
  submitLabel: string;
  onSubmit: (v: ToolInput) => Promise<void>;
  onCancel?: () => void;
}) {
  const [v, setV] = useState<ToolInput>(
    initial ?? { name: "", category: "power_tools", condition: "good", description: "" },
  );
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await onSubmit(v);
          if (!initial) setV({ name: "", category: v.category, condition: "good", description: "" });
        } finally {
          setBusy(false);
        }
      }}
    >
      <input required maxLength={80} placeholder="Tool name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
      <select value={v.category} onChange={(e) => setV({ ...v, category: e.target.value as Category })}>
        {Object.entries(CATEGORY_LABELS).map(([k, l]) => (
          <option key={k} value={k}>{l}</option>
        ))}
      </select>
      <select value={v.condition} onChange={(e) => setV({ ...v, condition: e.target.value as Condition })}>
        {Object.entries(CONDITION_LABELS).map(([k, l]) => (
          <option key={k} value={k}>{l}</option>
        ))}
      </select>
      <textarea maxLength={500} placeholder="Short description" value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />
      <div className="row">
        <button className="btn btn-primary" disabled={busy}>{submitLabel}</button>
        {onCancel && <button type="button" className="btn" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}
