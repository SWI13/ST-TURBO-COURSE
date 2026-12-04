import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router";
import { AlertTriangle, ArrowRightLeft, CalendarClock, Columns3, Inbox, List, Plus, Search, SlidersHorizontal, X } from "lucide-react";
import { STATUS_COLOR, api, ApiError, errorMessage } from "~/crm/api";
import { ExportButton, SourceBadge, StaffSelect, StatusBadge, useCourseName, useStaffName } from "~/crm/common";
import { AssignModal, NextStepFields, type NextStep } from "~/crm/lead-actions";
import { PageBody } from "~/crm/shell";
import { useCrm } from "~/crm/store";
import { useI18n } from "~/i18n";
import { LEAD_SOURCES, LEAD_STATUSES, MANUAL_SOURCES, PRIORITIES, type LeadSource, type LeadStatus, type Priority } from "~/lib/constants";
import { cn, formatDateTime, leadName, timeAgo } from "~/lib/format";
import { formatPhone } from "~/lib/phone";
import { isOverdueNow, leadFlags, pendingIndex, type LeadFlag } from "~/lib/stats";
import type { Lead } from "~/lib/types";
import { Avatar, Badge, DemoBadge, EmptyState, Field, Modal, PageHeader, Segmented, Spinner } from "~/ui";
import { useToast } from "~/ui/feedback";

const VIEWS = ["all", "open", "unassigned", "no_next_step", "overdue", "neglected", "stale", "unread"] as const;
type View = (typeof VIEWS)[number];
const PAGE = 60;

export default function LeadsPage() {
  const { t, locale } = useI18n();
  const { data, can, now, openLead, highlighted } = useCrm();
  const [params, setParams] = useSearchParams();
  const staffName = useStaffName();
  const courseName = useCourseName();
  const [createOpen, setCreateOpen] = useState(false);
  const [assignIds, setAssignIds] = useState<string[] | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [limit, setLimit] = useState(PAGE);

  const get = (key: string) => params.get(key) ?? "";
  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true, preventScrollReset: true });
    setLimit(PAGE);
  };
  const view: View = VIEWS.includes(get("view") as View) ? (get("view") as View) : "open";
  const layout = get("layout") === "board" ? "board" : "list";
  const q = get("q");
  const status = get("status") as LeadStatus | "";
  const course = get("course");
  const source = get("source") as LeadSource | "";
  const owner = get("owner");
  const from = get("from");
  const to = get("to");
  const priority = get("priority") as Priority | "";

  const pending = useMemo(() => pendingIndex(data.followups), [data.followups]);
  const flagsOf = useMemo(() => {
    const map = new Map<string, LeadFlag[]>();
    for (const l of data.leads) map.set(l.id, leadFlags(l, pending, data.settings.scoring, now));
    return map;
  }, [data.leads, pending, data.settings.scoring, now]);

  const filtered = useMemo(() => {
    const text = q.trim().toLowerCase();
    const digits = text.replace(/\D/g, "");
    return data.leads
      .filter((lead) => {
        const flags = flagsOf.get(lead.id) ?? [];
        if (view === "open" && (lead.status === "converted" || lead.status === "lost")) return false;
        if (view === "unread" && lead.unreadCount === 0) return false;
        if (view !== "all" && view !== "open" && view !== "unread" && !flags.includes(view)) return false;
        if (status && lead.status !== status) return false;
        if (course && (course === "none" ? lead.courseId : lead.courseId !== course)) return false;
        if (source && lead.source !== source) return false;
        if (priority && lead.priority !== priority) return false;
        if (owner && (owner === "none" ? lead.assignedTo : lead.assignedTo !== owner)) return false;
        if (from && lead.createdAt.slice(0, 10) < from) return false;
        if (to && lead.createdAt.slice(0, 10) > to) return false;
        if (text) {
          const hay = `${leadName(lead)} ${lead.waName ?? ""} ${lead.email ?? ""} ${lead.campaign ?? ""}`.toLowerCase();
          const phone = (lead.phone ?? "").replace(/\D/g, "");
          if (!hay.includes(text) && !(digits.length >= 3 && phone.includes(digits))) return false;
        }
        return true;
      })
      .sort((a, b) => {
        // Problems first, then the most recent activity.
        const pa = (flagsOf.get(a.id) ?? []).length;
        const pb = (flagsOf.get(b.id) ?? []).length;
        return Number(b.unreadCount > 0) - Number(a.unreadCount > 0) || pb - pa || b.lastActivityAt.localeCompare(a.lastActivityAt);
      });
  }, [data.leads, flagsOf, view, status, course, source, priority, owner, from, to, q]);

  const viewCount = (v: View) =>
    data.leads.filter((l) => {
      if (v === "all") return true;
      if (v === "open") return l.status !== "converted" && l.status !== "lost";
      if (v === "unread") return l.unreadCount > 0;
      return (flagsOf.get(l.id) ?? []).includes(v);
    }).length;

  const toggle = (id: string) =>
    setSelected((set) => {
      const next = new Set(set);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const visible = filtered.slice(0, limit);
  const allSelected = visible.length > 0 && visible.every((l) => selected.has(l.id));
  const filtersActive = !!(status || course || source || owner || from || to || priority || q);
  const filterCount = [status, course, source, owner, from || to, priority].filter(Boolean).length;

  return (
    <PageBody>
      <PageHeader
        title={t("crm.leads.title")}
        subtitle={t("crm.leads.subtitle", { n: filtered.length })}
        actions={
          <div className="flex flex-wrap gap-2">
            {can("reports.view") && <ExportButton report="leads" />}
            {can("leads.create") && (
              <button type="button" className="btn btn-primary" onClick={() => setCreateOpen(true)}>
                <Plus className="size-4" />
                {t("crm.leads.new")}
              </button>
            )}
          </div>
        }
      />

      <div className="flex gap-1.5 overflow-x-auto no-scrollbar sm:scroll-thin pb-1 -mx-1 px-1">
        {VIEWS.filter((v) => v !== "unassigned" || can("leads.assign")).map((v) => {
          const n = viewCount(v);
          const warn = ["unassigned", "no_next_step", "overdue", "neglected"].includes(v) && n > 0;
          return (
            <button
              key={v}
              type="button"
              onClick={() => setParam("view", v === "open" ? "" : v)}
              className={cn(
                "h-8 px-3 rounded-full text-[13px] font-medium border whitespace-nowrap flex items-center gap-1.5",
                view === v ? "bg-navy-900 border-navy-900 text-white" : "bg-white border-[var(--line)] hover:border-navy-300",
              )}
            >
              {t(`crm.leads.view.${v}`)}
              <span className={cn("tabular text-[11px] px-1.5 rounded-full", view === v ? "bg-white/20" : warn ? "bg-rose-100 text-rose-700" : "bg-sand-100")}>{n}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-3 panel p-3 flex flex-wrap items-center gap-2">
        <label className="relative flex-1 min-w-52">
          <Search className="absolute start-3 top-1/2 -translate-y-1/2 size-4 text-navy-400" />
          <input className="input h-10 sm:h-9 ps-9" value={q} onChange={(e) => setParam("q", e.target.value)} placeholder={t("crm.leads.search")} type="search" />
        </label>
        <button type="button" className={cn("btn btn-secondary h-10 sm:hidden", filtersOpen && "border-[var(--accent)]")} onClick={() => setFiltersOpen((o) => !o)} aria-expanded={filtersOpen}>
          <SlidersHorizontal className="size-4" />
          {t("crm.filters.title")}
          {filterCount > 0 && <span className="tabular text-[11px] font-bold px-1.5 rounded-full bg-brand-500 text-white">{filterCount}</span>}
        </button>
        <div className={cn("w-full sm:w-auto flex-wrap items-center gap-2", filtersOpen ? "flex" : "hidden sm:contents")}>
        <select className="input h-9 w-auto" value={status} onChange={(e) => setParam("status", e.target.value)} aria-label={t("crm.leads.status")}>
          <option value="">{t("crm.filters.allStatuses")}</option>
          {LEAD_STATUSES.map((s) => <option key={s} value={s}>{t(`crm.status.${s}`)}</option>)}
        </select>
        <select className="input h-9 w-auto" value={course} onChange={(e) => setParam("course", e.target.value)} aria-label={t("crm.lead.course")}>
          <option value="">{t("crm.filters.allCourses")}</option>
          {data.courses.map((c) => <option key={c.id} value={c.id}>{courseName(c.id)}</option>)}
          <option value="none">{t("crm.lead.courseUnknown")}</option>
        </select>
        <select className="input h-9 w-auto" value={source} onChange={(e) => setParam("source", e.target.value)} aria-label={t("crm.lead.source")}>
          <option value="">{t("crm.filters.allSources")}</option>
          {LEAD_SOURCES.map((s) => <option key={s} value={s}>{t(`crm.source.${s}`)}</option>)}
        </select>
        <select className="input h-9 w-auto" value={priority} onChange={(e) => setParam("priority", e.target.value)} aria-label={t("crm.lead.priority")}>
          <option value="">{t("crm.filters.allPriorities")}</option>
          {PRIORITIES.map((p) => <option key={p} value={p}>{t(`crm.priority.${p}`)}</option>)}
        </select>
        {can("leads.view_all") && <StaffSelect className="input h-9 w-auto" value={owner} onChange={(v) => setParam("owner", v)} includeAll allowNone />}
        <span className="flex items-center gap-1.5">
          <input type="date" className="input h-9 w-auto" value={from} max={to || undefined} onChange={(e) => setParam("from", e.target.value)} aria-label={t("crm.filters.from")} />
          <span className="muted">→</span>
          <input type="date" className="input h-9 w-auto" value={to} min={from || undefined} onChange={(e) => setParam("to", e.target.value)} aria-label={t("crm.filters.to")} />
        </span>
        {filtersActive && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setParams(view === "open" ? {} : { view }, { replace: true })}>
            <X className="size-3.5" />
            {t("crm.filters.clear")}
          </button>
        )}
        </div>
        <Segmented
          className="ms-auto hidden sm:flex"
          value={layout}
          onChange={(v) => setParam("layout", v === "list" ? "" : v)}
          options={[
            { value: "list", label: t("crm.leads.list"), icon: List },
            { value: "board", label: t("crm.leads.board"), icon: Columns3 },
          ]}
        />
      </div>

      {selected.size > 0 && can("leads.assign") && (
        <div className="sticky top-16 z-10 mt-3 flex items-center gap-3 rounded-xl bg-navy-900 text-white px-4 py-2.5 shadow-lg">
          <span className="text-sm font-medium">{t("crm.leads.selected", { n: selected.size })}</span>
          <button type="button" className="btn btn-sm bg-white text-navy-900 hover:bg-sand-100" onClick={() => setAssignIds([...selected])}>
            <ArrowRightLeft className="size-3.5" />
            {t("crm.leads.bulkAssign")}
          </button>
          <button type="button" className="ms-auto text-sm underline" onClick={() => setSelected(new Set())}>{t("crm.common.clearSelection")}</button>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="mt-4 panel">
          <EmptyState icon={Inbox} title={t("crm.leads.empty")} hint={filtersActive ? t("crm.leads.emptyFiltered") : t("crm.leads.emptyHint")} />
        </div>
      ) : layout === "board" ? (
        <Board leads={filtered} flagsOf={flagsOf} />
      ) : (
        <>
        <ul className="mt-4 grid gap-2 md:hidden">
          {visible.map((lead) => {
            const flags = flagsOf.get(lead.id) ?? [];
            const next = (pending.get(lead.id) ?? []).sort((a, b) => a.dueAt.localeCompare(b.dueAt))[0];
            const overdue = next ? isOverdueNow(next, data.settings.scoring, now) : false;
            const unread = lead.unreadCount > 0;
            return (
              <li key={lead.id}>
                <button
                  type="button"
                  onClick={() => openLead(lead.id)}
                  className={cn("panel w-full text-start p-3.5 active:scale-[0.99] transition-transform", highlighted.has(lead.id) && "ring-2 ring-amber-300")}
                >
                  <div className="flex items-start gap-3">
                    <Avatar name={leadName(lead)} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className={cn("truncate text-[15px]", unread ? "font-bold" : "font-semibold")} dir="auto">{leadName(lead)}</p>
                        <DemoBadge show={lead.isDemo} />
                        {unread && <span className="ms-auto size-2.5 rounded-full bg-brand-500 shrink-0" title={t("crm.leads.view.unread")} />}
                      </div>
                      <p className="muted ltr-inline text-xs">{lead.phone ? formatPhone(lead.phone) : "—"}</p>
                      {lead.lastMessageText && (
                        <p className={cn("mt-1 truncate text-[13px]", unread ? "font-medium" : "muted")} dir="auto">{lead.lastMessageText}</p>
                      )}
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
                    <StatusBadge status={lead.status} />
                    {lead.courseId && <Badge tone="neutral">{courseName(lead.courseId)}</Badge>}
                    {can("leads.view_all") && !lead.assignedTo && <Badge tone="amber">{t("crm.common.unassigned")}</Badge>}
                    <span className={cn("ms-auto flex items-center gap-1 whitespace-nowrap", overdue ? "text-rose-700 font-semibold" : "muted")}>
                      {next ? (
                        <>
                          <CalendarClock className="size-3.5" />
                          {timeAgo(next.dueAt, locale, now)}
                        </>
                      ) : flags.includes("no_next_step") ? (
                        <span className="flex items-center gap-1 text-amber-700 font-medium">
                          <AlertTriangle className="size-3.5" />
                          {t("crm.lead.noNextStep")}
                        </span>
                      ) : null}
                    </span>
                  </div>
                </button>
              </li>
            );
          })}
          {filtered.length > limit && (
            <li className="text-center pt-1">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setLimit((n) => n + PAGE)}>
                {t("crm.common.showMore", { n: filtered.length - limit })}
              </button>
            </li>
          )}
        </ul>
        <section className="mt-4 panel overflow-hidden hidden md:block">
          <div className="overflow-x-auto scroll-thin">
            <table className="data-table text-[13px]">
              <thead>
                <tr>
                  {can("leads.assign") && (
                    <th className="w-8">
                      <input
                        type="checkbox"
                        aria-label={t("crm.common.selectAll")}
                        checked={allSelected}
                        onChange={() => setSelected(allSelected ? new Set() : new Set(visible.map((l) => l.id)))}
                      />
                    </th>
                  )}
                  <th>{t("crm.leads.prospect")}</th>
                  <th>{t("crm.lead.course")}</th>
                  <th>{t("crm.leads.status")}</th>
                  <th>{t("crm.lead.source")}</th>
                  <th>{t("crm.leads.owner")}</th>
                  <th>{t("crm.lead.nextStep")}</th>
                  <th>{t("crm.lead.lastContact")}</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((lead) => {
                  const flags = flagsOf.get(lead.id) ?? [];
                  const next = (pending.get(lead.id) ?? []).sort((a, b) => a.dueAt.localeCompare(b.dueAt))[0];
                  const overdue = next ? isOverdueNow(next, data.settings.scoring, now) : false;
                  return (
                    <tr key={lead.id} className={cn("cursor-pointer hover:bg-sand-50", highlighted.has(lead.id) && "bg-amber-50")} onClick={() => openLead(lead.id)}>
                      {can("leads.assign") && (
                        <td onClick={(e) => e.stopPropagation()}>
                          <input type="checkbox" aria-label={leadName(lead)} checked={selected.has(lead.id)} onChange={() => toggle(lead.id)} />
                        </td>
                      )}
                      <td className="py-2.5">
                        <div className="flex items-center gap-2">
                          {lead.unreadCount > 0 && <span className="size-2 rounded-full bg-brand-500 shrink-0" title={t("crm.leads.view.unread")} />}
                          <div className="min-w-0">
                            <p className="font-semibold truncate max-w-56" dir="auto">
                              {leadName(lead)} <DemoBadge show={lead.isDemo} />
                            </p>
                            <p className="muted ltr-inline text-xs">{lead.phone ? formatPhone(lead.phone) : "—"}</p>
                            {lead.lastMessageText && (
                              <p className={cn("truncate max-w-64 text-xs", lead.unreadCount > 0 ? "font-medium text-navy-900" : "muted")} dir="auto">
                                {lead.unreadCount > 0 && (
                                  <span className="me-1 text-[10px] font-bold uppercase tracking-wider text-emerald-700">{t("crm.notify.newMessage")}</span>
                                )}
                                {lead.lastMessageText}
                              </p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="max-w-40 truncate">{courseName(lead.courseId)}</td>
                      <td><StatusBadge status={lead.status} /></td>
                      <td><SourceBadge source={lead.source} /></td>
                      <td className={cn(!lead.assignedTo && "text-amber-700 font-medium")}>{staffName(lead.assignedTo)}</td>
                      <td>
                        {next ? (
                          <span className={cn("tabular", overdue && "text-rose-700 font-semibold")}>{formatDateTime(next.dueAt, locale)}</span>
                        ) : flags.includes("no_next_step") ? (
                          <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                            <AlertTriangle className="size-3.5" />
                            {t("crm.lead.noNextStep")}
                          </span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                        {flags.includes("neglected") && <Badge tone="rose" className="ms-1.5">{t("crm.leads.view.neglected")}</Badge>}
                      </td>
                      <td className="muted whitespace-nowrap">{lead.lastContactAt ? timeAgo(lead.lastContactAt, locale, now) : t("crm.lead.never")}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {filtered.length > limit && (
            <div className="p-3 text-center border-t border-[var(--line)]">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setLimit((n) => n + PAGE)}>
                {t("crm.common.showMore", { n: filtered.length - limit })}
              </button>
            </div>
          )}
        </section>
        </>
      )}

      {createOpen && <NewLeadModal onClose={() => setCreateOpen(false)} />}
      {assignIds && <AssignModal open leadIds={assignIds} onClose={() => setAssignIds(null)} onDone={() => setSelected(new Set())} />}
    </PageBody>
  );
}

// ── Pipeline board ──────────────────────────────────────────────────────────
function Board({ leads, flagsOf }: { leads: Lead[]; flagsOf: Map<string, LeadFlag[]> }) {
  const { t, locale } = useI18n();
  const { openLead, now } = useCrm();
  const staffName = useStaffName();
  const courseName = useCourseName();
  return (
    <div className="mt-4 flex gap-3 overflow-x-auto scroll-thin pb-3">
      {LEAD_STATUSES.map((s) => {
        const column = leads.filter((l) => l.status === s);
        return (
          <section key={s} className="board-col w-72 shrink-0 rounded-xl bg-sand-100/70 border border-[var(--line)] flex flex-col max-h-[70vh]">
            <header className="flex items-center gap-2 px-3 py-2.5 border-b border-[var(--line)]">
              <span className="size-2.5 rounded-full" style={{ background: STATUS_COLOR[s] }} />
              <h3 className="text-[13px] font-semibold flex-1">{t(`crm.status.${s}`)}</h3>
              <span className="tabular text-xs muted">{column.length}</span>
            </header>
            <ul className="p-2 grid gap-2 overflow-y-auto scroll-thin content-start">
              {column.slice(0, 80).map((lead) => {
                const flags = flagsOf.get(lead.id) ?? [];
                return (
                  <li key={lead.id}>
                    <button type="button" onClick={() => openLead(lead.id)} className="w-full text-start rounded-lg bg-white border border-[var(--line)] p-2.5 hover:border-navy-300 transition-colors">
                      <p className="text-[13px] font-semibold truncate" dir="auto">{leadName(lead)}</p>
                      <p className="text-xs muted truncate">{courseName(lead.courseId)}</p>
                      <p className="mt-1.5 flex items-center gap-1.5 text-[11px] muted">
                        <span className="truncate flex-1">{staffName(lead.assignedTo)}</span>
                        <span>{timeAgo(lead.lastActivityAt, locale, now)}</span>
                      </p>
                      {(flags.includes("overdue") || flags.includes("no_next_step") || flags.includes("neglected")) && (
                        <p className="mt-1.5 flex flex-wrap gap-1">
                          {flags.includes("overdue") && <Badge tone="rose">{t("crm.leads.view.overdue")}</Badge>}
                          {flags.includes("no_next_step") && <Badge tone="amber">{t("crm.leads.view.no_next_step")}</Badge>}
                          {flags.includes("neglected") && <Badge tone="rose">{t("crm.leads.view.neglected")}</Badge>}
                        </p>
                      )}
                    </button>
                  </li>
                );
              })}
              {column.length > 80 && <li className="text-xs muted text-center py-1">+{column.length - 80}</li>}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

// ── New lead (with duplicate detection) ─────────────────────────────────────
interface PhoneCheck {
  valid: boolean;
  exists: boolean;
  id?: string | null;
  name?: string | null;
  owner?: string | null;
  status?: LeadStatus;
}

function NewLeadModal({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const { data, can, apply, openLead, courseById } = useCrm();
  const toast = useToast();
  const courseName = useCourseName();
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [courseId, setCourseId] = useState("");
  const [sourceValue, setSource] = useState<LeadSource>("walk_in");
  const [priority, setPriority] = useState<Priority>("normal");
  const [estimate, setEstimate] = useState("");
  const [referredBy, setReferredBy] = useState("");
  const [note, setNote] = useState("");
  const [assignTo, setAssignTo] = useState(can("leads.assign") ? "auto" : data.me.id);
  const [next, setNext] = useState<NextStep>({ dueAt: "", channel: "call", note: "" });
  const [check, setCheck] = useState<PhoneCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Duplicate check while typing (debounced).
  useEffect(() => {
    if (phone.replace(/\D/g, "").length < 9) {
      setCheck(null);
      return;
    }
    const timer = setTimeout(() => {
      api<PhoneCheck>("leads.checkPhone", { phone }).then(setCheck).catch(() => setCheck(null));
    }, 350);
    return () => clearTimeout(timer);
  }, [phone]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (check?.exists) return;
    setBusy(true);
    setError(null);
    try {
      const lead = await api<Lead>("leads.create", {
        phone,
        name: name.trim() || null,
        courseId: courseId || null,
        source: sourceValue,
        priority,
        estimatedValueDzd: estimate ? Math.round(Number(estimate)) : courseId ? (courseById.get(courseId)?.priceDzd ?? null) : null,
        referredBy: referredBy.trim() || null,
        note: note.trim() || null,
        assignedTo: can("leads.assign") ? (assignTo === "auto" ? undefined : assignTo === "none" ? null : assignTo) : undefined,
        next: next.dueAt ? { dueAt: new Date(next.dueAt).toISOString(), channel: next.channel, note: next.note.trim() || null } : undefined,
      });
      apply("leads", lead);
      toast.success(t("crm.leads.created"));
      onClose();
      openLead(lead.id);
    } catch (err) {
      if (err instanceof ApiError && err.code === "lead_exists") setCheck({ valid: true, exists: true, ...(err.details as object) });
      else setError(errorMessage(t, err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={t("crm.leads.new")} size="lg">
      <form onSubmit={submit} className="grid gap-4">
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label={t("crm.lead.phone")} hint={check?.valid === false ? t("crm.leads.phoneInvalid") : undefined}>
            <input className="input" dir="ltr" type="tel" required minLength={6} maxLength={30} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="05 XX XX XX XX" autoFocus />
          </Field>
          <Field label={t("crm.lead.displayName")}>
            <input className="input" maxLength={160} value={name} onChange={(e) => setName(e.target.value)} dir="auto" />
          </Field>
        </div>
        {check?.exists && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-sm text-amber-900">
            <p className="font-semibold flex items-center gap-2">
              <AlertTriangle className="size-4" />
              {t("crm.leads.duplicateTitle")}
            </p>
            <p className="mt-1">
              {t("crm.leads.duplicateBody", {
                name: check.name ?? t("crm.leads.hiddenName"),
                owner: check.owner ?? t("crm.common.unassigned"),
                status: check.status ? t(`crm.status.${check.status}`) : "—",
              })}
            </p>
            {check.id && (
              <button
                type="button"
                className="btn btn-secondary btn-sm mt-2"
                onClick={() => {
                  onClose();
                  openLead(check.id!);
                }}
              >
                {t("crm.leads.openExisting")}
              </button>
            )}
          </div>
        )}
        <div className="grid sm:grid-cols-3 gap-3">
          <Field label={t("crm.lead.course")}>
            <select className="input" value={courseId} onChange={(e) => setCourseId(e.target.value)}>
              <option value="">{t("crm.lead.courseUnknown")}</option>
              {data.courses.filter((c) => c.status === "active").map((c) => <option key={c.id} value={c.id}>{courseName(c.id)}</option>)}
            </select>
          </Field>
          <Field label={t("crm.lead.source")}>
            <select className="input" value={sourceValue} onChange={(e) => setSource(e.target.value as LeadSource)}>
              {MANUAL_SOURCES.map((s) => <option key={s} value={s}>{t(`crm.source.${s}`)}</option>)}
            </select>
          </Field>
          <Field label={t("crm.lead.priority")}>
            <select className="input" value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
              {PRIORITIES.map((p) => <option key={p} value={p}>{t(`crm.priority.${p}`)}</option>)}
            </select>
          </Field>
          <Field label={t("crm.lead.estimatedValue")} optional>
            <input type="number" min={0} step={1000} className="input tabular" dir="ltr" value={estimate} onChange={(e) => setEstimate(e.target.value)} placeholder={courseId && courseById.get(courseId)?.priceDzd ? String(courseById.get(courseId)!.priceDzd) : ""} />
          </Field>
          {sourceValue === "referral" && (
            <Field label={t("crm.lead.referredBy")} optional>
              <input className="input" maxLength={160} value={referredBy} onChange={(e) => setReferredBy(e.target.value)} />
            </Field>
          )}
          {can("leads.assign") && (
            <Field label={t("crm.leads.assignTo")}>
              <select className="input" value={assignTo} onChange={(e) => setAssignTo(e.target.value)}>
                <option value="auto">{t("crm.leads.roundRobin")}</option>
                <option value="none">{t("crm.common.unassigned")}</option>
                {data.staff.filter((s) => s.isActive && s.role !== "accountant").map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
          )}
        </div>
        <Field label={t("crm.common.notes")} optional>
          <textarea className="input" rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <NextStepFields value={next} onChange={setNext} required={false} />
        {error && <p className="rounded-lg bg-rose-50 text-rose-800 px-3 py-2 text-sm">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t("crm.common.cancel")}</button>
          <button type="submit" className="btn btn-primary" disabled={busy || !!check?.exists}>
            {busy && <Spinner />}
            {t("crm.leads.create")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
