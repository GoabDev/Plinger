import { NextResponse } from "next/server";
import { z } from "zod";
import { createAuthClient } from "../../../lib/supabase/auth-client";
import { isAdmin } from "../../../lib/supabase/auth-config";
import { sameOrigin, serviceClient } from "../../../lib/scouter/portal";
import { getScouterDirectory } from "../../../lib/dashboard/scouters";
import { referralState, referralsEnabled, referralRounds } from "../../../lib/referrals/server";
import { currentReferralRound, referralsOpen } from "../../../lib/referrals/rules";

const roundId = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const inputSchema = z.discriminatedUnion("action", [
  z.object({ action: z.enum(["settings", "create-round"]), roundId, startDate: z.iso.date(), endDate: z.iso.date() }).refine((v) => v.startDate <= v.endDate && v.startDate.startsWith(v.roundId + "-") && v.endDate.startsWith(v.roundId + "-"), { message: "End date must be on or after start date" }),
  z.object({ action: z.literal("assign"), roundId, referrer: z.number().int().positive().safe(), referee: z.number().int().positive().safe(), referredAt: z.string().datetime(), overrideWindow: z.boolean().default(false), reason: z.string().trim().max(1000).optional() }),
  z.object({ action: z.literal("edit"), id: z.string().uuid(), version: z.number().int().nonnegative(), roundId, referrer: z.number().int().positive().safe(), referee: z.number().int().positive().safe(), referredAt: z.string().datetime(), overrideWindow: z.boolean().default(false), reason: z.string().trim().min(5).max(1000) }),
  z.object({ action: z.literal("remove"), roundId, referee: z.number().int().positive().safe() }),
  z.object({ action: z.literal("tag"), roundId, proofId: z.string().uuid() }),
  z.object({ action: z.literal("untag"), proofId: z.string().uuid() }),
]);
async function admin() {
  const auth = await createAuthClient();
  const { data } = auth ? await auth.auth.getUser() : { data: { user: null } };
  return isAdmin(data.user) ? data.user : null;
}
export async function GET(request?: Request) {
  if (!await admin()) return NextResponse.json({ error: "Not authorized" }, { status: 403 });
  const headers = { "Cache-Control": "private, no-store" };
  if (!referralsEnabled()) return NextResponse.json({ enabled: false }, { headers });
  try {
    const [state, directory, rounds] = await Promise.all([referralState(), getScouterDirectory(), referralRounds()]);
    const requested = request ? new URL(request.url).searchParams.get("round") : null;
    const window = requested ? rounds.find((round) => round.id === requested) : currentReferralRound(rounds);
    if (!window) return NextResponse.json({ error: "Referral round not found" }, { status: 404, headers });
    if (directory.error) throw new Error("Scouter directory unavailable");
    return NextResponse.json({ enabled: true, window, rounds, scouters: directory.data.map((s) => ({ account_id: s.account_id, account_login: s.account_login })),
      referrals: state.referrals.filter((r) => r.round_id === window.id).map((r) => ({ ...r, qualified: state.participants.has(`${r.round_id}:${r.referee_id}`) })) }, { headers });
  } catch (error) {
    console.error("[referral:list]", error);
    return NextResponse.json({ error: "Referrals are temporarily unavailable" }, { status: 503 });
  }
}
export async function POST(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  const user = await admin();
  if (!user) return NextResponse.json({ error: "Not authorized" }, { status: 403 });
  if (!referralsEnabled()) return NextResponse.json({ error: "Referrals are not enabled" }, { status: 409 });
  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid referral update" }, { status: 400 });
  try {
    const input = parsed.data;
    const client = serviceClient();
    let error;
    if (input.action === "settings" || input.action === "create-round") {
      const values = { start_date: input.startDate, end_date: input.endDate, updated_by: user.id, updated_at: new Date().toISOString() };
      const result = input.action === "create-round"
        ? await client.from("referral_rounds").insert({ id: input.roundId, ...values }).select("id").single()
        : await client.from("referral_rounds").update(values).eq("id", input.roundId).select("id").single();
      error = result.error;
    } else if (input.action === "assign" || input.action === "edit") {
      const window = (await referralRounds()).find((round) => round.id === input.roundId);
      if (!window || input.referrer === input.referee || Date.parse(input.referredAt) > Date.now())
        return NextResponse.json({ error: "Choose an existing round, different scouters, and an actual referral date that is not in the future" }, { status: 400 });
      if (!input.overrideWindow && !referralsOpen(window, Date.parse(input.referredAt)))
        return NextResponse.json({ error: "This date is outside the signup window. Enable the admin date exception and enter a reason to record a missed referral" }, { status: 400 });
      if (input.overrideWindow && (input.reason?.length ?? 0) < 5)
        return NextResponse.json({ error: "Explain the admin date exception in at least 5 characters" }, { status: 400 });
      const directory = await getScouterDirectory();
      if (directory.error) throw new Error("Scouter directory unavailable");
      if (![input.referrer, input.referee].every((id) => directory.data.some((s) => s.account_id === id)))
        return NextResponse.json({ error: "Choose two connected scouters" }, { status: 400 });
      ({ error } = await client.rpc("admin_save_referral", {
        p_actor: user.id, p_referee: input.referee, p_referrer: input.referrer, p_round: input.roundId,
        p_referred_at: input.referredAt, p_reason: input.reason || "Manual referral added", p_override: input.overrideWindow,
        p_id: input.action === "edit" ? input.id : null, p_version: input.action === "edit" ? input.version : null,
      }));
    } else if (input.action === "remove") {
      ({ error } = await client.from("wave10_referrals").delete().eq("round_id", input.roundId).eq("referee_id", input.referee));
    } else if (input.action === "tag") {
      ({ error } = await client.rpc("referral_tag_proof", { p_id: input.proofId, p_actor: user.id, p_round: input.roundId }));
    } else if (input.action === "untag") {
      ({ error } = await client.from("wave10_proofs").delete().eq("proof_id", input.proofId));
    }
    if (error) return NextResponse.json({ error: error.code === "23505" ? (input.action === "create-round" ? "A referral round already exists for this month" : "This scouter already has a referrer in this round") : error.code === "P0001" ? error.message : "Could not save referral update" }, { status: 409 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[referral:update]", error);
    return NextResponse.json({ error: "Could not save referral update" }, { status: 503 });
  }
}
