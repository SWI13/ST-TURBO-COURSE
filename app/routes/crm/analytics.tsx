import { useMemo } from "react";
import { CircleDollarSign, GraduationCap, Inbox, Percent, UserRoundX, Wallet } from "lucide-react";
import { BarList, ChartCard, DataTable, Funnel, SERIES, StatTile, TrendChart } from "~/crm/charts";
import { bucketFor, bucketLabel, DateRangeControl, ExportButton, percent, rangeLabel, useAnalyticsInput, useCourseName, useDateRange } from "~/crm/common";
import { PageBody } from "~/crm/shell";
import { useCrm } from "~/crm/store";
import { useI18n } from "~/i18n";
import { formatDzd, formatNumber } from "~/lib/format";
import { activeSale, byCampaign, byCourse, bySource, funnel, inRange, periodKpis, previousRange, series } from "~/lib/stats";
import { PageHeader } from "~/ui";

const change = (now: number | null, before: number | null) => (now === null || before === null || before === 0 ? null : (now - before) / before);

export default function AnalyticsPage() {
  const { t, locale } = useI18n();
  const { data, can } = useCrm();
  const input = useAnalyticsInput();
  const dates = useDateRange("90d");
  const { range } = dates;
  const bucket = bucketFor(range);
  const prev = previousRange(range);
  const finance = can("finance.view");
  const money = (v: number) => formatDzd(v, locale);
  const courseName = useCourseName();
  const key = `${range.from}|${range.to}`;

  const kpis = useMemo(() => periodKpis(input, range), [input, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const before = useMemo(() => periodKpis(input, prev), [input, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const sources = useMemo(() => bySource(input, range), [input, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const campaigns = useMemo(() => byCampaign(input, range), [input, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const courses = useMemo(() => byCourse(input, range), [input, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const steps = useMemo(() => funnel(data.leads.filter((l) => inRange(l.createdAt, range))), [data.leads, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const active = useMemo(() => data.sales.filter(activeSale), [data.sales]);
  const volume = useMemo(
    () => [
      { key: "leads", label: t("crm.overview.leadsReceived"), points: series(data.leads, (l) => l.createdAt, range, bucket) },
      { key: "sales", label: t("crm.overview.registrations"), points: series(active, (s) => s.registrationDate, range, bucket) },
      { key: "lost", label: t("crm.overview.lost"), points: series(data.leads.filter((l) => l.status === "lost"), (l) => l.lostAt, range, bucket) },
    ],
    [data.leads, active, key, bucket, t], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const revenue = useMemo(
    () => [
      { key: "revenue", label: t("crm.overview.revenue"), points: series(active, (s) => s.registrationDate, range, bucket, (s) => s.amountDzd) },
      {
        key: "collected",
        label: t("crm.analytics.collected"),
        points: series(data.payments, (p) => p.paidOn, range, bucket, (p) => (p.kind === "refund" ? -p.amountDzd : p.amountDzd)),
      },
    ],
    [active, data.payments, key, bucket, t], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const compare: Array<[string, number | null, number | null, (v: number | null) => string, boolean]> = [
    [t("crm.overview.leadsReceived"), kpis.leads, before.leads, (v) => (v === null ? "—" : formatNumber(v, locale)), true],
    [t("crm.overview.registrations"), kpis.registrations, before.registrations, (v) => (v === null ? "—" : formatNumber(v, locale)), true],
    [t("crm.overview.conversionRate"), kpis.conversionRate, before.conversionRate, percent, true],
    [t("crm.overview.lost"), kpis.lost, before.lost, (v) => (v === null ? "—" : formatNumber(v, locale)), false],
    ...(finance
      ? ([
          [t("crm.overview.revenue"), kpis.revenue, before.revenue, (v: number | null) => (v === null ? "—" : money(v)), true],
          [t("crm.analytics.collected"), kpis.collected, before.collected, (v: number | null) => (v === null ? "—" : money(v)), true],
        ] as Array<[string, number | null, number | null, (v: number | null) => string, boolean]>)
      : []),
  ];

  return (
    <PageBody>
      <PageHeader
        title={t("crm.analytics.title")}
        subtitle={`${rangeLabel(range, locale)} · ${t("crm.analytics.vs")} ${rangeLabel(prev, locale)}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <DateRangeControl state={dates} />
            <ExportButton report="leads" range={range} label={t("crm.analytics.exportLeads")} />
            {finance && <ExportButton report="sales" range={range} label={t("crm.analytics.exportSales")} />}
            <ExportButton report="performance" range={range} label={t("crm.analytics.exportPerformance")} />
          </div>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        <StatTile label={t("crm.overview.leadsReceived")} value={formatNumber(kpis.leads, locale)} icon={Inbox} delta={{ value: change(kpis.leads, before.leads) }} />
        <StatTile label={t("crm.overview.registrations")} value={formatNumber(kpis.registrations, locale)} icon={GraduationCap} delta={{ value: change(kpis.registrations, before.registrations) }} />
        <StatTile label={t("crm.overview.conversionRate")} value={percent(kpis.conversionRate)} icon={Percent} />
        <StatTile label={t("crm.overview.lost")} value={formatNumber(kpis.lost, locale)} icon={UserRoundX} delta={{ value: change(kpis.lost, before.lost), upIsGood: false }} />
        {finance && <StatTile label={t("crm.overview.revenue")} value={money(kpis.revenue)} icon={CircleDollarSign} delta={{ value: change(kpis.revenue, before.revenue) }} />}
        {finance && <StatTile label={t("crm.finance.outstanding")} value={money(kpis.outstanding)} icon={Wallet} tone={kpis.outstanding ? "warning" : "default"} />}
      </div>

      <div className="mt-4 grid lg:grid-cols-[1.6fr_1fr] gap-4">
        <ChartCard title={t("crm.analytics.volume")} subtitle={t(`crm.overview.bucket.${bucket}`)}>
          <TrendChart series={volume} formatX={(k) => bucketLabel(k, bucket, locale)} formatY={(v) => formatNumber(v, locale)} />
        </ChartCard>
        <ChartCard title={t("crm.overview.funnelTitle")} subtitle={t("crm.overview.funnelHint")}>
          <Funnel steps={steps.map((s) => ({ key: s.key, label: s.key === "leads" ? t("crm.overview.leadsReceived") : t(`crm.status.${s.key}`), count: s.count }))} />
        </ChartCard>
      </div>

      {finance && (
        <ChartCard title={t("crm.analytics.revenueTrend")} subtitle={t("crm.analytics.revenueHint")} className="mt-4">
          <TrendChart series={revenue} formatX={(k) => bucketLabel(k, bucket, locale)} formatY={(v) => formatNumber(Math.round(v / 1000), locale) + "k"} />
        </ChartCard>
      )}

      <h2 className="mt-8 mb-3 text-[15px] font-semibold">{t("crm.analytics.marketing")}</h2>
      <div className="grid lg:grid-cols-2 gap-4">
        <ChartCard title={t("crm.analytics.sourceConversion")} subtitle={t("crm.analytics.sourceConversionHint")}>
          <DataTable
            header={[t("crm.lead.source"), t("crm.overview.leadsReceived"), t("crm.performance.conversions"), t("crm.overview.conversionRate"), t("crm.overview.lost"), ...(finance ? [t("crm.overview.revenue")] : [])]}
            rows={sources.map((s) => [t(`crm.source.${s.source}`), s.leads, s.converted, percent(s.conversionRate), s.lost, ...(finance ? [money(s.revenue)] : [])])}
          />
          {sources.length === 0 && <p className="text-sm muted py-4 text-center">{t("crm.charts.empty")}</p>}
        </ChartCard>
        <ChartCard title={t("crm.analytics.campaigns")} subtitle={t("crm.analytics.campaignsHint")}>
          <BarList
            rows={campaigns.map((c) => ({ key: c.campaign, label: c.campaign, value: c.leads, detail: `${t(`crm.source.${c.source}`)} · ${t("crm.analytics.convertedN", { n: c.converted })} (${percent(c.conversionRate)})` }))}
            format={(v) => formatNumber(v, locale)}
            valueHeader={t("crm.overview.leadsReceived")}
            emptyLabel={t("crm.analytics.noCampaigns")}
          />
        </ChartCard>
      </div>

      <h2 className="mt-8 mb-3 text-[15px] font-semibold">{t("crm.analytics.courses")}</h2>
      <div className="grid lg:grid-cols-2 gap-4">
        <ChartCard title={t("crm.analytics.coursePopularity")}>
          <BarList rows={courses.map((c) => ({ key: c.course.id, label: courseName(c.course.id), value: c.leads, detail: t("crm.analytics.registrationsN", { n: c.registrations }) }))} format={(v) => formatNumber(v, locale)} valueHeader={t("crm.overview.leadsReceived")} emptyLabel={t("crm.charts.empty")} />
        </ChartCard>
        <ChartCard title={finance ? t("crm.analytics.courseRevenue") : t("crm.overview.registrations")}>
          <BarList
            rows={courses.map((c) => ({ key: c.course.id, label: courseName(c.course.id), value: finance ? c.revenue : c.registrations, detail: finance ? t("crm.analytics.outstandingAmount", { amount: money(c.outstanding) }) : undefined }))}
            format={(v) => (finance ? money(v) : formatNumber(v, locale))}
            color={SERIES[2]}
            valueHeader={finance ? t("crm.overview.revenue") : t("crm.overview.registrations")}
            emptyLabel={t("crm.charts.empty")}
          />
        </ChartCard>
      </div>

      <h2 className="mt-8 mb-3 text-[15px] font-semibold">{t("crm.analytics.comparison")}</h2>
      <section className="panel p-5">
        <DataTable
          header={[t("crm.analytics.metric"), rangeLabel(range, locale), rangeLabel(prev, locale), t("crm.analytics.change")]}
          rows={compare.map(([label, now, was, fmt, upIsGood]) => {
            const c = change(now, was);
            const sign = c === null ? "—" : `${c > 0 ? "+" : ""}${Math.round(c * 100)}%${c === 0 ? "" : (c > 0) === upIsGood ? " ▲" : " ▼"}`;
            return [label, fmt(now), fmt(was), sign];
          })}
        />
      </section>
    </PageBody>
  );
}
