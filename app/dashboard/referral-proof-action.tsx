"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AdminEarningClaim } from "../../lib/scouter/contracts";
import { adminEarningsQueryKey } from "../../lib/scouter/admin-client";
import { updateReferral } from "../../lib/referrals/client";
import { formatUsd } from "../../lib/scouter/money";
import type { ReferralRound } from "../../lib/referrals/rules";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Button } from "../ui/button";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "../ui/alert-dialog";

export default function ReferralProofAction({ claim, busy }: { claim: AdminEarningClaim; busy: boolean }) {
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const [roundId, setRoundId] = useState("");
  const rounds = useQuery<{ window: ReferralRound; rounds: ReferralRound[] }>({ queryKey: ["admin", "referrals", "proof-rounds"], enabled: open && !claim.wave10, queryFn: async () => {
    const response = await fetch("/api/referrals", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load referral rounds");
    return data;
  } });
  const selectedId = roundId || rounds.data?.window.id;
  const selectedName = claim.referralRoundName || rounds.data?.rounds.find((round) => round.id === selectedId)?.name || "the selected round";
  const mutation = useMutation({ mutationFn: () => updateReferral({ action: claim.wave10 ? "untag" : "tag", proofId: claim.id, roundId: selectedId }), onSuccess: async () => {
    setOpen(false);
    await Promise.all([client.invalidateQueries({ queryKey: adminEarningsQueryKey }), client.invalidateQueries({ queryKey: ["admin", "referrals"] }), client.invalidateQueries({ queryKey: ["scouter"] })]);
  } });
  if (claim.wave10 === undefined || claim.status !== "confirmed") return null;
  if (claim.wave10 && (claim.payout_status === "paid" || BigInt(claim.bonusPaidStroops ?? "0") > 0n)) return <span className="badge green">{claim.referralRoundName} confirmed</span>;
  const login = claim.profile?.account_login ?? `GitHub ID ${claim.account_id}`;
  return <AlertDialog open={open} onOpenChange={(value) => { if (!mutation.isPending) { setOpen(value); mutation.reset(); } }}>
    <AlertDialogTrigger asChild><Button variant="outline" size="sm" className="button button-white" disabled={busy}>{claim.wave10 ? "Remove round" : "Confirm referral"}</Button></AlertDialogTrigger>
    <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{claim.wave10 ? "Remove round assignment?" : "Confirm the withdrawal's bonus month"}</AlertDialogTitle><AlertDialogDescription>{claim.wave10
      ? `Remove the ${selectedName} assignment for ${login}'s ${formatUsd(claim.amount_stroops ?? "0")} withdrawal. This may remove referral eligibility. Assignments supporting a recorded bonus cannot be removed.`
      : `Confirm you reviewed ${login}'s ${formatUsd(claim.amount_stroops ?? "0")} completed withdrawal and verified it belongs to ${selectedName}. This confirms their participation for their referrer, if they have one, and assigns these earnings to that month. Only assign withdrawals belonging to the selected bonus month.`}</AlertDialogDescription></AlertDialogHeader>
      {!claim.wave10 && <div>
        {rounds.isPending ? <p role="status">Loading monthly rounds...</p> : rounds.error ? <p role="alert">{rounds.error.message}</p> : <Select value={selectedId} onValueChange={setRoundId}><SelectTrigger aria-label="Withdrawal bonus month"><SelectValue placeholder="Select a monthly round" /></SelectTrigger><SelectContent>{rounds.data?.rounds.map((round) => <SelectItem key={round.id} value={round.id}>{round.name}</SelectItem>)}</SelectContent></Select>}
      </div>}
      <a className="text-sm underline" href={`/api/scouters/${encodeURIComponent(claim.profile?.account_login ?? "")}/proofs/${claim.id}`} target="_blank" rel="noreferrer">Review withdrawal proof</a>
      {mutation.error && <p role="alert">{mutation.error.message}</p>}
      <AlertDialogFooter><AlertDialogCancel className="button button-white" disabled={mutation.isPending}>Cancel</AlertDialogCancel><AlertDialogAction className="button button-black" disabled={mutation.isPending || (!claim.wave10 && (!selectedId || rounds.isError))} onClick={(e) => { e.preventDefault(); mutation.mutate(); }}>{mutation.isPending ? "Saving…" : claim.wave10 ? "Remove assignment" : "Confirm monthly round"}</AlertDialogAction></AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}
