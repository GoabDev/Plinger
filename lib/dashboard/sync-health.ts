import { selectAllSupabaseRows } from "../supabase/server";

type Profile = { account_id: number; account_login: string; pat_updated_at: string | null };
type State = {
  account_id: number;
  status: string;
  last_completed_at: string | null;
  recent_status: string;
  recent_last_completed_at: string | null;
};

export type SyncHealth = {
  unavailable: boolean;
  missingToken: number;
  failed: string[];
  pending: number;
  stale: number;
  historyIncomplete: number;
};

export function summarizeSyncHealth(profiles: Profile[], states: State[], now = Date.now()): SyncHealth {
  const byAccount = new Map(states.map((state) => [Number(state.account_id), state]));
  const health: SyncHealth = { unavailable: false, missingToken: 0, failed: [], pending: 0, stale: 0, historyIncomplete: 0 };
  for (const profile of profiles) {
    if (!profile.pat_updated_at) {
      health.missingToken++;
      continue;
    }
    const state = byAccount.get(Number(profile.account_id));
    const recent = Date.parse(state?.recent_last_completed_at ?? "");
    const history = Date.parse(state?.last_completed_at ?? "");
    if (state?.recent_status === "failed") health.failed.push(profile.account_login);
    else if (!Number.isFinite(recent)) health.pending++;
    else if (now - recent > 2 * 60 * 60 * 1000) health.stale++;
    if (state?.status !== "complete" || !Number.isFinite(history) || now - history > 36 * 60 * 60 * 1000) {
      health.historyIncomplete++;
    }
  }
  return health;
}

export async function getSyncHealth(): Promise<SyncHealth> {
  try {
    const [profiles, states] = await Promise.all([
      selectAllSupabaseRows<Profile>({
        table: "scouter_profiles",
        query: { select: "account_id,account_login,pat_updated_at", order: "account_id.asc" },
      }),
      selectAllSupabaseRows<State>({
        table: "scouter_issue_sync_state",
        query: { select: "account_id,status,last_completed_at,recent_status,recent_last_completed_at", order: "account_id.asc" },
      }),
    ]);
    if (profiles.error || states.error || profiles.skipped || states.skipped) throw new Error("Sync status unavailable");
    return summarizeSyncHealth(profiles.data, states.data);
  } catch {
    return { ...summarizeSyncHealth([], []), unavailable: true };
  }
}
