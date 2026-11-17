-- Preserve October attribution and payment snapshots; all new work is round-scoped.
create table public.referral_rounds (
  id text primary key check (id ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  start_date date not null,
  end_date date not null,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  check (isfinite(start_date) and isfinite(end_date) and end_date >= start_date),
  check (to_char(start_date, 'YYYY-MM') = id and to_char(end_date, 'YYYY-MM') = id)
);
alter table public.referral_rounds enable row level security;
revoke all on public.referral_rounds from public, anon, authenticated, service_role;
grant select, insert, update on public.referral_rounds to service_role;
insert into public.referral_rounds(id,start_date,end_date) values
 ('2026-10','2026-10-15','2026-10-22'), ('2026-11','2026-11-18','2026-11-25');

alter table public.wave10_referrals add column round_id text references public.referral_rounds(id);
alter table public.wave10_proofs add column round_id text references public.referral_rounds(id);
update public.wave10_referrals set round_id='2026-10';
update public.wave10_proofs set round_id='2026-10';
alter table public.wave10_referrals alter column round_id set not null;
alter table public.wave10_proofs alter column round_id set not null;
revoke update on public.wave10_referrals, public.wave10_proofs, public.wave10_bonus_payments from service_role;
alter table public.wave10_referrals drop constraint wave10_referrals_pkey;
alter table public.wave10_referrals add primary key(round_id,referee_id);
alter table public.wave10_referrals drop constraint wave10_referrals_referred_at_check;
create index wave10_proofs_round_idx on public.wave10_proofs(round_id);
-- Referrer lookups also need the round to prevent qualification carrying forward.
create index wave10_referrals_round_referrer_idx on public.wave10_referrals(round_id,referrer_id);

create table public.referral_round_audit (
  id uuid primary key default gen_random_uuid(),
  round_id text not null references public.referral_rounds(id),
  actor_id uuid not null,
  changed_at timestamptz not null default now(),
  previous_dates jsonb,
  saved_dates jsonb not null
);
create index referral_round_audit_round_idx on public.referral_round_audit(round_id);
alter table public.referral_round_audit enable row level security;
revoke all on public.referral_round_audit from public, anon, authenticated, service_role;
grant select, insert on public.referral_round_audit to service_role;

create function public.referral_audit_round() returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.updated_by is null then raise exception 'An administrator is required'; end if;
  if tg_op='UPDATE' and new.id is distinct from old.id then raise exception 'The bonus month cannot be changed'; end if;
  insert into public.referral_round_audit(round_id,actor_id,previous_dates,saved_dates)
  values(new.id,new.updated_by,case when tg_op='UPDATE' then jsonb_build_object('startDate',old.start_date,'endDate',old.end_date) else null end,
    jsonb_build_object('startDate',new.start_date,'endDate',new.end_date));
  return new;
end;
$$;
create trigger referral_round_audit after insert or update on public.referral_rounds
for each row execute function public.referral_audit_round();
-- Use the existing payment/qualification lock to serialize date edits with new attribution.
create trigger referral_round_lock before insert or update on public.referral_rounds
for each statement execute function public.wave10_lock();
create function public.referral_guard_window() returns trigger language plpgsql security invoker set search_path = '' as $$
declare r public.referral_rounds;
begin
  select * into r from public.referral_rounds where id=new.round_id;
  if not found or new.referred_at < (r.start_date::timestamp at time zone 'Africa/Lagos')
    or new.referred_at >= ((r.end_date + 1)::timestamp at time zone 'Africa/Lagos') then
    raise exception 'Referral date must be within the saved signup dates for this round';
  end if;
  return new;
end;
$$;
create trigger referral_window_guard before insert on public.wave10_referrals
for each row execute function public.referral_guard_window();

create function public.referral_eligible(p_account bigint, p_round text) returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (
    select 1 from public.wave10_referrals r
    join public.scouter_withdrawal_proofs p on p.account_id=r.referee_id
    join public.wave10_proofs w on w.proof_id=p.id and w.round_id=r.round_id
    where r.referrer_id=p_account and r.round_id=p_round and p.status='confirmed'
      and p.chain_verified_at is not null and p.amount_stroops>0
  );
$$;
-- Keep the old RPC explicitly restricted to historical October callers.
create or replace function public.wave10_eligible(p_account bigint) returns boolean
language sql stable security invoker set search_path = '' as $$
  select public.referral_eligible(p_account,'2026-10');
$$;
create function public.referral_tag_proof(p_id uuid,p_actor uuid,p_round text) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(771010);
  if not exists(select 1 from public.referral_rounds where id=p_round) then raise exception 'Referral round not found'; end if;
  if not exists(select 1 from public.scouter_withdrawal_proofs where id=p_id and status='confirmed' and chain_verified_at is not null and amount_stroops>0) then
    raise exception 'Confirm a chain-verified withdrawal before assigning a bonus round';
  end if;
  if exists(select 1 from public.wave10_proofs where proof_id=p_id and round_id<>p_round) then
    raise exception 'This withdrawal already belongs to another bonus round';
  end if;
  insert into public.wave10_proofs(proof_id,confirmed_by,round_id) values(p_id,p_actor,p_round) on conflict do nothing;
end;
$$;
-- Retain late October review compatibility, never silently assign a new round.
create or replace function public.wave10_tag_proof(p_id uuid,p_actor uuid) returns void
language sql security invoker set search_path = '' as $$
  select public.referral_tag_proof(p_id,p_actor,'2026-10');
$$;

create or replace function public.wave10_guard_assignment() returns trigger language plpgsql security invoker set search_path = '' as $$
declare target_account bigint; target_round text;
begin
  target_round := old.round_id;
  if tg_table_name='wave10_proofs' then
    select account_id into target_account from public.scouter_withdrawal_proofs where id=old.proof_id;
    if exists(select 1 from public.scouter_withdrawal_proofs where id=old.proof_id and payout_status='paid') then
      raise exception 'Cannot remove a bonus round from a recorded payment';
    end if;
  else target_account := old.referee_id; end if;
  if exists (
    select 1 from public.wave10_bonus_payments b
    join public.scouter_withdrawal_proofs p on p.id=b.proof_id
    join public.wave10_proofs w on w.proof_id=p.id and w.round_id=target_round
    join public.wave10_referrals r on r.referrer_id=p.account_id and r.round_id=target_round
    where r.referee_id=target_account
  ) then raise exception 'This referral supports a recorded bonus; reconcile it before removal'; end if;
  return old;
end;
$$;

create or replace function public.wave10_guard_proof() returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if exists(select 1 from public.wave10_proofs where proof_id = old.id) then
    if tg_op = 'DELETE' then raise exception 'Remove the Bonus round assignment first'; end if;
    if new.account_id is distinct from old.account_id or new.amount_stroops is distinct from old.amount_stroops then
      raise exception 'Bonus round proof ownership and amount are immutable';
    end if;
    if old.payout_status = 'paid' and (
      new.payout_status is distinct from old.payout_status or new.status is distinct from old.status
      or new.payout_scouter_share_stroops is distinct from old.payout_scouter_share_stroops
      or new.payout_amount_kobo is distinct from old.payout_amount_kobo
      or new.payout_exchange_rate_micros is distinct from old.payout_exchange_rate_micros
      or new.paid_at is distinct from old.paid_at or new.paid_by is distinct from old.paid_by
    ) then raise exception 'Recorded Bonus round payments cannot be cleared'; end if;
    if new.status <> 'confirmed' and exists (
      select 1 from public.wave10_bonus_payments b
      join public.scouter_withdrawal_proofs p on p.id=b.proof_id
      join public.wave10_proofs paid_round on paid_round.proof_id=p.id
      join public.wave10_proofs reviewed_round on reviewed_round.proof_id=old.id and reviewed_round.round_id=paid_round.round_id
      join public.wave10_referrals r on r.referrer_id=p.account_id and r.round_id=paid_round.round_id where r.referee_id=old.account_id
    ) then raise exception 'This proof supports a recorded referral bonus; reconcile it before changing its review'; end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

create or replace function public.wave10_record_payout(p_id uuid, p_actor uuid, p_expected text, p_rate jsonb) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  claim public.scouter_withdrawal_proofs;
  base bigint; bonus bigint := 0; due bigint; rate bigint; base_due bigint; bonus_due bigint;
begin
  perform pg_advisory_xact_lock(771010);
  select * into claim from public.scouter_withdrawal_proofs where id=p_id for update;
  if not found or claim.status<>'confirmed' or not exists(select 1 from public.wave10_proofs where proof_id=p_id) then
    raise exception 'A confirmed monthly bonus earning is required';
  end if;
  base := floor(claim.amount_stroops::numeric * 60 / 100);
  if public.referral_eligible(claim.account_id,(select round_id from public.wave10_proofs where proof_id=p_id)) then bonus := floor(claim.amount_stroops::numeric * 70 / 100) - base; end if;
  base_due := case when claim.payout_status='paid' then 0 else base end;
  bonus_due := case when exists(select 1 from public.wave10_bonus_payments where proof_id=p_id) then 0 else bonus end;
  due := base_due + bonus_due;
  rate := (p_rate->>'rateMicros')::bigint;
  if due<=0 or due::text<>p_expected or rate<=0 then raise exception 'Payout changed or already paid. Refresh and check the amount.'; end if;
  if base_due>0 then
    update public.scouter_withdrawal_proofs set payout_status='paid',paid_at=now(),paid_by=p_actor,
      payout_scouter_share_stroops=base,payout_exchange_rate_micros=rate,
      payout_amount_kobo=round(base::numeric * rate * 100 / 10000000000000),
      payout_rate_source=p_rate->>'sourceUrl',payout_rate_updated_at=(p_rate->>'updatedAt')::timestamptz,
      payout_rate_is_fallback=(p_rate->>'isFallback')::boolean where id=p_id;
  end if;
  if bonus_due>0 then
    insert into public.wave10_bonus_payments(proof_id,amount_stroops,rate_micros,amount_kobo,rate_source,rate_updated_at,rate_is_fallback,paid_by)
    values(p_id,bonus_due,rate,
      round(due::numeric * rate * 100 / 10000000000000) - round(base_due::numeric * rate * 100 / 10000000000000),
      p_rate->>'sourceUrl',(p_rate->>'updatedAt')::timestamptz,(p_rate->>'isFallback')::boolean,p_actor);
  end if;
end;
$$;

revoke all on function public.referral_audit_round(), public.referral_guard_window(), public.referral_eligible(bigint,text), public.referral_tag_proof(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.referral_audit_round(), public.referral_guard_window(), public.referral_eligible(bigint,text), public.referral_tag_proof(uuid,uuid,text) to service_role;
