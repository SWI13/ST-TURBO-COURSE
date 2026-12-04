import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowRightLeft,
  CalendarClock,
  CalendarPlus,
  Check,
  CheckCheck,
  CircleSlash,
  GraduationCap,
  History,
  Megaphone,
  MessageCircle,
  Phone,
  PhoneCall,
  RotateCcw,
  Tag,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { useI18n } from "~/i18n";
import { LEAD_SOURCES, PRIORITIES, isOpen } from "~/lib/constants";
import { cn, dayKey, formatDate, formatDateTime, formatDzd, formatTime, leadName, timeAgo } from "~/lib/format";
import { formatPhone, waChatLink } from "~/lib/phone";
import { isOverdueNow } from "~/lib/stats";
import type { Activity, Assignment, AttributionChange, FollowUp, Interaction, Lead, Message, Sale } from "~/lib/types";
import { Avatar, Badge, DemoBadge, Drawer, EmptyState, Field, SkeletonRows, Spinner } from "~/ui";
import { useConfirm, useToast } from "~/ui/feedback";
import { activityText } from "./activity-text";
import { api, errorMessage, PRIORITY_TONE } from "./api";
import { PaymentBadge, SourceBadge, StatusBadge, useStaffName } from "./common";
import {
  AssignModal,
  CancelFollowUpModal,
  LogContactModal,
  MarkLostModal,
  PlanFollowUpModal,
  ReactivateModal,
  RegisterModal,
  RescheduleModal,
  StatusModal,
  useLeadActions,
} from "./lead-actions";
import { useCrm } from "./store";

type Tab = "work" | "details" | "history" | "messages";

const EDITABLE = ["displayName", "email", "courseId", "priority", "source", "estimatedValueDzd", "campaign", "referredBy", "notes", "tags"] as const;
type FormState = Pick<Lead, (typeof EDITABLE)[number]>;
const pickForm = (lead: Lead): FormState => Object.fromEntries(EDITABLE.map((key) => [key, lead[key]])) as unknown as FormState;
const numberOrNull = (value: string) => (value.trim() === "" ? null : Math.max(0, Math.round(Number(value))));

function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="panel p-5">
      <div className="flex items-center justify-between gap-3 mb-4">
        <h3 className="eyebrow">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs muted">{label}</dt>
      <dd className="mt-0.5 text-sm font-medium break-words">{children}</dd>
    </div>
  );
}

export function LeadDrawer({ leadId, onClose }: { leadId: string | null; onClose: () => void }) {
  const { t } = useI18n();
  const { leadById } = useCrm();
  const lead = leadId ? leadById.get(leadId) : undefined;
  return (
    <Drawer open={!!leadId} onClose={onClose} label={lead ? leadName(lead) : t("crm.lead.title")}>
      {lead ? (
        <LeadPanel key={lead.id} lead={lead} onClose={onClose} />
      ) : (
        <div className="flex-1 grid place-items-center p-8">
          <EmptyState icon={MessageCircle} title={t("crm.lead.notFound")} action={<button type="button" className="btn btn-secondary" onClick={onClose}>{t("crm.common.close")}</button>} />
        </div>
      )}
    </Drawer>
  );
}

type Modal =
  | { kind: "log"; followUp?: FollowUp | null }
  | { kind: "plan" }
  | { kind: "status" }
  | { kind: "lost" }
  | { kind: "reactivate" }
  | { kind: "assign" }
  | { kind: "register" }
  | { kind: "reschedule"; followUp: FollowUp }
  | { kind: "cancel"; followUp: FollowUp };

function LeadPanel({ lead, onClose }: { lead: Lead; onClose: () => void }) {
  const { t, locale } = useI18n();
  const { data, apply, now, courseById } = useCrm();
  const staffName = useStaffName();
  const actions = useLeadActions(lead);
  const [tab, setTab] = useState<Tab>(lead.unreadCount > 0 ? "messages" : "work");
  const [modal, setModal] = useState<Modal | null>(null);
  const close = () => setModal(null);

  useEffect(() => {
    if (lead.unreadCount > 0 && tab === "messages") {
      void api<Lead>("leads.markRead", { id: lead.id }).then((updated) => apply("leads", updated)).catch(() => {});
    }
  }, [lead.id, lead.unreadCount, tab, apply]);

  const followUps = useMemo(
    () => data.followups.filter((f) => f.leadId === lead.id).sort((a, b) => a.dueAt.localeCompare(b.dueAt)),
    [data.followups, lead.id],
  );
  const pending = followUps.filter((f) => f.status === "pending");
  const nextStep = pending[0] ?? null;
  const nextOverdue = nextStep ? isOverdueNow(nextStep, data.settings.scoring, now) : false;
  const sales = data.sales.filter((s) => s.leadId === lead.id);
  const course = lead.courseId ? courseById.get(lead.courseId) : undefined;
  const waLink = waChatLink(lead.phone);

  return (
    <>
      <header className="bg-white border-b border-[var(--line)] px-5 pt-4 pb-0">
        <div className="flex items-start gap-3">
          <Avatar name={leadName(lead)} size="lg" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-display text-xl font-semibold truncate" dir="auto">{leadName(lead)}</h2>
              <DemoBadge show={lead.isDemo} />
            </div>
            <p className="text-sm muted">
              {lead.phone ? <span className="ltr-inline">{formatPhone(lead.phone)}</span> : t("crm.lead.noPhone")}
              {course && <> · {locale === "ar" && course.nameAr ? course.nameAr : course.name}</>}
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <StatusBadge status={lead.status} />
              <SourceBadge source={lead.source} />
              {lead.priority !== "normal" && <Badge tone={PRIORITY_TONE[lead.priority]}>{t(`crm.priority.${lead.priority}`)}</Badge>}
              {lead.reactivatedCount > 0 && <Badge tone="neutral">{t("crm.lead.reactivatedTimes", { n: lead.reactivatedCount })}</Badge>}
            </div>
          </div>
          <button type="button" className="icon-btn -me-2 -mt-1" onClick={onClose} aria-label={t("crm.common.close")}>
            <X className="size-5" />
          </button>
        </div>

        {/* Next step: every open lead must have one. */}
        {isOpen(lead.status) && (
          <div
            className={cn(
              "mt-4 flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm",
              !nextStep ? "bg-amber-50 text-amber-900" : nextOverdue ? "bg-rose-50 text-rose-900" : "bg-sand-100",
            )}
          >
            {!nextStep ? <AlertTriangle className="size-4 shrink-0" /> : <CalendarClock className="size-4 shrink-0" />}
            <div className="min-w-0 flex-1">
              {nextStep ? (
                <>
                  <p className="font-semibold">
                    {nextOverdue ? t("crm.lead.nextOverdue") : t("crm.lead.nextStep")} · {formatDateTime(nextStep.dueAt, locale)}
                  </p>
                  <p className="text-xs opacity-80 truncate">
                    {t(`crm.channel.${nextStep.channel}`)} · {staffName(nextStep.assignedTo)}
                    {nextStep.note ? ` — ${nextStep.note}` : ""}
                  </p>
                </>
              ) : (
                <p className="font-semibold">{t("crm.lead.noNextStep")}</p>
              )}
            </div>
            {!nextStep && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setModal({ kind: "plan" })}>
                {t("crm.next.plan")}
              </button>
            )}
          </div>
        )}
        {lead.status === "lost" && (
          <div className="mt-4 flex items-center gap-3 rounded-xl bg-rose-50 text-rose-900 px-3.5 py-2.5 text-sm">
            <CircleSlash className="size-4 shrink-0" />
            <p className="flex-1 min-w-0">
              <strong>{t(`crm.lost.${lead.lostReason ?? "other"}`)}</strong>
              {lead.lostNote ? ` — ${lead.lostNote}` : ""}
              <span className="block text-xs opacity-80">{staffName(lead.lostBy)} · {formatDateTime(lead.lostAt, locale)}</span>
            </p>
          </div>
        )}

        <div className="mt-3 flex flex-wrap gap-2">
          {actions.canWork && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setModal({ kind: "log", followUp: nextStep })}>
              <PhoneCall className="size-3.5" />
              {t("crm.lead.logContact")}
            </button>
          )}
          {actions.canWork && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setModal({ kind: "status" })}>
              {t("crm.lead.changeStatus")}
            </button>
          )}
          {actions.canRegister && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setModal({ kind: "register" })}>
              <GraduationCap className="size-3.5" />
              {t("crm.lead.register")}
            </button>
          )}
          {actions.canAssign && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setModal({ kind: "assign" })}>
              <ArrowRightLeft className="size-3.5" />
              {lead.assignedTo ? t("crm.lead.transfer") : t("crm.lead.assign")}
            </button>
          )}
          {actions.canReactivate && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setModal({ kind: "reactivate" })}>
              <RotateCcw className="size-3.5" />
              {t("crm.lead.reactivate")}
            </button>
          )}
          {actions.canLose && (
            <button type="button" className="btn btn-ghost btn-sm text-rose-700" onClick={() => setModal({ kind: "lost" })}>
              <CircleSlash className="size-3.5" />
              {t("crm.lead.markLost")}
            </button>
          )}
          <span className="ms-auto flex gap-1.5">
            {waLink && (
              <a href={waLink} target="_blank" rel="noopener noreferrer" className="btn btn-whatsapp btn-sm" aria-label={t("crm.lead.openWhatsApp")} title={t("crm.lead.openWhatsApp")}>
                <MessageCircle className="size-4" />
              </a>
            )}
            {lead.phone && (
              <a href={`tel:${lead.phone}`} className="btn btn-secondary btn-sm" aria-label={t("crm.lead.call")} title={t("crm.lead.call")}>
                <Phone className="size-3.5" />
              </a>
            )}
          </span>
        </div>

        <div className="mt-4 -mb-px flex gap-5 overflow-x-auto" role="tablist">
          {(
            [
              ["work", t("crm.lead.tabWork"), pending.length],
              ["details", t("crm.lead.tabDetails"), 0],
              ["history", t("crm.lead.tabHistory"), 0],
              ["messages", t("crm.lead.tabMessages"), lead.unreadCount],
            ] as Array<[Tab, string, number]>
          ).map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={cn(
                "pb-3 text-sm font-semibold border-b-2 whitespace-nowrap transition-colors flex items-center gap-1.5",
                tab === key ? "border-[var(--accent)] text-navy-900" : "border-transparent muted hover:text-navy-900",
              )}
            >
              {label}
              {count > 0 && <span className="tabular text-[11px] px-1.5 rounded-full bg-brand-500 text-white">{count}</span>}
            </button>
          ))}
        </div>
      </header>

      <div className="flex-1 overflow-y-auto scroll-thin">
        {tab === "work" && (
          <div className="p-5 grid gap-4">
            <Section
              title={t("crm.lead.followups")}
              aside={
                isOpen(lead.status) && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setModal({ kind: "plan" })}>
                    <CalendarPlus className="size-3.5" />
                    {t("crm.next.plan")}
                  </button>
                )
              }
            >
              <FollowUpList followUps={followUps} onLog={(f) => setModal({ kind: "log", followUp: f })} onReschedule={(f) => setModal({ kind: "reschedule", followUp: f })} onCancel={(f) => setModal({ kind: "cancel", followUp: f })} />
            </Section>
            <OwnershipSection lead={lead} />
            {sales.length > 0 && (
              <Section title={t("crm.lead.registrations")}>
                <ul className="grid gap-2">
                  {sales.map((s) => (
                    <SaleRow key={s.id} sale={s} />
                  ))}
                </ul>
              </Section>
            )}
          </div>
        )}
        {tab === "details" && <DetailsForm lead={lead} onDeleted={onClose} />}
        {tab === "history" && <Timeline lead={lead} />}
        {tab === "messages" && <Conversation lead={lead} />}
      </div>

      {modal?.kind === "log" && <LogContactModal open lead={lead} followUp={modal.followUp} onClose={close} />}
      {modal?.kind === "plan" && <PlanFollowUpModal open lead={lead} onClose={close} />}
      {modal?.kind === "status" && <StatusModal open lead={lead} onClose={close} />}
      {modal?.kind === "lost" && <MarkLostModal open lead={lead} onClose={close} />}
      {modal?.kind === "reactivate" && <ReactivateModal open lead={lead} onClose={close} />}
      {modal?.kind === "assign" && <AssignModal open leadIds={[lead.id]} onClose={close} />}
      {modal?.kind === "register" && <RegisterModal open lead={lead} onClose={close} />}
      {modal?.kind === "reschedule" && <RescheduleModal open followUp={modal.followUp} onClose={close} />}
      {modal?.kind === "cancel" && <CancelFollowUpModal open followUp={modal.followUp} onClose={close} />}
    </>
  );
}

function SaleRow({ sale }: { sale: Sale }) {
  const { t, locale } = useI18n();
  const { courseById } = useCrm();
  const staffName = useStaffName();
  const course = courseById.get(sale.courseId);
  return (
    <li className={cn("rounded-xl border border-[var(--line)] p-3", sale.status === "cancelled" && "opacity-60")}>
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold truncate">{course ? (locale === "ar" && course.nameAr ? course.nameAr : course.name) : "—"}</p>
          <p className="text-xs muted tabular">
            {formatDate(sale.registrationDate, locale)} · {formatDzd(sale.paidDzd, locale)} / {formatDzd(sale.amountDzd, locale)}
          </p>
        </div>
        {sale.status === "cancelled" ? <Badge tone="neutral">{t("crm.sales.cancelled")}</Badge> : <PaymentBadge status={sale.paymentStatus} />}
        {sale.verified ? <Badge tone="emerald" dot>{t("crm.sales.verified")}</Badge> : <Badge tone="amber" dot>{t("crm.sales.unverified")}</Badge>}
      </div>
      <p className="mt-2 text-xs muted">
        {t("crm.credit.closer")}: <strong className="text-navy-900">{staffName(sale.closerId)}</strong>
        {sale.contributors.length > 1 && ` · ${t("crm.credit.contributors")}: ${sale.contributors.filter((c) => c !== sale.closerId).map(staffName).join(", ")}`}
      </p>
    </li>
  );
}

function OwnershipSection({ lead }: { lead: Lead }) {
  const { t, locale } = useI18n();
  const staffName = useStaffName();
  return (
    <Section title={t("crm.lead.ownership")}>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-4">
        <Fact label={t("crm.credit.currentOwner")}>{staffName(lead.assignedTo)}</Fact>
        <Fact label={t("crm.credit.originalOwner")}>{lead.originalOwnerId ? staffName(lead.originalOwnerId) : "—"}</Fact>
        <Fact label={t("crm.credit.contributors")}>{lead.contributors.length ? lead.contributors.map(staffName).join(", ") : "—"}</Fact>
        <Fact label={t("crm.lead.received")}>{formatDateTime(lead.createdAt, locale)}</Fact>
        <Fact label={t("crm.lead.firstContact")}>{lead.firstContactAt ? formatDateTime(lead.firstContactAt, locale) : <span className="text-amber-700">{t("crm.lead.notContactedYet")}</span>}</Fact>
        <Fact label={t("crm.lead.lastContact")}>{lead.lastContactAt ? timeAgo(lead.lastContactAt, locale) : "—"}</Fact>
      </dl>
    </Section>
  );
}

// ── Follow-ups ───────────────────────────────────────────────────────────────
function FollowUpList({
  followUps,
  onLog,
  onReschedule,
  onCancel,
}: {
  followUps: FollowUp[];
  onLog: (f: FollowUp) => void;
  onReschedule: (f: FollowUp) => void;
  onCancel: (f: FollowUp) => void;
}) {
  const { t, locale } = useI18n();
  const { data, now } = useCrm();
  const staffName = useStaffName();
  if (!followUps.length) return <p className="text-sm muted">{t("crm.lead.noFollowUps")}</p>;
  // Pending first (soonest first), then the history, newest first.
  const ordered = [...followUps.filter((f) => f.status === "pending"), ...followUps.filter((f) => f.status !== "pending").reverse()];
  return (
    <ul className="grid gap-2">
      {ordered.map((f) => {
        const pending = f.status === "pending";
        const overdue = pending && isOverdueNow(f, data.settings.scoring, now);
        return (
          <li key={f.id} className={cn("rounded-xl border p-3", overdue ? "border-rose-200 bg-rose-50" : "border-[var(--line)]", !pending && "bg-sand-50")}>
            <div className="flex items-center gap-3">
              {pending ? (
                <CalendarClock className={cn("size-4 shrink-0", overdue ? "text-rose-600" : "text-navy-400")} />
              ) : f.status === "done" ? (
                <Check className="size-4 shrink-0 text-emerald-600" />
              ) : (
                <X className="size-4 shrink-0 text-navy-400" />
              )}
              <div className="min-w-0 flex-1">
                <p className={cn("text-sm font-semibold tabular", f.status === "cancelled" && "line-through muted")}>
                  {formatDateTime(f.dueAt, locale)} · {t(`crm.channel.${f.channel}`)}
                </p>
                <p className="text-xs muted truncate">
                  {[staffName(f.assignedTo), f.note, f.outcome ? t(`crm.outcome.${f.outcome}`) : null].filter(Boolean).join(" — ")}
                </p>
              </div>
              {overdue && <Badge tone="rose">{t("crm.followups.overdue")}</Badge>}
              {f.status === "done" && (f.onTime ? <Badge tone="emerald">{t("crm.followups.onTime")}</Badge> : <Badge tone="amber">{t("crm.followups.late")}</Badge>)}
              {f.status === "cancelled" && f.wasOverdue && <Badge tone="amber">{t("crm.followups.missed")}</Badge>}
            </div>
            {pending && (
              <div className="mt-2.5 flex flex-wrap gap-1.5 ps-7">
                <button type="button" className="btn btn-primary btn-sm" onClick={() => onLog(f)}>
                  {t("crm.followups.complete")}
                </button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => onReschedule(f)}>
                  {t("crm.next.reschedule")}
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => onCancel(f)}>
                  {t("crm.next.cancel")}
                </button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// ── Details ──────────────────────────────────────────────────────────────────
function DetailsForm({ lead, onDeleted }: { lead: Lead; onDeleted: () => void }) {
  const { t, locale } = useI18n();
  const { data, can, apply, drop, run } = useCrm();
  const toast = useToast();
  const confirm = useConfirm();
  const [form, setForm] = useState<FormState>(() => pickForm(lead));
  const [saving, setSaving] = useState(false);
  const dirty = useMemo(() => EDITABLE.some((key) => JSON.stringify(form[key] ?? null) !== JSON.stringify(lead[key] ?? null)), [form, lead]);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  useEffect(() => {
    if (!dirtyRef.current) setForm(pickForm(lead));
  }, [lead]);
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));

  async function save() {
    const patch: Record<string, unknown> = {};
    for (const key of EDITABLE) if (JSON.stringify(form[key] ?? null) !== JSON.stringify(lead[key] ?? null)) patch[key] = form[key];
    setSaving(true);
    try {
      const updated = await api<Lead>("leads.update", { id: lead.id, patch });
      apply("leads", updated);
      setForm(pickForm(updated));
      toast.success(t("crm.common.saved"));
    } catch (error) {
      toast.error(errorMessage(t, error));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!(await confirm({ title: t("crm.lead.delete"), body: t("crm.lead.deleteConfirm"), danger: true, confirmLabel: t("crm.common.delete") }))) return;
    if ((await run("leads.delete", { id: lead.id })) !== undefined) {
      drop("leads", lead.id);
      onDeleted();
    }
  }

  const profile = Object.entries(lead.profile ?? {}).filter(([, v]) => v);

  return (
    <>
      <div className="p-5 grid gap-4">
        <Section title={t("crm.lead.contact")}>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-4 mb-4">
            <Fact label={t("crm.lead.phone")}>{lead.phone ? <span className="ltr-inline">{formatPhone(lead.phone)}</span> : "—"}</Fact>
            {lead.waName && <Fact label={t("crm.lead.profileName")}>{lead.waName}</Fact>}
            {lead.refCode && <Fact label={t("crm.lead.refCode")}><span className="ltr-inline font-mono">{lead.refCode}</span></Fact>}
            {(lead.utmSource || lead.utmContent) && <Fact label={t("crm.lead.utm")}>{[lead.utmSource, lead.utmContent].filter(Boolean).join(" · ")}</Fact>}
            {profile.map(([key, value]) => (
              <Fact key={key} label={t(`crm.profile.${key}`)}>{t(`crm.profileValue.${value}`) === `crm.profileValue.${value}` ? value : t(`crm.profileValue.${value}`)}</Fact>
            ))}
          </dl>
          {(lead.adTitle || lead.adId) && (
            <div className="mb-4 flex gap-3 rounded-xl bg-sand-100 border border-[var(--line)] p-3">
              <Megaphone className="size-4 mt-0.5 text-brand-500 shrink-0" />
              <div className="min-w-0 text-sm">
                <p className="font-semibold">{lead.adTitle ?? t("crm.lead.ad")}</p>
              </div>
            </div>
          )}
          <div className="grid grid-cols-2 gap-4">
            <Field label={t("crm.lead.displayName")}>
              <input className="input" value={form.displayName ?? ""} onChange={(e) => set("displayName", e.target.value || null)} maxLength={160} dir="auto" />
            </Field>
            <Field label={t("crm.lead.email")} optional>
              <input type="email" className="input" dir="ltr" value={form.email ?? ""} onChange={(e) => set("email", e.target.value || null)} maxLength={190} />
            </Field>
          </div>
        </Section>

        <Section title={t("crm.lead.opportunity")}>
          <div className="grid grid-cols-2 gap-4">
            <Field label={t("crm.lead.course")}>
              <select className="input" value={form.courseId ?? ""} onChange={(e) => set("courseId", e.target.value || null)}>
                <option value="">{t("crm.lead.courseUnknown")}</option>
                {data.courses.map((c) => (
                  <option key={c.id} value={c.id}>{locale === "ar" && c.nameAr ? c.nameAr : c.name}</option>
                ))}
              </select>
            </Field>
            <Field label={t("crm.lead.priority")}>
              <select className="input" value={form.priority} onChange={(e) => set("priority", e.target.value as Lead["priority"])}>
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>{t(`crm.priority.${p}`)}</option>
                ))}
              </select>
            </Field>
            <Field label={t("crm.lead.source")}>
              <select className="input" value={form.source} onChange={(e) => set("source", e.target.value as Lead["source"])}>
                {LEAD_SOURCES.map((s) => (
                  <option key={s} value={s}>{t(`crm.source.${s}`)}</option>
                ))}
              </select>
            </Field>
            <Field label={t("crm.lead.estimatedValue")} hint={form.estimatedValueDzd != null ? formatDzd(form.estimatedValueDzd, locale) : undefined}>
              <input type="number" min={0} step={1000} className="input tabular" dir="ltr" value={form.estimatedValueDzd ?? ""} onChange={(e) => set("estimatedValueDzd", numberOrNull(e.target.value))} />
            </Field>
            <Field label={t("crm.lead.campaign")} optional>
              <input className="input" value={form.campaign ?? ""} onChange={(e) => set("campaign", e.target.value || null)} maxLength={160} />
            </Field>
            <Field label={t("crm.lead.referredBy")} optional>
              <input className="input" value={form.referredBy ?? ""} onChange={(e) => set("referredBy", e.target.value || null)} maxLength={160} />
            </Field>
            <Field label={t("crm.lead.tags")} className="col-span-2">
              <TagInput value={form.tags} onChange={(tags) => set("tags", tags)} placeholder={t("crm.lead.tagsPh")} />
            </Field>
            <Field label={t("crm.common.notes")} className="col-span-2">
              <textarea className="input" rows={4} value={form.notes ?? ""} onChange={(e) => set("notes", e.target.value || null)} maxLength={5000} />
            </Field>
          </div>
        </Section>

        {can("leads.delete") && (
          <button type="button" onClick={remove} className="justify-self-start inline-flex items-center gap-1.5 text-[13px] font-medium text-rose-700 hover:underline">
            <Trash2 className="size-3.5" />
            {t("crm.lead.delete")}
          </button>
        )}
      </div>
      <footer className="sticky bottom-0 flex items-center gap-3 px-5 py-3 bg-white border-t border-[var(--line)]">
        {dirty && (
          <span className="flex items-center gap-2 text-[13px] font-medium text-amber-700">
            <span className="size-2 rounded-full bg-amber-500" />
            {t("crm.lead.unsaved")}
          </span>
        )}
        <div className="ms-auto flex gap-2">
          {dirty && (
            <button type="button" className="btn btn-ghost" onClick={() => setForm(pickForm(lead))} disabled={saving}>
              <Undo2 className="size-4" />
              {t("crm.common.cancel")}
            </button>
          )}
          <button type="button" className="btn btn-primary" onClick={save} disabled={!dirty || saving}>
            {saving ? <Spinner /> : <Check className="size-4" />}
            {saving ? t("crm.common.saving") : t("crm.common.save")}
          </button>
        </div>
      </footer>
    </>
  );
}

function TagInput({ value, onChange, placeholder }: { value: string[]; onChange: (tags: string[]) => void; placeholder: string }) {
  const [draft, setDraft] = useState("");
  const commit = () => {
    const tag = draft.trim().slice(0, 40);
    if (tag && !value.includes(tag) && value.length < 20) onChange([...value, tag]);
    setDraft("");
  };
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      commit();
    } else if (event.key === "Backspace" && !draft && value.length) {
      onChange(value.slice(0, -1));
    }
  };
  return (
    <div className="input h-auto min-h-10 py-1.5 flex flex-wrap items-center gap-1.5">
      {value.map((tag) => (
        <span key={tag} className="badge tone-neutral gap-1">
          <Tag className="size-3" />
          {tag}
          <button type="button" onClick={() => onChange(value.filter((x) => x !== tag))} aria-label={`× ${tag}`} className="hover:text-rose-600">
            <X className="size-3" />
          </button>
        </span>
      ))}
      <input className="flex-1 min-w-24 bg-transparent outline-none text-sm h-6" value={draft} placeholder={value.length ? "" : placeholder} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey} onBlur={commit} />
    </div>
  );
}

// ── Timeline ─────────────────────────────────────────────────────────────────
interface TimelineData {
  messages: Message[];
  interactions: Interaction[];
  assignments: Assignment[];
  followups: FollowUp[];
  activity: Activity[];
  sales: Sale[];
  corrections: AttributionChange[];
}

interface Entry {
  id: string;
  at: string;
  icon: typeof History;
  tone: string;
  title: string;
  body?: string | null;
  who?: string | null;
}

function Timeline({ lead }: { lead: Lead }) {
  const { t, locale } = useI18n();
  const staffName = useStaffName();
  const [data, setData] = useState<TimelineData | null>(null);
  const [failed, setFailed] = useState(false);
  // Refresh whenever the lead changes (a new action was taken).
  useEffect(() => {
    let alive = true;
    api<TimelineData>("leads.timeline", { leadId: lead.id })
      .then((d) => alive && setData(d))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [lead.id, lead.updatedAt]);

  const entries = useMemo<Entry[]>(() => {
    if (!data) return [];
    const list: Entry[] = [];
    for (const i of data.interactions) {
      list.push({
        id: i.id,
        at: i.at,
        icon: PhoneCall,
        tone: "text-sky-600",
        title: `${t(`crm.channel.${i.channel}`)} · ${t(`crm.outcome.${i.outcome}`)}`,
        body: i.note,
        who: staffName(i.staffId),
      });
    }
    for (const a of data.assignments) {
      list.push({
        id: a.id,
        at: a.createdAt,
        icon: ArrowRightLeft,
        tone: "text-violet-600",
        title: a.toId
          ? a.fromId
            ? t("crm.activity.text.transferred", { from: staffName(a.fromId), to: staffName(a.toId) })
            : t("crm.activity.text.assigned", { name: staffName(a.toId) })
          : t("crm.activity.text.unassigned", { from: staffName(a.fromId) }),
        body: [t(`crm.assignKind.${a.kind}`), a.reason].filter(Boolean).join(" · "),
        who: a.byId ? staffName(a.byId) : t("crm.common.system"),
      });
    }
    for (const c of data.corrections) {
      list.push({
        id: c.id,
        at: c.createdAt,
        icon: History,
        tone: "text-amber-600",
        title: t("crm.activity.text.sale_corrected", { from: staffName(c.fromCloserId), to: staffName(c.toCloserId), reason: c.reason }),
        who: staffName(c.byId),
      });
    }
    // Activity entries that are not already shown from their own records.
    const covered = new Set(["interaction_logged", "lead_assigned", "lead_transferred", "sale_attribution_corrected", "message_in", "message_out"]);
    for (const a of data.activity) {
      if (covered.has(a.action)) continue;
      list.push({
        id: a.id,
        at: a.createdAt,
        icon: a.action.startsWith("sale") || a.action.startsWith("payment") ? GraduationCap : a.action.startsWith("followup") ? CalendarClock : History,
        tone: a.action === "lead_lost" ? "text-rose-600" : a.action.startsWith("sale") ? "text-emerald-600" : "text-navy-400",
        title: activityText(a, t, locale, staffName),
        who: a.actorType === "system" ? t("crm.common.system") : a.actorName,
      });
    }
    return list.sort((a, b) => b.at.localeCompare(a.at));
  }, [data, t, locale, staffName]);

  if (failed) return <p className="p-8 text-sm text-rose-700 text-center">{t("crm.errors.server_error")}</p>;
  if (!data) return <div className="p-5"><SkeletonRows rows={5} /></div>;
  if (!entries.length) return <div className="p-5"><EmptyState compact icon={History} title={t("crm.lead.noHistory")} /></div>;
  let lastDay = "";
  return (
    <ol className="p-5 grid gap-0.5">
      {entries.map((e) => {
        const day = dayKey(e.at);
        const showDay = day !== lastDay;
        lastDay = day;
        const Icon = e.icon;
        return (
          <li key={e.id}>
            {showDay && <p className="eyebrow mt-4 mb-2 first:mt-0">{formatDate(e.at, locale, "long")}</p>}
            <div className="flex gap-3 py-2">
              <span className="mt-0.5 grid place-items-center size-7 rounded-full bg-white border border-[var(--line)] shrink-0">
                <Icon className={cn("size-3.5", e.tone)} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium" dir="auto">{e.title}</p>
                {e.body && <p className="text-sm muted whitespace-pre-wrap" dir="auto">{e.body}</p>}
                <p className="text-xs muted tabular">{[e.who, formatTime(e.at, locale)].filter(Boolean).join(" · ")}</p>
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

// ── Conversation ─────────────────────────────────────────────────────────────
function Conversation({ lead }: { lead: Lead }) {
  const { t, locale } = useI18n();
  const { onMessage } = useCrm();
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [failed, setFailed] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    setMessages(null);
    setFailed(false);
    api<Message[]>("messages.list", { leadId: lead.id })
      .then((list) => alive && setMessages(list))
      .catch(() => alive && setFailed(true));
    const off = onMessage((message, op) => {
      if (message.leadId !== lead.id && op !== "delete") return;
      setMessages((current) => {
        if (!current) return current;
        if (op === "delete") return current.filter((m) => m.id !== message.id);
        if (!message.processed) return current;
        const without = current.filter((m) => m.id !== message.id);
        return [...without, message].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
      });
    });
    return () => {
      alive = false;
      off();
    };
  }, [lead.id, onMessage]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages?.length]);

  let lastDay = "";
  return (
    <div className="p-5">
      <p className="flex gap-2 rounded-xl bg-white border border-[var(--line)] px-3.5 py-2.5 text-[13px] text-navy-600 leading-relaxed">
        <MessageCircle className="size-4 mt-0.5 shrink-0 text-emerald-600" />
        {t("crm.lead.conversationNote")}
      </p>
      {failed && <p className="mt-6 text-sm text-rose-700 text-center">{t("crm.errors.server_error")}</p>}
      {!messages && !failed && <SkeletonRows rows={4} />}
      {messages?.length === 0 && <EmptyState compact icon={MessageCircle} title={t("crm.lead.noMessages")} hint={t("crm.lead.noMessagesHint")} />}
      <ol className="mt-5 grid gap-2">
        {messages?.map((message) => {
          const day = dayKey(message.timestamp);
          const showDay = day !== lastDay;
          lastDay = day;
          const outbound = message.direction === "outbound";
          return (
            <li key={message.id} className="grid gap-2">
              {showDay && (
                <p className="justify-self-center mt-2 text-[11px] font-semibold muted bg-white border border-[var(--line)] rounded-full px-3 py-0.5">
                  {formatDate(message.timestamp, locale, "long")}
                </p>
              )}
              <div className={cn("max-w-[85%] rounded-2xl px-3.5 py-2 text-sm", outbound ? "justify-self-end bg-emerald-600 text-white rounded-ee-md" : "justify-self-start bg-white border border-[var(--line)] rounded-es-md")}>
                {(message.type === "website_form" || message.isHistory) && (
                  <p className={cn("text-[10px] font-bold uppercase tracking-wider mb-1", outbound ? "text-emerald-100" : "text-brand-600")}>
                    {message.type === "website_form" ? t("crm.lead.websiteForm") : t("crm.lead.history")}
                  </p>
                )}
                {message.referral && (
                  <p className="mb-1.5 flex items-center gap-1.5 text-xs rounded-lg bg-sand-100 px-2 py-1">
                    <Megaphone className="size-3.5 shrink-0" />
                    <span className="truncate">{message.referral.headline ?? t("crm.lead.ad")}</span>
                  </p>
                )}
                <p className="whitespace-pre-wrap break-words leading-relaxed" dir="auto">{message.body || "—"}</p>
                <p className={cn("mt-1 flex items-center justify-end gap-1 text-[10px] tabular", outbound ? "text-emerald-100" : "muted")}>
                  {outbound ? t("crm.lead.sideAcademy") : t("crm.lead.sideProspect")} · {formatTime(message.timestamp, locale)}
                  {outbound && message.status === "read" && <CheckCheck className="size-3" />}
                  {message.isDemo && <span className="font-bold">· {t("crm.common.demo")}</span>}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
      <div ref={endRef} />
    </div>
  );
}

