-- Admin corrections preserve original capture metadata and are atomic with their audit record.
alter table public.wave10_referrals
  add column id uuid not null default gen_random_uuid() unique,
  add column correction_version integer not null default 0 check (correction_version >= 0),
  add column admin_override boolean not null default false,
  add column admin_reason text,
  add column updated_by uuid,
  add column updated_at timestamptz,
  add constraint referral_override_requires_reason check (
    not admin_override or (updated_by is not null and updated_at is not null and length(btrim(admin_reason)) between 5 and 1000 and admin_reason is not null)
  );

create table public.referral_correction_audit (
  id uuid primary key default gen_random_uuid(),
  referral_id uuid not null,
  actor_id uuid not null,
  reason text not null check (length(btrim(reason)) between 5 and 1000),
  previous_record jsonb,
  saved_record jsonb not null,
  changed_at timestamptz not null default now()
);
create index referral_correction_audit_referral_idx on public.referral_correction_audit(referral_id);
alter table public.referral_correction_audit enable row level security;
revoke all on public.referral_correction_audit from public, anon, authenticated, service_role;
grant select, insert on public.referral_correction_audit to service_role;

create or replace function public.referral_guard_window() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare r public.referral_rounds;
begin
  select * into r from public.referral_rounds where id=new.round_id;
  if not found then raise exception 'Referral round not found'; end if;
  if new.admin_override then
    if new.updated_by is null or new.updated_at is null or new.admin_reason is null
      or length(btrim(new.admin_reason)) not between 5 and 1000 then
      raise exception 'An administrator and reason are required for a signup date exception';
    end if;
    if not isfinite(new.referred_at) or new.referred_at > now() then
      raise exception 'Use the actual referral date, not a future date';
    end if;
  elsif new.referred_at < (r.start_date::timestamp at time zone 'Africa/Lagos')
    or new.referred_at >= ((r.end_date + 1)::timestamp at time zone 'Africa/Lagos') then
    raise exception 'Referral date is outside the signup window. An admin exception with a reason is required';
  end if;
  return new;
end;
$$;

create function public.admin_save_referral(
  p_actor uuid, p_referee bigint, p_referrer bigint, p_round text, p_referred_at timestamptz,
  p_reason text, p_override boolean default false, p_id uuid default null, p_version integer default null
) returns void language plpgsql security invoker set search_path = '' as $$
declare previous public.wave10_referrals; saved public.wave10_referrals;
begin
  perform pg_advisory_xact_lock(771010);
  if p_actor is null then raise exception 'An administrator is required'; end if;
  if p_reason is null or length(btrim(p_reason)) not between 5 and 1000 then
    raise exception 'Enter a reason between 5 and 1000 characters';
  end if;
  if p_referee is null or p_referrer is null or p_referee <= 0 or p_referrer <= 0 or p_referee=p_referrer then
    raise exception 'Choose two different scouters';
  end if;
  if p_referred_at is null or not isfinite(p_referred_at) or p_referred_at > now() then
    raise exception 'Use the actual referral date, not a future date';
  end if;
  if p_id is not null then
    select * into previous from public.wave10_referrals where id=p_id;
    if not found then raise exception 'This referral no longer exists. Refresh and try again'; end if;
    if previous.correction_version is distinct from p_version then
      raise exception 'This referral changed since you opened it. Refresh before editing';
    end if;
    if previous.referee_id<>p_referee then raise exception 'The referred scouter cannot be changed'; end if;
    -- Existing delete guards reject changes supporting recorded bonuses. If the insert or
    -- audit fails, PostgreSQL rolls the deletion back as part of this single RPC transaction.
    delete from public.wave10_referrals where id=p_id;
  end if;
  insert into public.wave10_referral_codes(account_id) values(p_referrer) on conflict do nothing;
  insert into public.wave10_referrals(
    id,round_id,referee_id,referrer_id,source,referred_at,recorded_at,recorded_by,
    correction_version,admin_override,admin_reason,updated_by,updated_at
  ) values (
    coalesce(previous.id,gen_random_uuid()),p_round,p_referee,p_referrer,coalesce(previous.source,'manual'),p_referred_at,
    coalesce(previous.recorded_at,now()),case when p_id is null then p_actor else previous.recorded_by end,
    case when p_id is null then 0 else previous.correction_version+1 end,coalesce(p_override,false),btrim(p_reason),p_actor,now()
  ) returning * into saved;
  insert into public.referral_correction_audit(referral_id,actor_id,reason,previous_record,saved_record)
  values(saved.id,p_actor,btrim(p_reason),case when p_id is null then null else to_jsonb(previous) end,to_jsonb(saved));
end;
$$;
revoke all on function public.admin_save_referral(uuid,bigint,bigint,text,timestamptz,text,boolean,uuid,integer) from public, anon, authenticated;
grant execute on function public.admin_save_referral(uuid,bigint,bigint,text,timestamptz,text,boolean,uuid,integer) to service_role;
