import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@supabase/supabase-js";
import { captureReferral, parseReferralCookie, referralCookie } from "./server";

vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ upsert: vi.fn(), lookup: vi.fn(), account: vi.fn(), settings: vi.fn() }));
vi.mock("../scouter/portal", () => ({ githubAccountId: mocks.account, serviceClient: () => ({ from: () => ({
  select: () => ({ order: () => ({ range: mocks.settings }), eq: () => ({ maybeSingle: mocks.lookup, single: mocks.settings }) }), upsert: mocks.upsert,
}) }) }));
const window = { id: "2026-11", name: "November 2026", startDate: "2026-11-18", endDate: "2026-11-25" };
const code = "00000000-0000-4000-8000-000000000001";
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-18T12:00:00Z"));
  vi.stubEnv("PLINGER_REFERRALS", "true"); vi.stubEnv("SUPABASE_SECRET_KEY", "test-secret");
  vi.clearAllMocks(); mocks.account.mockReturnValue(2);
  mocks.lookup.mockResolvedValue({ data: { account_id: 1 }, error: null });
  mocks.settings.mockResolvedValue({ data: [{ id: window.id, start_date: window.startDate, end_date: window.endDate }], error: null });
  mocks.upsert.mockResolvedValue({ error: null });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
const user = (created: string) => ({ id: "user", created_at: created }) as User;
describe("referral signup capture", () => {
  it("does not capture referrals when the general feature flag is disabled", async () => {
    vi.stubEnv("PLINGER_REFERRALS", "false");
    await captureReferral(user("2026-11-18T12:00:00Z"), referralCookie(code, window.id));
    expect(mocks.lookup).not.toHaveBeenCalled();
    expect(mocks.upsert).not.toHaveBeenCalled();
  });
  it("rejects tampered attribution cookies", () => {
    const cookie = referralCookie(code, window.id);
    expect(parseReferralCookie(cookie, window)?.code).toBe(code);
    expect(parseReferralCookie(cookie.replace(code, code.replace(/1$/, "2")), window)).toBeNull();
    expect(parseReferralCookie("bad", window)).toBeNull();
  });
  it("does not attribute an existing account", async () => {
    await captureReferral(user("2026-11-17T12:00:00Z"), referralCookie(code, window.id));
    expect(mocks.upsert).not.toHaveBeenCalled();
  });
  it("records a new GitHub user, preserving the first attribution", async () => {
    const cookie = referralCookie(code, window.id);
    vi.setSystemTime(new Date("2026-11-18T12:01:00Z"));
    await captureReferral(user("2026-11-18T12:00:30Z"), cookie);
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({ round_id: "2026-11", referrer_id: 1, referee_id: 2, source: "link" }), { onConflict: "round_id,referee_id", ignoreDuplicates: true });
  });
  it("rejects cookies from a previous signup window", async () => {
    const cookie = referralCookie(code, window.id);
    mocks.settings.mockResolvedValue({ data: [{ id: "2026-12", start_date: "2026-12-18", end_date: "2026-12-25" }], error: null });
    vi.setSystemTime(new Date("2026-12-18T12:00:00Z"));
    await captureReferral(user("2026-12-18T12:00:00Z"), cookie);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });
  it("rejects self-referrals and signups after closing", async () => {
    const cookie = referralCookie(code, window.id);
    mocks.account.mockReturnValue(1);
    await captureReferral(user("2026-11-18T12:00:00Z"), cookie);
    expect(mocks.upsert).not.toHaveBeenCalled();
    mocks.account.mockReturnValue(2);
    vi.setSystemTime(new Date("2026-11-25T23:00:00Z"));
    await captureReferral(user("2026-11-25T23:00:00Z"), cookie);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });
});
