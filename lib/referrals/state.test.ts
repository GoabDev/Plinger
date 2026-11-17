import { beforeEach, expect, it, vi } from "vitest";
import { withReferralEarnings } from "./server";

vi.mock("server-only", () => ({}));
const mock = vi.hoisted(() => ({ rows: {} as Record<string, object[]> }));
vi.mock("../scouter/portal", () => ({
  githubAccountId: vi.fn(),
  serviceClient: () => ({ from: (table: string) => {
    const query = { select: () => query, order: () => query, eq: () => query, range: async () => ({ data: mock.rows[table], error: null }) };
    return query;
  } }),
}));

beforeEach(() => {
  vi.stubEnv("PLINGER_REFERRALS", "true");
  mock.rows = {
    wave10_referrals: [{ round_id: "2026-10", referrer_id: 1, referee_id: 2 }, { round_id: "2026-11", referrer_id: 1, referee_id: 2 }],
    wave10_proofs: [{ proof_id: "oct-referrer", round_id: "2026-10" }, { proof_id: "oct-referee", round_id: "2026-10" }, { proof_id: "nov-referrer", round_id: "2026-11" }],
    wave10_bonus_payments: [{ proof_id: "oct-referrer", amount_stroops: "100", amount_kobo: "150" }],
    scouter_withdrawal_proofs: [{ id: "oct-referee", account_id: 2, status: "confirmed", amount_stroops: "1000", chain_verified_at: "2026-10-20" }],
  };
});

it("keeps October eligibility and paid bonuses while November starts unqualified", async () => {
  const result = await withReferralEarnings([{ id: "oct-referrer", account_id: 1 }, { id: "nov-referrer", account_id: 1 }]);
  expect(result[0]).toMatchObject({ referralRoundName: "October 2026", referralEligible: true, bonusPaidStroops: "100" });
  expect(result[1]).toMatchObject({ referralRoundName: "November 2026", referralEligible: false, bonusPaidStroops: "0" });
});

it("unlocks November only with a November referral and confirmed November proof", async () => {
  mock.rows.wave10_proofs.push({ proof_id: "nov-referee", round_id: "2026-11" });
  mock.rows.scouter_withdrawal_proofs.push({ id: "nov-referee", account_id: 2, status: "confirmed", amount_stroops: "1000", chain_verified_at: "2026-11-20" });
  const result = await withReferralEarnings([{ id: "nov-referrer", account_id: 1 }]);
  expect(result[0]).toMatchObject({ referralEligible: true });
  mock.rows.wave10_referrals.pop();
  expect((await withReferralEarnings([{ id: "nov-referrer", account_id: 1 }]))[0]).toMatchObject({ referralEligible: false });
});
