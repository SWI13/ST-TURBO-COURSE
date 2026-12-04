# SM ACADEMY — Website and CRM

Two parts in one project, deployed together on Vercel:

- **The website** (`public/`): static site (Arabic, RTL) for SM ACADEMY's training courses in
  Batna, live at https://smacademy.online/. Plain HTML, CSS and JavaScript. Each signup goes
  into the Google Sheet **and** into the CRM.
- **The CRM** (`app/`, served at `/admin`): leads, follow-ups, registrations, team
  performance and reports for the sales team. See [The CRM](#the-crm) below.

# The website

## Pages

- `public/index.html` — home: hero, the three courses, about, why SM ACADEMY, upcoming sessions
- `public/courses.html` — all courses side by side (duration, level, certificate, place)
- `public/about.html` — the academy, its way of teaching, its location
- `public/turbo.html` — Turbo course page (also the landing page for Turbo ads)
- `public/electricity.html` — Scanner and car electricity course page (diagrams are inline SVG)
- `public/detailing.html` — Detailing course page (bright theme, with YR DETAILING)

## Assets

- `public/assets/data.js` — **the file to edit for everyday changes**: phone, WhatsApp number,
  the courses list, next session dates, Meta Pixel IDs and ad headlines
- `public/assets/app.css` — the whole design system: tokens, components, the three course themes
  (`data-theme="turbo" | "elec" | "detail"` on `<html>`), motion
- `public/assets/app.js` — behaviour: menu, scroll reveals, FAQ, course cards and session list
  (drawn from `data.js`), ad variants and tracking, the signup form
- `public/assets/img/` — photos (WebP) and `og/` share images
- `apps-script/Code.gs` — code pasted into Google Apps Script (the form's backend)

## Everyday changes

**Set or change the next session date.** In `public/assets/data.js`, on the course:

```js
session: { iso: '2026-11-21', day: '21', month: 'نوفمبر 2026', note: 'المقاعد محدودة' },
```

`iso` is what the site trusts: the day after it, every page stops showing the date and
goes back to "سجّل الآن ونتصل بك بموعد الدورة القادمة" by itself. Use `session: null`
when there is no date yet.

**Add a course.**

1. Copy an entry in the `courses` array of `public/assets/data.js`; give it a new `id`, `href`,
   texts, `specs` and a 4:5 image.
2. Duplicate the closest course page, set `<html data-course="the-new-id">`, and give the
   form's hidden `course` input its own value (that is the name written in the sheet).
3. Add the page to the header and footer links of each page, and to `public/sitemap.xml`.

The home page cards, the courses page and the sessions list pick the new course up from
the array.

## Running ads to a course page

Settings live on the course in `public/assets/data.js`:

- `metaPixelId`: paste the Meta Pixel ID to send PageView, and Lead once a signup is saved.
- `variants`: hero headlines that match each ad. Link the ad to `turbo.html?v=hotel`,
  `?v=cert` or `?v=beginner` (electricity: `?v=beginner`, `?v=diag`, `?v=ecu`); with no `v`
  the default headline shows.

Add `utm_source`, `utm_campaign` and `utm_content` to the ad link: they are written into the
"ملاحظات" column, so each signup shows which ad brought it. Visitors from an ad (utm or
fbclid) see a header without exit links.

## The signup form and the Google Sheet

Every course page posts to the same Apps Script web app (`formUrl` in `public/assets/data.js`);
each form sends its own `course` value. To connect a new sheet:

1. Create a spreadsheet at [sheets.google.com](https://sheets.google.com), then open
   **Extensions → Apps Script**.
2. Replace the placeholder code with the contents of `apps-script/Code.gs`.
3. **Deploy → New deployment**, type **Web app**, execute as **Me**, access **Anyone**.
4. Approve the authorization, copy the web app URL (it ends in `/exec`) and paste it as
   `formUrl` in `public/assets/data.js`.
5. Submit a form once to test: a new row should appear within a couple of seconds.

Every time the Apps Script code changes, create a **new deployment** (or "Manage
deployments → Edit → New version") for the change to reach the live URL.

If the Google Sheet is ever unreachable, the signup still reaches the CRM (and the
other way round): the two copies are sent independently.

# The CRM

Open `/admin` (for example https://smacademy.online/admin). Arabic is the default
language; French and English are in the user menu. Amounts are in DZD.

## Roles

| Role | Can |
|---|---|
| **Owner** | everything: team, roles, scoring points, settings, integrations, deleting leads |
| **Manager** | every lead, assign and transfer, reactivate lost leads, verify registrations and correct who gets the credit, reports, courses |
| **Sales** | the leads assigned to them: contacts, follow-ups, statuses, registrations they close |
| **Accountant** | registrations and payments, refunds, revenue; no leads |

The owner can add single extra permissions to one employee (Team → edit). Every rule is
checked on the server, not just hidden in the screens.

## How the sales work is organised

- **Every open lead has a next step.** Saving a contact or a status without planning the
  next follow-up is refused, and a follow-up can only be cancelled if another one is planned.
- **Pipeline:** New → Contacted → Interested → Follow-up → Registration pending →
  Converted or Lost. Logging the first contact moves a new lead to Contacted.
- **Assignment:** manual, or round-robin across sales employees who are "in rotation"
  (Settings → Automation). A transfer between two employees needs a reason and is kept in
  the lead's history; pending follow-ups move with the lead.
- **Duplicates:** the phone number is the key. `0550 12 34 56`, `+213 550 123 456` and
  `213550123456` are the same person. A website signup from a known number updates the
  existing lead.
- **Credit for a registration** is frozen on the record: the original owner, the owner at
  closing, every contributor and the closer. A manager verifies it and can correct the
  closer with a written reason; the correction is added to the history, nothing is
  overwritten.
- **Lost leads** need a reason. Their estimated value is reported separately and never
  counted as revenue. Reactivating a lost lead keeps the previous loss in its history.
- **Leaderboard** (Performance): day, week, month, all time. Points per action are set by
  the owner (Settings → Scoring). Conversion is ranked on an adjusted rate so that one
  lucky lead does not beat a proven record. Sales employees see the ranking but not
  other people's revenue or commission.
- **Audit log** (Activity): append-only, every assignment, status, contact, registration,
  payment, correction and setting change, with who and when.

## Configuration

Copy `.env.example` to `.env` (locally) or set the same variables in Vercel → Settings →
Environment Variables.

| Variable | What it does |
|---|---|
| `ADMIN_USERNAME` + `ADMIN_PASSWORD` | the first owner account, created on first start while no employee exists. Without them, `/admin/sign-in` offers a one-time setup form. |
| `SESSION_SECRET` | 32+ random characters that sign the login cookie. Required in production unless Redis is used. |
| `REDIS_URL` (or `KV_URL`) | the database on Vercel. Add the **Upstash Redis** integration in Vercel; it sets `KV_URL` itself. |
| `APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`, `APPWRITE_API_KEY` | use Appwrite instead of Redis. It takes priority when set. |
| `DEMO_TOOLS` | `true` shows "Load sample data" and the WhatsApp simulator. Off in production by default. Sample records are flagged and removed in one click without touching real data. |
| `WHATSAPP_*` | optional: WhatsApp messages become leads (Integrations page shows what is missing). |

With nothing configured the CRM runs on a local file (`.data/db.json`), which is right for
trying it out but not for production: Vercel does not keep files between requests.

## Developing

Requires Node 22.

```sh
npm install
npm run dev               # website at http://localhost:5173/, CRM at /admin
npm test                  # unit tests: statistics, permissions, phones, translations
npm run test:acceptance   # end-to-end: starts a throw-away server and drives every workflow
npm run typecheck
```

Every screen text lives in `app/i18n/locales/crm.{ar,fr,en}.ts`; the translation test
fails if a key is missing in any language.

## Publishing

Push to `main`: Vercel builds and deploys the website and the CRM together (region `fra1`).
