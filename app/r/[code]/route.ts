import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { REFERRAL_COOKIE, parseReferralCookie, referralCookie, referralsEnabled, referralWindow } from "../../../lib/referrals/server";
import { referralsOpen, referralBounds } from "../../../lib/referrals/rules";
import { serviceClient } from "../../../lib/scouter/portal";

export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const response = NextResponse.redirect(new URL("/scouter/login", request.url));
  response.headers.set("Cache-Control", "private, no-store");
  const { code } = await params;
  if (!referralsEnabled() || !/^[\da-f-]{36}$/.test(code)) return response;
  try {
    const window = await referralWindow();
    if (!referralsOpen(window)) return response;
    const existing = (await cookies()).get(REFERRAL_COOKIE)?.value;
    if (existing && parseReferralCookie(existing, window)) return response;
    const result = await serviceClient().from("wave10_referral_codes").select("account_id").eq("code", code).maybeSingle();
    if (result.error) throw result.error;
    if (result.data) response.cookies.set(REFERRAL_COOKIE, referralCookie(code, window.id), {
      httpOnly: true, secure: new URL(request.url).protocol === "https:", sameSite: "lax", path: "/", expires: new Date(referralBounds(window).end),
    });
  } catch (error) { console.error("[referral:link]", error); }
  return response;
}
