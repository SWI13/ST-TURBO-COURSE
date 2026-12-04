import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { Award, Crown, Info, Medal, Trophy } from "lucide-react";
import { api } from "~/crm/api";
import { ChartCard, DataTable, TargetMeter, TrendChart } from "~/crm/charts";
import { formatMinutes, percent, useStaffName } from "~/crm/common";
import { PageBody } from "~/crm/shell";
import { useCrm } from "~/crm/store";
import { useI18n } from "~/i18n";
import { cn, formatDzd, formatNumber, intlLocale } from "~/lib/format";
import type { Achievement, DateRange, EmployeeStats, Period, RankBy } from "~/lib/stats";
import type { Scoring } from "~/lib/constants";
import { Avatar, Badge, EmptyState, PageHeader, Segmented, SkeletonRows } from "~/ui";

type Money = { revenue: number | null; collected: number | null; commission: number | null };
type Row = Omit<EmployeeStats, keyof Money> & Money & {
  rank: number | null;
  achievements: Achievement[];
  target: { sales: { done: number; target: number; ratio: number } | null; revenue: { done: number; target: number; ratio: number } | null } | null;
};
interface Board {
  range: DateRange;
  by: RankBy;
  rows: Row[];
  scoring: Scoring;
}
interface EmployeeHistory {
  history: Array<{ month: string } & Omit<EmployeeStats, keyof Money> & Money>;
  periods: Record<Period, EmployeeStats & { rank: number | null; outOf: number }>;
}

const PERIODS: Period[] = ["day", "week", "month", "all"];
const RANK_BY: RankBy[] = ["points", "conversions", "adjustedConversion", "onTimeRate", "revenue"];
const ACHIEVEMENT_ICON: Record<Achievement, string> = {
  first_sale: "🎓",
  five_in_month: "🔥",
  ten_in_month: "🚀",
  perfect_week: "⏱️",
  fast_responder: "⚡",
  top_closer: "👑",
  target_hit: "🎯",
};

export default function PerformancePage() {
  const { t, locale } = useI18n();
  const { data, can } = useCrm();
  const [params, setParams] = useSearchParams();
  const staffName = useStaffName();
  const period = (PERIODS.includes(params.get("period") as Period) ? params.get("period") : "month") as Period;
  const by = (RANK_BY.includes(params.get("by") as RankBy) ? params.get("by") : "points") as RankBy;
  const focus = params.get("staff") ?? (can("team.view") ? null : data.me.id);
  const [board, setBoard] = useState<Board | null>(null);
  const [failed, setFailed] = useState(false);
  const finance = can("finance.view");
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true, preventScrollReset: true });
  };

  // Recompute on the server whenever results change (a sale, a contact, a follow-up).
  useEffect(() => {
    let alive = true;
    setFailed(false);
    api<Board>("performance.board", { period, by })
      .then((b) => alive && setBoard(b))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [period, by, data.sales.length, data.followups.length, data.interactions.length]);

  const rows = board?.rows ?? [];
  const podium = rows.filter((r) => r.rank !== null && r.rank <= 3);

  return (
    <PageBody>
      <PageHeader title={t("crm.performance.title")} subtitle={t("crm.performance.subtitle")} />
      <div className="flex flex-wrap items-center gap-2">
        <Segmented value={period} onChange={(v) => set("period", v === "month" ? "" : v)} options={PERIODS.map((p) => ({ value: p, label: t(`crm.performance.period.${p}`) }))} />
        <label className="flex items-center gap-2 text-sm ms-auto">
          <span className="muted">{t("crm.performance.rankBy")}</span>
          <select className="input h-9 w-auto" value={by} onChange={(e) => set("by", e.target.value === "points" ? "" : e.target.value)}>
            {RANK_BY.filter((r) => r !== "revenue" || finance).map((r) => <option key={r} value={r}>{t(`crm.performance.by.${r}`)}</option>)}
          </select>
        </label>
      </div>

      {failed && <p className="mt-6 text-sm text-rose-700">{t("crm.errors.server_error")}</p>}
      {!board && !failed && <div className="mt-6 panel p-5"><SkeletonRows rows={5} /></div>}

      {board && podium.length > 0 && (
        <div className="mt-5 grid sm:grid-cols-3 gap-3">
          {podium.slice(0, 3).map((row) => (
            <button
              key={row.staffId}
              type="button"
              onClick={() => set("staff", row.staffId)}
              className={cn("panel p-4 text-start flex items-center gap-3 hover:border-navy-300", row.rank === 1 && "border-amber-300 bg-amber-50/50")}
            >
              <span className="grid place-items-center size-10 rounded-full bg-white border border-[var(--line)]">
                {row.rank === 1 ? <Crown className="size-5 text-amber-500" /> : row.rank === 2 ? <Medal className="size-5 text-navy-400" /> : <Award className="size-5 text-orange-700" />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold truncate">{staffName(row.staffId)}</p>
                <p className="text-xs muted">{metricLabel(row, by, t, locale)}</p>
              </div>
              <span className="text-2xl font-bold tabular">#{row.rank}</span>
            </button>
          ))}
        </div>
      )}

      {board && (
        <section className="mt-4 panel overflow-hidden">
          {rows.length === 0 ? (
            <EmptyState icon={Trophy} title={t("crm.performance.empty")} />
          ) : (
            <div className="overflow-x-auto scroll-thin">
              <table className="data-table text-[13px]">
                <thead>
                  <tr>
                    <th className="w-10">#</th>
                    <th>{t("crm.common.employee")}</th>
                    <th className="text-end">{t("crm.performance.points")}</th>
                    <th className="text-end">{t("crm.performance.received")}</th>
                    <th className="text-end">{t("crm.performance.conversions")}</th>
                    <th className="text-end" title={t("crm.performance.adjustedHint")}>{t("crm.performance.conversionRate")}</th>
                    <th className="text-end">{t("crm.performance.assists")}</th>
                    <th className="text-end">{t("crm.performance.onTimeRate")}</th>
                    <th className="text-end">{t("crm.performance.overdue")}</th>
                    <th className="text-end">{t("crm.performance.responseTime")}</th>
                    <th className="text-end">{t("crm.performance.revenue")}</th>
                    <th>{t("crm.performance.target")}</th>
                    <th>{t("crm.performance.achievements")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.staffId} className={cn("cursor-pointer hover:bg-sand-50", row.staffId === data.me.id && "bg-brand-50/40", focus === row.staffId && "outline outline-2 outline-brand-300")} onClick={() => set("staff", row.staffId)}>
                      <td className="font-bold tabular">{row.rank ?? "—"}</td>
                      <td className="py-2.5">
                        <span className="flex items-center gap-2">
                          <Avatar name={staffName(row.staffId)} size="sm" />
                          <span className="font-medium whitespace-nowrap">{staffName(row.staffId)}</span>
                          {row.staffId === data.me.id && <Badge tone="neutral">{t("crm.performance.you")}</Badge>}
                        </span>
                      </td>
                      <td className="text-end tabular font-semibold">{formatNumber(row.points, locale)}</td>
                      <td className="text-end tabular">{row.received}</td>
                      <td className="text-end tabular">{row.conversions}</td>
                      <td className="text-end tabular" title={`${t("crm.performance.raw")}: ${percent(row.conversionRate)}`}>{percent(row.adjustedConversion)}</td>
                      <td className="text-end tabular">{row.assists}</td>
                      <td className="text-end tabular">{percent(row.onTimeRate)}</td>
                      <td className={cn("text-end tabular", row.overdue > 0 && "text-rose-700 font-semibold")}>{row.overdue}</td>
                      <td className="text-end tabular whitespace-nowrap">{formatMinutes(row.avgResponseMinutes, t)}</td>
                      <td className="text-end tabular whitespace-nowrap">{row.revenue === null ? <span className="muted">•••</span> : formatDzd(row.revenue, locale)}</td>
                      <td className="min-w-28">
                        {row.target?.sales ? (
                          <span className="grid gap-0.5">
                            <span className="text-[11px] muted tabular">{row.target.sales.done}/{row.target.sales.target}</span>
                            <TargetMeter ratio={row.target.sales.ratio} label={t("crm.performance.targetSales")} />
                          </span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap">
                        {row.achievements.map((a) => (
                          <span key={a} title={t(`crm.achievement.${a}`)} className="me-0.5 cursor-help" role="img" aria-label={t(`crm.achievement.${a}`)}>
                            {ACHIEVEMENT_ICON[a]}
                          </span>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {board && <ScoringNote scoring={board.scoring} />}
      {focus && <EmployeeDetail staffId={focus} />}
    </PageBody>
  );
}

function metricLabel(row: Row, by: RankBy, t: (k: string, p?: Record<string, string | number>) => string, locale: Parameters<typeof formatDzd>[1]) {
  switch (by) {
    case "conversions":
      return t("crm.performance.salesN", { n: row.conversions });
    case "adjustedConversion":
      return `${percent(row.adjustedConversion)} ${t("crm.performance.conversionRate")}`;
    case "onTimeRate":
      return `${percent(row.onTimeRate)} ${t("crm.performance.onTimeRate")}`;
    case "revenue":
      return row.revenue === null ? "—" : formatDzd(row.revenue, locale);
    default:
      return `${formatNumber(row.points, locale)} ${t("crm.performance.pts")} · ${t("crm.performance.salesN", { n: row.conversions })}`;
  }
}

function ScoringNote({ scoring }: { scoring: Scoring }) {
  const { t } = useI18n();
  return (
    <details className="mt-3 panel p-4 text-sm">
      <summary className="cursor-pointer font-semibold flex items-center gap-2">
        <Info className="size-4 text-navy-400" />
        {t("crm.performance.howScored")}
      </summary>
      <ul className="mt-3 grid sm:grid-cols-2 gap-x-6 gap-y-1.5 muted">
        <li>{t("crm.scoring.rule.conversion", { n: scoring.conversion })}</li>
        <li>{t("crm.scoring.rule.verifiedBonus", { n: scoring.verifiedBonus })}</li>
        <li>{t("crm.scoring.rule.assist", { n: scoring.assist })}</li>
        <li>{t("crm.scoring.rule.qualified", { n: scoring.qualified })}</li>
        <li>{t("crm.scoring.rule.followupOnTime", { n: scoring.followupOnTime, grace: scoring.graceMinutes })}</li>
        <li>{t("crm.scoring.rule.followupLate", { n: scoring.followupLate })}</li>
        <li>{t("crm.scoring.rule.overduePenalty", { n: scoring.overduePenalty })}</li>
        <li>{t("crm.performance.adjustedHint")}</li>
      </ul>
    </details>
  );
}

function EmployeeDetail({ staffId }: { staffId: string }) {
  const { t, locale } = useI18n();
  const { can, data } = useCrm();
  const staffName = useStaffName();
  const [detail, setDetail] = useState<EmployeeHistory | null>(null);
  useEffect(() => {
    let alive = true;
    setDetail(null);
    api<EmployeeHistory>("performance.employee", { staffId, months: 6 })
      .then((d) => alive && setDetail(d))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [staffId, data.sales.length]);
  if (!detail) return <div className="mt-6 panel p-5"><SkeletonRows rows={3} /></div>;
  const monthLabel = (key: string) => new Intl.DateTimeFormat(intlLocale(locale), { month: "short", year: "2-digit" }).format(new Date(`${key}-15T12:00:00`));
  const showMoney = can("finance.view") || staffId === data.me.id;
  return (
    <section className="mt-6">
      <h2 className="text-[15px] font-semibold mb-3">{t("crm.performance.historyOf", { name: staffName(staffId) })}</h2>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        {PERIODS.map((p) => (
          <div key={p} className="panel p-4">
            <p className="text-xs muted">{t(`crm.performance.period.${p}`)}</p>
            <p className="text-2xl font-bold tabular">{detail.periods[p].rank ? `#${detail.periods[p].rank}` : "—"}<span className="text-sm font-normal muted"> / {detail.periods[p].outOf}</span></p>
            <p className="text-xs muted">{formatNumber(detail.periods[p].points, locale)} {t("crm.performance.pts")} · {t("crm.performance.salesN", { n: detail.periods[p].conversions })}</p>
          </div>
        ))}
      </div>
      <div className="grid lg:grid-cols-2 gap-4">
        <ChartCard title={t("crm.performance.monthlyTrend")}>
          <TrendChart
            series={[
              { key: "conversions", label: t("crm.performance.conversions"), points: detail.history.map((h) => ({ key: h.month, value: h.conversions })) },
              { key: "received", label: t("crm.performance.received"), points: detail.history.map((h) => ({ key: h.month, value: h.received })) },
            ]}
            formatX={monthLabel}
            formatY={(v) => formatNumber(v, locale)}
            height={200}
          />
        </ChartCard>
        <ChartCard title={t("crm.performance.monthlyTable")}>
          <DataTable
            header={[t("crm.charts.period"), t("crm.performance.conversions"), t("crm.performance.points"), t("crm.performance.onTimeRate"), ...(showMoney ? [t("crm.performance.revenue")] : [])]}
            rows={[...detail.history].reverse().map((h) => [monthLabel(h.month), h.conversions, h.points, percent(h.onTimeRate), ...(showMoney ? [formatDzd(h.revenue ?? 0, locale)] : [])])}
          />
        </ChartCard>
      </div>
    </section>
  );
}
