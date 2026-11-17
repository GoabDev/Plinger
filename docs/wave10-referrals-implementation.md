# Monthly referral rounds

## Rules

- Every calendar month has its own bonus round and admin-configured signup dates in Africa/Lagos. Both dates are inclusive; the closing boundary is midnight after the final day.
- The migration preserves all existing Wave 10 attribution, proof assignments, and payments in **October 2026** and creates **November 2026**, open November 18-25.
- A new GitHub-authenticated user follows `/r/<code>` before signup. A signed, HTTP-only cookie binds their first referral to its monthly round. Old-round cookies cannot attribute signups to a later round. Existing auth accounts cannot gain link attribution; admins can record manual referrals.
- One referrer per referred GitHub account **per round**, no self-referrals, no stacking, and no qualification rollover.
- Qualification requires a confirmed, chain-verified withdrawal explicitly assigned to the **same round** as the referral. Review can happen after signup closes.
- The bonus applies only to the referrer's own withdrawals assigned to that same round. Unassigned earnings remain 60/40. A proof cannot belong to two rounds.
- Referral codes remain stable across months. Links automatically use the currently open round; the portal shows the next scheduled round between windows, or the latest closed round when none is scheduled.

## Admin workflow

1. Open **Dashboard > Referrals**. Select a month to inspect its referrals or edit its opening and closing dates, then choose **Save referral dates**.
2. Use **Create a monthly bonus round** to choose a new month and its signup dates. Dates must fall within that month. Each month can have only one round. Create future rounds in advance; no code change or redeploy is needed.
3. To record a manual referral, select the correct month, both scouters, and the actual Lagos referral date. The date starts empty; future dates are rejected. For a referral missed because signup was unavailable, enable **Allow an admin date exception** and explain why it belongs to that round.
   To correct an existing entry, select its current month and click **Edit**. Change the referrer, target month, or actual date and enter a correction reason. For example, move an incorrectly assigned October entry to November without inventing a future referral date; enable the date exception if its actual date falls outside November 18–25. The referred scouter cannot be changed.
4. In **Earnings**, review and confirm the completed withdrawal. Choose **Confirm referral**, select the withdrawal's bonus month, and confirm. Do this for both the referred scouter's qualifying withdrawal and the referrer's own earnings. Earlier rounds remain available for late reviews.
5. Eligible earnings show their monthly round and a 70/30 split. Transfer the money before marking it paid. Plinger records payments; it does not execute bank transfers.

Date edits affect new attribution immediately. Previously accepted referrals, qualification, and payments are preserved even if their original date falls outside the revised window. Round creation and date edits record the administrator and old/new dates in `referral_round_audit`.

Individual corrections save atomically with before/after records in `referral_correction_audit`, preserving original capture details. Duplicate target entries and stale edits are rejected. Moving a referral recalculates qualification but does not move withdrawal proofs; review proof assignments separately in Earnings. Referrals supporting recorded bonuses cannot be edited. Admin exceptions do not reopen public signup.

The original 60% payment snapshot remains intact. A separate immutable bonus record stores the extra amount and rate. Full and late bonus payouts remain atomic and reject duplicate or stale amounts. Removing unpaid attribution is allowed; anything supporting a recorded bonus cannot be removed. These guards are scoped to the relevant month.

## Deployment

Apply `supabase/migrations/20261116075847_monthly_referral_rounds.sql`, then `supabase/migrations/20261117063858_admin_referral_corrections.sql`, and deploy the app together during a controlled release. They depend on the existing `20261015194741_wave10_referrals_minimal.sql` migration. They add required round assignments and the admin correction RPC, so an old application build must not continue accepting referrals after migration.

Keep `PLINGER_REFERRALS=true` once bonus payments exist so they remain included in balances. The feature flag still controls availability; admins manage monthly dates, not the server feature flag.

The internal `wave10_*` table/RPC names and `wave10` assigned-proof boolean are retained for compatibility with payout records. They now support multiple months. Each proof additionally exposes `referralRoundId` and `referralRoundName`. The legacy one-argument eligibility and tagging RPCs remain explicitly October-only; new review calls use `referral_tag_proof` with a round ID.

Do not roll back to the old single-round application after new monthly activity. It would aggregate qualification across months. Financial corrections require reconciliation rather than deleting payment history.

## Verification

```text
npm run typecheck
npm test
node scripts/test-wave10-referrals.mjs
npm run build
```

The isolated PGlite test migrates a populated October round with paid bonuses, checks unchanged snapshots, then exercises November boundary dates, repeated accounts across rounds, separate qualification, duplicate proof rejection, full/late payouts, immutable payment guards, date edits, audit history, and service-only access. No hosted records are changed by these tests.

A real new-user GitHub OAuth signup remains a release smoke test.
