// Isolated PostgreSQL integration tests: no connection to the hosted database.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
const actor = '00000000-0000-4000-8000-000000000001';
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const rate = { rateMicros: '1500000000', sourceUrl: 'https://example.test/rates', updatedAt: null, isFallback: false };
async function scalar(sql, params=[]) { return (await db.query(sql,params)).rows[0]; }
async function rejects(sql, params=[]) { await assert.rejects(db.query(sql,params)); }
await db.exec(`
create role anon; create role authenticated; create role service_role bypassrls;
create table public.scouter_withdrawal_proofs (
 id uuid primary key, account_id bigint not null, amount_stroops bigint,
 status text not null default 'confirmed', chain_verified_at timestamptz default now(),
 payout_status text not null default 'unpaid', paid_at timestamptz, paid_by uuid,
 payout_scouter_share_stroops bigint, payout_exchange_rate_micros bigint, payout_amount_kobo bigint,
 payout_rate_source text, payout_rate_updated_at timestamptz, payout_rate_is_fallback boolean
);
alter table public.scouter_withdrawal_proofs enable row level security;
grant select,insert,update,delete on public.scouter_withdrawal_proofs to service_role;
`);
await db.exec(readFileSync(new URL('../supabase/migrations/20261015194741_wave10_referrals_minimal.sql', import.meta.url), 'utf8'));
await db.exec('set role service_role');
await db.exec('insert into wave10_referral_codes(account_id) values(1),(2),(3),(4)');
const referral = (from,to,date='2026-10-15T10:00:00Z') => db.query('insert into wave10_referrals(referrer_id,referee_id,source,referred_at,recorded_by) values($1,$2,\'manual\',$3,$4)',[from,to,date,actor]);
await assert.rejects(referral(1,1));
await assert.rejects(referral(1,2,'2026-10-22T23:00:00Z'));
await referral(1,2);
await assert.rejects(referral(3,2));
for (const [n,account,status] of [[10,1,'confirmed'],[11,2,'confirmed'],[12,1,'confirmed'],[13,3,'pending'],[14,4,'confirmed'],[15,1,'confirmed']]) {
 await db.query('insert into scouter_withdrawal_proofs(id,account_id,amount_stroops,status) values($1,$2,1000000000,$3)',[id(n),account,status]);
}
const tag = (n) => db.query('select wave10_tag_proof($1,$2)',[id(n),actor]);
const pay = (n,amount) => db.query('select wave10_record_payout($1,$2,$3,$4)',[id(n),actor,amount,rate]);
await assert.rejects(tag(13));
await tag(10);
assert.equal((await scalar('select wave10_eligible(1) eligible')).eligible,false);
await pay(10,'600000000'); // Pay before referee qualifies.
const before = await scalar('select * from scouter_withdrawal_proofs where id=$1',[id(10)]);
await tag(11);
assert.equal((await scalar('select wave10_eligible(1) eligible')).eligible,true);
await assert.rejects(pay(10,'700000000')); // Stale full-payment dialog.
await pay(10,'100000000'); // Only late bonus.
assert.deepEqual(await scalar('select * from scouter_withdrawal_proofs where id=$1',[id(10)]),before);
await assert.rejects(pay(10,'100000000'));
await tag(12);
await referral(1,4); await tag(14); // Second referral does not stack.
await pay(12,'700000000');
const payment = await scalar('select amount_stroops,amount_kobo from wave10_bonus_payments where proof_id=$1',[id(12)]);
assert.equal(String(payment.amount_stroops),'100000000');
assert.equal(String(payment.amount_kobo),'1500000');
await assert.rejects(pay(15,'700000000')); // Untagged historical earnings.
await rejects("update scouter_withdrawal_proofs set status='rejected',payout_status='unpaid' where id=$1",[id(10)]);
await rejects("update scouter_withdrawal_proofs set status='rejected' where id=$1",[id(11)]);
await rejects('delete from wave10_referrals where referee_id=2');
await rejects('delete from wave10_proofs where proof_id=$1',[id(11)]);
await rejects('update wave10_bonus_payments set amount_stroops=1');
// Revoking an unpaid qualification immediately removes eligibility.
await referral(3,1);
assert.equal((await scalar('select wave10_eligible(3) eligible')).eligible,true);
await db.query('delete from wave10_referrals where referee_id=1');
assert.equal((await scalar('select wave10_eligible(3) eligible')).eligible,false);
// Migrate a populated, paid October round; snapshots must survive untouched.
const historicalPayments = (await db.query('select * from wave10_bonus_payments order by proof_id')).rows;
await db.exec('reset role');
await db.exec(readFileSync(new URL('../supabase/migrations/20261116075847_monthly_referral_rounds.sql', import.meta.url), 'utf8'));
await db.exec('set role service_role');
assert.deepEqual((await db.query('select * from wave10_bonus_payments order by proof_id')).rows, historicalPayments);
assert.equal((await scalar('select round_id from wave10_referrals where referee_id=2')).round_id,'2026-10');
const monthlyReferral = (from,to,date='2026-11-18T10:00:00Z') => db.query("insert into wave10_referrals(round_id,referrer_id,referee_id,source,referred_at,recorded_by) values('2026-11',$1,$2,'manual',$3,$4)",[from,to,date,actor]);
const monthlyTag = (n) => db.query("select referral_tag_proof($1,$2,'2026-11')",[id(n),actor]);
const eligible = async (account,month) => (await scalar('select referral_eligible($1,$2) eligible',[account,month])).eligible;
await assert.rejects(monthlyReferral(1,3,'2026-11-17T22:59:59.999Z'));
await assert.rejects(monthlyReferral(1,3,'2026-11-25T23:00:00Z'));
await monthlyReferral(1,3,'2026-11-17T23:00:00Z');
await monthlyReferral(3,2,'2026-11-25T22:59:59.999Z'); // Same referee, different month/referrer.
await assert.rejects(monthlyReferral(1,2)); // One referrer per round.
assert.equal(await eligible(3,'2026-11'),false); // October proof cannot qualify November.
assert.equal(await eligible(1,'2026-10'),true);
assert.equal(await eligible(1,'2026-11'),false);
await assert.rejects(monthlyTag(11)); // A proof cannot be reused in another month.
for (const [n,account] of [[20,1],[21,2],[24,4]]) {
 await db.query('insert into scouter_withdrawal_proofs(id,account_id,amount_stroops) values($1,$2,1000000000)',[id(n),account]);
}
await monthlyTag(20); await pay(20,'600000000');
const novemberBase = await scalar('select * from scouter_withdrawal_proofs where id=$1',[id(20)]);
await monthlyTag(21);
assert.equal(await eligible(3,'2026-11'),true);
await db.query("delete from wave10_referrals where round_id='2026-11' and referee_id=2"); // October paid bonus must not lock an unrelated November referral.
assert.equal(await eligible(3,'2026-11'),false);
await db.query("update scouter_withdrawal_proofs set status='rejected' where id=$1",[id(21)]); // October bonus does not depend on this November proof.
await monthlyReferral(1,4); await monthlyTag(24);
assert.equal(await eligible(1,'2026-11'),true);
await pay(20,'100000000');
assert.deepEqual(await scalar('select * from scouter_withdrawal_proofs where id=$1',[id(20)]),novemberBase);
await assert.rejects(pay(20,'100000000'));
await rejects("delete from wave10_referrals where round_id='2026-11' and referee_id=4");
await rejects("update scouter_withdrawal_proofs set status='rejected' where id=$1",[id(24)]);
await rejects("update referral_rounds set end_date='2026-11-17',updated_by=$1 where id='2026-11'",[actor]);
await rejects("update referral_rounds set end_date='2026-12-01',updated_by=$1 where id='2026-11'",[actor]);
await db.query("update referral_rounds set start_date='2026-11-19',updated_by=$1 where id='2026-11'",[actor]);
assert.equal(await eligible(1,'2026-11'),true); // Editing dates doesn't erase previously accepted referrals.
await assert.rejects(monthlyReferral(3,1,'2026-11-18T10:00:00Z'));
await monthlyReferral(3,1,'2026-11-19T10:00:00Z');
assert.equal((await scalar("select count(*)::int n from referral_round_audit where round_id='2026-11'")).n,1);
await db.query("insert into referral_rounds(id,start_date,end_date,updated_by) values('2026-12','2026-12-18','2026-12-25',$1)",[actor]);
assert.equal(await eligible(1,'2026-12'),false);
await rejects("insert into referral_rounds(id,start_date,end_date,updated_by) values('2026-12','2026-12-18','2026-12-25',$1)",[actor]);
await rejects('delete from referral_round_audit');
// Admin corrections: test the migration over existing data, then repair an October misassignment.
await db.exec('reset role');
await db.exec(readFileSync(new URL('../supabase/migrations/20261117063858_admin_referral_corrections.sql', import.meta.url), 'utf8'));
await db.exec('set role service_role');
await db.exec('insert into wave10_referral_codes(account_id) values(5),(7),(8)');
await db.query("insert into wave10_referrals(round_id,referrer_id,referee_id,source,referred_at,recorded_by) values('2026-10',5,6,'link','2026-10-16T12:34:00Z',$1)",[actor]);
for (const [n,account] of [[35,6],[36,6],[37,7]]) {
 await db.query('insert into scouter_withdrawal_proofs(id,account_id,amount_stroops) values($1,$2,1000000000)',[id(n),account]);
}
await tag(35);
assert.equal(await eligible(5,'2026-10'),true);
const original = await scalar("select * from wave10_referrals where round_id='2026-10' and referee_id=6");
const saveReferral = ({referee=6,referrer=7,round='2026-11',date='2026-11-16T12:34:00Z',reason='Correcting the old October form assignment',override=true,referralId=original.id,version=0}={}) =>
 db.query('select admin_save_referral($1,$2,$3,$4,$5,$6,$7,$8,$9)',[actor,referee,referrer,round,date,reason,override,referralId,version]);
await assert.rejects(saveReferral({override:false}));
await assert.rejects(saveReferral({reason:''}));
await assert.rejects(saveReferral({referrer:6}));
await assert.rejects(saveReferral({referee:99}));
await assert.rejects(saveReferral({date:new Date(Date.now()+86400000).toISOString()}));
assert.deepEqual(await scalar('select * from wave10_referrals where id=$1',[original.id]),original);
await saveReferral();
const corrected = await scalar('select * from wave10_referrals where id=$1',[original.id]);
assert.equal(corrected.round_id,'2026-11');
assert.equal(String(corrected.referrer_id),'7');
assert.equal(corrected.source,'link');
assert.deepEqual(corrected.recorded_at,original.recorded_at);
assert.equal(corrected.recorded_by,original.recorded_by);
assert.equal(corrected.correction_version,1);
assert.equal(corrected.admin_override,true);
assert.equal(await eligible(5,'2026-10'),false);
assert.equal(await eligible(7,'2026-11'),false); // October proof stays in October.
assert.equal((await scalar('select round_id from wave10_proofs where proof_id=$1',[id(35)])).round_id,'2026-10');
await monthlyTag(36);
assert.equal(await eligible(7,'2026-11'),true);
const audit = await scalar('select * from referral_correction_audit where referral_id=$1',[original.id]);
assert.equal(audit.actor_id,actor);
assert.equal(audit.previous_record.round_id,'2026-10');
assert.equal(audit.saved_record.round_id,'2026-11');
await assert.rejects(saveReferral()); // Stale version 0 cannot overwrite version 1.
await saveReferral({referrer:8,round:'2026-10',date:'2026-10-16T10:00:00Z',override:false,referralId:null,version:null});
await assert.rejects(saveReferral({round:'2026-10',date:'2026-10-16T10:00:00Z',override:false,version:1})); // Duplicate target rolls back the deletion.
assert.deepEqual(await scalar('select * from wave10_referrals where id=$1',[original.id]),corrected);
assert.equal((await scalar('select count(*)::int n from referral_correction_audit where referral_id=$1',[original.id])).n,1);
// New manual exceptions are supported before the public November window opens.
await saveReferral({referee:9,referralId:null,version:null});
await assert.rejects(saveReferral({referee:10,referralId:null,version:null,override:false}));
// Date-only edits also retain capture metadata and increment the revision.
const manual = await scalar("select * from wave10_referrals where round_id='2026-11' and referee_id=9");
await saveReferral({referee:9,referralId:manual.id,date:'2026-11-15T10:00:00Z'});
assert.equal((await scalar('select correction_version from wave10_referrals where id=$1',[manual.id])).correction_version,1);
await monthlyTag(37); await pay(37,'700000000');
const paidSnapshot = (await db.query('select * from wave10_bonus_payments order by proof_id')).rows;
await assert.rejects(saveReferral({version:1})); // Existing paid-bonus guards apply to corrections.
assert.deepEqual((await db.query('select * from wave10_bonus_payments order by proof_id')).rows,paidSnapshot);
await rejects("update wave10_referrals set round_id='2026-10' where id=$1",[original.id]);
await rejects("update referral_correction_audit set reason='rewritten'");
await rejects('delete from referral_correction_audit');
for (const role of ['anon','authenticated']) {
 await db.exec(`reset role; set role ${role}`);
 for (const table of ['wave10_referral_codes','wave10_referrals','wave10_proofs','wave10_bonus_payments','referral_rounds','referral_round_audit','referral_correction_audit']) {
  await rejects(`select * from ${table}`);
  await rejects(`delete from ${table}`);
 }
 await rejects('select wave10_eligible(1)');
 await assert.rejects(saveReferral());
 await rejects("update referral_rounds set end_date='2026-11-30'");
 await rejects("select referral_eligible(1,'2026-11')");
 await rejects("select referral_tag_proof($1,$2,'2026-11')",[id(15),actor]);
 await rejects('select wave10_tag_proof($1,$2)',[id(15),actor]);
 await assert.rejects(pay(15,'700000000'));
}
await db.close();
console.log('PASS: Monthly referral migration, date edits, boundaries, isolated qualification, no stacking, full/late payouts, snapshot preservation, audited corrections, exceptions, duplicate/stale/paid protection and role isolation.');
