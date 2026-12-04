import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { dirOf, type Locale } from "~/lib/constants";
import { crmAr } from "./locales/crm.ar";
import { crmEn } from "./locales/crm.en";
import { crmFr } from "./locales/crm.fr";

/**
 * Localisation: one dictionary per language. Keys are dot paths ("crm.leads.title");
 * `{name}` placeholders are replaced from params. A missing translation falls back
 * to English, then to the key itself.
 */

const DICTIONARIES: Record<Locale, Record<string, unknown>> = {
  en: { crm: crmEn },
  fr: { crm: crmFr },
  ar: { crm: crmAr },
};

export type Params = Record<string, string | number | null | undefined>;

function lookup(dictionary: Record<string, unknown>, key: string): string | undefined {
  const parts = key.split(".");
  let node: unknown = dictionary;
  for (let i = 0; i < parts.length; i++) {
    if (!node || typeof node !== "object") return undefined;
    const record = node as Record<string, unknown>;
    // Some entries are named with a dot themselves (permission names such as "leads.view").
    const rest = parts.slice(i).join(".");
    if (i < parts.length - 1 && typeof record[rest] === "string") return record[rest] as string;
    if (!(parts[i] in record)) return undefined;
    node = record[parts[i]];
  }
  return typeof node === "string" ? node : undefined;
}

export function translate(locale: Locale, key: string, params?: Params): string {
  const template = lookup(DICTIONARIES[locale], key) ?? lookup(DICTIONARIES.en, key) ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? ""));
}

export const hasTranslation = (key: string) => lookup(DICTIONARIES.en, key) !== undefined;

const I18nContext = createContext<Locale>("ar");

export function I18nProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  return <I18nContext.Provider value={locale}>{children}</I18nContext.Provider>;
}

export type TFunction = (key: string, params?: Params) => string;

export function useI18n() {
  const locale = useContext(I18nContext);
  const t = useCallback<TFunction>((key, params) => translate(locale, key, params), [locale]);
  return useMemo(() => ({ t, locale, dir: dirOf(locale), isRtl: dirOf(locale) === "rtl" }), [t, locale]);
}
