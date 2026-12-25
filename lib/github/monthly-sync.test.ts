import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { syncRecentScouterWorkBatch, syncScouterAssignmentsBatch } from "./assignment-sync";
import { fetchAssignedIssuesPage } from "./assigned-issue-search";
import { fetchAssignedIssueRelationships, fetchAuthoredPullRequestsPage } from "./scouter-work-search";

const { from, upsert } = vi.hoisted(() => ({ from: vi.fn(), upsert: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../scouter/portal", () => ({ serviceClient: () => ({ from }), decryptPat: () => "test-token" }));
vi.mock("./api", () => ({ getGitHubTokenOwner: async () => ({ id: 1, login: "scouter" }) }));
vi.mock("./assigned-issue-search", () => ({ fetchAssignedIssuesPage: vi.fn() }));
vi.mock("./scouter-work-search", () => ({
  fetchAssignedIssueRelationships: vi.fn(),
  fetchAuthoredPullRequestsPage: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  upsert.mockResolvedValue({ error: null });
  vi.mocked(fetchAssignedIssueRelationships).mockResolvedValue({ pullRequests: [], links: [] });
  from.mockImplementation((table: string) => {
    const query = {
      select: () => query, not: () => query,
      limit: async () => ({ data: table === "scouter_profiles" ? [{ account_id: 1, account_login: "scouter", pat_ciphertext: "encrypted" }] : [], error: null }),
      upsert,
    };
    return query;
  });
  vi.mocked(fetchAssignedIssuesPage).mockResolvedValue({ issues: [], hasNextPage: false });
  vi.mocked(fetchAuthoredPullRequestsPage).mockResolvedValue({ issues: [], pullRequests: [], links: [], hasNextPage: false });
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe("monthly sync safety", () => {
  it("scans all open work and monthly closures without advancing global checkpoints or retiring assignments", async () => {
    const result = await syncRecentScouterWorkBatch({ month: "2024-02" });
    expect(result.completed).toBe(1);
    expect(result.pagesChecked).toBe(4);
    for (const search of [fetchAssignedIssuesPage, fetchAuthoredPullRequestsPage]) {
      expect(vi.mocked(search).mock.calls.map(([options]) => options.dateFilter)).toEqual([
        "is:open", "closed:2024-02-01..2024-02-29",
      ]);
      expect(vi.mocked(search).mock.calls.every(([options]) => options.updatedSince === undefined)).toBe(true);
    }
    expect(upsert).not.toHaveBeenCalled();
    expect(from.mock.calls.map(([table]) => table)).not.toContain("issue_assignments");
  });

  it("uses overlapping update checkpoints across months and advances only after both searches succeed", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-25T09:00:00Z"));
    from.mockImplementation((table: string) => {
      const query = {
        select: () => query, not: () => query,
        limit: async () => ({ data: table === "scouter_profiles"
          ? [{ account_id: 1, account_login: "scouter", pat_ciphertext: "encrypted" }]
          : [{ account_id: 1, recent_last_completed_at: "2026-11-30T23:30:00Z" }], error: null }),
        upsert,
      };
      return query;
    });
    expect((await syncRecentScouterWorkBatch()).completed).toBe(1);
    for (const search of [fetchAssignedIssuesPage, fetchAuthoredPullRequestsPage]) {
      expect(search).toHaveBeenCalledWith(expect.objectContaining({ updatedSince: "2026-11-30T22:30:00.000Z", dateFilter: undefined }));
    }
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ recent_status: "complete", recent_last_completed_at: "2026-12-25T09:00:00.000Z" }), expect.anything());

    upsert.mockClear();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(fetchAuthoredPullRequestsPage).mockRejectedValueOnce(new Error("GitHub authored pull request search: 403"));
    expect((await syncRecentScouterWorkBatch()).failed).toBe(1);
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ recent_status: "failed" }), expect.anything());
    expect(upsert.mock.calls.every(([row]) => !("recent_last_completed_at" in row))).toBe(true);
  });

  it("saves discovered issues even if linked PR lookup fails, without completing the scan", async () => {
    const writes: string[] = [];
    from.mockImplementation((table: string) => {
      const query = {
        select: () => query, not: () => query, eq: () => query, in: () => query,
        limit: () => query,
        upsert: (rows: unknown) => { writes.push(table); return query; },
        update: () => query,
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: table === "scouter_profiles"
          ? [{ account_id: 1, account_login: "scouter", pat_ciphertext: "encrypted" }]
          : table === "issues" ? [{ id: "issue-17", github_issue_id: 17 }]
          : table === "repositories" ? [{ id: "repo", full_name: "forever8896/dvdnd" }] : [], error: null }).then(resolve),
      };
      return query;
    });
    vi.mocked(fetchAssignedIssuesPage).mockResolvedValueOnce({ hasNextPage: false, issues: [{
      id: 17, number: 17, title: "Mobile layout audit", state: "open", node_id: "issue17",
      repository: { id: 1, name: "dvdnd", full_name: "forever8896/dvdnd" },
    }] });
    vi.mocked(fetchAssignedIssueRelationships).mockImplementationOnce(async () => {
      expect(writes).toContain("issues");
      expect(writes).toContain("issue_assignments");
      throw new Error("GitHub Scouter work GraphQL: 403");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await syncRecentScouterWorkBatch({ month: "2026-12" });
    expect(result.failed).toBe(1);
    expect(result.completed).toBe(0);
    expect(writes).not.toContain("scouter_issue_sync_state");
  });

  it("does not let a recently failed token with an old success date monopolize bounded recovery", async () => {
    const starts: number[] = [];
    from.mockImplementation((table: string) => {
      const query = {
        select: () => query, not: () => query, eq: () => query, neq: () => query, gte: () => query,
        limit: () => query, update: () => query,
        upsert: (row: { account_id: number; status?: string }) => { if (row.status === "syncing") starts.push(row.account_id); return query; },
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ error: null, data: table === "scouter_profiles" ? [
          { account_id: 2, account_login: "broken", pat_ciphertext: "encrypted" },
          { account_id: 1, account_login: "scouter", pat_ciphertext: "encrypted" },
        ] : table === "scouter_issue_sync_state" ? [
          { account_id: 2, status: "failed", last_completed_at: "2026-01-01", updated_at: "2026-12-25" },
          { account_id: 1, status: "complete", last_completed_at: "2026-12-20", updated_at: "2026-12-20" },
        ] : [] }).then(resolve),
      };
      return query;
    });
    const result = await syncScouterAssignmentsBatch({ maxScouters: 1, maxPagesPerScouter: 1 });
    expect(starts).toEqual([1]);
    expect(result.failed).toBe(0);
  });
});
