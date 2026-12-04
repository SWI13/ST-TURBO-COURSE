import type { TFunction } from "~/i18n";
import type { Locale } from "~/lib/constants";
import { formatDateTime, formatDzd } from "~/lib/format";
import type { Activity } from "~/lib/types";

/** Localised one-line detail for an audit entry, built from its structured metadata. */
export function activityText(entry: Activity, t: TFunction, locale: Locale, staffName: (id: string | null) => string): string {
  const m = entry.meta ?? {};
  const s = (key: string) => (typeof m[key] === "string" ? (m[key] as string) : "");
  const n = (key: string) => (typeof m[key] === "number" ? (m[key] as number) : 0);
  const status = (key: string) => (s(key) ? t(`crm.status.${s(key)}`) : "—");
  switch (entry.action) {
    case "lead_created":
      return t("crm.activity.text.lead_created", { source: t(`crm.source.${s("source") || "manual"}`) });
    case "lead_duplicate":
      return t("crm.activity.text.lead_duplicate", { source: t(`crm.source.${s("source") || "manual"}`) });
    case "message_in":
    case "message_out":
      return t(`crm.activity.text.${entry.action}`, { preview: s("preview") });
    case "lead_assigned":
    case "lead_transferred":
      if (!s("to")) return t("crm.activity.text.unassigned", { from: s("fromName") || "—" });
      return (
        (s("from")
          ? t("crm.activity.text.transferred", { from: s("fromName") || staffName(s("from")), to: s("toName") || staffName(s("to")) })
          : t("crm.activity.text.assigned", { name: s("toName") || staffName(s("to")) })) +
        (s("kind") === "auto" ? ` · ${t("crm.assignKind.auto")}` : "") +
        (s("reason") ? ` · ${s("reason")}` : "")
      );
    case "status_changed":
      return t("crm.activity.text.status_changed", { from: status("from"), to: status("to") });
    case "lead_lost":
      return t("crm.activity.text.lead_lost", { reason: t(`crm.lost.${s("reason") || "other"}`) }) + (s("note") ? ` · ${s("note")}` : "");
    case "lead_reactivated":
      return t("crm.activity.text.lead_reactivated", { reason: s("reason") });
    case "interaction_logged":
      return t("crm.activity.text.interaction", { channel: t(`crm.channel.${s("channel")}`), outcome: t(`crm.outcome.${s("outcome")}`) });
    case "followup_scheduled":
      return t("crm.activity.text.followup_scheduled", { date: formatDateTime(s("dueAt"), locale), name: s("assigneeName") });
    case "followup_completed":
      return t(m.onTime ? "crm.activity.text.followup_done_on_time" : "crm.activity.text.followup_done_late", {
        outcome: t(`crm.outcome.${s("outcome")}`),
      });
    case "followup_rescheduled":
      return t("crm.activity.text.followup_rescheduled", { date: formatDateTime(s("to"), locale) }) + (s("reason") ? ` · ${s("reason")}` : "");
    case "followup_cancelled":
      return t("crm.activity.text.followup_cancelled", { reason: s("reason") });
    case "sale_created":
      return t("crm.activity.text.sale_created", { closer: staffName(s("closerId")), amount: formatDzd(n("amountDzd"), locale) });
    case "sale_verified":
      return t("crm.activity.text.sale_verified", { closer: staffName(s("closerId")) });
    case "sale_attribution_corrected":
      return t("crm.activity.text.sale_corrected", { from: staffName(s("from")), to: staffName(s("to")), reason: s("reason") });
    case "sale_cancelled":
      return t("crm.activity.text.sale_cancelled", { reason: s("reason") });
    case "payment_recorded":
      return t(s("kind") === "refund" ? "crm.activity.text.refund" : "crm.activity.text.payment", {
        amount: formatDzd(n("amountDzd"), locale),
        method: t(`crm.method.${s("method") || "cash"}`),
      });
    case "lead_updated":
    case "settings_updated":
      return Array.isArray(m.fields) ? t("crm.activity.text.fields", { fields: (m.fields as string[]).join(", ") }) : entry.description;
    default:
      return entry.description;
  }
}
