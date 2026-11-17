"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Search } from "lucide-react";
import { adminEarningsQueryKey } from "../../lib/scouter/admin-client";
import { updateReferral } from "../../lib/referrals/client";
import { referralWindowLabel, referralsOpen, type ReferralWindow, type ReferralRound } from "../../lib/referrals/rules";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "../ui/alert-dialog";
import ReferralEditor, { type EditableReferral } from "./referral-editor";
import styles from "../scouter/referrals.module.css";

type Referral = EditableReferral & { source: string; qualified: boolean };
type ReferralData = { enabled: boolean; window: ReferralRound; rounds: ReferralRound[]; scouters?: { account_id: number | null; account_login: string }[]; referrals?: Referral[] };
function monthEnd(id: string) {
  const date = new Date(`${id}-01T12:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + 1, 0);
  return date.toISOString().slice(0, 10);
}

export default function ReferralsView() {
  const client = useQueryClient();
  const [selectedRound, setSelectedRound] = useState("");
  const query = useQuery<ReferralData>({ queryKey: ["admin", "referrals", selectedRound], queryFn: async () => {
    const response = await fetch(`/api/referrals${selectedRound ? `?round=${selectedRound}` : ""}`, { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load referrals");
    return data;
  } });
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [removing, setRemoving] = useState<Referral | null>(null);
  const [editing, setEditing] = useState<Referral | null>(null);
  const [formVersion, setFormVersion] = useState(0);
  const [message, setMessage] = useState("");
  const mutation = useMutation({ mutationFn: updateReferral, onSuccess: async (_, input) => {
    setMessage("action" in input && input.action === "settings" ? "Referral dates saved." : "Referral saved.");
    setRemoving(null);
    setEditing(null);
    if ("action" in input && input.action === "create-round" && "roundId" in input) { setSelectedRound(String(input.roundId)); setMessage("Monthly bonus round created."); }
    if ("action" in input && input.action === "assign") setFormVersion((value) => value + 1);
    if ("action" in input && input.action === "edit" && "roundId" in input) { setSelectedRound(String(input.roundId)); setMessage("Referral corrected. Showing its saved round."); }
    await Promise.all([client.invalidateQueries({ queryKey: ["admin", "referrals"] }), client.invalidateQueries({ queryKey: adminEarningsQueryKey }), client.invalidateQueries({ queryKey: ["scouter"] })]);
  } });
  if (query.isPending) return <p role="status">Loading referrals…</p>;
  if (query.error) return <p role="alert">{query.error.message} <Button className="button button-white" variant="outline" onClick={() => query.refetch()}>Retry</Button></p>;
  if (!query.data.enabled) return <section className={`earnings-panel ${styles.card}`}><h2>Referrals</h2><p>Referral setup is not enabled yet.</p></section>;
  const scouters = query.data.scouters?.filter((s) => s.account_id) ?? [];
  const window = query.data.window;
  const login = (id: number) => scouters.find((s) => s.account_id === id)?.account_login ?? `GitHub ID ${id}`;
  const referrals = query.data.referrals ?? [];
  const qualified = referrals.filter((r) => r.qualified).length;
  const filtered = referrals.filter((r) => (status === "all" || r.qualified === (status === "qualified")) && `${login(r.referrer_id)} ${login(r.referee_id)}`.toLowerCase().includes(search.toLowerCase()));
  return <div className={styles.layout}>
    <div className={styles.heading}><Select value={window.id} onValueChange={(value) => { setSelectedRound(value); setMessage(""); mutation.reset(); }}><SelectTrigger aria-label="Referral round"><SelectValue /></SelectTrigger><SelectContent>{query.data.rounds.map((round) => <SelectItem key={round.id} value={round.id}>{round.name}</SelectItem>)}</SelectContent></Select><span className="badge purple">{referralWindowLabel(window)} · Lagos time · {referralsOpen(window) ? "Open" : "Closed"}</span><Button className="button button-white" variant="outline" disabled={query.isFetching} onClick={() => query.refetch()}><RefreshCw size={15} /> Refresh</Button></div>
    <div className={styles.shareGrid}><ReferralDates key={`${window.startDate}:${window.endDate}`} window={window} busy={mutation.isPending} onSave={(dates) => { setMessage(""); mutation.mutate({ action: "settings", roundId: window.id, ...dates }); }} />
    <CreateRound rounds={query.data.rounds} busy={mutation.isPending} onCreate={(round) => { setMessage(""); mutation.mutate({ action: "create-round", ...round }); }} /></div>
    <div className="earnings-summary"><div className="earnings-summary-card"><span>Total referrals</span><strong>{referrals.length}</strong></div><div className="earnings-summary-card green"><span>Qualified</span><strong>{qualified}</strong></div><div className="earnings-summary-card amber"><span>Awaiting proof</span><strong>{referrals.length - qualified}</strong></div></div>
    {(message || (mutation.error && !removing && !editing)) && <p role={mutation.error ? "alert" : "status"}>{mutation.error?.message || message}</p>}
    <div className={styles.adminGrid}>
      <section className={`earnings-panel ${styles.card}`}><h2>Referral activity</h2><p>Who joined, who referred them, and their participation in {window.name}.</p>
        <div className={styles.filters}><div className={styles.search}><Search size={16} aria-hidden="true" /><Input aria-label="Search referrals" placeholder="Search GitHub usernames…" value={search} onChange={(e) => setSearch(e.target.value)} /></div><Select value={status} onValueChange={setStatus}><SelectTrigger aria-label="Referral status"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All statuses</SelectItem><SelectItem value="qualified">Qualified</SelectItem><SelectItem value="pending">Awaiting proof</SelectItem></SelectContent></Select></div>
        {filtered.length ? <div className={styles.tableWrap}><table className={`earnings-table ${styles.table}`}><thead><tr><th>Referred scouter</th><th>Referred by</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>{filtered.map((r) => <tr key={r.referee_id}><td><strong>{login(r.referee_id)}</strong><small>{new Date(r.referred_at).toLocaleDateString("en-GB", { timeZone: "Africa/Lagos", day: "numeric", month: "short" })} · {r.source === "manual" ? "Manual" : "Referral link"}{r.admin_override ? " / Admin date exception" : ""}{r.correction_version > 0 ? " / Corrected" : ""}</small></td><td>{login(r.referrer_id)}</td><td><span className={`badge ${r.qualified ? "green" : "amber"}`}>{r.qualified ? "Qualified" : "Awaiting proof"}</span></td><td><Button className="button button-white" variant="outline" size="sm" disabled={mutation.isPending} onClick={() => { mutation.reset(); setMessage(""); setEditing(r); }}>Edit</Button> <Button className="button alert-dialog-danger" variant="ghost" size="sm" disabled={mutation.isPending} onClick={() => { mutation.reset(); setRemoving(r); }}>Remove</Button></td></tr>)}</tbody></table></div> : <div className={styles.empty}><strong>{referrals.length ? "No matching referrals" : "No referrals yet"}</strong><span>{referrals.length ? "Try another username or status." : "Link signups and manual referrals will appear here."}</span></div>}
        <div className={styles.note}><strong>Confirm participation in Earnings</strong><p>Review the completed withdrawal in the audit queue, then use Confirm referral to assign it to {window.name}. One or more qualifying referrals unlock one 10% bonus on the referrer's own earnings in this round. Proof review can happen after the signup window closes.</p></div>
      </section>
      <section className={`earnings-panel ${styles.card}`}><h2>Add a manual referral</h2><p>Record an existing referral. Each referred scouter can have one referrer.</p>
        <ReferralEditor key={`${window.id}:${formVersion}`} defaultRoundId={window.id} rounds={query.data.rounds} scouters={scouters} busy={mutation.isPending} onSave={(input) => { setMessage(""); mutation.mutate(input); }} />
      </section>
    </div>
    <AlertDialog open={!!editing} onOpenChange={(open) => { if (!open && !mutation.isPending) setEditing(null); }}><AlertDialogContent className="max-h-[90vh] overflow-y-auto"><AlertDialogHeader><AlertDialogTitle>Edit referral</AlertDialogTitle><AlertDialogDescription>Correct the referrer, round, or actual referral date. Every correction records the administrator and reason.</AlertDialogDescription></AlertDialogHeader>
      {editing && <ReferralEditor key={editing.id} initial={editing} defaultRoundId={window.id} rounds={query.data.rounds} scouters={scouters} busy={mutation.isPending} onCancel={() => setEditing(null)} onSave={(input) => { setMessage(""); mutation.mutate(input); }} />}
      {mutation.error && <p role="alert">{mutation.error.message}</p>}
    </AlertDialogContent></AlertDialog>
    <AlertDialog open={!!removing} onOpenChange={(open) => { if (!open && !mutation.isPending) setRemoving(null); }}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Remove this referral?</AlertDialogTitle><AlertDialogDescription>Remove {removing ? login(removing.referee_id) : ""} from this referrer's list. Referrals supporting a recorded bonus cannot be removed.</AlertDialogDescription></AlertDialogHeader>{mutation.error && <p role="alert">{mutation.error.message}</p>}<AlertDialogFooter><AlertDialogCancel className="button button-white" disabled={mutation.isPending}>Cancel</AlertDialogCancel><AlertDialogAction className="button alert-dialog-danger" disabled={mutation.isPending} onClick={(e) => { e.preventDefault(); if (removing) mutation.mutate({ action: "remove", roundId: window.id, referee: removing.referee_id }); }}>Remove referral</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </div>;
}

function ReferralDates({ window, busy, onSave }: { window: ReferralRound; busy: boolean; onSave: (dates: ReferralWindow) => void }) {
  const [startDate, setStartDate] = useState(window.startDate);
  const [endDate, setEndDate] = useState(window.endDate);
  const valid = startDate && endDate && startDate <= endDate && startDate.startsWith(window.id + "-") && endDate.startsWith(window.id + "-");
  return <section className={`earnings-panel ${styles.card}`}>
    <h2>Referral signup dates</h2>
    <p>Choose the first and last signup days in Lagos time. The closing date includes the whole day. Changes apply immediately to referral links and manual entries.</p>
    <form className={styles.form} onSubmit={(event) => { event.preventDefault(); if (valid) onSave({ startDate, endDate }); }}>
      <label htmlFor="referral-start">Opening date (Lagos)</label>
      <Input id="referral-start" type="date" required min={`${window.id}-01`} max={monthEnd(window.id)} value={startDate} onChange={(event) => setStartDate(event.target.value)} disabled={busy} />
      <label htmlFor="referral-end">Closing date (Lagos, inclusive)</label>
      <Input id="referral-end" type="date" required min={startDate} max={monthEnd(window.id)} value={endDate} onChange={(event) => setEndDate(event.target.value)} disabled={busy} />
      {startDate && endDate && !valid && <p role="alert">Choose dates within this round's month, with the closing date on or after the opening date.</p>}
      <Button type="submit" className="button button-black" disabled={busy || !valid || (startDate === window.startDate && endDate === window.endDate)}>{busy ? "Saving…" : "Save referral dates"}</Button>
    </form>
    <p>These dates belong to {window.name}. Existing referrals and payments are preserved. Create a new monthly round for fresh qualification.</p>
  </section>;
}

function CreateRound({ rounds, busy, onCreate }: { rounds: ReferralRound[]; busy: boolean; onCreate: (round: ReferralWindow & { roundId: string }) => void }) {
  const [month, setMonth] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const exists = rounds.some((round) => round.id === month);
  const valid = month && startDate.startsWith(month + "-") && endDate.startsWith(month + "-") && startDate <= endDate && !exists;
  return <section className={`earnings-panel ${styles.card}`}>
    <h2>Create a monthly bonus round</h2>
    <p>Each month starts with fresh referrals and bonus qualification. Earlier rounds retain their referrals, proof reviews, and payment history. Signup links open and close automatically on the saved dates.</p>
    <form className={styles.form} onSubmit={(event) => { event.preventDefault(); if (valid) onCreate({ roundId: month, startDate, endDate }); }}>
      <label htmlFor="new-round-month">Bonus month</label>
      <Input id="new-round-month" type="month" required value={month} disabled={busy} onChange={(event) => { const value = event.target.value; setMonth(value); setStartDate(value ? `${value}-18` : ""); setEndDate(value ? `${value}-25` : ""); }} />
      <label htmlFor="new-round-start">Opening date (Lagos)</label><Input id="new-round-start" type="date" required min={month ? `${month}-01` : undefined} max={month ? monthEnd(month) : undefined} value={startDate} disabled={busy || !month} onChange={(event) => setStartDate(event.target.value)} />
      <label htmlFor="new-round-end">Closing date (Lagos, inclusive)</label><Input id="new-round-end" type="date" required min={startDate} max={month ? monthEnd(month) : undefined} value={endDate} disabled={busy || !month} onChange={(event) => setEndDate(event.target.value)} />
      {exists && <p role="alert">A round already exists for this month. Select it above to edit its dates.</p>}
      {!exists && month && !valid && <p role="alert">Choose opening and closing dates within the selected month, in order.</p>}
      <Button type="submit" className="button button-black" disabled={busy || !valid}>{busy ? "Saving..." : "Create monthly round"}</Button>
    </form>
  </section>;
}
