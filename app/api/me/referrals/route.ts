import { NextResponse } from "next/server";
import { currentScouter } from "../../../../lib/scouter/portal";
import { referralCode, referralState, referralsEnabled, referralWindow } from "../../../../lib/referrals/server";
import { referralRoundName, referralsOpen } from "../../../../lib/referrals/rules";
import { getScouterDirectory } from "../../../../lib/dashboard/scouters";

export async function GET() {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const current = await currentScouter();
    if (!current?.scouter.account_id) return NextResponse.json({ error: "Not authorized" }, { status: 403 });
    if (!referralsEnabled()) return NextResponse.json({ enabled: false }, { headers });
    const account = current.scouter.account_id;
    const [code, state, directory, window] = await Promise.all([referralCode(account), referralState(), getScouterDirectory(), referralWindow()]);
    const history = state.referrals.filter((r) => Number(r.referrer_id) === account);
    const own = history.filter((r) => r.round_id === window.id);
    const logins = new Map(directory.data.map((person) => [person.account_id, person.account_login]));
    return NextResponse.json({ enabled: true, window, open: referralsOpen(window), code, path: `/r/${code}`, count: own.length,
      referrals: history.map((person) => ({ accountId: Number(person.referee_id), login: logins.get(Number(person.referee_id)) ?? null,
        referredAt: person.referred_at, roundId: person.round_id, roundName: referralRoundName(person.round_id), qualified: state.participants.has(`${person.round_id}:${person.referee_id}`) })),
      qualifiedCount: own.filter((r) => state.participants.has(`${r.round_id}:${r.referee_id}`)).length,
      eligible: state.eligible.has(`${window.id}:${account}`) }, { headers });
  } catch (error) {
    console.error("[referral:self]", error);
    return NextResponse.json({ error: "Referrals are temporarily unavailable" }, { status: 503 });
  }
}
