import { describe, expect, it } from "vitest";
import { earningBalance, referralsOpen, referralBounds, currentReferralRound } from "./rules";

const window = { startDate: "2026-11-18", endDate: "2026-11-25" };
const { start, end } = referralBounds(window);
const proof = { amount_stroops: "1000000000", payout_status: "unpaid", payout_scouter_share_stroops: null, payout_amount_kobo: null };
describe("Monthly referral earnings", () => {
  it("selects the open or next scheduled round, and retains the latest closed history", () => {
    const rounds = [
      { id: "2026-11", name: "November 2026", ...window },
      { id: "2026-10", name: "October 2026", startDate: "2026-10-15", endDate: "2026-10-22" },
      { id: "2026-12", name: "December 2026", startDate: "2026-12-18", endDate: "2026-12-25" },
    ];
    expect(currentReferralRound(rounds, Date.parse("2026-11-16T12:00:00Z"))?.id).toBe("2026-11");
    expect(currentReferralRound(rounds, Date.parse("2026-11-25T22:59:59Z"))?.id).toBe("2026-11");
    expect(currentReferralRound(rounds, Date.parse("2026-11-25T23:00:00Z"))?.id).toBe("2026-12");
    expect(currentReferralRound(rounds, Date.parse("2027-01-01T00:00:00Z"))?.id).toBe("2026-12");
    expect(currentReferralRound([])).toBeUndefined();
  });
  it("uses Lagos boundaries with an exclusive closing date", () => {
    expect(referralsOpen(window, start - 1)).toBe(false);
    expect(referralsOpen(window, start)).toBe(true);
    expect(referralsOpen(window, end - 1)).toBe(true);
    expect(referralsOpen(window, end)).toBe(false);
  });
  it("uses updated dates and includes the entire closing day in Lagos", () => {
    expect(new Date(start).toISOString()).toBe("2026-11-17T23:00:00.000Z");
    expect(new Date(end).toISOString()).toBe("2026-11-25T23:00:00.000Z");
    expect(referralsOpen(window, Date.parse("2026-10-18T12:00:00Z"))).toBe(false);
    expect(referralsOpen({ startDate: "2026-12-31", endDate: "2026-12-31" }, Date.parse("2026-12-31T22:59:59Z"))).toBe(true);
  });
  it("only increases explicitly assigned monthly earnings", () => {
    expect(earningBalance({ ...proof, referralEligible: true }).scouter).toBe(600000000n);
    expect(earningBalance({ ...proof, wave10: true }).scouter).toBe(600000000n);
    expect(earningBalance({ ...proof, wave10: true, referralEligible: true }).scouter).toBe(700000000n);
  });
  it("keeps a paid 60% snapshot and owes only the late 10%", () => {
    const balance = earningBalance({ ...proof, wave10: true, referralEligible: true, payout_status: "paid", payout_scouter_share_stroops: "600000000", payout_amount_kobo: "9000000" });
    expect(balance.paid).toBe(600000000n);
    expect(balance.due).toBe(100000000n);
    expect(balance.paidKobo).toBe(9000000n);
  });
  it("records bonus payments without paying twice", () => {
    const balance = earningBalance({ ...proof, wave10: true, referralEligible: true, payout_status: "paid", payout_scouter_share_stroops: "600000000", payout_amount_kobo: "9000000", bonusPaidStroops: "100000000", bonusPaidKobo: "1500000" });
    expect(balance.paid).toBe(700000000n);
    expect(balance.due).toBe(0n);
    expect(balance.admin).toBe(300000000n);
    expect(balance.paidKobo).toBe(10500000n);
  });
  it("uses integer rounding and preserves gross = scouter + Plinger", () => {
    const result = earningBalance({ ...proof, amount_stroops: "19", wave10: true, referralEligible: true });
    expect(result.scouter).toBe(13n);
    expect(result.scouter + result.admin).toBe(19n);
  });
});
