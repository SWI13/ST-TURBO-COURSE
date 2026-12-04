import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router";
import { BadgeCheck, CircleDollarSign, GraduationCap, History, Search, ShieldAlert, Wallet } from "lucide-react";
import { api, errorMessage } from "~/crm/api";
import { StatTile } from "~/crm/charts";
import { DateRangeControl, ExportButton, PaymentBadge, rangeLabel, StaffSelect, useCourseName, useDateRange, useStaffName } from "~/crm/common";
import { Credit } from "~/crm/lead-actions";
import { PageBody } from "~/crm/shell";
import { useCrm } from "~/crm/store";
import { useI18n } from "~/i18n";
import { PAYMENT_METHODS, type PaymentKind, type PaymentMethod } from "~/lib/constants";
import { cn, dayKey, formatDate, formatDateTime, formatDzd, formatNumber } from "~/lib/format";
import { formatPhone } from "~/lib/phone";
import { inRange, outstandingOf, salesSummary } from "~/lib/stats";
import type { AttributionChange, Payment, Sale } from "~/lib/types";
import { Badge, DemoBadge, EmptyState, Field, Modal, PageHeader, SkeletonRows, Spinner } from "~/ui";
import { useToast } from "~/ui/feedback";

export default function SalesPage() {
  const { t, locale } = useI18n();
  const { data, can } = useCrm();
  const [params, setParams] = useSearchParams();
  const staffName = useStaffName();
  const courseName = useCourseName();
  const dates = useDateRange("90d");
  const { range } = dates;
  const finance = can("finance.view");
  const money = (v: number) => formatDzd(v, locale);

  const get = (k: string) => params.get(k) ?? "";
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true, preventScrollReset: true });
  };
  const q = get("q").trim().toLowerCase();
  const closer = get("closer");
  const course = get("course");
  const state = get("state"); // unverified | cancelled | open (balance due) | ""
  const saleId = get("sale");

  const rows = useMemo(
    () =>
      data.sales
        .filter((s) => {
          if (state === "open") {
            if (outstandingOf(s) <= 0) return false;
          } else if (!inRange(s.registrationDate, range)) return false;
          if (state === "unverified" && (s.verified || s.status !== "active")) return false;
          if (state === "cancelled" && s.status !== "cancelled") return false;
          if (closer && s.closerId !== closer) return false;
          if (course && s.courseId !== course) return false;
          if (q && !`${s.studentName} ${s.phone ?? ""}`.toLowerCase().includes(q)) return false;
          return true;
        })
        .sort((a, b) => b.registrationDate.localeCompare(a.registrationDate) || b.createdAt.localeCompare(a.createdAt)),
    [data.sales, range.from, range.to, state, closer, course, q], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const summary = useMemo(() => salesSummary(data.sales, range), [data.sales, range.from, range.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const unverifiedAll = data.sales.filter((s) => s.status === "active" && !s.verified).length;

  return (
    <PageBody>
      <PageHeader
        title={t("crm.sales.title")}
        subtitle={state === "open" ? t("crm.sales.openBalances") : rangeLabel(range, locale)}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {state !== "open" && <DateRangeControl state={dates} />}
            {(finance || can("sales.view_all")) && <ExportButton report="sales" range={range} />}
          </div>
        }
      />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatTile label={t("crm.overview.registrations")} value={formatNumber(summary.registrations, locale)} icon={GraduationCap} />
        {finance ? (
          <>
            <StatTile label={t("crm.overview.revenue")} value={money(summary.revenue)} icon={CircleDollarSign} hint={t("crm.overview.collected", { amount: money(summary.collected) })} />
            <StatTile label={t("crm.finance.outstanding")} value={money(summary.outstanding)} icon={Wallet} tone={summary.outstanding ? "warning" : "default"} onClick={() => set("state", "open")} />
          </>
        ) : (
          <>
            <StatTile label={t("crm.sales.myClosed")} value={formatNumber(rows.filter((s) => s.closerId === data.me.id && s.status === "active").length, locale)} icon={BadgeCheck} />
            <StatTile label={t("crm.sales.myAssists")} value={formatNumber(rows.filter((s) => s.closerId !== data.me.id && s.contributors.includes(data.me.id) && s.status === "active").length, locale)} icon={History} />
          </>
        )}
        <StatTile label={t("crm.sales.unverified")} value={formatNumber(unverifiedAll, locale)} icon={ShieldAlert} tone={unverifiedAll ? "warning" : "default"} onClick={() => set("state", "unverified")} />
      </div>

      <div className="mt-4 panel p-3 flex flex-wrap items-center gap-2">
        <label className="relative flex-1 min-w-52">
          <Search className="absolute start-3 top-1/2 -translate-y-1/2 size-4 text-navy-400" />
          <input type="search" className="input h-9 ps-9" value={get("q")} onChange={(e) => set("q", e.target.value)} placeholder={t("crm.sales.search")} />
        </label>
        <select className="input h-9 w-auto" value={state} onChange={(e) => set("state", e.target.value)} aria-label={t("crm.sales.state")}>
          <option value="">{t("crm.sales.stateAll")}</option>
          <option value="unverified">{t("crm.sales.unverified")}</option>
          <option value="open">{t("crm.sales.openBalances")}</option>
          <option value="cancelled">{t("crm.sales.cancelled")}</option>
        </select>
        <select className="input h-9 w-auto" value={course} onChange={(e) => set("course", e.target.value)} aria-label={t("crm.sales.course")}>
          <option value="">{t("crm.filters.allCourses")}</option>
          {data.courses.map((c) => <option key={c.id} value={c.id}>{courseName(c.id)}</option>)}
        </select>
        {can("sales.view_all") && <StaffSelect className="input h-9 w-auto" value={closer} onChange={(v) => set("closer", v)} includeAll />}
      </div>

      <section className="mt-4 panel overflow-hidden">
        {rows.length === 0 ? (
          <EmptyState icon={GraduationCap} title={t("crm.sales.empty")} hint={t("crm.sales.emptyHint")} />
        ) : (
          <div className="overflow-x-auto scroll-thin">
            <table className="data-table text-[13px]">
              <thead>
                <tr>
                  <th>{t("crm.sales.date")}</th>
                  <th>{t("crm.sales.student")}</th>
                  <th>{t("crm.sales.course")}</th>
                  <th>{t("crm.credit.closer")}</th>
                  <th>{t("crm.credit.originalOwner")}</th>
                  <th className="text-end">{t("crm.sales.amount")}</th>
                  <th className="text-end">{t("crm.sales.paid")}</th>
                  <th>{t("crm.sales.state")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.id} className={cn("cursor-pointer hover:bg-sand-50", s.status === "cancelled" && "opacity-60")} onClick={() => set("sale", s.id)}>
                    <td className="py-2.5 whitespace-nowrap tabular">{formatDate(s.registrationDate, locale)}</td>
                    <td>
                      <span className="font-semibold" dir="auto">{s.studentName}</span> <DemoBadge show={s.isDemo} />
                      {s.phone && <span className="block text-xs muted ltr-inline">{formatPhone(s.phone)}</span>}
                    </td>
                    <td className="max-w-40 truncate">{courseName(s.courseId)}</td>
                    <td className="font-medium">{staffName(s.closerId)}</td>
                    <td className={cn(s.originalOwnerId !== s.closerId && "text-violet-700")}>{s.originalOwnerId ? staffName(s.originalOwnerId) : "—"}</td>
                    <td className="text-end tabular">{money(s.amountDzd)}</td>
                    <td className="text-end tabular">{money(s.paidDzd)}</td>
                    <td>
                      <span className="flex flex-wrap gap-1">
                        {s.status === "cancelled" ? <Badge tone="neutral">{t("crm.sales.cancelled")}</Badge> : <PaymentBadge status={s.paymentStatus} />}
                        {s.status === "active" && !s.verified && <Badge tone="amber" dot>{t("crm.sales.unverified")}</Badge>}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {saleId && <SaleModal id={saleId} onClose={() => set("sale", "")} />}
    </PageBody>
  );
}

// ── One registration ────────────────────────────────────────────────────────
interface History {
  sale: Sale;
  payments: Payment[];
  corrections: AttributionChange[];
}

type Panel = "none" | "pay" | "refund" | "correct" | "edit" | "cancel";

function SaleModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, locale } = useI18n();
  const { saleById, can, apply, run, openLead } = useCrm();
  const staffName = useStaffName();
  const courseName = useCourseName();
  const sale = saleById.get(id);
  const [history, setHistory] = useState<History | null>(null);
  const [panel, setPanel] = useState<Panel>("none");

  useEffect(() => {
    let alive = true;
    api<History>("sales.history", { id })
      .then((h) => alive && setHistory(h))
      .catch(() => alive && setHistory(null));
    return () => {
      alive = false;
    };
  }, [id, sale?.updatedAt]);

  if (!sale) {
    return (
      <Modal open onClose={onClose} title={t("crm.sales.title")}>
        <EmptyState compact icon={GraduationCap} title={t("crm.sales.notFound")} />
      </Modal>
    );
  }
  const active = sale.status === "active";
  const money = (v: number) => formatDzd(v, locale);

  const verify = async () => {
    const updated = await run<Sale>("sales.verify", { id: sale.id }, t("crm.sales.verifiedToast"));
    if (updated) apply("sales", updated);
  };

  return (
    <Modal open onClose={onClose} title={sale.studentName} subtitle={`${courseName(sale.courseId)} · ${formatDate(sale.registrationDate, locale)}`} size="lg">
      <div className="grid gap-4">
        <div className="flex flex-wrap gap-1.5">
          {active ? <PaymentBadge status={sale.paymentStatus} /> : <Badge tone="neutral">{t("crm.sales.cancelled")}</Badge>}
          {sale.verified ? (
            <Badge tone="emerald" dot>{t("crm.sales.verifiedBy", { name: staffName(sale.verifiedBy) })}</Badge>
          ) : (
            active && <Badge tone="amber" dot>{t("crm.sales.unverified")}</Badge>
          )}
          {sale.sessionLabel && <Badge tone="neutral">{sale.sessionLabel}</Badge>}
          <DemoBadge show={sale.isDemo} />
        </div>
        {!active && (
          <p className="rounded-lg bg-sand-100 px-3 py-2 text-sm">
            {t("crm.sales.cancelledInfo", { name: staffName(sale.cancelledBy), date: formatDateTime(sale.cancelledAt, locale), reason: sale.cancelReason ?? "" })}
          </p>
        )}

        <div className="grid sm:grid-cols-3 gap-3">
          <div className="rounded-xl border border-[var(--line)] p-3">
            <p className="text-xs muted">{t("crm.sales.amount")}</p>
            <p className="text-lg font-bold tabular">{money(sale.amountDzd)}</p>
          </div>
          <div className="rounded-xl border border-[var(--line)] p-3">
            <p className="text-xs muted">{t("crm.sales.paid")}</p>
            <p className="text-lg font-bold tabular">{money(sale.paidDzd)}</p>
          </div>
          <div className={cn("rounded-xl border p-3", outstandingOf(sale) > 0 ? "border-amber-200 bg-amber-50/50" : "border-[var(--line)]")}>
            <p className="text-xs muted">{t("crm.finance.remaining")}</p>
            <p className="text-lg font-bold tabular">{money(outstandingOf(sale))}</p>
          </div>
        </div>

        <section className="rounded-xl bg-sand-50 border border-[var(--line)] p-4 text-sm grid gap-1.5">
          <p className="font-semibold">{t("crm.register.creditTitle")}</p>
          <Credit label={t("crm.credit.originalOwner")}>{sale.originalOwnerId ? staffName(sale.originalOwnerId) : "—"}</Credit>
          <Credit label={t("crm.credit.ownerAtClose")}>{staffName(sale.ownerAtClose)}</Credit>
          <Credit label={t("crm.credit.contributors")}>{sale.contributors.map(staffName).join(" · ") || "—"}</Credit>
          <Credit label={t("crm.credit.closer")}><strong>{staffName(sale.closerId)}</strong></Credit>
          {sale.commissionDzd > 0 && <Credit label={t("crm.performance.commission")}>{money(sale.commissionDzd)}</Credit>}
        </section>

        {history && history.corrections.length > 0 && (
          <section>
            <h3 className="eyebrow mb-2">{t("crm.sales.corrections")}</h3>
            <ul className="grid gap-1.5 text-sm">
              {history.corrections.map((c) => (
                <li key={c.id} className="rounded-lg border border-[var(--line)] px-3 py-2">
                  <p>{t("crm.activity.text.sale_corrected", { from: staffName(c.fromCloserId), to: staffName(c.toCloserId), reason: c.reason })}</p>
                  <p className="text-xs muted">{staffName(c.byId)} · {formatDateTime(c.createdAt, locale)}</p>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section>
          <h3 className="eyebrow mb-2">{t("crm.payments.title")}</h3>
          {!history ? (
            <SkeletonRows rows={2} />
          ) : history.payments.length === 0 ? (
            <p className="text-sm muted">{t("crm.payments.none")}</p>
          ) : (
            <table className="data-table text-[13px]">
              <tbody>
                {history.payments.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2 tabular">{formatDate(p.paidOn, locale)}</td>
                    <td>{p.kind === "refund" ? <Badge tone="rose">{t("crm.payments.refund")}</Badge> : t(`crm.method.${p.method}`)}</td>
                    <td className="muted">{staffName(p.recordedBy)}{p.note ? ` — ${p.note}` : ""}</td>
                    <td className={cn("text-end tabular font-semibold", p.kind === "refund" && "text-rose-700")}>
                      {p.kind === "refund" ? "−" : ""}
                      {money(p.amountDzd)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        {panel === "pay" || panel === "refund" ? (
          <PaymentForm sale={sale} kind={panel === "pay" ? "payment" : "refund"} onDone={() => setPanel("none")} />
        ) : panel === "correct" ? (
          <CorrectForm sale={sale} onDone={() => setPanel("none")} />
        ) : panel === "cancel" ? (
          <CancelSaleForm sale={sale} onDone={() => setPanel("none")} />
        ) : panel === "edit" ? (
          <EditForm sale={sale} onDone={() => setPanel("none")} />
        ) : (
          <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--line)]">
            {active && can("sales.verify") && !sale.verified && (
              <button type="button" className="btn btn-primary btn-sm" onClick={verify}>
                <BadgeCheck className="size-3.5" />
                {t("crm.sales.verify")}
              </button>
            )}
            {active && can("payments.manage") && outstandingOf(sale) > 0 && (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setPanel("pay")}>{t("crm.payments.record")}</button>
            )}
            {can("payments.manage") && sale.paidDzd > 0 && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPanel("refund")}>{t("crm.payments.refund")}</button>
            )}
            {active && can("sales.verify") && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPanel("correct")}>{t("crm.sales.correct")}</button>
            )}
            {active && (can("sales.verify") || can("payments.manage")) && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPanel("edit")}>{t("crm.common.edit")}</button>
            )}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { onClose(); openLead(sale.leadId); }}>{t("crm.sales.openLead")}</button>
            {active && can("sales.verify") && (
              <button type="button" className="btn btn-ghost btn-sm text-rose-700 ms-auto" onClick={() => setPanel("cancel")}>{t("crm.sales.cancel")}</button>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

function useFormSubmit(onDone: () => void) {
  const { t } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (task: () => Promise<void>, success: string) => {
    setBusy(true);
    setError(null);
    try {
      await task();
      toast.success(success);
      onDone();
    } catch (err) {
      setError(errorMessage(t, err));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, submit };
}

function FormFooter({ busy, error, onCancel, label }: { busy: boolean; error: string | null; onCancel: () => void; label: string }) {
  const { t } = useI18n();
  return (
    <>
      {error && <p className="sm:col-span-2 rounded-lg bg-rose-50 text-rose-800 px-3 py-2 text-sm">{error}</p>}
      <div className="sm:col-span-2 flex justify-end gap-2">
        <button type="button" className="btn btn-secondary btn-sm" onClick={onCancel}>{t("crm.common.cancel")}</button>
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
          {busy && <Spinner />}
          {label}
        </button>
      </div>
    </>
  );
}

function PaymentForm({ sale, kind, onDone }: { sale: Sale; kind: PaymentKind; onDone: () => void }) {
  const { t } = useI18n();
  const { apply } = useCrm();
  const max = kind === "payment" ? outstandingOf(sale) : sale.paidDzd;
  const [amount, setAmount] = useState(String(max));
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [paidOn, setPaidOn] = useState(dayKey(new Date()));
  const [note, setNote] = useState("");
  const { busy, error, submit } = useFormSubmit(onDone);
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(async () => {
      const result = await api<{ sale: Sale; payment: Payment }>("payments.create", { saleId: sale.id, kind, amountDzd: Math.round(Number(amount)), method, paidOn, note: note.trim() || null });
      apply("sales", result.sale);
      apply("payments", result.payment);
    }, t("crm.payments.saved"));
  };
  return (
    <form onSubmit={onSubmit} className="grid sm:grid-cols-2 gap-3 pt-3 border-t border-[var(--line)]">
      <p className="sm:col-span-2 font-semibold text-sm">{kind === "payment" ? t("crm.payments.record") : t("crm.payments.refund")}</p>
      <Field label={t("crm.sales.amount")}>
        <input type="number" min={1} max={max} className="input tabular" required value={amount} onChange={(e) => setAmount(e.target.value)} />
      </Field>
      <Field label={t("crm.payments.method")}>
        <select className="input" value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
          {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{t(`crm.method.${m}`)}</option>)}
        </select>
      </Field>
      <Field label={t("crm.payments.date")}>
        <input type="date" className="input" required value={paidOn} max={dayKey(new Date())} onChange={(e) => setPaidOn(e.target.value)} />
      </Field>
      <Field label={t("crm.common.notes")} optional>
        <input className="input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <FormFooter busy={busy} error={error} onCancel={onDone} label={t("crm.common.save")} />
    </form>
  );
}

function CorrectForm({ sale, onDone }: { sale: Sale; onDone: () => void }) {
  const { t } = useI18n();
  const { apply, reload } = useCrm();
  const [closerId, setCloserId] = useState(sale.closerId);
  const [reason, setReason] = useState("");
  const { busy, error, submit } = useFormSubmit(onDone);
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(async () => {
      apply("sales", await api<Sale>("sales.correctAttribution", { id: sale.id, closerId, reason }));
      await reload();
    }, t("crm.sales.correctedToast"));
  };
  return (
    <form onSubmit={onSubmit} className="grid sm:grid-cols-2 gap-3 pt-3 border-t border-[var(--line)]">
      <p className="sm:col-span-2 font-semibold text-sm">{t("crm.sales.correct")}</p>
      <p className="sm:col-span-2 text-xs muted">{t("crm.sales.correctHint")}</p>
      <Field label={t("crm.credit.closer")}>
        <StaffSelect value={closerId} onChange={setCloserId} required />
      </Field>
      <Field label={t("crm.common.reason")}>
        <input className="input" required minLength={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <FormFooter busy={busy} error={error} onCancel={onDone} label={t("crm.common.save")} />
    </form>
  );
}

function EditForm({ sale, onDone }: { sale: Sale; onDone: () => void }) {
  const { t } = useI18n();
  const { apply } = useCrm();
  const [amount, setAmount] = useState(String(sale.amountDzd));
  const [date, setDate] = useState(sale.registrationDate);
  const [session, setSession] = useState(sale.sessionLabel ?? "");
  const [notes, setNotes] = useState(sale.notes ?? "");
  const { busy, error, submit } = useFormSubmit(onDone);
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(async () => {
      apply(
        "sales",
        await api<Sale>("sales.update", { id: sale.id, amountDzd: Math.round(Number(amount)), registrationDate: date, sessionLabel: session.trim() || null, notes: notes.trim() || null }),
      );
    }, t("crm.common.saved"));
  };
  return (
    <form onSubmit={onSubmit} className="grid sm:grid-cols-2 gap-3 pt-3 border-t border-[var(--line)]">
      <Field label={t("crm.sales.amount")}>
        <input type="number" min={sale.paidDzd} className="input tabular" required value={amount} onChange={(e) => setAmount(e.target.value)} />
      </Field>
      <Field label={t("crm.sales.date")}>
        <input type="date" className="input" required value={date} max={dayKey(new Date())} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <Field label={t("crm.register.session")} optional>
        <input className="input" maxLength={120} value={session} onChange={(e) => setSession(e.target.value)} />
      </Field>
      <Field label={t("crm.common.notes")} optional>
        <input className="input" maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      <FormFooter busy={busy} error={error} onCancel={onDone} label={t("crm.common.save")} />
    </form>
  );
}

function CancelSaleForm({ sale, onDone }: { sale: Sale; onDone: () => void }) {
  const { t } = useI18n();
  const { apply, reload } = useCrm();
  const [reason, setReason] = useState("");
  const { busy, error, submit } = useFormSubmit(onDone);
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(async () => {
      apply("sales", await api<Sale>("sales.cancel", { id: sale.id, reason }));
      await reload();
    }, t("crm.sales.cancelledToast"));
  };
  return (
    <form onSubmit={onSubmit} className="grid sm:grid-cols-2 gap-3 pt-3 border-t border-[var(--line)]">
      <p className="sm:col-span-2 font-semibold text-sm text-rose-700">{t("crm.sales.cancelTitle")}</p>
      <p className="sm:col-span-2 text-xs muted">{t("crm.sales.cancelBody")}</p>
      <Field label={t("crm.common.reason")} className="sm:col-span-2">
        <input className="input" required minLength={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <FormFooter busy={busy} error={error} onCancel={onDone} label={t("crm.sales.cancelConfirm")} />
    </form>
  );
}
