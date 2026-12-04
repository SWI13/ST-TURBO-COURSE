import { useMemo, useState, type FormEvent } from "react";
import { KeyRound, Pencil, RefreshCw, UserPlus, UsersRound } from "lucide-react";
import { api, ApiError, errorMessage } from "~/crm/api";
import { PageBody } from "~/crm/shell";
import { useCrm } from "~/crm/store";
import { useI18n } from "~/i18n";
import { ROLES, type Role } from "~/lib/constants";
import { cn, formatDzd, timeAgo } from "~/lib/format";
import { displayLogin } from "~/lib/login";
import { GRANTABLE, roleCapabilities, type Capability } from "~/lib/permissions";
import { isOpen } from "~/lib/constants";
import type { Staff } from "~/lib/types";
import { Avatar, Badge, EmptyState, Field, Modal, PageHeader, Spinner } from "~/ui";
import { useConfirm, useToast } from "~/ui/feedback";

const ROLE_TONE: Record<Role, string> = { owner: "navy", manager: "gold", sales: "teal", accountant: "violet" };

export default function TeamPage() {
  const { t, locale } = useI18n();
  const { data, can, apply, run } = useCrm();
  const confirm = useConfirm();
  const manage = can("team.manage");
  const [editing, setEditing] = useState<Staff | "new" | null>(null);
  const [resetFor, setResetFor] = useState<Staff | null>(null);
  const open = useMemo(() => {
    const map = new Map<string, number>();
    for (const l of data.leads) if (l.assignedTo && isOpen(l.status)) map.set(l.assignedTo, (map.get(l.assignedTo) ?? 0) + 1);
    return map;
  }, [data.leads]);
  const staff = [...data.staff].sort((a, b) => Number(b.isActive) - Number(a.isActive) || ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || a.name.localeCompare(b.name));

  const toggleActive = async (member: Staff) => {
    if (member.isActive && !(await confirm({ title: t("crm.team.deactivate"), body: t("crm.team.deactivateConfirm", { name: member.name, n: open.get(member.id) ?? 0 }), danger: true, confirmLabel: t("crm.team.deactivate") }))) return;
    const updated = await run<Staff>("team.update", { id: member.id, isActive: !member.isActive }, t("crm.common.saved"));
    if (updated) apply("staff", updated);
  };
  const toggleRotation = async (member: Staff) => {
    const updated = await run<Staff>("team.update", { id: member.id, inRotation: !member.inRotation });
    if (updated) apply("staff", updated);
  };

  if (!can("team.view")) return <PageBody><EmptyState icon={UsersRound} title={t("crm.errors.forbidden")} /></PageBody>;

  return (
    <PageBody>
      <PageHeader
        title={t("crm.team.title")}
        subtitle={manage ? t("crm.team.subtitle") : t("crm.team.viewOnly")}
        actions={
          manage && (
            <button type="button" className="btn btn-primary" onClick={() => setEditing("new")}>
              <UserPlus className="size-4" />
              {t("crm.team.new")}
            </button>
          )
        }
      />
      <div className="panel overflow-x-auto scroll-thin">
        <table className="data-table min-w-[60rem] text-[13px]">
          <thead>
            <tr>
              <th>{t("crm.common.employee")}</th>
              <th>{t("crm.team.role")}</th>
              <th>{t("crm.team.status")}</th>
              <th title={t("crm.team.rotationHint")}>{t("crm.team.rotation")}</th>
              <th className="text-end">{t("crm.team.openLeads")}</th>
              <th>{t("crm.team.targets")}</th>
              <th>{t("crm.team.lastLogin")}</th>
              {manage && <th />}
            </tr>
          </thead>
          <tbody>
            {staff.map((member) => (
              <tr key={member.id} className={cn(!member.isActive && "opacity-55")}>
                <td className="py-2.5">
                  <span className="flex items-center gap-3">
                    <Avatar name={member.name} />
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5 font-semibold">
                        {member.name}
                        {member.id === data.me.id && <Badge tone="emerald">{t("crm.performance.you")}</Badge>}
                        {member.email.endsWith("@demo.invalid") && <Badge tone="demo">{t("crm.team.demoAccount")}</Badge>}
                      </span>
                      {member.email && <span className="block text-xs muted ltr-inline">{displayLogin(member.email)}</span>}
                    </span>
                  </span>
                </td>
                <td>
                  <Badge tone={ROLE_TONE[member.role]}>{t(`crm.role.${member.role}`)}</Badge>
                  {member.extraCaps.length > 0 && <span className="ms-1 text-xs muted" title={member.extraCaps.map((c) => t(`crm.cap.${c}`)).join(", ")}>+{member.extraCaps.length}</span>}
                </td>
                <td><Badge tone={member.isActive ? "emerald" : "neutral"} dot>{member.isActive ? t("crm.team.active") : t("crm.team.inactive")}</Badge></td>
                <td>
                  {member.role === "accountant" ? (
                    <span className="muted">—</span>
                  ) : manage ? (
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={member.inRotation} disabled={!member.isActive} onChange={() => toggleRotation(member)} />
                      <RefreshCw className={cn("size-3.5", member.inRotation ? "text-emerald-600" : "text-navy-300")} />
                    </label>
                  ) : member.inRotation ? (
                    t("crm.common.yes")
                  ) : (
                    t("crm.common.no")
                  )}
                </td>
                <td className="text-end tabular">{open.get(member.id) ?? 0}</td>
                <td className="text-xs">
                  {member.targetSales > 0 && <span className="block">{t("crm.team.targetSalesN", { n: member.targetSales })}</span>}
                  {member.targetRevenueDzd > 0 && <span className="block muted">{formatDzd(member.targetRevenueDzd, locale)}</span>}
                  {!member.targetSales && !member.targetRevenueDzd && <span className="muted">—</span>}
                </td>
                <td className="muted whitespace-nowrap">{member.lastLoginAt ? timeAgo(member.lastLoginAt, locale) : t("crm.common.never")}</td>
                {manage && (
                  <td className="text-end whitespace-nowrap">
                    <button type="button" className="icon-btn" onClick={() => setEditing(member)} aria-label={t("crm.team.edit")} title={t("crm.team.edit")}><Pencil className="size-4" /></button>
                    <button type="button" className="icon-btn" onClick={() => setResetFor(member)} aria-label={t("crm.team.resetPassword")} title={t("crm.team.resetPassword")}><KeyRound className="size-4" /></button>
                    {member.id !== data.me.id && (
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => toggleActive(member)}>
                        {member.isActive ? t("crm.team.deactivate") : t("crm.team.activate")}
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs muted">{t("crm.team.deactivateNote")}</p>

      <dl className="mt-6 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {ROLES.map((role) => (
          <div key={role} className="rounded-xl border border-[var(--line)] bg-white/60 p-4">
            <dt><Badge tone={ROLE_TONE[role]}>{t(`crm.role.${role}`)}</Badge></dt>
            <dd className="mt-2 text-[13px] muted leading-relaxed">{t(`crm.roleHint.${role}`)}</dd>
          </div>
        ))}
      </dl>
      {editing && <StaffForm staff={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {resetFor && <ResetPassword staff={resetFor} onClose={() => setResetFor(null)} />}
    </PageBody>
  );
}

function StaffForm({ staff, onClose }: { staff: Staff | null; onClose: () => void }) {
  const { t } = useI18n();
  const { data, apply } = useCrm();
  const toast = useToast();
  const [name, setName] = useState(staff?.name ?? "");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>(staff?.role ?? "sales");
  const [extraCaps, setExtraCaps] = useState<Capability[]>(staff?.extraCaps ?? []);
  const [inRotation, setInRotation] = useState(staff?.inRotation ?? true);
  const [targetSales, setTargetSales] = useState(String(staff?.targetSales ?? 0));
  const [targetRevenue, setTargetRevenue] = useState(String(staff?.targetRevenueDzd ?? 0));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field: string | null; message: string } | null>(null);
  const base = new Set(roleCapabilities(role));
  const grantable = GRANTABLE.filter((c) => !base.has(c));
  const self = staff?.id === data.me.id;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const common = {
      name: name.trim(),
      role,
      extraCaps: extraCaps.filter((c) => !base.has(c)),
      inRotation: role === "accountant" ? false : inRotation,
      targetSales: Math.max(0, Math.round(Number(targetSales) || 0)),
      targetRevenueDzd: Math.max(0, Math.round(Number(targetRevenue) || 0)),
    };
    try {
      const saved = staff
        ? await api<Staff>("team.update", { id: staff.id, ...common })
        : await api<Staff>("team.create", { ...common, username, password });
      apply("staff", saved);
      toast.success(staff ? t("crm.common.saved") : t("crm.team.created"));
      onClose();
    } catch (err) {
      setError({ field: err instanceof ApiError ? ((err.details?.field as string) ?? null) : null, message: errorMessage(t, err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={staff ? t("crm.team.edit") : t("crm.team.new")} size="lg">
      <form onSubmit={submit} className="grid gap-4">
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label={t("crm.team.name")} className={staff ? "sm:col-span-2" : undefined}>
            <input required minLength={2} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} className="input" />
          </Field>
          {!staff && (
            <>
              <Field label={t("crm.auth.username")} hint={t("crm.auth.usernameHint")} error={error?.field === "username" ? error.message : null}>
                <input required pattern="[A-Za-z0-9][A-Za-z0-9._\-]{1,31}" autoCapitalize="none" spellCheck={false} dir="ltr" autoComplete="off" className="input" value={username} onChange={(e) => setUsername(e.target.value)} />
              </Field>
              <Field label={t("crm.auth.password")} hint={t("crm.auth.passwordHint")} className="sm:col-span-2">
                <input type="password" required minLength={10} dir="ltr" autoComplete="new-password" className="input" value={password} onChange={(e) => setPassword(e.target.value)} />
              </Field>
            </>
          )}
        </div>
        <fieldset>
          <legend className="field-label">{t("crm.team.role")}</legend>
          <div className="grid sm:grid-cols-2 gap-2">
            {ROLES.map((r) => (
              <label key={r} className={cn("flex items-start gap-3 rounded-xl border p-3 cursor-pointer", role === r ? "border-brand-400 bg-brand-50/60" : "border-[var(--line)]")}>
                <input type="radio" name="role" checked={role === r} onChange={() => setRole(r)} disabled={self && r !== "owner" && staff?.role === "owner"} className="mt-1 accent-[var(--accent)]" />
                <span>
                  <span className="block text-sm font-semibold">{t(`crm.role.${r}`)}</span>
                  <span className="block text-[13px] muted">{t(`crm.roleHint.${r}`)}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        {grantable.length > 0 && (
          <fieldset>
            <legend className="field-label">{t("crm.team.extraCaps")}</legend>
            <p className="text-xs muted mb-2">{t("crm.team.extraCapsHint")}</p>
            <div className="grid sm:grid-cols-2 gap-1.5">
              {grantable.map((cap) => (
                <label key={cap} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={extraCaps.includes(cap)} onChange={(e) => setExtraCaps((list) => (e.target.checked ? [...list, cap] : list.filter((c) => c !== cap)))} />
                  {t(`crm.cap.${cap}`)}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {role !== "accountant" && (
          <div className="grid sm:grid-cols-3 gap-3 items-end">
            <label className="flex items-center gap-2 text-sm h-10">
              <input type="checkbox" checked={inRotation} onChange={(e) => setInRotation(e.target.checked)} />
              {t("crm.team.inRotation")}
            </label>
            <Field label={t("crm.team.targetSales")} hint={t("crm.team.perMonth")}>
              <input type="number" min={0} max={1000} className="input tabular" value={targetSales} onChange={(e) => setTargetSales(e.target.value)} />
            </Field>
            <Field label={t("crm.team.targetRevenue")} hint={t("crm.team.perMonth")}>
              <input type="number" min={0} step={10000} className="input tabular" value={targetRevenue} onChange={(e) => setTargetRevenue(e.target.value)} />
            </Field>
          </div>
        )}
        {error && error.field !== "username" && <p role="alert" className="rounded-lg bg-rose-50 text-rose-700 text-sm px-3 py-2.5">{error.message}</p>}
        <div className="flex justify-end gap-2">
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

function ResetPassword({ staff, onClose }: { staff: Staff; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      await api("team.resetPassword", { id: staff.id, password: new FormData(event.currentTarget).get("password") });
      toast.success(t("crm.team.resetDone"));
      onClose();
    } catch (error) {
      toast.error(errorMessage(t, error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} title={t("crm.team.resetPassword")} subtitle={staff.name} size="sm">
      <form onSubmit={submit} className="grid gap-4">
        <Field label={t("crm.auth.newPassword")} hint={t("crm.auth.passwordHint")}>
          <input name="password" type="password" required minLength={10} dir="ltr" autoComplete="new-password" className="input" />
        </Field>
        <div className="flex justify-end gap-2">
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
