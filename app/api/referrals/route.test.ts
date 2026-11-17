import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "./route";

const mock = vi.hoisted(() => ({ isAdmin: vi.fn(), rpc: vi.fn(), directory: vi.fn(), state: vi.fn(), update: vi.fn(), insert: vi.fn(), single: vi.fn() }));
vi.mock("../../../lib/supabase/auth-client", () => ({ createAuthClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "verified-admin" } } }) } }) }));
vi.mock("../../../lib/supabase/auth-config", () => ({ isAdmin: mock.isAdmin }));
vi.mock("../../../lib/scouter/portal", () => ({ sameOrigin: (request: Request) => request.headers.get("origin") === "https://plinger.test", serviceClient: () => ({ rpc: mock.rpc, from: () => ({ update: mock.update, insert: mock.insert }) }) }));
vi.mock("../../../lib/dashboard/scouters", () => ({ getScouterDirectory: mock.directory }));
vi.mock("../../../lib/referrals/server", () => ({ referralRounds: async () => ([{ id: "2026-11", name: "November 2026", startDate: "2026-11-18", endDate: "2026-11-25" }]), referralsEnabled: () => true, referralCode: vi.fn(), referralState: mock.state }));
const proofId = "00000000-0000-4000-8000-000000000010";
function request(body: object, origin = "https://plinger.test") {
  return new Request("https://plinger.test/api/referrals", { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });
}
beforeEach(() => { vi.clearAllMocks(); mock.isAdmin.mockReturnValue(true); mock.directory.mockResolvedValue({ data: [] }); mock.state.mockResolvedValue({ referrals: [{ round_id: "2026-10", referee_id: 2 }, { round_id: "2026-11", referee_id: 3 }], participants: new Set(["2026-11:3"]) }); mock.rpc.mockResolvedValue({ error: null }); mock.update.mockReturnValue({ eq: () => ({ select: () => ({ single: mock.single }) }) }); mock.insert.mockReturnValue({ select: () => ({ single: mock.single }) }); mock.single.mockResolvedValue({ data: { id: 1 }, error: null }); });
describe("admin referral access", () => {
  it("lists only the selected round's referrals", async () => {
    const response = await GET(new Request("https://plinger.test/api/referrals?round=2026-11"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ window: { id: "2026-11" }, referrals: [{ round_id: "2026-11", referee_id: 3, qualified: true }] });
  });
  it("rejects an unknown monthly round", async () => {
    expect((await GET(new Request("https://plinger.test/api/referrals?round=2099-01"))).status).toBe(404);
  });
  it("rejects non-admin reads and writes", async () => {
    mock.isAdmin.mockReturnValue(false);
    expect((await GET()).status).toBe(403);
    expect((await POST(request({ action: "tag", roundId: "2026-11", proofId }))).status).toBe(403);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it("rejects cross-origin changes and invalid data", async () => {
    expect((await POST(request({ action: "tag", roundId: "2026-11", proofId }, "https://other.test"))).status).toBe(403);
    expect((await POST(request({ action: "tag", roundId: "2026-11", proofId: "bad" }))).status).toBe(400);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it("uses the authenticated admin as the reviewer", async () => {
    expect((await POST(request({ action: "tag", roundId: "2026-11", proofId, actor: "forged" }))).status).toBe(200);
    expect(mock.rpc).toHaveBeenCalledWith("referral_tag_proof", { p_id: proofId, p_actor: "verified-admin", p_round: "2026-11" });
  });
  it("rejects self attribution before touching the database", async () => {
    expect((await POST(request({ action: "assign", roundId: "2026-11", referrer: 1, referee: 1, referredAt: "2026-10-15T00:00:00Z" }))).status).toBe(400);
    expect(mock.directory).not.toHaveBeenCalled();
  });
});

describe("referral signup settings", () => {
  const dates = { action: "settings", roundId: "2026-11", startDate: "2026-11-18", endDate: "2026-11-25" };
  it("saves dates with the authenticated administrator", async () => {
    expect((await POST(request({ ...dates, updated_by: "forged" }))).status).toBe(200);
    expect(mock.update).toHaveBeenCalledWith(expect.objectContaining({ start_date: dates.startDate, end_date: dates.endDate, updated_by: "verified-admin" }));
  });
  it("creates a separate monthly round", async () => {
    expect((await POST(request({ action: "create-round", roundId: "2026-12", startDate: "2026-12-18", endDate: "2026-12-25" }))).status).toBe(200);
    expect(mock.insert).toHaveBeenCalledWith(expect.objectContaining({ id: "2026-12", updated_by: "verified-admin" }));
  });
  it("rejects dates from a different month", async () => {
    expect((await POST(request({ ...dates, endDate: "2026-12-25" }))).status).toBe(400);
    expect(mock.update).not.toHaveBeenCalled();
  });
  it("rejects impossible and reversed dates", async () => {
    expect((await POST(request({ ...dates, startDate: "2026-02-30" }))).status).toBe(400);
    expect((await POST(request({ ...dates, endDate: "2026-11-17" }))).status).toBe(400);
    expect(mock.update).not.toHaveBeenCalled();
  });
  it("requires admin access and same origin for settings too", async () => {
    expect((await POST(request(dates, "https://other.test"))).status).toBe(403);
    mock.isAdmin.mockReturnValue(false);
    expect((await POST(request(dates))).status).toBe(403);
    expect(mock.update).not.toHaveBeenCalled();
  });
  it("reports database failures rather than claiming dates were saved", async () => {
    mock.single.mockResolvedValue({ error: { code: "PGRST116" } });
    expect((await POST(request(dates))).status).toBe(409);
  });
});

describe("admin referral correction", () => {
  const correction = { action: "edit", id: "00000000-0000-4000-8000-000000000099", version: 0, roundId: "2026-11", referrer: 1, referee: 2, referredAt: "2026-11-16T12:34:00.000Z", overrideWindow: true, reason: "The October form assigned this November referral to the wrong round" };
  beforeEach(() => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-17T12:00:00Z"));
    mock.directory.mockResolvedValue({ data: [{ account_id: 1 }, { account_id: 2 }] });
  });
  afterEach(() => vi.useRealTimers());
  it("corrects the round and date using the authenticated actor and expected revision", async () => {
    expect((await POST(request({ ...correction, actor: "forged" }))).status).toBe(200);
    expect(mock.rpc).toHaveBeenCalledWith("admin_save_referral", {
      p_actor: "verified-admin", p_id: correction.id, p_version: 0, p_referee: 2, p_referrer: 1,
      p_round: "2026-11", p_referred_at: correction.referredAt, p_override: true, p_reason: correction.reason,
    });
  });
  it("lets admins recover a missed referral before opening, with a reason", async () => {
    expect((await POST(request({ ...correction, action: "assign" }))).status).toBe(200);
    expect(mock.rpc).toHaveBeenCalledWith("admin_save_referral", expect.objectContaining({ p_id: null, p_version: null, p_override: true }));
  });
  it("still accepts an ordinary historical in-window manual entry after closing", async () => {
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
    expect((await POST(request({ action: "assign", roundId: "2026-11", referrer: 1, referee: 2, referredAt: "2026-11-20T10:00:00Z" }))).status).toBe(200);
    expect(mock.rpc).toHaveBeenCalledWith("admin_save_referral", expect.objectContaining({ p_override: false, p_reason: "Manual referral added" }));
  });
  it("requires an explicit exception for a date outside the window", async () => {
    const response = await POST(request({ ...correction, overrideWindow: false }));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("admin date exception");
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it.each([
    { reason: "" }, { version: -1 }, { id: "bad" }, { referrer: 2 },
    { referredAt: "2026-11-18T00:00:00Z" }, { roundId: "2099-01" },
  ])("rejects invalid corrections before writing: %j", async (invalid) => {
    expect((await POST(request({ ...correction, ...invalid }))).status).toBe(400);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it("rejects exception creation without a reason", async () => {
    expect((await POST(request({ ...correction, action: "assign", reason: "" }))).status).toBe(400);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it("enforces admin identity and same-origin for corrections", async () => {
    expect((await POST(request(correction, "https://other.test"))).status).toBe(403);
    mock.isAdmin.mockReturnValue(false);
    expect((await POST(request(correction))).status).toBe(403);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it("reports conflicts from the atomic correction operation", async () => {
    mock.rpc.mockResolvedValue({ error: { code: "P0001", message: "This referral changed since you opened it. Refresh before editing" } });
    const response = await POST(request(correction));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("changed since you opened");
  });
});
