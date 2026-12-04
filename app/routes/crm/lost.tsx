import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { CircleDollarSign, Percent, RotateCcw, UserRoundX } from "lucide-react";
import { BarList, ChartCard, SERIES, StatTile, TrendChart } from "~/crm/charts";
import { bucketFor, bucketLabel, DateRangeControl, ExportButton, percent, rangeLabel, SourceBadge, useAnalyticsInput, useCourseName, useDateRange, useStaffName } from "~/crm/common";
import { ReactivateModal } from "~/crm/lead-actions";
import { PageBody } from "~/crm/shell";
import { useCrm } from "~/crm/store";
import { useI18n } from "~/i18n";
import { LOST_REASONS } from "~/lib/constants";
import { formatDate, formatDzd, formatNumber, leadName } from "~/lib/format";
import { lostAnalysis, lostValue, previousRange } from "~/lib/stats";
import type { Lead } from "~/lib/types";
import { DemoBadge, EmptyState, PageHeader } from "~/ui";

export default function LostPage() {
  const { t, locale } = useI18n();
  const { can, courseById, openLead } = useCrm();
  const input = useAnalyticsInput();
  const dates = useDateRange("90d");
  const { range } = dates;
  const bucket = bucketFor(range);
  const staffName = useStaffName();
  const courseName = useCourseName();
  const [params, setParams] = useSearchParams();
  const [reactivating, setReactivating] = useState<Lead | null>(null);
  const reason = params.get("reason") ?? "";
  const finance = can("finance.view");
  const money = (v: number) => formatDzd(v, locale);

  const a = useMemo(() => lostAnalysis(input, range, bucket), [input, range.from, range.to, bucket]); // eslint-disable-line react-hooks/exhaustive-deps
  const before = useMemo(() => lostAnalysis(input, previousRange(range), bucket), [input, range.from, range.to, bucket]); // eslint-disable-line react-hooks/exhaustive-deps
  const change = before.total ? (a.total - before.total) / before.total : null;
  const list = a.leads.filter((l) => !reason || (l.lostReason ?? "other") === reason).sort((x, y) => (y.lostAt ?? "").localeCompare(x.lostAt ?? ""));
  const setReason = (r: string) => {
    const next = new URLSearchParams(params);
    if (r && r !== reason) next.set("reason", r);
    else next.delete("reason");
    setParams(next, { replace: true, preventScrollReset: true });
  };
  const detail = (row: { count: number; value: number }) => (finance ? money(row.value) : undefined);

  return (
    <PageBody>
      <PageHeader
        title={t("crm.lostPage.title")}
        subtitle={rangeLabel(range, locale)}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <DateRangeControl state={dates} />
            <ExportButton report="lost" range={range} />
          </div>
        }
      />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatTile label={t("crm.lostPage.total")} value={formatNumber(a.total, locale)} icon={UserRoundX} delta={{ value: change, upIsGood: false }} />
        <StatTile label={t("crm.lostPage.lossRate")} value={percent(a.lossRate)} icon={Percent} hint={t("crm.lostPage.lossRateHint", { n: a.convertedInPeriod })} />
        {finance && <StatTile label={t("crm.lostPage.estimatedValue")} value={money(a.estimatedValue)} icon={CircleDollarSign} hint={t("crm.lostPage.estimateHint")} tone="warning" />}
        <StatTile label={t("crm.lostPage.recovered")} value={formatNumber(a.recovered, locale)} icon={RotateCcw} tone={a.recovered ? "good" : "default"} hint={t("crm.lostPage.recoveredHint")} />
      </div>

      <div className="mt-4 grid lg:grid-cols-2 gap-4">
        <ChartCard title={t("crm.lostPage.byReason")} subtitle={t("crm.lostPage.clickToFilter")}>
          <BarList
            rows={a.byReason.map((r) => ({ key: r.key, label: t(`crm.lost.${r.key}`), value: r.count, detail: detail(r), onClick: () => setReason(r.key) }))}
            format={(v) => formatNumber(v, locale)}
            color={SERIES[1]}
            valueHeader={t("crm.charts.count")}
            emptyLabel={t("crm.lostPage.none")}
          />
        </ChartCard>
        <ChartCard title={t("crm.lostPage.trend")} subtitle={t(`crm.overview.bucket.${bucket}`)}>
          <TrendChart
            series={[{ key: "lost", label: t("crm.lostPage.total"), points: a.trend }]}
            formatX={(k) => bucketLabel(k, bucket, locale)}
            formatY={(v) => formatNumber(v, locale)}
            height={200}
          />
        </ChartCard>
        <ChartCard title={t("crm.lostPage.byEmployee")} subtitle={t("crm.lostPage.byEmployeeHint")}>
          <BarList rows={a.byEmployee.map((r) => ({ key: r.key, label: r.key === "unassigned" ? t("crm.common.unassigned") : staffName(r.key), value: r.count, detail: detail(r) }))} format={(v) => formatNumber(v, locale)} valueHeader={t("crm.charts.count")} emptyLabel={t("crm.lostPage.none")} />
        </ChartCard>
        <ChartCard title={t("crm.lostPage.byCourse")}>
          <BarList rows={a.byCourse.map((r) => ({ key: r.key, label: r.key === "none" ? t("crm.lead.courseUnknown") : courseName(r.key), value: r.count, detail: detail(r) }))} format={(v) => formatNumber(v, locale)} color={SERIES[2]} valueHeader={t("crm.charts.count")} emptyLabel={t("crm.lostPage.none")} />
        </ChartCard>
        <ChartCard title={t("crm.lostPage.bySource")} className="lg:col-span-2">
          <BarList rows={a.bySource.map((r) => ({ key: r.key, label: t(`crm.source.${r.key}`), value: r.count, detail: detail(r) }))} format={(v) => formatNumber(v, locale)} valueHeader={t("crm.charts.count")} emptyLabel={t("crm.lostPage.none")} />
        </ChartCard>
      </div>

      <div className="mt-8 mb-3 flex flex-wrap items-center gap-2">
        <h2 className="text-[15px] font-semibold me-auto">{t("crm.lostPage.list")}</h2>
        <select className="input h-9 w-auto" value={reason} onChange={(e) => setReason(e.target.value)} aria-label={t("crm.lostPage.byReason")}>
          <option value="">{t("crm.lostPage.allReasons")}</option>
          {LOST_REASONS.map((r) => <option key={r} value={r}>{t(`crm.lost.${r}`)}</option>)}
        </select>
      </div>
      <section className="panel overflow-hidden">
        {list.length === 0 ? (
          <EmptyState compact icon={UserRoundX} title={t("crm.lostPage.none")} />
        ) : (
          <div className="overflow-x-auto scroll-thin">
            <table className="data-table text-[13px]">
              <thead>
                <tr>
                  <th>{t("crm.lostPage.lostOn")}</th>
                  <th>{t("crm.leads.prospect")}</th>
                  <th>{t("crm.lead.course")}</th>
                  <th>{t("crm.lostPage.reason")}</th>
                  <th>{t("crm.leads.owner")}</th>
                  <th>{t("crm.lead.source")}</th>
                  {finance && <th className="text-end">{t("crm.lostPage.value")}</th>}
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.slice(0, 200).map((lead) => (
                  <tr key={lead.id} className="cursor-pointer hover:bg-sand-50" onClick={() => openLead(lead.id)}>
                    <td className="py-2.5 whitespace-nowrap tabular">{formatDate(lead.lostAt, locale)}</td>
                    <td className="font-semibold" dir="auto">{leadName(lead)} <DemoBadge show={lead.isDemo} /></td>
                    <td className="max-w-40 truncate">{courseName(lead.courseId)}</td>
                    <td>
                      {t(`crm.lost.${lead.lostReason ?? "other"}`)}
                      {lead.lostNote && <span className="block text-xs muted truncate max-w-56">{lead.lostNote}</span>}
                    </td>
                    <td>{staffName(lead.assignedTo)}</td>
                    <td><SourceBadge source={lead.source} /></td>
                    {finance && <td className="text-end tabular">{money(lostValue(lead, courseById))}</td>}
                    <td className="text-end" onClick={(e) => e.stopPropagation()}>
                      {can("leads.reactivate") && lead.status === "lost" && (
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setReactivating(lead)}>
                          <RotateCcw className="size-3.5" />
                          {t("crm.lead.reactivate")}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {reactivating && <ReactivateModal open lead={reactivating} onClose={() => setReactivating(null)} />}
    </PageBody>
  );
}
