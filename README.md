# Plinger

Plinger is a GitHub App dashboard for repository signals: issue assignments, pull request activity, merged PRs, and merge-state alerts.

## Local Setup

Install dependencies:

```powershell
npm.cmd install
```

Run the app:

```powershell
npm.cmd run dev
```

Open:

```text
http://localhost:3000
```

## GitHub App Settings

Use these values while developing locally:

```text
Homepage URL: http://localhost:3000
Webhook URL: https://YOUR-TUNNEL-URL/api/github/webhook
Webhook secret: use GITHUB_WEBHOOK_SECRET from .env.local
```

Subscribe to these webhook events for the MVP:

```text
Installation
Installation repositories
Issues
Pull requests
Pushes
```

Start with these repository permissions:

```text
Metadata: Read-only
Issues: Read-only
Pull requests: Read-only
Contents: Read-only
```

Later, when Plinger starts pushing branches or opening PRs, upgrade:

```text
Contents: Read and write
Pull requests: Read and write
```

## Supabase

The database migrations are in:

```text
supabase/migrations/20260914090309_initial_plinger_schema.sql
supabase/migrations/20260914143540_linked_issue_pull_requests.sql
```

Create a Supabase project, then apply the migration with the Supabase CLI.

First authenticate the CLI:

```powershell
npm.cmd run supabase:login
```

Then link this repo to the Plinger Supabase project. The project ref is the
short id in your Supabase project URL:

```text
https://supabase.com/dashboard/project/YOUR_PROJECT_REF
```

Run:

```powershell
npm.cmd run supabase:link -- --project-ref YOUR_PROJECT_REF
npm.cmd run supabase:push
```

After that, add these environment variables to Vercel:

```text
NEXT_PUBLIC_SITE_URL=https://YOUR-DOMAIN
SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
SUPABASE_SECRET_KEY=sb_secret_...
SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
PLINGER_ADMIN_EMAIL=your-admin-email@example.com
```

`NEXT_PUBLIC_SITE_URL` is used for canonical URLs, robots, sitemap, and social
share previews. Set it to the production URL visitors should share.

Use the secret key only for server-side webhook and dashboard data access. The
publishable key is for Supabase Auth; neither key should be committed to Git.

To enable the admin dashboard:

1. In this project's Supabase Authentication dashboard, create and confirm the
   admin user with the email in `PLINGER_ADMIN_EMAIL`.
2. Enable GitHub OAuth signups for scouters. Only the confirmed admin email can
   access the dashboard, even when other Auth users exist.
3. Add the same variables to `.env.local` for local development and to Vercel
   for production. Redeploy after changing Vercel environment variables.

The dashboard redirects visitors to `/login`. GitHub webhooks do not use this
login; they continue to authenticate with the webhook signature.

## Linked Issue Monitoring

Apply the latest migration with `npm.cmd run supabase:push` before deploying
this version. It stores issue-to-PR links and protects them with RLS; only the
server-side Supabase secret key can access them.

Set `GITHUB_APP_ID` and `GITHUB_PRIVATE_KEY` in Vercel. The private key must be
the complete PEM contents from the Plinger GitHub App settings. Keep it
server-side and never commit it. Locally, `GITHUB_PRIVATE_KEY_PATH` may point
to the PEM file instead. GitHub installation tokens are generated on demand;
users do not need to give Plinger a personal access token for monitoring.
The scouter portal separately accepts a PAT for Scouter work discovery and approved admin CLI work.

Issue and PR webhooks reconcile GitHub's closing-keyword and manually linked
relationships. Pull requests are listed independently of those links. An unknown
merge state is shown as "Checking," not "Ready."

## Monthly Waves

The dashboard defaults to the current UTC month. **Wave month** selects any
month using the shadcn Calendar/Popover picker, **Current month** resets the selection, and **All time** shows synced
history. The month stays in the dashboard URL so selections can be bookmarked.
Open issues and open PRs carry over from every month; closed issues and unmerged
closed PRs use their closure date; merged PRs use their merge date. Activity uses
the webhook receipt date. Older work finished in the selected month is included.
These lists show current GitHub states, not a snapshot of state at month end.
Repository connections, the Scouter directory, and earnings keep their own scope.

**Sync open work & month** searches all open assigned issues and authored PRs for every
Scouter with a saved PAT, plus work closed in the selected month, and imports
their GitHub relationships. Related records can be imported outside the month
so links stay intact; closed and merged list entries follow the selected period. Monthly scans
never advance full-history checkpoints or retire absent assignments. Choosing
**All time** exposes **Sync all history**, which also advances the bounded
historical scan and checks App-connected repositories and linked open PRs.

## Automatic Sync

The GitHub Actions workflow in `.github/workflows/sync-github.yml` calls the
same protected sync endpoint four times an hour and every two hours. Routine
runs use the last successful update checkpoint across every month. The two-hour
full job resumes historical recovery for three Scouters at a time in a separate
request budget; it does not repeat the recent-work poll or repository sweep. Blank
`month` inputs default to `all`, including scheduled requests without a month.
In **Run workflow**, set `month` to
`YYYY-MM` to recover a past wave, or `all` with `mode: full` to advance history.
The optional `scouter` input restricts recovery to one GitHub login. Targeted
recovery jobs use separate concurrency groups so a newer Scouter request does
not cancel another account's pending recovery.
Webhooks continue updating installed repositories immediately. Scheduled runs
may be delayed or missed by GitHub Actions, so this is periodic reconciliation
rather than a guarantee of exact 15-minute freshness.

The dashboard warns about missing tokens, failed/pending recent syncs, recent
checkpoints older than two hours, and incomplete or stale history scans. "Data
loaded" is the database read time, not proof of a successful GitHub sync.
Manual Scouter syncs refresh both the profile and the dashboard. Failed sync
messages remain visible until another sync, rather than disappearing on a timer.

If runtime logs show `PGRST303: JWT issued at future`, check the hosted
PostgREST version before rotating keys. Supabase documents a timestamp-validation
bug in older releases and recommends updating the project's infrastructure to
PostgREST 14.18 or newer. See [Supabase's troubleshooting guide](https://supabase.com/kb/troubleshooting/postgrest-error-pgrst303-jwt-issued-at-future-dc3630).
Schedule any required production interruption, then verify a targeted Scouter
sync and an all-month poll before considering synchronization restored.

Generate a dedicated secret:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Set the same value as `PLINGER_SYNC_SECRET` in the Vercel Production environment
and as a repository Actions secret named `PLINGER_SYNC_SECRET` on GitHub.
Redeploy Vercel after adding its environment variable, then run the workflow
manually from GitHub Actions with `mode=poll` and confirm its response reports
`failed: 0`. Never commit the secret or use a personal access token for it.
GitHub Actions scheduled workflows in public repositories can be disabled
after 60 days without repository activity; check the Actions tab if scheduled
sync stops running.

Before the first production test:

1. Apply the migration with `npm.cmd run supabase:push`.
2. In Vercel, set `GITHUB_APP_ID` and the rotated PEM contents as the sensitive
   `GITHUB_PRIVATE_KEY` variable. Keep `GITHUB_WEBHOOK_SECRET` configured.
3. Deploy the current code. Environment variable edits affect new deployments,
   not deployments already running.
4. Sign in, click **Sync recent GitHub work**, and confirm recent issues and linked PRs load.
   Open/close an issue or update a linked PR to verify webhook-driven changes.

If testing locally, update `GITHUB_PRIVATE_KEY_PATH` to the newly rotated PEM;
the old local key will no longer authenticate.

If webhook storage is unavailable, Plinger returns 503 so GitHub does not
mistake an unstored event for a successful delivery.

## Scouters

Apply `supabase/migrations/20260914155739_scouter_installation_state.sql` with
`npm.cmd run supabase:push`. It records personal GitHub App uninstallations and
adds indexes for per-account lookups. Current installations still display if
this migration is pending, but removed-installation history is unavailable.

The admin-only Scouters view reads current personal installations from GitHub's
App installations API and combines them with recorded removed installations.
An organization installation does not identify which organization
members have joined. A profile shows assigned issues, authored pull requests,
webhook activity associated with that account, and connected repositories
owned by it. Counts cover all stored matching records; each detail list shows
only its most recent 20 records (30 for activity). Closed PRs exclude merged
PRs, so the two totals do not overlap. Assigned issue rows also show recorded
linked PR statuses, including conflicts and closed-without-merge states, even
when another user authored the PR. Scouters can sign in with GitHub at
`/scouter/login` and manage their PAT, bank details, and Drip Wave withdrawal
proof. Their account is matched to a personal GitHub App installation by the
GitHub account ID in the OAuth identity. The admin detail view shows uploaded
details, supports proof review, and can reveal/copy the actual PAT. Each reveal
is recorded in `scouter_pat_access_log`.

Apply `supabase/migrations/20260915060947_scouter_portal.sql` before using the
portal. Enable the GitHub provider in Supabase Auth with a separate GitHub OAuth
App, and add `https://YOUR-DOMAIN/auth/callback` to the Supabase redirect allow
list. The GitHub OAuth App callback points to the Supabase Auth callback URL
shown in the provider settings. Allow OAuth signups for scouters; dashboard
admin access is still restricted by `PLINGER_ADMIN_EMAIL`.

Set `PLINGER_PAT_ENCRYPTION_KEY` in the server environment to a base64-encoded
32-byte random key, for example from
`node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`.
Keep this key stable: changing it makes already uploaded PATs unreadable.
The proof bucket is private and files are served only through authenticated
routes. Uploaded proofs are reviewed as pending, confirmed, or rejected.
Apply `supabase/migrations/20260923095929_complete_scouter_issue_assignments.sql`,
`supabase/migrations/20260923211806_extend_scouter_work_sync.sql`, and
`supabase/migrations/20260924120002_add_scouter_incremental_sync.sql` before
deploying complete Scouter work synchronization. For every Scouter with an
uploaded PAT, the scheduled and on-demand sync searches all repositories that
token can see for assigned issues and authored pull requests, then records
GitHub's issue-to-PR closing relationships in both directions. The dashboard
button and quarter-hour poll fetch recently updated work for every Scouter.
The two-hour full job also advances a bounded historical reconciliation for three
Scouters at a time. Recent sync starts with a two-day lookback and thereafter
uses the last successful checkpoint with a one-hour overlap. Failed runs leave
the checkpoint unchanged. Issue and PR full-scan phases are checkpointed
independently, and the Scouters views report full and recent sync status. An
issue must be absent from two successful complete historical scans before it
is marked unassigned, preventing interrupted or shifting pages from removing
work prematurely. GitHub App webhooks continue to update known
records immediately where the App is installed. Comments, reviews, and full
commit histories are not imported by this sync because the current views do
not display them.

## Verified Earnings

Apply `supabase/migrations/20260921073608_add_verified_scouter_earnings.sql`
and `supabase/migrations/20260921111508_add_payout_accounting_snapshots.sql`
before using the Earnings views. A scouter submits both a Stellar Expert public
transaction URL (or transaction hash) and a Drip Wave withdrawal proof. The
server verifies the transaction against Stellar Horizon, accepts only a
successful USDC payment to Plinger's configured receiving account, and rejects
transaction or operation IDs that have already been submitted.

Verified submissions remain pending until an admin confirms them. Confirmed
gross earnings are split 60% to the scouter and 40% to Plinger. Dashboard naira
estimates use the server-fetched USD/NGN market rate from ExchangeRate-API,
cached for one hour, with ₦1,330.39 per USD as the outage fallback.
Admins separately mark the scouter share as paid; rejected and pending claims
do not contribute to confirmed totals. Scouters can only access their own
earnings through the authenticated `/api/me/scouter` route, while the aggregate
earnings API requires the configured admin account.

Marking an earning paid snapshots the scouter's USD share, the exact USD/NGN
rate, the resulting naira amount in kobo, the rate source, and the payment time.
Historical paid amounts therefore remain fixed when the market rate changes.
Marking the payout unpaid clears that snapshot so a later payment records a new
rate and amount.

The admin directory shows a purple dot beside installation status when a matching
GitHub identity has a recorded Supabase Auth sign-in. This includes existing
users and means they have signed into Plinger, not that they are currently online.
The server checks paginated Auth records and returns only the matching status;
no new migration is required for this indicator.
