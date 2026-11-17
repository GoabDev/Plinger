import { splitEarnings } from "../scouter/money";

export type ReferralWindow = { startDate: string; endDate: string };
export type ReferralRound = ReferralWindow & { id: string; name: string };
export function referralRoundName(id: string) {
  return new Date(`${id}-01T12:00:00Z`).toLocaleDateString("en-GB", { timeZone: "Africa/Lagos", month: "long", year: "numeric" });
}
export function currentReferralRound(rounds: ReferralRound[], now = Date.now()) {
  const sorted = [...rounds].sort((a, b) => a.startDate.localeCompare(b.startDate));
  return sorted.find((round) => referralBounds(round).end > now) ?? sorted.at(-1);
}
export function referralBounds(window: ReferralWindow) {
  return { start: Date.parse(`${window.startDate}T00:00:00+01:00`), end: Date.parse(`${window.endDate}T00:00:00+01:00`) + 86400000 };
}
export function referralsOpen(window: ReferralWindow, now = Date.now()) {
  const { start, end } = referralBounds(window);
  return now >= start && now < end;
}
export function referralWindowLabel(window: ReferralWindow) {
  const format = (date: string) => new Date(`${date}T00:00:00+01:00`).toLocaleDateString("en-GB", { timeZone: "Africa/Lagos", day: "numeric", month: "short", year: "numeric" });
  return `${format(window.startDate)} – ${format(window.endDate)}`;
}
export type ReferralEarning = {
  wave10?: boolean;
  referralRoundId?: string;
  referralRoundName?: string;
  referralEligible?: boolean;
  bonusPaidStroops?: string;
  bonusPaidKobo?: string;
  amount_stroops: string | number | null;
  payout_status: string;
  payout_scouter_share_stroops: string | number | null;
  payout_amount_kobo: string | number | null;
};
export function earningBalance(proof: ReferralEarning) {
  const base = splitEarnings(proof.amount_stroops ?? "0");
  const bonus = proof.wave10 && proof.referralEligible
    ? base.gross * 70n / 100n - base.scouter : 0n;
  const paidBonus = BigInt(proof.bonusPaidStroops ?? "0");
  const scouter = base.scouter + (bonus > paidBonus ? bonus : paidBonus);
  const paid = (proof.payout_status === "paid" ? BigInt(proof.payout_scouter_share_stroops ?? base.scouter) : 0n) + paidBonus;
  return { gross: base.gross, scouter, admin: base.gross - scouter, bonus,
    paid, due: scouter > paid ? scouter - paid : 0n,
    paidKobo: (proof.payout_status === "paid" ? BigInt(proof.payout_amount_kobo ?? "0") : 0n) + BigInt(proof.bonusPaidKobo ?? "0") };
}
