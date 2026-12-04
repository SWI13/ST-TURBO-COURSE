import { useMemo, useState, type FormEvent } from "react";
import { BookOpen, Pencil, Plus } from "lucide-react";
import { api, ApiError, errorMessage } from "~/crm/api";
import { PageBody } from "~/crm/shell";
import { useCrm } from "~/crm/store";
import { useI18n } from "~/i18n";
import { COURSE_STATUSES, type CourseStatus } from "~/lib/constants";
import { formatDzd, slugify } from "~/lib/format";
import { activeSale } from "~/lib/stats";
import type { Course } from "~/lib/types";
import { Badge, DemoBadge, EmptyState, Field, Modal, PageHeader, Spinner } from "~/ui";
import { useToast } from "~/ui/feedback";

export default function CoursesPage() {
  const { t, locale } = useI18n();
  const { data, can } = useCrm();
  const [editing, setEditing] = useState<Course | "new" | null>(null);
  const stats = useMemo(() => {
    const map = new Map<string, { leads: number; open: number; registrations: number }>();
    for (const c of data.courses) map.set(c.id, { leads: 0, open: 0, registrations: 0 });
    for (const l of data.leads) {
      const row = l.courseId ? map.get(l.courseId) : undefined;
      if (!row) continue;
      row.leads += 1;
      if (l.status !== "converted" && l.status !== "lost") row.open += 1;
    }
    for (const s of data.sales.filter(activeSale)) {
      const row = map.get(s.courseId);
      if (row) row.registrations += 1;
    }
    return map;
  }, [data.courses, data.leads, data.sales]);
  const manage = can("catalog.manage");

  return (
    <PageBody>
      <PageHeader
        title={t("crm.courses.title")}
        subtitle={t("crm.courses.subtitle")}
        actions={
          manage && (
            <button type="button" className="btn btn-primary" onClick={() => setEditing("new")}>
              <Plus className="size-4" />
              {t("crm.courses.new")}
            </button>
          )
        }
      />
      {data.courses.length === 0 ? (
        <div className="panel">
          <EmptyState icon={BookOpen} title={t("crm.courses.empty")} />
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {data.courses.map((c) => {
            const s = stats.get(c.id)!;
            return (
              <article key={c.id} className="panel p-5 flex flex-col gap-3">
                <header className="flex items-start gap-3">
                  <span className="grid place-items-center size-10 rounded-xl bg-brand-50 text-brand-600 shrink-0">
                    <BookOpen className="size-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 className="font-semibold truncate">{c.name}</h2>
                    {c.nameAr && <p className="text-sm muted truncate" dir="rtl">{c.nameAr}</p>}
                  </div>
                  <Badge tone={c.status === "active" ? "emerald" : "neutral"} dot>{t(`crm.courses.status.${c.status}`)}</Badge>
                  <DemoBadge show={c.isDemo} />
                </header>
                <dl className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-lg bg-sand-50 py-2"><dt className="text-[11px] muted">{t("crm.courses.leads")}</dt><dd className="font-bold tabular">{s.leads}</dd></div>
                  <div className="rounded-lg bg-sand-50 py-2"><dt className="text-[11px] muted">{t("crm.courses.open")}</dt><dd className="font-bold tabular">{s.open}</dd></div>
                  <div className="rounded-lg bg-sand-50 py-2"><dt className="text-[11px] muted">{t("crm.overview.registrations")}</dt><dd className="font-bold tabular">{s.registrations}</dd></div>
                </dl>
                <p className="text-sm flex flex-wrap gap-x-3 gap-y-1 muted">
                  <span className="font-semibold text-navy-900 tabular">{c.priceDzd ? formatDzd(c.priceDzd, locale) : t("crm.courses.noPrice")}</span>
                  {c.durationDays ? <span>{t("crm.courses.days", { n: c.durationDays })}</span> : null}
                  <span className="ltr-inline font-mono text-xs">[{c.refCode}]</span>
                  <span className="ltr-inline font-mono text-xs">/{c.slug}</span>
                </p>
                {c.description && <p className="text-sm muted line-clamp-3">{c.description}</p>}
                {manage && (
                  <button type="button" className="btn btn-secondary btn-sm self-start mt-auto" onClick={() => setEditing(c)}>
                    <Pencil className="size-3.5" />
                    {t("crm.common.edit")}
                  </button>
                )}
              </article>
            );
          })}
        </div>
      )}
      <p className="mt-6 text-xs muted max-w-2xl">{t("crm.courses.websiteNote")}</p>
      {editing && <CourseModal course={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </PageBody>
  );
}

function CourseModal({ course, onClose }: { course: Course | null; onClose: () => void }) {
  const { t } = useI18n();
  const { apply } = useCrm();
  const toast = useToast();
  const [form, setForm] = useState({
    name: course?.name ?? "",
    nameAr: course?.nameAr ?? "",
    slug: course?.slug ?? "",
    refCode: course?.refCode ?? "",
    priceDzd: course?.priceDzd != null ? String(course.priceDzd) : "",
    durationDays: course?.durationDays != null ? String(course.durationDays) : "",
    description: course?.description ?? "",
    status: (course?.status ?? "active") as CourseStatus,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field: string | null; message: string } | null>(null);
  const set = (key: keyof typeof form, value: string) => setForm((f) => ({ ...f, [key]: value }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const fields = {
      name: form.name.trim(),
      nameAr: form.nameAr.trim() || null,
      slug: form.slug.trim() || slugify(form.name),
      refCode: form.refCode.trim().toUpperCase(),
      priceDzd: form.priceDzd ? Math.round(Number(form.priceDzd)) : null,
      durationDays: form.durationDays ? Math.round(Number(form.durationDays)) : null,
      description: form.description.trim() || null,
      status: form.status,
    };
    try {
      const saved = course ? await api<Course>("courses.update", { id: course.id, patch: fields }) : await api<Course>("courses.create", fields);
      apply("courses", saved);
      toast.success(t("crm.common.saved"));
      onClose();
    } catch (err) {
      setError({ field: err instanceof ApiError ? ((err.details?.field as string) ?? null) : null, message: errorMessage(t, err) });
    } finally {
      setBusy(false);
    }
  };
  const fieldError = (name: string) => (error?.field === name ? error.message : null);

  return (
    <Modal open onClose={onClose} title={course ? t("crm.courses.edit") : t("crm.courses.new")} size="lg">
      <form onSubmit={submit} className="grid sm:grid-cols-2 gap-4">
        <Field label={t("crm.courses.name")}>
          <input className="input" required minLength={2} maxLength={160} value={form.name} onChange={(e) => set("name", e.target.value)} />
        </Field>
        <Field label={t("crm.courses.nameAr")} optional>
          <input className="input" dir="rtl" maxLength={160} value={form.nameAr} onChange={(e) => set("nameAr", e.target.value)} />
        </Field>
        <Field label={t("crm.courses.slug")} hint={t("crm.courses.slugHint")} error={fieldError("slug")}>
          <input className="input font-mono" dir="ltr" pattern="[a-z0-9\-]{2,60}" value={form.slug} placeholder={slugify(form.name)} onChange={(e) => set("slug", e.target.value.toLowerCase())} />
        </Field>
        <Field label={t("crm.courses.refCode")} hint={t("crm.courses.refHint")} error={fieldError("refCode")}>
          <input className="input font-mono" dir="ltr" required pattern="[A-Za-z]{3}-[0-9]{2,4}" value={form.refCode} placeholder="TRB-02" onChange={(e) => set("refCode", e.target.value.toUpperCase())} />
        </Field>
        <Field label={t("crm.courses.price")} optional>
          <input type="number" min={0} step={500} className="input tabular" dir="ltr" value={form.priceDzd} onChange={(e) => set("priceDzd", e.target.value)} />
        </Field>
        <Field label={t("crm.courses.duration")} optional>
          <input type="number" min={0} max={3650} className="input tabular" dir="ltr" value={form.durationDays} onChange={(e) => set("durationDays", e.target.value)} />
        </Field>
        <Field label={t("crm.courses.statusLabel")}>
          <select className="input" value={form.status} onChange={(e) => set("status", e.target.value)}>
            {COURSE_STATUSES.map((s) => <option key={s} value={s}>{t(`crm.courses.status.${s}`)}</option>)}
          </select>
        </Field>
        <Field label={t("crm.courses.description")} optional className="sm:col-span-2">
          <textarea className="input" rows={3} maxLength={4000} value={form.description} onChange={(e) => set("description", e.target.value)} />
        </Field>
        {error && !error.field && <p className="sm:col-span-2 rounded-lg bg-rose-50 text-rose-800 px-3 py-2 text-sm">{error.message}</p>}
        <div className="sm:col-span-2 flex justify-end gap-2">
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t("crm.common.cancel")}</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy && <Spinner />}
            {t("crm.common.save")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
