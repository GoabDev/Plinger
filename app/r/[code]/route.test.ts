import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "./route";

const mock = vi.hoisted(() => ({ lookup: vi.fn(), cookie: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("../../../lib/referrals/server", () => ({
  REFERRAL_COOKIE: "referral",
  referralsEnabled: () => true,
  referralWindow: async () => ({ id: "2026-11", name: "November 2026", startDate: "2026-11-18", endDate: "2026-11-25" }),
  parseReferralCookie: vi.fn(), referralCookie: mock.cookie,
}));
vi.mock("../../../lib/scouter/portal", () => ({ serviceClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mock.lookup }) }) }) }) }));
const code = "00000000-0000-4000-8000-000000000001";
const request = () => GET(new Request(`https://plinger.test/r/${code}`), { params: Promise.resolve({ code }) });
beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks(); mock.lookup.mockResolvedValue({ data: { account_id: 1 } }); mock.cookie.mockReturnValue("signed"); });
afterEach(() => vi.useRealTimers());

it("opens exactly at Lagos midnight and binds the cookie to the monthly round", async () => {
  vi.setSystemTime(new Date("2026-11-17T23:00:00Z"));
  const response = await request();
  expect(mock.cookie).toHaveBeenCalledWith(code, "2026-11");
  expect(response.headers.get("set-cookie")).toContain("Expires=Wed, 25 Nov 2026 23:00:00 GMT");
  expect(response.headers.get("cache-control")).toBe("private, no-store");
});

it.each(["2026-11-17T22:59:59.999Z", "2026-11-25T23:00:00Z"])("does not attribute outside the monthly window: %s", async (time) => {
  vi.setSystemTime(new Date(time));
  const response = await request();
  expect(response.headers.get("set-cookie")).toBeNull();
  expect(mock.lookup).not.toHaveBeenCalled();
});
