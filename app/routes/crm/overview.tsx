import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  CalendarClock,
  CircleDollarSign,
  Clock,
  GraduationCap,
  Inbox,
  PhoneCall,
  Trophy,
  UserRoundX,
  Users,
  Wallet,
} from "lucide-react";
import { api } from "~/crm/api";
import { BarList, ChartCard, Funnel, SERIES, StatTile, TargetMeter, TrendChart } from "~/crm/charts";
import {
  bucketFor,
  bucketLabel,
  DateRangeControl,
  ExportButton,
  formatMinutes,
  percent,
  rangeLabel,
  StatusBadge,
  useAnalyticsInput,
  useCourseName,
  useDateRange,
  useStaffName,
} from "~/crm/common";
import { LogContactModal } from "~/crm/lead-actions";
import { PageBody } from "~/crm/shell";
import { useCrm } from "~/crm/store";
import { useI18n } from "~/i18n";
import { cn, formatDateTime, formatDzd, formatNumber, leadName, timeAgo } from "~/lib/format";
import {
  activeSale,
  bySource,
  byCourse,
  employeeStats,
  followUpBucket,
  funnel,
  leaderboard,
  leadOverview,
  neglectByEmployee,
  outstandingOf,
  periodKpis,
  previousRange,
  rangeForPeriod,
  series,
  targetProgress,
  type EmployeeStats,
} from "~/lib/stats";
import type { FollowUp } from "~/lib/types";
import { Avatar, Badge, EmptyState, PageHeader } from "~/ui";

const change = (now: number | null, before: number | null) => (now === null || before === null || before === 0 ? null : (now - before) / before);

export default function Overview() {
  const { can } = useCrm();
  if (can("reports.view")) return <ManagementDashboard />;
  if (can("leads.view")) return <MyDay />;
  return <FinanceOverview />;
}

function SectionTitle({ title, to, link }: { title: string; to?: string; link?: string }) {
  const { isRtl } = useI18n();
  const Arrow = isRtl ? ArrowLeft : ArrowRight;
  return (
    <div className="flex items-center justify-between mt-8 mb-3">
      <h2 className="text-[15px] font-semibold">{title}</h2>
      {to && (
        <Link to={to} className="inline-flex items-center gap-1 text-[13px] font-semibold text-brand-600 hover:underline">
          {link}
          <Arrow className="size-3.5" />
        </Link>
      )}
    </div>
  );
}

// ── Owner / manager ─────────────────────────────────────────────────────────
function ManagementDashboard() {
  const { t, locale } = useI18n();
  const { data, can, now } = useCrm();
  const navigate = useNavigate();
  const input = useAnalyticsInput();
  const dates = useDateRange("30d");
  const { range } = dates;
  const bucket = bucketFor(range);
  const finance = can("finance.view");
  const money = (v: number) => formatDzd(v, locale);

  const health = useMemo(() => leadOverview(data.leads, data.followups, data.settings.scoring, new Date(now)), [data.leads, data.followups, data.settings.scoring, now]);
  const kpis = useMemo(() => periodKpis(input, range), [input, range.from, range.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const before = useMemo(() => periodKpis(input, previousRange(range)), [input, range.from, range.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const team = useMemo(() => neglectByEmployee(input, new Date(now)), [input, now]);
  const board = useMemo(() => leaderboard(employeeStats(input, range, new Date(now)), "points").filter((r) => r.rank !== null).slice(0, 5), [input, range.from, range.to, now]); // eslint-disable-line react-hooks/exhaustive-deps
  const sources = useMemo(() => bySource(input, range), [input, range.from, range.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const courses = useMemo(() => byCourse(input, range), [input, range.from, range.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const steps = useMemo(() => funnel(data.leads.filter((l) => l.createdAt.slice(0, 10) >= range.from && l.createdAt.slice(0, 10) <= range.to)), [data.leads, range.from, range.to]);
  const trend = useMemo(
    () => [
      { key: "leads", label: t("crm.overview.leadsReceived"), points: series(data.leads, (l) => l.createdAt, range, bucket) },
      { key: "sales", label: t("crm.overview.registrations"), points: series(data.sales.filter(activeSale), (s) => s.registrationDate, range, bucket) },
    ],
    [data.leads, data.sales, range.from, range.to, bucket, t], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const staffName = useStaffName();
  const courseName = useCourseName();

  return (
    <PageBody>
      <PageHeader
        title={t("crm.overview.title")}
        subtitle={rangeLabel(range, locale)}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <DateRangeControl state={dates} />
            <button type="button" className="btn btn-secondary btn-sm h-9 no-print" onClick={() => window.print()}>
              {t("crm.common.print")}
            </button>
          </div>
        }
      />

      {/* Needs attention now (not range-bound). */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <StatTile label={t("crm.overview.unassigned")} value={formatNumber(health.unassigned, locale)} icon={UserRoundX} tone={health.unassigned ? "warning" : "default"} onClick={() => navigate("/admin/leads?view=unassigned")} />
        <StatTile label={t("crm.overview.overdue")} value={formatNumber(health.overdue, locale)} icon={AlertTriangle} tone={health.overdue ? "critical" : "default"} onClick={() => navigate("/admin/follow-ups?tab=overdue")} />
        <StatTile label={t("crm.overview.noNextStep")} value={formatNumber(health.noNextStep, locale)} icon={CalendarClock} tone={health.noNextStep ? "warning" : "default"} onClick={() => navigate("/admin/leads?view=no_next_step")} />
        <StatTile label={t("crm.overview.neglected")} value={formatNumber(health.neglected, locale)} hint={t("crm.overview.neglectedHint")} icon={Clock} tone={health.neglected ? "critical" : "default"} onClick={() => navigate("/admin/leads?view=neglected")} />
        <StatTile label={t("crm.overview.dueToday")} value={formatNumber(health.dueToday, locale)} icon={PhoneCall} onClick={() => navigate("/admin/follow-ups?tab=today")} />
      </div>

      <SectionTitle title={t("crm.overview.period")} />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatTile label={t("crm.overview.leadsReceived")} value={formatNumber(kpis.leads, locale)} icon={Inbox} delta={{ value: change(kpis.leads, before.leads) }} />
        <StatTile label={t("crm.overview.registrations")} value={formatNumber(kpis.registrations, locale)} icon={GraduationCap} delta={{ value: change(kpis.registrations, before.registrations) }} />
        <StatTile label={t("crm.overview.conversionRate")} value={percent(kpis.conversionRate)} icon={BadgeCheck} hint={t("crm.overview.conversionHint")} />
        {finance ? (
          <StatTile label={t("crm.overview.revenue")} value={money(kpis.revenue)} icon={CircleDollarSign} delta={{ value: change(kpis.revenue, before.revenue) }} hint={t("crm.overview.collected", { amount: money(kpis.collected) })} />
        ) : (
          <StatTile label={t("crm.overview.lost")} value={formatNumber(kpis.lost, locale)} icon={UserRoundX} delta={{ value: change(kpis.lost, before.lost), upIsGood: false }} />
        )}
      </div>

      <div className="mt-4 grid lg:grid-cols-[1.6fr_1fr] gap-4">
        <ChartCard title={t("crm.overview.trendTitle")} subtitle={t(`crm.overview.bucket.${bucket}`)}>
          <TrendChart series={trend} formatX={(k) => bucketLabel(k, bucket, locale)} formatY={(v) => formatNumber(v, locale)} />
        </ChartCard>
        <ChartCard title={t("crm.overview.funnelTitle")} subtitle={t("crm.overview.funnelHint")}>
          <Funnel steps={steps.map((s) => ({ key: s.key, label: s.key === "leads" ? t("crm.overview.leadsReceived") : t(`crm.status.${s.key}`), count: s.count }))} />
        </ChartCard>
      </div>

      <SectionTitle title={t("crm.overview.teamTitle")} to="/admin/performance" link={t("crm.overview.seePerformance")} />
      <div className="grid lg:grid-cols-[1.4fr_1fr] gap-4">
        <section className="panel overflow-hidden">
          <header className="px-5 pt-4 pb-2">
            <h3 className="font-semibold text-[15px]">{t("crm.overview.attentionByEmployee")}</h3>
            <p className="text-xs muted">{t("crm.overview.attentionHint")}</p>
          </header>
          {team.length === 0 ? (
            <EmptyState compact icon={Users} title={t("crm.overview.allClear")} />
          ) : (
            <div className="overflow-x-auto scroll-thin">
              <table className="data-table text-[13px]">
                <thead>
                  <tr>
                    <th>{t("crm.common.employee")}</th>
                    <th className="text-end">{t("crm.overview.openLeads")}</th>
                    <th className="text-end">{t("crm.overview.overdue")}</th>
                    <th className="text-end">{t("crm.overview.noNextStep")}</th>
                    <th className="text-end">{t("crm.overview.neglected")}</th>
                    <th>{t("crm.overview.oldestOverdue")}</th>
                  </tr>
                </thead>
                <tbody>
                  {team.map((row) => (
                    <tr key={row.staff.id} className="cursor-pointer hover:bg-sand-50" onClick={() => navigate(`/admin/follow-ups?tab=overdue&who=${row.staff.id}`)}>
                      <td className="py-2.5">
                        <span className="flex items-center gap-2">
                          <Avatar name={row.staff.name} size="sm" />
                          <span className="font-medium">{row.staff.name}</span>
                          {!row.staff.isActive && <Badge tone="neutral">{t("crm.team.inactive")}</Badge>}
                        </span>
                      </td>
                      <td className="text-end tabular">{row.open}</td>
                      <td className={cn("text-end tabular", row.overdueFollowUps > 0 && "text-rose-700 font-semibold")}>{row.overdueFollowUps}</td>
                      <td className={cn("text-end tabular", row.noNextStep > 0 && "text-amber-700 font-semibold")}>{row.noNextStep}</td>
                      <td className={cn("text-end tabular", row.neglected > 0 && "text-rose-700 font-semibold")}>{row.neglected}</td>
                      <td className="muted">{row.oldestOverdue ? timeAgo(row.oldestOverdue, locale, now) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section className="panel p-5">
          <h3 className="font-semibold text-[15px] mb-3 flex items-center gap-2">
            <Trophy className="size-4 text-amber-500" />
            {t("crm.overview.topPerformers")}
          </h3>
          {board.length === 0 ? (
            <p className="text-sm muted">{t("crm.charts.empty")}</p>
          ) : (
            <ol className="grid gap-2.5">
              {board.map((row) => (
                <li key={row.staffId} className="flex items-center gap-3">
                  <span className="w-6 text-center font-bold tabular muted">{row.rank}</span>
                  <Avatar name={staffName(row.staffId)} size="sm" />
                  <span className="flex-1 min-w-0 truncate text-sm font-medium">{staffName(row.staffId)}</span>
                  <span className="text-xs muted tabular">{t("crm.performance.salesN", { n: row.conversions })}</span>
                  <span className="text-sm font-semibold tabular w-16 text-end">{formatNumber(row.points, locale)} {t("crm.performance.pts")}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      <SectionTitle title={t("crm.overview.marketingTitle")} to="/admin/analytics" link={t("crm.overview.seeAnalytics")} />
      <div className="grid lg:grid-cols-2 gap-4">
        <ChartCard title={t("crm.overview.bySource")} actions={<ExportButton report="leads" range={range} />}>
          <BarList
            rows={sources.map((s) => ({ key: s.source, label: t(`crm.source.${s.source}`), value: s.leads, detail: t("crm.overview.sourceDetail", { converted: s.converted, rate: percent(s.conversionRate) }) }))}
            format={(v) => formatNumber(v, locale)}
            valueHeader={t("crm.overview.leadsReceived")}
            emptyLabel={t("crm.charts.empty")}
          />
        </ChartCard>
        <ChartCard title={t("crm.overview.byCourse")}>
          <BarList
            rows={courses.map((c) => ({
              key: c.course.id,
              label: courseName(c.course.id),
              value: c.registrations,
              detail: finance ? `${t("crm.overview.leadsN", { n: c.leads })} · ${money(c.revenue)}` : t("crm.overview.leadsN", { n: c.leads }),
            }))}
            color={SERIES[2]}
            format={(v) => formatNumber(v, locale)}
            valueHeader={t("crm.overview.registrations")}
            emptyLabel={t("crm.charts.empty")}
          />
        </ChartCard>
      </div>
    </PageBody>
  );
}

// ── Sales employee: my day ──────────────────────────────────────────────────
interface MyPeriods {
  periods: Record<"day" | "week" | "month" | "all", EmployeeStats & { rank: number | null; outOf: number }>;
}

function MyDay() {
  const { t, locale } = useI18n();
  const { data, now, leadById, openLead } = useCrm();
  const input = useAnalyticsInput();
  const courseName = useCourseName();
  const [logging, setLogging] = useState<FollowUp | null>(null);
  const [ranks, setRanks] = useState<MyPeriods | null>(null);
  useEffect(() => {
    let alive = true;
    api<MyPeriods>("performance.employee", { staffId: data.me.id, months: 1 })
      .then((r) => alive && setRanks(r))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [data.me.id, data.sales.length]);

  const mine = useMemo(() => data.followups.filter((f) => f.assignedTo === data.me.id && f.status === "pending"), [data.followups, data.me.id]);
  const buckets = useMemo(() => {
    const at = new Date(now);
    const groups = { overdue: [] as FollowUp[], today: [] as FollowUp[], upcoming: [] as FollowUp[] };
    for (const f of mine) {
      const b = followUpBucket(f, data.settings.scoring, at);
      if (b === "overdue" || b === "today" || b === "upcoming") groups[b].push(f);
    }
    for (const list of Object.values(groups)) list.sort((a, b) => a.dueAt.localeCompare(b.dueAt));
    return groups;
  }, [mine, data.settings.scoring, now]);
  const month = useMemo(() => employeeStats({ ...input, staff: data.staff.filter((s) => s.id === data.me.id) }, rangeForPeriod("month", new Date(now)), new Date(now))[0], [input, data.staff, data.me.id, now]);
  const me = data.staff.find((s) => s.id === data.me.id);
  const target = me && month ? targetProgress(me, month) : null;
  const newLeads = data.leads.filter((l) => l.assignedTo === data.me.id && l.status === "new");
  const worklist = [...buckets.overdue, ...buckets.today];

  return (
    <PageBody>
      <PageHeader title={t("crm.myDay.title", { name: data.me.name.split(" ")[0] })} subtitle={t("crm.myDay.subtitle")} />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatTile label={t("crm.myDay.overdue")} value={formatNumber(buckets.overdue.length, locale)} icon={AlertTriangle} tone={buckets.overdue.length ? "critical" : "good"} />
        <StatTile label={t("crm.myDay.today")} value={formatNumber(buckets.today.length, locale)} icon={CalendarClock} />
        <StatTile label={t("crm.myDay.newLeads")} value={formatNumber(newLeads.length, locale)} icon={Inbox} tone={newLeads.length ? "warning" : "default"} hint={t("crm.myDay.newLeadsHint")} />
        <StatTile
          label={t("crm.myDay.rank")}
          value={ranks?.periods.month.rank ? `#${ranks.periods.month.rank}` : "—"}
          icon={Trophy}
          hint={ranks ? t("crm.myDay.rankOf", { n: ranks.periods.month.outOf, points: ranks.periods.month.points }) : undefined}
        />
      </div>

      <div className="mt-6 grid lg:grid-cols-[1.5fr_1fr] gap-4">
        <section className="panel overflow-hidden">
          <header className="flex items-center justify-between px-5 pt-4 pb-2">
            <h2 className="font-semibold text-[15px]">{t("crm.myDay.worklist")}</h2>
            <Link to="/admin/follow-ups" className="text-[13px] font-semibold text-brand-600 hover:underline">{t("crm.myDay.allFollowUps")}</Link>
          </header>
          {worklist.length === 0 && newLeads.length === 0 ? (
            <EmptyState compact icon={BadgeCheck} title={t("crm.myDay.clear")} hint={t("crm.myDay.clearHint", { n: buckets.upcoming.length })} />
          ) : (
            <ul className="divide-y divide-[var(--line)]">
              {newLeads.map((lead) => (
                <li key={lead.id} className="flex items-center gap-3 px-5 py-3">
                  <span className="size-2 rounded-full bg-brand-500 shrink-0" />
                  <button type="button" className="min-w-0 flex-1 text-start" onClick={() => openLead(lead.id)}>
                    <p className="text-sm font-semibold truncate" dir="auto">{leadName(lead)}</p>
                    <p className="text-xs muted">{t("crm.myDay.newLead")} · {courseName(lead.courseId)} · {timeAgo(lead.createdAt, locale, now)}</p>
                  </button>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => openLead(lead.id)}>{t("crm.myDay.open")}</button>
                </li>
              ))}
              {worklist.map((f) => {
                const lead = leadById.get(f.leadId);
                if (!lead) return null;
                const overdue = buckets.overdue.includes(f);
                return (
                  <li key={f.id} className={cn("flex items-center gap-3 px-5 py-3", overdue && "bg-rose-50/50")}>
                    <span className={cn("size-2 rounded-full shrink-0", overdue ? "bg-rose-500" : "bg-amber-400")} />
                    <button type="button" className="min-w-0 flex-1 text-start" onClick={() => openLead(lead.id)}>
                      <p className="text-sm font-semibold truncate" dir="auto">{leadName(lead)}</p>
                      <p className="text-xs muted truncate">
                        {formatDateTime(f.dueAt, locale)} · {t(`crm.channel.${f.channel}`)}
                        {f.note ? ` — ${f.note}` : ""}
                      </p>
                    </button>
                    <StatusBadge status={lead.status} />
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => setLogging(f)}>{t("crm.followups.complete")}</button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="panel p-5 grid gap-4 content-start">
          <h2 className="font-semibold text-[15px]">{t("crm.myDay.thisMonth")}</h2>
          {month && (
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div><dt className="muted text-xs">{t("crm.performance.conversions")}</dt><dd className="text-xl font-bold tabular">{month.conversions}</dd></div>
              <div><dt className="muted text-xs">{t("crm.performance.points")}</dt><dd className="text-xl font-bold tabular">{month.points}</dd></div>
              <div><dt className="muted text-xs">{t("crm.performance.onTimeRate")}</dt><dd className="text-xl font-bold tabular">{percent(month.onTimeRate)}</dd></div>
              <div><dt className="muted text-xs">{t("crm.performance.responseTime")}</dt><dd className="text-xl font-bold tabular">{formatMinutes(month.avgResponseMinutes, t)}</dd></div>
              <div><dt className="muted text-xs">{t("crm.performance.revenue")}</dt><dd className="font-semibold tabular">{formatDzd(month.revenue, locale)}</dd></div>
              <div><dt className="muted text-xs">{t("crm.performance.commission")}</dt><dd className="font-semibold tabular">{formatDzd(month.commission, locale)}</dd></div>
            </dl>
          )}
          {target?.sales && (
            <div>
              <p className="flex justify-between text-xs mb-1"><span>{t("crm.performance.targetSales")}</span><span className="tabular">{target.sales.done} / {target.sales.target}</span></p>
              <TargetMeter ratio={target.sales.ratio} label={t("crm.performance.targetSales")} />
            </div>
          )}
          {target?.revenue && (
            <div>
              <p className="flex justify-between text-xs mb-1"><span>{t("crm.performance.targetRevenue")}</span><span className="tabular">{formatDzd(target.revenue.done, locale)} / {formatDzd(target.revenue.target, locale)}</span></p>
              <TargetMeter ratio={target.revenue.ratio} label={t("crm.performance.targetRevenue")} />
            </div>
          )}
          <Link to="/admin/performance" className="btn btn-secondary btn-sm justify-self-start">{t("crm.myDay.seeLeaderboard")}</Link>
        </section>
      </div>
      {logging && leadById.get(logging.leadId) && <LogContactModal open lead={leadById.get(logging.leadId)!} followUp={logging} onClose={() => setLogging(null)} />}
    </PageBody>
  );
}

// ── Accountant ──────────────────────────────────────────────────────────────
function FinanceOverview() {
  const { t, locale } = useI18n();
  const { data, leadById } = useCrm();
  const courseName = useCourseName();
  const staffName = useStaffName();
  const navigate = useNavigate();
  const month = rangeForPeriod("month");
  const summary = useMemo(() => {
    const active = data.sales.filter(activeSale);
    const inMonth = active.filter((s) => s.registrationDate >= month.from && s.registrationDate <= month.to);
    return {
      registrations: inMonth.length,
      revenue: inMonth.reduce((a, s) => a + s.amountDzd, 0),
      collectedMonth: data.payments.filter((p) => p.paidOn >= month.from).reduce((a, p) => a + (p.kind === "refund" ? -p.amountDzd : p.amountDzd), 0),
      outstanding: active.reduce((a, s) => a + outstandingOf(s), 0),
      owing: active.filter((s) => outstandingOf(s) > 0).sort((a, b) => outstandingOf(b) - outstandingOf(a)),
    };
  }, [data.sales, data.payments, month.from, month.to]);
  const money = (v: number) => formatDzd(v, locale);
  return (
    <PageBody>
      <PageHeader title={t("crm.finance.title")} subtitle={rangeLabel(month, locale)} actions={<ExportButton report="payments" />} />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatTile label={t("crm.overview.registrations")} value={formatNumber(summary.registrations, locale)} icon={GraduationCap} />
        <StatTile label={t("crm.overview.revenue")} value={money(summary.revenue)} icon={CircleDollarSign} />
        <StatTile label={t("crm.finance.collectedMonth")} value={money(summary.collectedMonth)} icon={Wallet} tone="good" />
        <StatTile label={t("crm.finance.outstanding")} value={money(summary.outstanding)} icon={AlertTriangle} tone={summary.outstanding ? "warning" : "default"} />
      </div>
      <SectionTitle title={t("crm.finance.owing")} to="/admin/sales?payment=open" link={t("crm.finance.allSales")} />
      <section className="panel overflow-hidden">
        {summary.owing.length === 0 ? (
          <EmptyState compact icon={BadgeCheck} title={t("crm.finance.nothingOwed")} />
        ) : (
          <div className="overflow-x-auto scroll-thin">
            <table className="data-table text-[13px]">
              <thead>
                <tr>
                  <th>{t("crm.sales.student")}</th>
                  <th>{t("crm.sales.course")}</th>
                  <th>{t("crm.credit.closer")}</th>
                  <th className="text-end">{t("crm.sales.amount")}</th>
                  <th className="text-end">{t("crm.sales.paid")}</th>
                  <th className="text-end">{t("crm.finance.remaining")}</th>
                </tr>
              </thead>
              <tbody>
                {summary.owing.slice(0, 30).map((s) => (
                  <tr key={s.id} className="cursor-pointer hover:bg-sand-50" onClick={() => navigate(`/admin/sales?sale=${s.id}`)}>
                    <td className="py-2.5 font-medium" dir="auto">{s.studentName || (leadById.get(s.leadId) ? leadName(leadById.get(s.leadId)!) : "—")}</td>
                    <td>{courseName(s.courseId)}</td>
                    <td>{staffName(s.closerId)}</td>
                    <td className="text-end tabular">{money(s.amountDzd)}</td>
                    <td className="text-end tabular">{money(s.paidDzd)}</td>
                    <td className="text-end tabular font-semibold text-amber-700">{money(outstandingOf(s))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </PageBody>
  );
}
