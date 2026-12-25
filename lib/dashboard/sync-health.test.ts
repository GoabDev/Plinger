import { afterEach, describe, expect, it, vi } from "vitest";
import { getSyncHealth, summarizeSyncHealth } from "./sync-health";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("dashboard sync health", () => {
  it("distinguishes expired/failed syncs, missing tokens, pending work and stale data", () => {
    const profiles = Array.from({ length: 5 }, (_, i) => ({ account_id: i + 1, account_login: `scouter${i + 1}`, pat_updated_at: i === 4 ? null : "2026-11-01" }));
    const state = { status: "complete", last_completed_at: "2026-12-25T08:00:00Z", recent_status: "complete", recent_last_completed_at: "2026-12-25T08:00:00Z" };
    const health = summarizeSyncHealth(profiles, [
      { ...state, account_id: 1 },
      { ...state, account_id: 2, recent_status: "failed" },
      { ...state, account_id: 3, recent_last_completed_at: "2026-12-24T00:00:00Z", last_completed_at: "2026-11-01" },
    ], Date.parse("2026-12-25T09:00:00Z"));
    expect(health).toEqual({ unavailable: false, failed: ["scouter2"], stale: 1, pending: 1, missingToken: 1, historyIncomplete: 2 });
  });

  it("reports status-read failure instead of claiming the GitHub sync is healthy", async () => {
    vi.stubEnv("SUPABASE_URL", "https://database.example");
    vi.stubEnv("SUPABASE_SECRET_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("permission denied", { status: 403 })));
    expect((await getSyncHealth()).unavailable).toBe(true);
  });

  it("reads every status page without selecting tokens or personal payment details", async () => {
    vi.stubEnv("SUPABASE_URL", "https://database.example");
    vi.stubEnv("SUPABASE_SECRET_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn(async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      const profile = url.pathname.endsWith("/scouter_profiles");
      expect(url.searchParams.get("select")).not.toMatch(/pat_ciphertext|bank/);
      const offset = Number(url.searchParams.get("offset"));
      const rows = profile ? [{ account_id: offset + 1, account_login: `user${offset + 1}`, pat_updated_at: "2026-01-01" }]
        : [{ account_id: offset + 1, status: "failed", recent_status: "failed", last_completed_at: null, recent_last_completed_at: null }];
      return new Response(JSON.stringify(rows), { headers: { "content-range": `${offset}-${offset}/3` } });
    }));
    expect((await getSyncHealth()).failed).toEqual(["user1", "user2", "user3"]);
  });
});
