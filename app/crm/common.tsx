import { useMemo, useState } from "react";
import { CalendarRange, Download } from "lucide-react";
import { useI18n } from "~/i18n";
import type { LeadSource, LeadStatus, PaymentStatus } from "~/lib/constants";
import { dayKey, formatDate, intlLocale } from "~/lib/format";
import { can as canDo } from "~/lib/permissions";
import { rangeForDays, rangeForPeriod, type Bucket, type DateRange } from "~/lib/stats";
import type { Staff } from "~/lib/types";
import { Badge } from "~/ui";
import { PAYMENT_TONE, SOURCE_TONE, STATUS_TONE } from "./api";
import { useCrm } from "./store";

export function StatusBadge({ status }: { status: LeadStatus }) {
  const { t } = useI18n();
  return (
    <Badge tone={STATUS_TONE[status]} dot>
      {t(`crm.status.${status}`)}
    </Badge>
  );
}

export function SourceBadge({ source }: { source: LeadSource }) {
  const { t } = useI18n();
  return <Badge tone={SOURCE_TONE[source]}>{t(`crm.source.${source}`)}</Badge>;
}

export function PaymentBadge({ status }: { status: PaymentStatus }) {
  const { t } = useI18n();
  return <Badge tone={PAYMENT_TONE[status]}>{t(`crm.payment.${status}`)}</Badge>;
}

export function useStaffName() {
  const { staffById } = useCrm();
  const { t } = useI18n();
  return (id: string | null | undefined) => (id ? (staffById.get(id)?.name ?? t("crm.common.formerEmployee")) : t("crm.common.unassigned"));
}

/** Employees who can own leads (everyone except accountants), active first. */
export function useLeadOwners(includeInactive = false): Staff[] {
  const { data } = useCrm();
  return useMemo(
    () =>
      data.staff
        .filter((s) => canDo(s, "leads.view") && (includeInactive || s.isActive))
        .sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.name.localeCompare(b.name)),
    [data.staff, includeInactive],
  );
}

export function StaffSelect({
  value,
  onChange,
  allowNone,
  noneLabel,
  includeAll,
  className,
  name,
  required,
}: {
  value: string;
  onChange: (value: string) => void;
  allowNone?: boolean;
  noneLabel?: string;
  includeAll?: boolean;
  className?: string;
  name?: string;
  required?: boolean;
}) {
  const { t } = useI18n();
  const owners = useLeadOwners();
  return (
    <select name={name} required={required} className={className ?? "input"} value={value} onChange={(e) => onChange(e.target.value)}>
      {includeAll && <option value="">{t("crm.filters.allEmployees")}</option>}
      {allowNone && <option value="none">{noneLabel ?? t("crm.common.unassigned")}</option>}
      {!includeAll && !allowNone && <option value="">{t("crm.common.choose")}</option>}
      {owners.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name}
          {s.role !== "sales" ? ` · ${t(`crm.role.${s.role}`)}` : ""}
        </option>
      ))}
    </select>
  );
}

// ── Date range ──────────────────────────────────────────────────────────────
export type RangePreset = "today" | "7d" | "30d" | "90d" | "month" | "year" | "custom";

export function presetRange(preset: RangePreset, now = new Date()): DateRange {
  switch (preset) {
    case "today":
      return rangeForPeriod("day", now);
    case "7d":
      return rangeForDays(7, now);
    case "30d":
      return rangeForDays(30, now);
    case "90d":
      return rangeForDays(90, now);
    case "month":
      return rangeForPeriod("month", now);
    case "year":
      return { from: `${now.getFullYear()}-01-01`, to: dayKey(now) };
    default:
      return rangeForDays(30, now);
  }
}

export function bucketFor(range: DateRange): Bucket {
  const days = (new Date(range.to).getTime() - new Date(range.from).getTime()) / 86_400_000 + 1;
  return days <= 45 ? "day" : days <= 200 ? "week" : "month";
}

export function useDateRange(initial: RangePreset = "30d") {
  const [preset, setPreset] = useState<RangePreset>(initial);
  const [custom, setCustom] = useState<DateRange>(() => presetRange("30d"));
  const range = preset === "custom" ? custom : presetRange(preset);
  return { preset, setPreset, custom, setCustom, range };
}

export function DateRangeControl({ state }: { state: ReturnType<typeof useDateRange> }) {
  const { t } = useI18n();
  const { preset, setPreset, custom, setCustom } = state;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="relative">
        <span className="sr-only">{t("crm.filters.period")}</span>
        <CalendarRange className="absolute start-3 top-1/2 -translate-y-1/2 size-4 text-navy-400 pointer-events-none" />
        <select className="input h-9 ps-9 w-auto min-w-44" value={preset} onChange={(e) => setPreset(e.target.value as RangePreset)}>
          {(["today", "7d", "30d", "90d", "month", "year", "custom"] as RangePreset[]).map((p) => (
            <option key={p} value={p}>
              {t(`crm.filters.range.${p}`)}
            </option>
          ))}
        </select>
      </label>
      {preset === "custom" && (
        <span className="flex items-center gap-1.5">
          <input type="date" className="input h-9 w-auto" value={custom.from} max={custom.to} onChange={(e) => e.target.value && setCustom({ ...custom, from: e.target.value })} aria-label={t("crm.filters.from")} />
          <span className="muted">→</span>
          <input type="date" className="input h-9 w-auto" value={custom.to} min={custom.from} onChange={(e) => e.target.value && setCustom({ ...custom, to: e.target.value })} aria-label={t("crm.filters.to")} />
        </span>
      )}
    </div>
  );
}

export function rangeLabel(range: DateRange, locale: Parameters<typeof formatDate>[1]) {
  return range.from === range.to ? formatDate(range.from, locale) : `${formatDate(range.from, locale)} – ${formatDate(range.to, locale)}`;
}

/** Downloads a CSV report from the server (which applies the same permissions). */
export function ExportButton({ report, range, label }: { report: string; range?: DateRange; label?: string }) {
  const { t } = useI18n();
  const query = range ? `?from=${range.from}&to=${range.to}` : "";
  return (
    <a className="btn btn-secondary btn-sm h-9 no-print" href={`/api/export/${report}${query}`} download>
      <Download className="size-4" />
      {label ?? t("crm.common.exportCsv")}
    </a>
  );
}

/** "12 min", "3 h 5 min", "2 d". */
export function formatMinutes(minutes: number | null | undefined, t: (key: string, p?: Record<string, string | number>) => string) {
  if (minutes === null || minutes === undefined) return "—";
  if (minutes < 60) return t("crm.time.minutes", { n: Math.max(0, Math.round(minutes)) });
  if (minutes < 24 * 60) return t("crm.time.hours", { h: Math.floor(minutes / 60), m: Math.round(minutes % 60) });
  return t("crm.time.days", { n: Math.round(minutes / 1440) });
}

export const percent = (value: number | null | undefined) => (value === null || value === undefined ? "—" : `${Math.round(value * 100)}%`);

/** The snapshot shaped for the pure statistics functions in ~/lib/stats. */
export function useAnalyticsInput() {
  const { data } = useCrm();
  return useMemo(
    () => ({
      staff: data.staff,
      leads: data.leads,
      followups: data.followups,
      interactions: data.interactions,
      sales: data.sales,
      assignments: data.assignments,
      courses: data.courses,
      scoring: data.settings.scoring,
    }),
    [data],
  );
}

/** "3 Dec", "w/c 1 Dec" or "Dec 2026" for a chart bucket key. */
export function bucketLabel(key: string, bucket: Bucket, locale: Parameters<typeof formatDate>[1]) {
  const intl = intlLocale(locale);
  if (bucket === "month") return new Intl.DateTimeFormat(intl, { month: "short", year: "2-digit" }).format(new Date(`${key}-15T12:00:00`));
  return new Intl.DateTimeFormat(intl, { day: "numeric", month: "short" }).format(new Date(`${key}T12:00:00`));
}

export function useCourseName() {
  const { courseById } = useCrm();
  const { t, locale } = useI18n();
  return (id: string | null | undefined) => {
    const course = id ? courseById.get(id) : undefined;
    if (!course) return id ? t("crm.common.removedCourse") : t("crm.lead.courseUnknown");
    return locale === "ar" && course.nameAr ? course.nameAr : course.name;
  };
}
