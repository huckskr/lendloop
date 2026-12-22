export const CATEGORY_LABELS = {
  power_tools: "Power tools",
  hand_tools: "Hand tools",
  garden: "Garden",
  kitchen: "Kitchen",
  camping: "Camping",
  other: "Other",
} as const;

export const CONDITION_LABELS = { new: "New", good: "Good", fair: "Fair", worn: "Worn" } as const;

export type Category = keyof typeof CATEGORY_LABELS;
export type Condition = keyof typeof CONDITION_LABELS;

export function timeAgo(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}

export const ACTIVITY_LABELS: Record<string, string> = {
  notification_sent: "Notification sent",
  notification_failed: "Notification failed",
  notification_skipped: "Notification skipped (automation off)",
  reminder_sent: "Reminder sent",
  reminder_failed: "Reminder failed",
};

export function errorMessage(e: unknown): string {
  const data = (e as { data?: { message?: string } })?.data;
  if (data?.message) return data.message;
  return "Something went wrong. Please try again.";
}
