# Simple System

just make it simple and easy to understand system

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/6f98707e-7391-49e7-bfd7-430031ecc37b).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```

## Seed sample data

With MongoDB running and `MONGODB_URI` set in `.env`, run:

```sh
npm run seed
```

This creates 10 login accounts (`admin@simplesystem.local`, `member@simplesystem.local`, and `user03`–`user10@simplesystem.local`) plus demo tasks, EOD reports and activity logs in the `simple_system` database. Passwords are `Admin@12345`, `Member@12345` and `User@12345` respectively. It is safe to re-run — only the demo records are replaced, and any data you created in the app is left untouched.

## Multiple simultaneous users

Keep `DEMO_MODE="false"` so each browser gets its own session. Sessions are stateless JWTs in an HttpOnly cookie, and the MongoDB client is shared across requests, so users do not block each other.

To verify 10 users signing in at once, start the dev server and run:

```sh
npm run test:concurrent-login
```

## Preview without signing in

Set `DEMO_MODE="true"` in your local `.env` to skip the sign-in screen. Every request is then treated as the first active admin user, so all pages and server functions work immediately. A "Demo mode" badge appears in the header and the sign-out buttons are hidden.

Remove the variable (or set it to `"false"`) to restore password login. Never enable demo mode on a deployed/public instance — it grants admin access to everyone.

## Admin EOD reports

`/admin/eods` opens on today's date. Pick any other date (or click **Today**) to review that day's submissions, and type an employee name to search. Both filters run against MongoDB on the server, and the page is admin-only. Click a report row to open a dialog with that report's full details and the employee's EOD history. Reports submitted at `/app/submit-eod` are saved in the `eod_reports` collection.

## Google Sheets integration

The **Google Sheets** page at `/sheets` is available to every signed-in user, so all seeded accounts can read and update regular sheet tabs. Candidate row edits follow the sharing rules described below. No API key is used — authentication is handled by a Google service account or Application Default Credentials, and the private key never reaches the browser. `/admin/sheets` remains as an admin-only alias for existing bookmarks.

Current spreadsheet ID: `126mjg-tIKT7hUbDJR7sIwFdb6g2zTlSIcpGSQY5TnHE`. It contains six tabs: `overview`, `Sheet2`, `Sheet3`, `Sheet4`, `Sheet5`, and `Sheet6`. The page discovers them automatically and lets any signed-in user select a tab for read/write; `GOOGLE_SHEETS_SHEET_NAME` is only the initial default.

Backend `.env` variables:

```env


# Choose ONE credential method:
GOOGLE_SERVICE_ACCOUNT_BASE64=<base64 of the service-account JSON>
# GOOGLE_SERVICE_ACCOUNT_JSON=<single-line service-account JSON>
# GOOGLE_APPLICATION_CREDENTIALS=/absolute/path/to/service-account.json
# GOOGLE_SERVICE_ACCOUNT_EMAIL=name@project.iam.gserviceaccount.com
```

Setup checklist:

1. Enable the **Google Sheets API** in the Google Cloud project.
2. Create a service account and download its JSON key.
3. Share the spreadsheet with the service account's `client_email` as **Editor**.
4. Put the key in the server environment (base64 is easiest for one-line env vars), then restart the dev server.
5. Open `/sheets` (or `/admin/sheets` as an admin), click **Test connection**, then **Read rows**. You can append and update rows from the same page. The default `overview` tab is a single-cell dashboard; choose `Sheet2`–`Sheet6` from the tab dropdown to edit individual rows.

To verify that all 10 seeded accounts can sign in, read, and update the configured sheet, start the dev server and run:

```sh
npm run test:sheets-access
```

Each account logs in with its own session, opens `/sheets`, calls the Sheets status/list/read server functions, and writes one row in the first non-candidate tab that has data (for example `Sheet3`) back unchanged (an idempotent update).

On Cloud Run, attach the service account as the runtime identity instead of storing a key file; `GOOGLE_SERVICE_ACCOUNT_EMAIL` is only used to display the address you need to share the sheet with.

## Candidate pipeline at `/candidates`

The **Candidates** page (available to admins and members, like `/sheets`) joins the live Sheets tabs by ID: candidate details from `Sheet2`, company details from `Sheet3`, interview applications from `Sheet4`, reschedule logs from `Sheet5`, and assignment sync status from `Sheet6`. Tabs are discovered by their header signatures, with the `Sheet2`–`Sheet6` names as fallbacks, so renamed tabs still work. The page re-reads the sheet every 15 seconds and whenever you return to the tab, so edits made directly in Google Sheets appear without a manual reload.

- Click a candidate row to see their details and every company they applied to, with stage, interview date, reschedules, call status, and next action.
- **Company search** groups applications by company and shows every candidate, stage, call status, and feedback. Where the row has a `Call Feedback` column, click the pencil beside the feedback to edit it; saving writes `Call Feedback`, `Call Status`, and `Next Action` straight back to that Google Sheet row and refreshes the portal.
- **Companies applied** is the number of distinct companies for that candidate. It counts proper `Sheet4` application rows, and also treats a `Sheet5` row that has a candidate name and company name but no `App ID` as an application, so manually added entries are not lost. It replaces the old `#REF!` values when you click **Sync counts to sheet**: the portal writes `Total Applied` and `Offers` into the candidates tab, plus `Total Applied`, `Shortlisted`, `Interviews Scheduled`, and `Selected` into the companies tab.
- **New sheet tab** adds a tab to the same spreadsheet, optionally with a header row for candidates, companies, or applications (or a blank sheet). The tab is created through the Sheets API with the service account, so the sharing/Editor setup above applies here too.

## Company search

On the **Candidates** page, **Company search** looks up a company across the live Applications tab. It shows the number of candidates who applied and a feedback table with each candidate's interview stage, call status, and call feedback/next action. **Show candidates** filters the main candidate table to that company.

## Sharing candidate rows

Admins can share a candidate row from the **Candidates** page using **Share** (either from the table row or the details dialog). Choose either a **department** (for example `Backend` or `HR`) or an **individual teammate**, then decide whether the recipient can update the row.

- Permissions are stored in MongoDB in the `candidate_shares` collection. Revoking a permission removes it from that collection and from the candidate row.
- The candidate tab gets a `Shared With` column listing every active department/teammate recipient.
- A `Candidate Shares` tab records every share, update, and revocation with timestamp, candidate, recipient, edit flag, and the admin who made the change.
- Members only see candidate rows shared with them or their department on `/candidates` and **Shared With Me**. A recipient with **Allow row updates** can edit the row; view-only recipients cannot.
- **Shared With Me**, **Candidates**, and **Google Sheets** are hidden from the member sidebar by default. On `/admin/team`, tick the **Panel access** checkboxes to grant each link to a specific member; direct URLs are blocked for members without access. Admins always have access.
- Admins always see and can edit every candidate row. Members granted **Google Sheets** access can use `/sheets`; edits to a candidate tab row require an active share unless you are an admin.
- Google-side file access is still owned by the service account (which has Editor access). The sharing rules above are enforced by this app before a row update is sent to Google Sheets.

To verify department sharing, individual sharing, recipient edits, the `Shared With` column, the `Candidate Shares` log, and revocation, start the dev server and run:

```sh
npm run test:sharing
```

The test creates and then revokes its own shares, and writes candidate rows back unchanged.

## Sharing company details

Admins can share a company from the **Company search** cards using **Share**. It works the same way as candidate sharing: pick a department or an individual teammate, and optionally allow row updates. **Also share candidates who applied here** is on by default: the candidate rows for everyone in that company's application list are shared with the same recipient and access level, appear in **Shared With Me**, and can be opened from the candidate pipeline.

- Permissions live in MongoDB in the `company_shares` collection and are revoked from there.
- Candidate permissions created this way are tracked by the source company in `candidate_shares`. Revoking the company share removes only those linked candidate permissions; candidate rows shared individually keep their access. Individually shared candidates are never upgraded or downgraded by a company share.
- The companies tab gets a `Shared With` column listing every active recipient, so the share is visible in Google Sheets too.
- A `Company Shares` tab logs every share, update, and revocation with timestamp, company, recipient, edit flag, and granting admin.
- Members see directly shared companies in **Company search** even when none of their shared candidates applied there. **Shared With Me** lists them under **Shared companies**, grouped by the same date/sort filters as candidates.
- A recipient with **Allow row updates** can click **Details** on the company card to edit `Role`, `Company Status`, `Open Positions`, and `New Company Notified`; saving writes those cells back to the company row. View-only recipients cannot edit.
- Admins see and can edit every company row. As with candidates, Google-side access remains owned by the service account — this portal enforces the permission before sending an update to Google Sheets.

## HR interview scheduling at `/hr-interviews`

The **HR Interviews** page is where Tamanna (and HR) schedule interviews and HR checks how many are aligned. It reads and writes a dedicated `HR Interviews` tab in the same spreadsheet; the tab and its header row are created automatically on first use:

```text
Interview ID | Candidate Name | Company Name | Interview Date | Interview Time | HR Interviewer | Status | Notes | Added By | Added At
```

- **Schedule interview** appends a row; the pencil on any row edits it in place. Statuses are `Scheduled`, `Confirmed`, `Rescheduled`, `Completed`, and `Cancelled`.
- The page shows **Interviews aligned** (rows with a date that are not completed or cancelled), **Upcoming**, **Completed**, and **Cancelled** counts, plus a searchable/filterable table. It refreshes every 15 seconds and on window focus, so edits made directly in Google Sheets appear automatically.
- Access is enforced on both the route and every server function: admins, members in the `HR` department, and the named scheduling owner `tamanna@gmail.com` (`HR_INTERVIEW_ALLOWED_EMAILS` in `src/lib/crm-policy.ts`). Other members get a 403 from the server and no sidebar link.
- The tab is discovered by name, not by the pipeline header signatures, so it does not interfere with `Sheet2`–`Sheet8` or the sharing logs. `Sheet9` remains the company-share log and is not the interview schedule.
