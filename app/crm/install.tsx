import { useEffect, useState } from "react";
import { Download, Share, X } from "lucide-react";
import { useI18n } from "~/i18n";

/**
 * "Install the app" banner for phones. The CRM is a PWA: Android offers a real
 * install prompt; on iPhone the only way is Share → Add to Home Screen, so we
 * explain it. Hidden once installed (opened from the home screen) or dismissed.
 */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const DISMISSED = "crm-install-dismissed";

function isInstalled() {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
}

function isIos() {
  const ua = navigator.userAgent;
  return /iphone|ipad|ipod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

export function InstallBanner() {
  const { t } = useI18n();
  const [mode, setMode] = useState<"android" | "ios" | null>(null);
  const [prompt, setPrompt] = useState<InstallPromptEvent | null>(null);

  useEffect(() => {
    if (isInstalled() || localStorage.getItem(DISMISSED)) return;
    if (!window.matchMedia("(pointer: coarse)").matches) return; // phones and tablets only
    if (isIos()) {
      setMode("ios");
      return;
    }
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallPromptEvent);
      setMode("android");
    };
    const onInstalled = () => setMode(null);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (!mode) return null;

  const dismiss = () => {
    localStorage.setItem(DISMISSED, "1");
    setMode(null);
  };
  const install = async () => {
    if (!prompt) return;
    await prompt.prompt();
    const { outcome } = await prompt.userChoice;
    if (outcome === "accepted") setMode(null);
    setPrompt(null);
  };

  return (
    <div className="flex items-center gap-3 px-4 py-2.5 text-[13px] bg-navy-950 text-white">
      <img src="/app/icon-192.png" alt="" className="size-9 rounded-lg shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{t("crm.install.title")}</p>
        {mode === "ios" ? (
          <p className="text-navy-200 flex flex-wrap items-center gap-1">
            {t("crm.install.iosStep1")}
            <Share className="size-3.5 inline" aria-label="Share" />
            {t("crm.install.iosStep2")}
          </p>
        ) : (
          <p className="text-navy-200">{t("crm.install.body")}</p>
        )}
      </div>
      {mode === "android" && (
        <button type="button" className="btn btn-primary btn-sm shrink-0" onClick={install}>
          <Download className="size-3.5" />
          {t("crm.install.button")}
        </button>
      )}
      <button type="button" className="shrink-0 text-navy-300 hover:text-white" onClick={dismiss} aria-label={t("crm.common.close")}>
        <X className="size-4" />
      </button>
    </div>
  );
}
