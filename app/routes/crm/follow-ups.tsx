import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { Bell, BellOff, CalendarCheck, CalendarClock, CheckCircle2, Clock, TriangleAlert } from "lucide-react";
import { StatTile } from "~/crm/charts";
import { ExportButton, percent, StaffSelect, StatusBadge, useCourseName, useStaffName } from "~/crm/common";
import { CancelFollowUpModal, LogContactModal, RescheduleModal } from "~/crm/lead-actions";
import { PageBody } from "~/crm/shell";
import { useCrm } from "~/crm/store";
import { useI18n } from "~/i18n";
import { cn, dayKey, formatDate, formatDateTime, formatTime, leadName, timeAgo } from "~/lib/format";
import { followUpBucket, rangeForDays, ratio, wentOverdue, type FollowUpBucket } from "~/lib/stats";
import type { FollowUp } from "~/lib/types";
import { Badge, DemoBadge, EmptyState, PageHeader, Segmented } from "~/ui";

const TABS: FollowUpBucket[] = ["overdue", "today", "upcoming", "done"];

type Action = { kind: "log" | "reschedule" | "cancel"; followUp: FollowUp };

export default function FollowUpsPage() {
  const { t, locale } = useI18n();
  const { data, can, now, leadById, openLead } = useCrm();
  const [params, setParams] = useSearchParams();
  const staffName = useStaffName();
  const courseName = useCourseName();
  const [action, setAction] = useState<Action | null>(null);
  const tab: FollowUpBucket = TABS.includes(params.get("tab") as FollowUpBucket) ? (params.get("tab") as FollowUpBucket) : "today";
  const seeAll = can("leads.view_all");
  // Managers see the whole team by default; everyone else only their own.
  const who = seeAll ? (params.get("who") ?? "") : data.me.id;
  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true, preventScrollReset: true });
  };

  const scoped = useMemo(
    () => data.followups.filter((f) => !who || (who === "me" ? f.assignedTo === data.me.id : f.assignedTo === who)),
    [data.followups, who, data.me.id],
  );
  const groups = useMemo(() => {
    const at = new Date(now);
    const out: Record<FollowUpBucket, FollowUp[]> = { overdue: [], today: [], upcoming: [], done: [] };
    for (const f of scoped) {
      const b = followUpBucket(f, data.settings.scoring, at);
      if (b) out[b].push(f);
    }
    out.overdue.sort((a, b) => a.dueAt.localeCompare(b.dueAt));
    out.today.sort((a, b) => a.dueAt.localeCompare(b.dueAt));
    out.upcoming.sort((a, b) => a.dueAt.localeCompare(b.dueAt));
    out.done.sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""));
    return out;
  }, [scoped, data.settings.scoring, now]);

  // Discipline over the last 30 days: of the follow-ups that fell due, how many were done, and on time.
  const stats = useMemo(() => {
    const range = rangeForDays(30, new Date(now));
    const due = scoped.filter((f) => f.dueAt.slice(0, 10) >= range.from && new Date(f.dueAt).getTime() <= now && f.status !== "cancelled");
    const cancelledLate = scoped.filter((f) => f.status === "cancelled" && f.wasOverdue && f.dueAt.slice(0, 10) >= range.from).length;
    const done = due.filter((f) => f.status === "done");
    const onTime = done.filter((f) => f.onTime);
    const missed = due.filter((f) => wentOverdue(f, data.settings.scoring, now)).length + cancelledLate;
    return { completion: ratio(done.length, due.length), onTime: ratio(onTime.length, done.length), missed };
  }, [scoped, data.settings.scoring, now]);

  const list = tab === "done" ? groups.done.slice(0, 100) : groups[tab];

  return (
    <PageBody>
      <PageHeader
        title={t("crm.followups.title")}
        subtitle={t("crm.followups.subtitle")}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <NotificationToggle />
            {seeAll && (
              <StaffSelect className="input h-9 w-auto" value={who} onChange={(v) => set("who", v)} includeAll />
            )}
            {can("reports.view") && <ExportButton report="followups" />}
          </div>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatTile label={t("crm.followups.overdue")} value={groups.overdue.length} icon={TriangleAlert} tone={groups.overdue.length ? "critical" : "good"} onClick={() => set("tab", "overdue")} />
        <StatTile label={t("crm.followups.completion30")} value={percent(stats.completion)} icon={CheckCircle2} hint={t("crm.followups.completionHint")} />
        <StatTile label={t("crm.followups.onTime30")} value={percent(stats.onTime)} icon={Clock} hint={t("crm.followups.graceHint", { n: data.settings.scoring.graceMinutes })} />
        <StatTile label={t("crm.followups.missed30")} value={stats.missed} icon={CalendarClock} tone={stats.missed ? "warning" : "default"} hint={t("crm.followups.missedHint")} />
      </div>

      <Segmented
        className="mt-6"
        value={tab}
        onChange={(v) => set("tab", v === "today" ? "" : v)}
        options={TABS.map((key) => ({ value: key, label: t(`crm.followups.tab.${key}`), count: key === "done" ? undefined : groups[key].length }))}
      />

      <section className="mt-3 panel overflow-hidden">
        {list.length === 0 ? (
          <EmptyState
            icon={tab === "overdue" ? CheckCircle2 : CalendarCheck}
            title={t(`crm.followups.empty.${tab}`)}
            hint={tab === "today" && groups.overdue.length ? t("crm.followups.butOverdue", { n: groups.overdue.length }) : undefined}
          />
        ) : (
          <ul className="divide-y divide-[var(--line)]">
            {list.map((f, index) => {
              const lead = leadById.get(f.leadId);
              if (!lead) return null;
              const day = tab === "upcoming" || tab === "done" ? dayKey(tab === "done" ? (f.completedAt ?? f.dueAt) : f.dueAt) : "";
              const prev = list[index - 1];
              const showDay = !!day && (!prev || dayKey(tab === "done" ? (prev.completedAt ?? prev.dueAt) : prev.dueAt) !== day);
              return (
                <li key={f.id}>
                  {showDay && <p className="eyebrow px-5 pt-4 pb-1 bg-sand-50">{formatDate(day, locale, "long")}</p>}
                  <div className={cn("flex flex-wrap sm:flex-nowrap items-center gap-3 px-5 py-3", tab === "overdue" && "bg-rose-50/40")}>
                    <div className="w-20 shrink-0 tabular text-sm">
                      {tab === "done" ? (
                        <span className="muted">{formatTime(f.completedAt, locale)}</span>
                      ) : tab === "overdue" ? (
                        <span className="text-rose-700 font-semibold">{timeAgo(f.dueAt, locale, now)}</span>
                      ) : (
                        <span className="font-semibold">{formatTime(f.dueAt, locale)}</span>
                      )}
                    </div>
                    <button type="button" className="min-w-0 flex-1 text-start" onClick={() => openLead(lead.id)}>
                      <p className="text-sm font-semibold truncate" dir="auto">
                        {leadName(lead)} <DemoBadge show={lead.isDemo} />
                      </p>
                      <p className="text-xs muted truncate">
                        {t(`crm.channel.${f.channel}`)} · {courseName(lead.courseId)}
                        {seeAll && ` · ${staffName(f.assignedTo)}`}
                        {f.note ? ` — ${f.note}` : ""}
                      </p>
                      {tab === "overdue" && <p className="text-xs text-rose-700">{t("crm.followups.wasDue", { date: formatDateTime(f.dueAt, locale) })}</p>}
                    </button>
                    <StatusBadge status={lead.status} />
                    {tab === "done" ? (
                      <span className="flex items-center gap-1.5">
                        {f.outcome && <Badge tone="neutral">{t(`crm.outcome.${f.outcome}`)}</Badge>}
                        {f.onTime ? <Badge tone="emerald">{t("crm.followups.onTime")}</Badge> : <Badge tone="amber">{t("crm.followups.late")}</Badge>}
                      </span>
                    ) : (
                      <span className="flex gap-1.5">
                        <button type="button" className="btn btn-primary btn-sm" onClick={() => setAction({ kind: "log", followUp: f })}>
                          {t("crm.followups.complete")}
                        </button>
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAction({ kind: "reschedule", followUp: f })}>
                          {t("crm.next.reschedule")}
                        </button>
                        <button type="button" className="btn btn-ghost btn-sm hidden sm:inline-flex" onClick={() => setAction({ kind: "cancel", followUp: f })}>
                          {t("crm.next.cancel")}
                        </button>
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {action?.kind === "log" && leadById.get(action.followUp.leadId) && (
        <LogContactModal open lead={leadById.get(action.followUp.leadId)!} followUp={action.followUp} onClose={() => setAction(null)} />
      )}
      {action?.kind === "reschedule" && <RescheduleModal open followUp={action.followUp} onClose={() => setAction(null)} />}
      {action?.kind === "cancel" && <CancelFollowUpModal open followUp={action.followUp} onClose={() => setAction(null)} />}
    </PageBody>
  );
}

/** Desktop reminders when a follow-up falls due while the tab is in the background. */
function NotificationToggle() {
  const { t } = useI18n();
  const [state, setState] = useState<NotificationPermission | "unsupported">("default");
  useEffect(() => {
    setState(typeof Notification === "undefined" ? "unsupported" : Notification.permission);
  }, []);
  if (state === "unsupported") return null;
  if (state === "granted")
    return (
      <span className="inline-flex items-center gap-1.5 text-xs muted">
        <Bell className="size-3.5" />
        {t("crm.followups.remindersOn")}
      </span>
    );
  return (
    <button
      type="button"
      className="btn btn-secondary btn-sm h-9"
      disabled={state === "denied"}
      title={state === "denied" ? t("crm.followups.remindersBlocked") : undefined}
      onClick={() => Notification.requestPermission().then(setState)}
    >
      <BellOff className="size-3.5" />
      {t("crm.followups.enableReminders")}
    </button>
  );
}
