import type en from "@turbotemplate/i18n/messages/en.json";

export const documentTypes = {
  "Cover page": "CoverPage",
  "Table of contents": "TableOfContents",
  Narrative: "Narrative",
  Financial: "Financial",
  Legal: "Legal",
  "Plain language": "PlainLanguage",
  Planning: "Planning",
  Research: "Research",
  "Technical content": "TechnicalContent",
  Visual: "Visual",
} satisfies Record<string, keyof typeof en.dashboard>;

export const documentStatuses = {
  "Not Started": "NotStarted",
  "In Process": "InProcess",
  Done: "Done",
} satisfies Record<string, keyof typeof en.dashboard>;

const dashboardLabels: Record<string, keyof typeof en.dashboard> = {
  ...documentTypes,
  ...documentStatuses,
  type: "Type",
  status: "Status",
  target: "Target",
  limit: "Limit",
  reviewer: "Reviewer",
  header: "Header",
};
export function dashboardKey(value: string): keyof typeof en.dashboard {
  return dashboardLabels[value] ?? "Unknown";
}
const statuses: Record<string, keyof typeof en.billing> = {
  active: "active",
  inactive: "inactive",
  trialing: "trialing",
  past_due: "past_due",
  unpaid: "unpaid",
  incomplete: "incomplete",
  incomplete_expired: "incomplete_expired",
  canceled: "subscriptionCanceled",
  paid: "paid",
  open: "open",
  draft: "draft",
  void: "void",
  uncollectible: "uncollectible",
};
export function billingStatusKey(value: string): keyof typeof en.billing {
  return statuses[value] ?? "unknown";
}
export function billingIntervalKey(value: string | undefined) {
  switch (value) {
    case "day":
    case "week":
    case "month":
    case "year":
      return value;
    default:
      return "period";
  }
}
