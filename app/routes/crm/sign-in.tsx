import { useState, type FormEvent } from "react";
import { redirect } from "react-router";
import { ArrowLeft, ArrowRight } from "lucide-react";
import type { Route } from "./+types/sign-in";
import { useI18n } from "~/i18n";
import { ensureBootstrap, getUser } from "~/server/session.server";
import { getStore } from "~/server/store/index.server";
import { Spinner } from "~/ui";

export async function loader({ request }: Route.LoaderArgs) {
  await ensureBootstrap();
  if (await getUser(request)) throw redirect("/admin");
  const needsSetup = (await getStore().list("staff", { limit: 1 })).length === 0;
  return { needsSetup };
}

export function meta() {
  return [{ title: "SM Academy — CRM" }, { name: "robots", content: "noindex, nofollow" }];
}

export default function SignIn({ loaderData }: Route.ComponentProps) {
  const { t, isRtl } = useI18n();
  const { needsSetup } = loaderData;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const Back = isRtl ? ArrowRight : ArrowLeft;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CRM-Request": "1" },
        body: JSON.stringify({
          setup: needsSetup || undefined,
          name: form.get("name") ?? undefined,
          login: form.get("login"),
          password: form.get("password"),
        }),
      });
      if (response.ok) {
        window.location.assign("/admin");
        return;
      }
      const body = await response.json().catch(() => null);
      setError(
        response.status === 429
          ? t("crm.errors.too_many_requests")
          : response.status === 401
            ? t("crm.auth.invalid")
            : (body?.message ?? t("crm.errors.server_error")),
      );
    } catch {
      setError(t("crm.errors.network"));
    } finally {
      setBusy(false);
    }
  }

  const input =
    "h-12 w-full rounded-xl bg-white/[0.06] border border-white/10 px-4 text-[15px] text-white outline-none transition-colors placeholder:text-white/30 focus:border-brand-500 focus:bg-white/[0.08] caret-white [&:-webkit-autofill]:shadow-[inset_0_0_0_1000px_#17181b] [&:-webkit-autofill]:[-webkit-text-fill-color:#fff]";
  const label = "block mb-2 text-[13px] font-medium text-white/60";

  return (
    <main className="min-h-dvh grid place-items-center bg-navy-950 px-6 py-12 [color-scheme:dark]">
      <div className="w-full max-w-[360px]">
        <img src="/assets/img/sm-academy-logo.png" alt="SM Academy" className="mx-auto h-28 w-auto" draggable={false} />

        <form onSubmit={submit} className="mt-10 grid gap-5">
          {needsSetup && (
            <p className="text-sm text-white/60 text-center">{t("crm.auth.setupBody")}</p>
          )}
          {needsSetup && (
            <label>
              <span className={label}>{t("crm.auth.name")}</span>
              <input name="name" required minLength={2} maxLength={120} autoComplete="name" className={input} />
            </label>
          )}
          <label>
            <span className={label}>{t("crm.auth.username")}</span>
            <input name="login" type="text" required autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} dir="ltr" className={input} />
          </label>
          <label>
            <span className={label}>{t("crm.auth.password")}</span>
            <input name="password" type="password" required minLength={needsSetup ? 10 : 1} autoComplete={needsSetup ? "new-password" : "current-password"} dir="ltr" className={input} />
          </label>
          {error && <p role="alert" className="text-sm text-rose-300 text-center">{error}</p>}
          <button
            type="submit"
            disabled={busy}
            className="mt-2 h-12 rounded-xl bg-brand-600 text-white text-[15px] font-semibold flex items-center justify-center gap-2 transition-colors hover:bg-brand-500 disabled:opacity-60"
          >
            {busy && <Spinner />}
            {needsSetup ? t("crm.auth.setupSubmit") : t("crm.auth.submit")}
          </button>
        </form>

        <a href="/" className="mt-10 flex items-center justify-center gap-1.5 text-[13px] text-white/40 hover:text-white/70">
          <Back className="size-3.5" />
          {t("crm.auth.backToSite")}
        </a>
      </div>
    </main>
  );
}
