import { useState, type FormEvent, type ReactNode } from "react";
import { useRevalidator } from "react-router";
import { Building2, KeyRound, Play, Trophy, UserRoundCog, Workflow } from "lucide-react";
import { api, errorMessage } from "~/crm/api";
import { PageBody } from "~/crm/shell";
import { playChime } from "~/crm/sound";
import { useCrm } from "~/crm/store";
import { useI18n } from "~/i18n";
import { DEFAULT_SCORING, LOCALES, type Locale, type Scoring } from "~/lib/constants";
import { cn } from "~/lib/format";
import type { Settings } from "~/lib/types";
import { Field, PageHeader, Spinner } from "~/ui";
import { useToast } from "~/ui/feedback";

const LOCALE_LABEL: Record<Locale, string> = { fr: "Français", ar: "العربية", en: "English" };
const SCORING_KEYS: Array<keyof Scoring> = ["conversion", "verifiedBonus", "assist", "qualified", "followupOnTime", "followupLate", "overduePenalty", "graceMinutes"];

function Section({ icon: Icon, title, hint, children }: { icon: typeof Building2; title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="grid gap-5 lg:grid-cols-[17rem_1fr] py-8 border-b border-[var(--line)] last:border-0">
      <div>
        <h2 className="flex items-center gap-2 font-display text-lg font-semibold">
          <Icon className="size-5 text-brand-500" />
          {title}
        </h2>
        {hint && <p className="mt-1.5 text-[13px] muted leading-relaxed">{hint}</p>}
      </div>
      <div className="panel p-5 sm:p-6">{children}</div>
    </section>
  );
}

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (value: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex items-start gap-3 cursor-pointer">
      <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className={cn("relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition-colors", checked ? "bg-emerald-600" : "bg-navy-200")}>
        <span className={cn("absolute top-0.5 start-0.5 size-5 rounded-full bg-white shadow transition-transform", checked && "translate-x-5 rtl:-translate-x-5")} />
      </button>
      <span>
        <span className="block text-sm font-medium">{label}</span>
        {hint && <span className="block text-[13px] muted">{hint}</span>}
      </span>
    </label>
  );
}

export default function SettingsPage() {
  const { t, locale } = useI18n();
  const { data, can, apply, sound, setSound } = useCrm();
  const toast = useToast();
  const revalidator = useRevalidator();
  const settings = data.settings;
  const [busy, setBusy] = useState<string | null>(null);
  const [scoring, setScoring] = useState<Scoring>(settings.scoring);
  const [commission, setCommission] = useState(String(settings.commissionPercent));
  const s = "crm.settings";

  const call = async (section: string, name: string, input: unknown) => {
    setBusy(section);
    try {
      apply("settings", await api<Settings>(name, input));
      toast.success(t("crm.common.saved"));
    } catch (error) {
      toast.error(errorMessage(t, error));
    } finally {
      setBusy(null);
    }
  };

  const chooseLocale = (next: Locale) => {
    document.cookie = `crm_locale=${next}; Path=/; Max-Age=31536000; SameSite=Lax`;
    void revalidator.revalidate();
  };

  const saveAcademy = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? "").trim() || null;
    void call("academy", "settings.update", {
      academyName: String(form.get("academyName") ?? "").trim(),
      academyNameAr: value("academyNameAr"),
      phone: value("phone"),
      whatsappNumber: value("whatsappNumber"),
      email: value("email"),
      address: value("address"),
    });
  };

  const SaveButton = ({ section }: { section: string }) => (
    <button type="submit" className="btn btn-primary" disabled={busy === section}>
      {busy === section && <Spinner />}
      {t("crm.common.save")}
    </button>
  );

  return (
    <PageBody>
      <PageHeader title={t(`${s}.title`)} subtitle={t(`${s}.subtitle`)} />
      <div className="max-w-5xl">
        <Section icon={UserRoundCog} title={t(`${s}.personal`)}>
          <div className="grid gap-6">
            <div>
              <span className="field-label">{t(`${s}.language`)}</span>
              <div className="flex flex-wrap gap-2">
                {LOCALES.map((l) => (
                  <button key={l} type="button" lang={l} aria-pressed={l === locale} onClick={() => chooseLocale(l)} className={cn("btn", l === locale ? "btn-navy" : "btn-secondary")}>
                    {LOCALE_LABEL[l]}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <Toggle checked={sound} onChange={setSound} label={t(`${s}.sound`)} hint={t(`${s}.soundHint`)} />
              <button type="button" className="btn btn-secondary btn-sm" onClick={playChime}>
                <Play className="size-3.5" />
                {t(`${s}.testSound`)}
              </button>
            </div>
          </div>
        </Section>

        <Section icon={KeyRound} title={t(`${s}.password`)}>
          <ChangePassword />
        </Section>

        {can("settings.manage") && (
          <>
            <Section icon={Building2} title={t(`${s}.academy`)} hint={t(`${s}.academyHint`)}>
              <form onSubmit={saveAcademy} className="grid sm:grid-cols-2 gap-4">
                <Field label={t(`${s}.f.academyName`)}><input name="academyName" required maxLength={160} defaultValue={settings.academyName} className="input" /></Field>
                <Field label={t(`${s}.f.academyNameAr`)} optional><input name="academyNameAr" dir="rtl" lang="ar" maxLength={160} defaultValue={settings.academyNameAr ?? ""} className="input" /></Field>
                <Field label={t(`${s}.f.phone`)} optional><input name="phone" type="tel" dir="ltr" maxLength={30} defaultValue={settings.phone ?? ""} className="input" /></Field>
                <Field label={t(`${s}.f.whatsapp`)} hint={t(`${s}.f.whatsappHint`)} optional>
                  <input name="whatsappNumber" inputMode="numeric" dir="ltr" maxLength={20} defaultValue={settings.whatsappNumber ?? ""} placeholder="213563531042" className="input" />
                </Field>
                <Field label={t(`${s}.f.email`)} optional><input name="email" type="email" dir="ltr" maxLength={190} defaultValue={settings.email ?? ""} className="input" /></Field>
                <Field label={t(`${s}.f.address`)} optional><input name="address" maxLength={300} defaultValue={settings.address ?? ""} className="input" /></Field>
                <div className="sm:col-span-2 flex justify-end"><SaveButton section="academy" /></div>
              </form>
            </Section>

            <Section icon={Workflow} title={t(`${s}.automation`)} hint={t(`${s}.automationHint`)}>
              <form
                className="grid gap-5"
                onSubmit={(event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  void call("automation", "settings.update", {
                    autoAssign: form.get("autoAssign") as Settings["autoAssign"],
                    autoContacted: form.get("autoContacted") === "on",
                    soundDefault: form.get("soundDefault") === "on",
                    crmLocale: form.get("crmLocale") as Locale,
                  });
                }}
              >
                <Field label={t(`${s}.autoAssign`)} hint={t(`${s}.autoAssignHint`)}>
                  <select name="autoAssign" className="input sm:max-w-md" defaultValue={settings.autoAssign}>
                    <option value="round_robin">{t(`${s}.autoAssignRR`)}</option>
                    <option value="off">{t(`${s}.autoAssignOff`)}</option>
                  </select>
                </Field>
                <label className="flex items-start gap-3 text-sm">
                  <input type="checkbox" name="autoContacted" defaultChecked={settings.autoContacted} className="mt-0.5 size-4 accent-[var(--accent)]" />
                  {t(`${s}.autoContacted`)}
                </label>
                <label className="flex items-start gap-3 text-sm">
                  <input type="checkbox" name="soundDefault" defaultChecked={settings.soundDefault} className="mt-0.5 size-4 accent-[var(--accent)]" />
                  {t(`${s}.soundDefault`)}
                </label>
                <Field label={t(`${s}.crmLocale`)}>
                  <select name="crmLocale" className="input sm:max-w-xs" defaultValue={settings.crmLocale}>
                    {LOCALES.map((l) => <option key={l} value={l}>{LOCALE_LABEL[l]}</option>)}
                  </select>
                </Field>
                <div className="flex justify-end"><SaveButton section="automation" /></div>
              </form>
            </Section>
          </>
        )}

        {can("scoring.manage") && (
          <Section icon={Trophy} title={t(`${s}.scoring`)} hint={t(`${s}.scoringHint`)}>
            <form
              className="grid gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                void call("scoring", "settings.updateScoring", { scoring, commissionPercent: Number(commission) || 0 });
              }}
            >
              <div className="grid sm:grid-cols-2 gap-4">
                {SCORING_KEYS.map((key) => (
                  <Field key={key} label={t(`crm.scoring.field.${key}`)} hint={t(`crm.scoring.hint.${key}`)}>
                    <input
                      type="number"
                      min={0}
                      max={key === "graceMinutes" ? 1440 : 10000}
                      className="input tabular sm:max-w-40"
                      value={scoring[key]}
                      onChange={(e) => setScoring((v) => ({ ...v, [key]: Math.max(0, Math.round(Number(e.target.value) || 0)) }))}
                    />
                  </Field>
                ))}
                <Field label={t(`${s}.commission`)} hint={t(`${s}.commissionHint`)}>
                  <input type="number" min={0} max={100} step={0.5} className="input tabular sm:max-w-40" value={commission} onChange={(e) => setCommission(e.target.value)} />
                </Field>
              </div>
              <p className="text-xs muted">{t(`${s}.scoringNote`)}</p>
              <div className="flex justify-between gap-2">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setScoring(DEFAULT_SCORING)}>{t(`${s}.resetDefaults`)}</button>
                <SaveButton section="scoring" />
              </div>
            </form>
          </Section>
        )}
        {!can("settings.manage") && <p className="py-8 text-sm muted">{t(`${s}.adminOnly`)}</p>}
      </div>
    </PageBody>
  );
}

function ChangePassword() {
  const { t } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formEl = event.currentTarget;
    const form = new FormData(formEl);
    setBusy(true);
    try {
      await api("account.changePassword", { current: form.get("current"), next: form.get("next") });
      toast.success(t("crm.settings.passwordChanged"));
      formEl.reset();
    } catch (error) {
      toast.error(errorMessage(t, error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="grid sm:grid-cols-2 gap-4">
      <Field label={t("crm.settings.currentPassword")}>
        <input name="current" type="password" required dir="ltr" autoComplete="current-password" className="input" />
      </Field>
      <Field label={t("crm.auth.newPassword")} hint={t("crm.auth.passwordHint")}>
        <input name="next" type="password" required minLength={10} dir="ltr" autoComplete="new-password" className="input" />
      </Field>
      <div className="sm:col-span-2 flex justify-end">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy && <Spinner />}
          {t("crm.common.save")}
        </button>
      </div>
    </form>
  );
}
