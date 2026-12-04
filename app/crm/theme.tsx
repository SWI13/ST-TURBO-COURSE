import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { useI18n } from "~/i18n";

/**
 * Light / dark theme. By default it follows the phone or computer setting;
 * pressing the button stores an explicit choice on this device.
 * root.tsx runs THEME_SCRIPT before the first paint, so there is no white flash.
 */
const KEY = "crm-theme";
type Choice = "light" | "dark" | "system";

export const THEME_SCRIPT = `(function(){try{var c=localStorage.getItem("${KEY}")||"system";var d=c==="dark"||(c==="system"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d);}catch(e){}})();`;

const systemDark = () => window.matchMedia("(prefers-color-scheme: dark)").matches;

function apply(dark: boolean) {
  document.documentElement.classList.toggle("dark", dark);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#0d0e11" : "#0a0b0d");
}

export function ThemeToggle() {
  const { t } = useI18n();
  const [dark, setDark] = useState(false);

  useEffect(() => {
    setDark(document.documentElement.classList.contains("dark"));
    // While no explicit choice is stored, follow the system setting live.
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      if ((localStorage.getItem(KEY) ?? "system") !== "system") return;
      apply(media.matches);
      setDark(media.matches);
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  const toggle = () => {
    const next = !dark;
    // Choosing what the system already shows means "follow the system" again.
    const choice: Choice = next === systemDark() ? "system" : next ? "dark" : "light";
    localStorage.setItem(KEY, choice);
    apply(next);
    setDark(next);
  };

  const label = dark ? t("crm.top.lightMode") : t("crm.top.darkMode");
  return (
    <button type="button" className="icon-btn" onClick={toggle} aria-label={label} title={label}>
      {dark ? <Sun className="size-5" /> : <Moon className="size-5" />}
    </button>
  );
}
