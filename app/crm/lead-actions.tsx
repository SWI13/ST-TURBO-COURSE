import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useI18n } from "~/i18n";
import {
  CHANNELS,
  isOpen,
  isSuccessful,
  LOST_REASONS,
  MANUAL_STATUSES,
  OUTCOMES,
  PAYMENT_METHODS,
  type Channel,
  type LeadStatus,
  type LostReason,
  type Outcome,
  type PaymentMethod,
} from "~/lib/constants";
import { cn, dayKey, formatDateTime, formatDzd, leadName, toLocalInput } from "~/lib/format";
import type { FollowUp, Lead, Sale } from "~/lib/types";
import { Field, Modal, Spinner } from "~/ui";
import { useToast } from "~/ui/feedback";
import { api, ApiError, errorMessage } from "./api";
import { StaffSelect, useStaffName } from "./common";
import { useCrm } from "./store";

// ── Time helpers for "next step" ───────────────────────────────────────────
function at(daysAhead: number, hour: number, minute = 0) {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  d.setHours(hour, minute, 0, 0);
  return d;
}
const QUICK: Array<{ key: string; make: () => Date }> = [
  { key: "in2h", make: () => new Date(Date.now() + 2 * 3_600_000) },
  { key: "tomorrow", make: () => at(1, 10) },
  { key: "in2days", make: () => at(2, 10) },
  { key: "nextWeek", make: () => at(7, 10) },
];
const toIso = (local: string) => (local ? new Date(local).toISOString() : "");

export interface NextStep {
  dueAt: string;
  channel: Channel;
  note: string;
}

/** The "next step" fields used by every action that keeps a lead open. */
export function NextStepFields({
  value,
  onChange,
  required,
  error,
}: {
  value: NextStep;
  onChange: (next: NextStep) => void;
  required: boolean;
  error?: string | null;
}) {
  const { t } = useI18n();
  return (
    <fieldset className={cn("rounded-xl border p-4 grid gap-3", error ? "border-rose-300 bg-rose-50/40" : "border-[var(--line)] bg-sand-50")}>
      <legend className="px-1 text-[13px] font-semibold">
        {t("crm.next.title")}
        {!required && <span className="ms-1 font-normal muted">({t("crm.common.optional")})</span>}
      </legend>
      <div className="flex flex-wrap gap-1.5">
        {QUICK.map((q) => (
          <button key={q.key} type="button" className="btn btn-secondary btn-sm" onClick={() => onChange({ ...value, dueAt: toLocalInput(q.make().toISOString()) })}>
            {t(`crm.next.quick.${q.key}`)}
          </button>
        ))}
      </div>
      <div className="grid sm:grid-cols-[1fr_10rem] gap-3">
        <Field label={t("crm.next.when")} error={error}>
          <input type="datetime-local" className="input" value={value.dueAt} required={required} onChange={(e) => onChange({ ...value, dueAt: e.target.value })} />
        </Field>
        <Field label={t("crm.next.how")}>
          <select className="input" value={value.channel} onChange={(e) => onChange({ ...value, channel: e.target.value as Channel })}>
            {CHANNELS.map((c) => (
              <option key={c} value={c}>{t(`crm.channel.${c}`)}</option>
            ))}
          </select>
        </Field>
      </div>
      <Field label={t("crm.next.note")} optional>
        <input className="input" value={value.note} maxLength={1000} onChange={(e) => onChange({ ...value, note: e.target.value })} placeholder={t("crm.next.notePlaceholder")} />
      </Field>
    </fieldset>
  );
}

const emptyNext = (): NextStep => ({ dueAt: "", channel: "call", note: "" });
const nextPayload = (next: NextStep) => (next.dueAt ? { dueAt: toIso(next.dueAt), channel: next.channel, note: next.note.trim() || null } : undefined);

function useHasPending(lead: Lead) {
  const { data } = useCrm();
  return data.followups.some((f) => f.leadId === lead.id && f.status === "pending");
}

function Footer({ busy, onCancel, label, danger }: { busy: boolean; onCancel: () => void; label: string; danger?: boolean }) {
  const { t } = useI18n();
  return (
    <div className="flex justify-end gap-2 pt-2">
      <button type="button" className="btn btn-secondary" onClick={onCancel}>{t("crm.common.cancel")}</button>
      <button type="submit" className={cn("btn", danger ? "btn-danger" : "btn-primary")} disabled={busy}>
        {busy && <Spinner />}
        {label}
      </button>
    </div>
  );
}

function useSubmit() {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field: string | null; message: string } | null>(null);
  async function submit(task: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (err) {
      const field = err instanceof ApiError ? ((err.details?.field as string | undefined) ?? null) : null;
      setError({ field, message: errorMessage(t, err) });
    } finally {
      setBusy(false);
    }
  }
  const errorFor = (...fields: string[]) => (error && error.field && fields.some((f) => error.field!.startsWith(f)) ? error.message : null);
  const general = error && (!error.field || !["next", "note", "reason", "dueAt", "amountDzd", "paidDzd", "closerId", "assignTo", "status"].some((f) => error.field!.startsWith(f))) ? error.message : null;
  return { busy, submit, errorFor, general, setError };
}

function GeneralError({ message }: { message: string | null }) {
  if (!message) return null;
  return <p className="rounded-lg bg-rose-50 text-rose-800 px-3 py-2 text-sm">{message}</p>;
}

// ── Log a contact ───────────────────────────────────────────────────────────
export function LogContactModal({ lead, followUp, open, onClose }: { lead: Lead; followUp?: FollowUp | null; open: boolean; onClose: () => void }) {
  const { t, locale } = useI18n();
  const { apply, data } = useCrm();
  const toast = useToast();
  const hasPending = useHasPending(lead);
  const [channel, setChannel] = useState<Channel>(followUp?.channel ?? "call");
  const [outcome, setOutcome] = useState<Outcome>("reached");
  const [note, setNote] = useState("");
  const [status, setStatus] = useState<LeadStatus | "">("");
  const [next, setNext] = useState<NextStep>(emptyNext);
  const { busy, submit, errorFor, general } = useSubmit();

  // Completing the only pending follow-up leaves the lead without a next step, unless one is planned now.
  const pendingCount = data.followups.filter((f) => f.leadId === lead.id && f.status === "pending").length;
  const willHavePending = hasPending && !(followUp && pendingCount <= 1);
  const nextRequired = !willHavePending;

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submit(async () => {
      const result = await api<{ lead: Lead; followUp: FollowUp | null }>("leads.logContact", {
        leadId: lead.id,
        channel,
        outcome,
        note: note.trim() || null,
        followupId: followUp?.id,
        status: status || undefined,
        next: nextPayload(next),
      });
      apply("leads", result.lead);
      if (result.followUp) apply("followups", result.followUp);
      toast.success(t("crm.log.saved"));
      onClose();
    });
  };

  return (
    <Modal open={open} onClose={onClose} title={t("crm.log.title")} subtitle={leadName(lead)} size="lg">
      <form onSubmit={onSubmit} className="grid gap-4">
        {followUp && (
          <p className="text-sm rounded-lg bg-sand-100 px-3 py-2">
            {t("crm.log.completing", { date: formatDateTime(followUp.dueAt, locale) })}
          </p>
        )}
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label={t("crm.log.channel")}>
            <select className="input" value={channel} onChange={(e) => setChannel(e.target.value as Channel)}>
              {CHANNELS.map((c) => (
                <option key={c} value={c}>{t(`crm.channel.${c}`)}</option>
              ))}
            </select>
          </Field>
          <Field label={t("crm.log.status")} hint={t("crm.log.statusHint")}>
            <select className="input" value={status} onChange={(e) => setStatus(e.target.value as LeadStatus | "")}>
              <option value="">{t("crm.log.keepStatus", { status: t(`crm.status.${lead.status}`) })}</option>
              {MANUAL_STATUSES.filter((s) => s !== lead.status && s !== "new").map((s) => (
                <option key={s} value={s}>{t(`crm.status.${s}`)}</option>
              ))}
            </select>
          </Field>
        </div>
        <div>
          <p className="field-label">{t("crm.log.outcome")}</p>
          <div className="flex flex-wrap gap-1.5" role="radiogroup">
            {OUTCOMES.map((o) => (
              <button
                key={o}
                type="button"
                role="radio"
                aria-checked={outcome === o}
                onClick={() => setOutcome(o)}
                className={cn(
                  "h-8 px-3 rounded-full text-[13px] font-medium border transition-colors",
                  outcome === o
                    ? isSuccessful(o)
                      ? "bg-emerald-600 border-emerald-600 text-white"
                      : "bg-navy-900 border-navy-900 text-white"
                    : "bg-white border-[var(--line)] hover:border-navy-300",
                )}
              >
                {t(`crm.outcome.${o}`)}
              </button>
            ))}
          </div>
        </div>
        <Field label={t("crm.log.note")} optional>
          <textarea className="input" rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("crm.log.notePlaceholder")} />
        </Field>
        <NextStepFields value={next} onChange={setNext} required={nextRequired} error={errorFor("next")} />
        {nextRequired && <p className="text-xs muted -mt-2">{t("crm.next.requiredHint")}</p>}
        <GeneralError message={general} />
        <Footer busy={busy} onCancel={onClose} label={t("crm.log.save")} />
      </form>
    </Modal>
  );
}

// ── Plan a follow-up ────────────────────────────────────────────────────────
export function PlanFollowUpModal({ lead, open, onClose }: { lead: Lead; open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const { apply, can } = useCrm();
  const toast = useToast();
  const [next, setNext] = useState<NextStep>(emptyNext);
  const [assignedTo, setAssignedTo] = useState(lead.assignedTo ?? "");
  const { busy, submit, errorFor, general } = useSubmit();
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submit(async () => {
      const followUp = await api<FollowUp>("followups.create", {
        leadId: lead.id,
        next: nextPayload(next),
        assignedTo: can("leads.assign") && assignedTo ? assignedTo : undefined,
      });
      apply("followups", followUp);
      toast.success(t("crm.next.planned"));
      onClose();
    });
  };
  return (
    <Modal open={open} onClose={onClose} title={t("crm.next.plan")} subtitle={leadName(lead)}>
      <form onSubmit={onSubmit} className="grid gap-4">
        <NextStepFields value={next} onChange={setNext} required error={errorFor("next")} />
        {can("leads.assign") && (
          <Field label={t("crm.next.assignee")}>
            <StaffSelect value={assignedTo} onChange={setAssignedTo} />
          </Field>
        )}
        <GeneralError message={general} />
        <Footer busy={busy} onCancel={onClose} label={t("crm.next.plan")} />
      </form>
    </Modal>
  );
}

export function RescheduleModal({ followUp, open, onClose }: { followUp: FollowUp; open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const { apply, data, now } = useCrm();
  const toast = useToast();
  const [dueAt, setDueAt] = useState(toLocalInput(new Date(Date.now() + 24 * 3_600_000).toISOString()));
  const [reason, setReason] = useState("");
  const { busy, submit, errorFor, general } = useSubmit();
  const late = new Date(followUp.dueAt).getTime() + data.settings.scoring.graceMinutes * 60_000 < now;
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submit(async () => {
      apply("followups", await api<FollowUp>("followups.reschedule", { id: followUp.id, dueAt: toIso(dueAt), reason: reason.trim() || null }));
      toast.success(t("crm.next.moved"));
      onClose();
    });
  };
  return (
    <Modal open={open} onClose={onClose} title={t("crm.next.reschedule")} size="sm">
      <form onSubmit={onSubmit} className="grid gap-4">
        {late && <p className="rounded-lg bg-amber-50 text-amber-900 px-3 py-2 text-sm">{t("crm.next.lateWarning")}</p>}
        <Field label={t("crm.next.when")} error={errorFor("dueAt")}>
          <input type="datetime-local" className="input" required value={dueAt} onChange={(e) => setDueAt(e.target.value)} />
        </Field>
        <Field label={t("crm.common.reason")} optional={!late} error={errorFor("reason")}>
          <input className="input" required={late} minLength={late ? 3 : 0} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <GeneralError message={general} />
        <Footer busy={busy} onCancel={onClose} label={t("crm.common.save")} />
      </form>
    </Modal>
  );
}

export function CancelFollowUpModal({ followUp, open, onClose }: { followUp: FollowUp; open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const { apply } = useCrm();
  const [reason, setReason] = useState("");
  const { busy, submit, errorFor, general } = useSubmit();
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submit(async () => {
      apply("followups", await api<FollowUp>("followups.cancel", { id: followUp.id, reason }));
      onClose();
    });
  };
  return (
    <Modal open={open} onClose={onClose} title={t("crm.next.cancel")} size="sm">
      <form onSubmit={onSubmit} className="grid gap-4">
        <Field label={t("crm.common.reason")} error={errorFor("reason")}>
          <input className="input" required minLength={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <GeneralError message={general} />
        <Footer busy={busy} onCancel={onClose} label={t("crm.next.cancel")} danger />
      </form>
    </Modal>
  );
}

// ── Status ──────────────────────────────────────────────────────────────────
export function StatusModal({ lead, open, onClose }: { lead: Lead; open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const { apply } = useCrm();
  const hasPending = useHasPending(lead);
  const [status, setStatus] = useState<LeadStatus>(lead.status === "new" ? "contacted" : lead.status);
  const [next, setNext] = useState<NextStep>(emptyNext);
  const { busy, submit, errorFor, general } = useSubmit();
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submit(async () => {
      apply("leads", await api<Lead>("leads.setStatus", { id: lead.id, status, next: nextPayload(next) }));
      onClose();
    });
  };
  return (
    <Modal open={open} onClose={onClose} title={t("crm.statusModal.title")} subtitle={leadName(lead)}>
      <form onSubmit={onSubmit} className="grid gap-4">
        <div className="grid gap-1.5" role="radiogroup">
          {MANUAL_STATUSES.map((s) => (
            <label key={s} className={cn("flex items-center gap-3 rounded-lg border px-3 py-2.5 cursor-pointer", status === s ? "border-brand-400 bg-brand-50" : "border-[var(--line)]")}>
              <input type="radio" name="status" checked={status === s} onChange={() => setStatus(s)} className="accent-[var(--accent)]" />
              <span className="text-sm font-medium">{t(`crm.status.${s}`)}</span>
              <span className="text-xs muted ms-auto">{t(`crm.statusHelp.${s}`)}</span>
            </label>
          ))}
        </div>
        <p className="text-xs muted">{t("crm.statusModal.terminalHint")}</p>
        <NextStepFields value={next} onChange={setNext} required={!hasPending} error={errorFor("next")} />
        <GeneralError message={general} />
        <Footer busy={busy} onCancel={onClose} label={t("crm.common.save")} />
      </form>
    </Modal>
  );
}

// ── Lost and reactivation ───────────────────────────────────────────────────
export function MarkLostModal({ lead, open, onClose }: { lead: Lead; open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const { apply, reload } = useCrm();
  const [reason, setReason] = useState<LostReason | "">("");
  const [note, setNote] = useState("");
  const { busy, submit, errorFor, general } = useSubmit();
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!reason) return;
    void submit(async () => {
      apply("leads", await api<Lead>("leads.markLost", { id: lead.id, reason, note: note.trim() || null }));
      await reload();
      onClose();
    });
  };
  return (
    <Modal open={open} onClose={onClose} title={t("crm.lostModal.title")} subtitle={leadName(lead)}>
      <form onSubmit={onSubmit} className="grid gap-4">
        <p className="text-sm muted">{t("crm.lostModal.body")}</p>
        <div className="grid sm:grid-cols-2 gap-1.5" role="radiogroup">
          {LOST_REASONS.map((r) => (
            <label key={r} className={cn("flex items-center gap-2.5 rounded-lg border px-3 py-2.5 cursor-pointer text-sm", reason === r ? "border-rose-400 bg-rose-50" : "border-[var(--line)]")}>
              <input type="radio" name="reason" required checked={reason === r} onChange={() => setReason(r)} className="accent-rose-600" />
              {t(`crm.lost.${r}`)}
            </label>
          ))}
        </div>
        <Field label={t("crm.lostModal.note")} optional={reason !== "other"} error={errorFor("note")}>
          <textarea className="input" rows={2} maxLength={500} required={reason === "other"} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <GeneralError message={general} />
        <Footer busy={busy} onCancel={onClose} label={t("crm.lostModal.confirm")} danger />
      </form>
    </Modal>
  );
}

export function ReactivateModal({ lead, open, onClose }: { lead: Lead; open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const { apply, can, reload } = useCrm();
  const [reason, setReason] = useState("");
  const [assignTo, setAssignTo] = useState(lead.assignedTo ?? "");
  const [next, setNext] = useState<NextStep>(emptyNext);
  const { busy, submit, errorFor, general } = useSubmit();
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submit(async () => {
      apply("leads", await api<Lead>("leads.reactivate", { id: lead.id, reason, assignTo: assignTo || null, next: nextPayload(next) }));
      await reload();
      onClose();
    });
  };
  return (
    <Modal open={open} onClose={onClose} title={t("crm.reactivate.title")} subtitle={leadName(lead)}>
      <form onSubmit={onSubmit} className="grid gap-4">
        <p className="text-sm muted">{t("crm.reactivate.body")}</p>
        <Field label={t("crm.common.reason")} error={errorFor("reason")}>
          <input className="input" required minLength={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("crm.reactivate.reasonPlaceholder")} />
        </Field>
        {can("leads.assign") && (
          <Field label={t("crm.reactivate.assignTo")} error={errorFor("assignTo")}>
            <StaffSelect value={assignTo} onChange={setAssignTo} required />
          </Field>
        )}
        <NextStepFields value={next} onChange={setNext} required error={errorFor("next")} />
        <GeneralError message={general} />
        <Footer busy={busy} onCancel={onClose} label={t("crm.reactivate.confirm")} />
      </form>
    </Modal>
  );
}

// ── Assignment and transfer (one or many leads) ─────────────────────────────
export function AssignModal({ leadIds, open, onClose, onDone }: { leadIds: string[]; open: boolean; onClose: () => void; onDone?: () => void }) {
  const { t } = useI18n();
  const { apply, leadById } = useCrm();
  const toast = useToast();
  const [toId, setToId] = useState("");
  const [reason, setReason] = useState("");
  const { busy, submit, errorFor, general } = useSubmit();
  const transfers = leadIds.filter((id) => leadById.get(id)?.assignedTo).length;
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submit(async () => {
      const updated = await api<Lead[]>("leads.assign", { ids: leadIds, toId: toId === "none" ? null : toId, reason: reason.trim() || null });
      for (const lead of updated) apply("leads", lead);
      toast.success(t("crm.assign.done", { n: updated.length }));
      onDone?.();
      onClose();
    });
  };
  return (
    <Modal open={open} onClose={onClose} title={transfers ? t("crm.assign.transferTitle") : t("crm.assign.title")} subtitle={t("crm.assign.count", { n: leadIds.length })} size="sm">
      <form onSubmit={onSubmit} className="grid gap-4">
        <Field label={t("crm.assign.to")}>
          <StaffSelect value={toId} onChange={setToId} allowNone noneLabel={t("crm.assign.unassign")} required />
        </Field>
        <Field label={t("crm.common.reason")} optional={!transfers} hint={transfers ? t("crm.assign.reasonHint") : undefined} error={errorFor("reason")}>
          <input className="input" required={transfers > 0 && toId !== "none"} minLength={transfers ? 3 : 0} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <p className="text-xs muted">{t("crm.assign.historyNote")}</p>
        <GeneralError message={general} />
        <Footer busy={busy} onCancel={onClose} label={t("crm.common.confirm")} />
      </form>
    </Modal>
  );
}

// ── Registration ────────────────────────────────────────────────────────────
export function RegisterModal({ lead, open, onClose }: { lead: Lead; open: boolean; onClose: () => void }) {
  const { t, locale } = useI18n();
  const { data, apply, can, courseById, reload } = useCrm();
  const toast = useToast();
  const staffName = useStaffName();
  const activeCourses = data.courses.filter((c) => c.status === "active" || c.id === lead.courseId);
  const [courseId, setCourseId] = useState(lead.courseId ?? activeCourses[0]?.id ?? "");
  const course = courseById.get(courseId);
  const [amount, setAmount] = useState<string>(String(course?.priceDzd ?? lead.estimatedValueDzd ?? ""));
  const [paid, setPaid] = useState("0");
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [date, setDate] = useState(dayKey(new Date()));
  const [session, setSession] = useState("");
  const [closerId, setCloserId] = useState(data.me.id);
  const [notes, setNotes] = useState("");
  const { busy, submit, errorFor, general } = useSubmit();

  const credits = useMemo(() => {
    const contributors = [...new Set([...(lead.contributors ?? []), closerId])];
    return { original: lead.originalOwnerId ?? lead.assignedTo, owner: lead.assignedTo, contributors };
  }, [lead, closerId]);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submit(async () => {
      const result = await api<{ sale: Sale; lead: Lead }>("sales.create", {
        leadId: lead.id,
        courseId,
        amountDzd: Math.round(Number(amount) || 0),
        paidDzd: Math.round(Number(paid) || 0),
        method,
        registrationDate: date,
        sessionLabel: session.trim() || null,
        closerId: can("sales.verify") ? closerId : undefined,
        notes: notes.trim() || null,
      });
      apply("sales", result.sale);
      apply("leads", result.lead);
      await reload();
      toast.success(t("crm.register.done"), t("crm.register.doneBody", { name: staffName(result.sale.closerId) }));
      onClose();
    });
  };

  return (
    <Modal open={open} onClose={onClose} title={t("crm.register.title")} subtitle={leadName(lead)} size="lg">
      <form onSubmit={onSubmit} className="grid gap-4">
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label={t("crm.register.course")}>
            <select
              className="input"
              required
              value={courseId}
              onChange={(e) => {
                setCourseId(e.target.value);
                const price = courseById.get(e.target.value)?.priceDzd;
                if (price) setAmount(String(price));
              }}
            >
              {activeCourses.map((c) => (
                <option key={c.id} value={c.id}>{locale === "ar" && c.nameAr ? c.nameAr : c.name}</option>
              ))}
            </select>
          </Field>
          <Field label={t("crm.register.date")}>
            <input type="date" className="input" required value={date} max={dayKey(new Date())} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label={t("crm.register.amount")} error={errorFor("amountDzd")} hint={course?.priceDzd ? t("crm.register.listPrice", { price: formatDzd(course.priceDzd, locale) }) : undefined}>
            <input type="number" min={0} step={500} className="input tabular" required value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <Field label={t("crm.register.paidNow")} error={errorFor("paidDzd")}>
            <div className="flex gap-2">
              <input type="number" min={0} step={500} className="input tabular" value={paid} onChange={(e) => setPaid(e.target.value)} />
              <select className="input w-36" value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)} aria-label={t("crm.payments.method")}>
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>{t(`crm.method.${m}`)}</option>
                ))}
              </select>
            </div>
          </Field>
          <Field label={t("crm.register.session")} optional>
            <input className="input" maxLength={120} value={session} onChange={(e) => setSession(e.target.value)} placeholder={t("crm.register.sessionPlaceholder")} />
          </Field>
          {can("sales.verify") ? (
            <Field label={t("crm.register.closer")} error={errorFor("closerId")} hint={t("crm.register.closerHint")}>
              <StaffSelect value={closerId} onChange={setCloserId} required />
            </Field>
          ) : (
            <Field label={t("crm.register.closer")} hint={t("crm.register.selfCloserHint")}>
              <input className="input" disabled value={data.me.name} />
            </Field>
          )}
        </div>
        <div className="rounded-xl bg-sand-50 border border-[var(--line)] p-4 text-sm grid gap-1.5">
          <p className="font-semibold">{t("crm.register.creditTitle")}</p>
          <Credit label={t("crm.credit.originalOwner")}>{staffName(credits.original)}</Credit>
          <Credit label={t("crm.credit.ownerAtClose")}>{staffName(credits.owner)}</Credit>
          <Credit label={t("crm.credit.contributors")}>{credits.contributors.map(staffName).join(" · ") || "—"}</Credit>
          <Credit label={t("crm.credit.closer")}><strong>{staffName(closerId)}</strong></Credit>
          {!can("sales.verify") && <p className="text-xs muted mt-1">{t("crm.register.verifyNote")}</p>}
        </div>
        <Field label={t("crm.common.notes")} optional>
          <textarea className="input" rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <GeneralError message={general} />
        <Footer busy={busy} onCancel={onClose} label={t("crm.register.confirm")} />
      </form>
    </Modal>
  );
}

export function Credit({ label, children }: { label: string; children: ReactNode }) {
  return (
    <p className="flex flex-wrap gap-x-2">
      <span className="muted min-w-36">{label}</span>
      <span>{children}</span>
    </p>
  );
}

/** The actions available on a lead, for the drawer and the list's row menu. */
export function useLeadActions(lead: Lead) {
  const { can } = useCrm();
  const open = isOpen(lead.status);
  return {
    canWork: open,
    canRegister: lead.status !== "lost",
    canLose: open,
    canReactivate: lead.status === "lost" && can("leads.reactivate"),
    canAssign: can("leads.assign"),
  };
}
