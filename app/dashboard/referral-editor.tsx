"use client";

import { useState } from "react";
import { referralWindowLabel, referralsOpen, type ReferralRound } from "../../lib/referrals/rules";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import styles from "../scouter/referrals.module.css";

export type EditableReferral = {
  id: string; correction_version: number; round_id: string; referee_id: number; referrer_id: number;
  referred_at: string; admin_override?: boolean; admin_reason?: string | null;
};
type Scouter = { account_id: number | null; account_login: string };
const lagosDate = (value: string | Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value));

export default function ReferralEditor({ initial, rounds, defaultRoundId, scouters, busy, onSave, onCancel }: {
  initial?: EditableReferral; rounds: ReferralRound[]; defaultRoundId: string; scouters: Scouter[];
  busy: boolean; onSave: (input: object) => void; onCancel?: () => void;
}) {
  const [roundId, setRoundId] = useState(initial?.round_id ?? defaultRoundId);
  const [referrer, setReferrer] = useState(initial ? String(initial.referrer_id) : "");
  const [referee, setReferee] = useState(initial ? String(initial.referee_id) : "");
  // Require an explicit date on new entries rather than silently backdating to opening day.
  const [date, setDate] = useState(initial ? lagosDate(initial.referred_at) : "");
  const [override, setOverride] = useState(initial?.admin_override ?? false);
  const [reason, setReason] = useState("");
  const round = rounds.find((item) => item.id === roundId);
  const today = lagosDate(new Date());
  const timestamp = date ? new Date(`${date}T00:00:00+01:00`).getTime() : NaN;
  const outsideWindow = !!date && !!round && !referralsOpen(round, timestamp);
  const needsReason = !!initial || override;
  const valid = !!round && !!referrer && !!referee && referrer !== referee && !!date && Number.isFinite(timestamp)
    && date <= today && (!outsideWindow || override) && (!needsReason || reason.trim().length >= 5);
  const prefix = initial ? "edit-referral" : "manual-referral";
  const name = (id: number) => scouters.find((person) => person.account_id === id)?.account_login ?? `GitHub ID ${id}`;

  return <form className={styles.form} onSubmit={(event) => {
    event.preventDefault();
    if (!valid || busy) return;
    // Keep the original time if the admin only changes the referrer or round.
    const referredAt = initial && date === lagosDate(initial.referred_at) ? new Date(initial.referred_at).toISOString() : new Date(timestamp).toISOString();
    onSave({ action: initial ? "edit" : "assign", ...(initial ? { id: initial.id, version: initial.correction_version } : {}),
      roundId, referrer: Number(referrer), referee: Number(referee), referredAt, overrideWindow: override, reason: reason.trim() || undefined });
  }}>
    <label htmlFor={`${prefix}-round`}>Referral round</label>
    <Select value={roundId} onValueChange={setRoundId} disabled={busy}><SelectTrigger id={`${prefix}-round`}><SelectValue /></SelectTrigger><SelectContent>{rounds.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent></Select>
    {round && <p>Signup window: {referralWindowLabel(round)} (Lagos time).</p>}
    <label htmlFor={`${prefix}-referrer`}>Referred by</label>
    <Select required value={referrer} onValueChange={setReferrer} disabled={busy}><SelectTrigger id={`${prefix}-referrer`}><SelectValue placeholder="Select referrer" /></SelectTrigger><SelectContent>{scouters.filter((person) => person.account_id).map((person) => <SelectItem key={person.account_id} value={String(person.account_id)}>{person.account_login}</SelectItem>)}</SelectContent></Select>
    {initial ? <p>Referred scouter: <strong>{name(initial.referee_id)}</strong></p> : <>
      <label htmlFor={`${prefix}-referee`}>Referred scouter</label>
      <Select required value={referee} onValueChange={setReferee} disabled={busy}><SelectTrigger id={`${prefix}-referee`}><SelectValue placeholder="Select referred scouter" /></SelectTrigger><SelectContent>{scouters.filter((person) => person.account_id && String(person.account_id) !== referrer).map((person) => <SelectItem key={person.account_id} value={String(person.account_id)}>{person.account_login}</SelectItem>)}</SelectContent></Select>
    </>}
    <label htmlFor={`${prefix}-date`}>Actual date referred (Lagos)</label>
    <Input id={`${prefix}-date`} type="date" required max={today} value={date} onChange={(event) => setDate(event.target.value)} disabled={busy} />
    <label htmlFor={`${prefix}-override`}><input id={`${prefix}-override`} type="checkbox" checked={override} onChange={(event) => setOverride(event.target.checked)} disabled={busy} /> Allow an admin date exception</label>
    {outsideWindow && <p role="status">This date is outside the selected round's signup window. Enable the exception and explain why this referral belongs to that round.</p>}
    {date > today && <p role="alert">Use the actual referral date. Future dates cannot be recorded.</p>}
    {referrer && referrer === referee && <p role="alert">A scouter cannot refer themselves.</p>}
    {needsReason && <><label htmlFor={`${prefix}-reason`}>{initial ? "Reason for correction" : "Reason for date exception"}</label><Input id={`${prefix}-reason`} required minLength={5} maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="For example: assigned to October by the old referral form" disabled={busy} /></>}
    {initial?.admin_reason && <p>Previous admin note: {initial.admin_reason}</p>}
    {initial && <p>Qualification is recalculated for the selected round. Withdrawal proofs keep their existing round assignments; review them separately in Earnings. Referrals supporting a recorded bonus cannot be changed.</p>}
    <Button className="button button-black" type="submit" disabled={busy || !valid}>{busy ? "Saving..." : initial ? "Save referral changes" : "Assign referral"}</Button>
    {onCancel && <Button className="button button-white" variant="outline" type="button" disabled={busy} onClick={onCancel}>Cancel</Button>}
  </form>;
}
