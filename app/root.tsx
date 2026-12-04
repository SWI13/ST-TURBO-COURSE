import "@fontsource-variable/plus-jakarta-sans/index.css";
import "@fontsource/ibm-plex-sans-arabic/400.css";
import "@fontsource/ibm-plex-sans-arabic/500.css";
import "@fontsource/ibm-plex-sans-arabic/600.css";
import "@fontsource/ibm-plex-sans-arabic/700.css";
import "./app.css";

import { isRouteErrorResponse, Links, Meta, Outlet, Scripts, ScrollRestoration, useRouteLoaderData } from "react-router";
import type { Route } from "./+types/root";
import { I18nProvider, translate } from "./i18n";
import { dirOf, isLocale, type Locale } from "./lib/constants";
import { readCookie } from "./server/session.server";
import { THEME_SCRIPT } from "./crm/theme";

export const CRM_LOCALE_COOKIE = "crm_locale";

export async function loader({ request }: Route.LoaderArgs) {
  const cookie = readCookie(request, CRM_LOCALE_COOKIE);
  return { crmLocale: isLocale(cookie) ? cookie : null };
}

/** The dashboard uses the employee's choice (cookie); Arabic by default. */
function useLocale(): Locale {
  const data = useRouteLoaderData<typeof loader>("root");
  return data?.crmLocale ?? "ar";
}

// The CRM installs as a phone app (PWA): Android "Install app", iPhone "Add to Home Screen".
export const links: Route.LinksFunction = () => [
  { rel: "icon", href: "/app/icon-192.png", type: "image/png" },
  { rel: "manifest", href: "/app/manifest.webmanifest" },
  { rel: "apple-touch-icon", href: "/app/apple-touch-icon.png" },
];

export function Layout({ children }: { children: React.ReactNode }) {
  const locale = useLocale();
  return (
    <html lang={locale} dir={dirOf(locale)} suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        <meta name="theme-color" content="#0a0b0d" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-title" content="SM CRM" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black" />
        <Meta />
        <Links />
      </head>
      <body>
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  const locale = useLocale();
  return (
    <I18nProvider locale={locale}>
      <Outlet />
    </I18nProvider>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const locale = useLocale();
  const notFound = isRouteErrorResponse(error) && error.status === 404;
  return (
    <main className="theme-crm min-h-dvh grid place-items-center px-6">
      <div className="text-center max-w-md">
        <p className="font-display text-7xl font-semibold text-brand-600">{notFound ? "404" : "!"}</p>
        <h1 className="mt-4 text-2xl font-bold">{translate(locale, notFound ? "crm.common.pageNotFound" : "crm.errors.crash")}</h1>
        <p className="mt-2 muted">{translate(locale, notFound ? "crm.errors.notFoundBody" : "crm.errors.crashBody")}</p>
        <a href="/admin" className="btn btn-primary mt-6">
          {translate(locale, "crm.common.backToOverview")}
        </a>
        {import.meta.env.DEV && error instanceof Error && (
          <pre className="mt-6 text-start text-xs p-4 rounded-lg bg-navy-950 text-navy-100 overflow-auto">{error.stack}</pre>
        )}
      </div>
    </main>
  );
}
