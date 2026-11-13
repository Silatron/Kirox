-- Kirox: daily AI limit + gym face check-in (members' own phones → gym kiosk)
-- Applied 2026-11-13 via the Supabase SQL editor.

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Daily AI request limit (on top of the existing per-minute limit)
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.ai_request_windows
  add column if not exists day_started_on date not null default ((now() at time zone 'Pacific/Auckland')::date),
  add column if not exists day_count integer not null default 0;

drop function if exists public.consume_ai_request(integer);

create function public.consume_ai_request(p_limit integer default 45, p_daily_limit integer default 1500)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  current_user_id uuid := auth.uid();
  allowed boolean := false;
  safe_limit integer := least(greatest(coalesce(p_limit, 45), 1), 120);
  safe_daily integer := least(greatest(coalesce(p_daily_limit, 1500), 10), 10000);
  today date := (now() at time zone 'Pacific/Auckland')::date;
begin
  if current_user_id is null then
    return false;
  end if;

  insert into public.ai_request_windows as quota (
    user_id, window_started_at, request_count, day_started_on, day_count, updated_at
  ) values (
    current_user_id, now(), 1, today, 1, now()
  )
  on conflict (user_id) do update set
    request_count = case
      when quota.window_started_at <= now() - interval '1 minute' then 1
      else quota.request_count + 1
    end,
    window_started_at = case
      when quota.window_started_at <= now() - interval '1 minute' then now()
      else quota.window_started_at
    end,
    day_count = case
      when quota.day_started_on <> today then 1
      else quota.day_count + 1
    end,
    day_started_on = today,
    updated_at = now()
  returning request_count <= safe_limit and day_count <= safe_daily into allowed;

  return coalesce(allowed, false);
end;
$function$;

revoke all on function public.consume_ai_request(integer, integer) from public, anon;
grant execute on function public.consume_ai_request(integer, integer) to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Gyms and gym members (face check-in codes, consent required)
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.gyms (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  join_code text not null unique check (join_code ~ '^[A-Z0-9]{6}$'),
  created_at timestamptz not null default now()
);

create table if not exists public.gym_members (
  gym_id uuid not null references public.gyms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null default 'Member' check (char_length(display_name) between 1 and 60),
  face_descriptors jsonb,
  face_consent_at timestamptz,
  joined_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (gym_id, user_id),
  constraint gym_members_face_needs_consent
    check (face_descriptors is null or face_consent_at is not null),
  constraint gym_members_face_shape
    check (face_descriptors is null
           or (jsonb_typeof(face_descriptors) = 'array' and jsonb_array_length(face_descriptors) between 1 and 5))
);

create index if not exists gym_members_user_idx on public.gym_members (user_id);

alter table public.gyms enable row level security;
alter table public.gym_members enable row level security;

create or replace function public.is_gym_owner(p_gym uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select exists (select 1 from public.gyms g where g.id = p_gym and g.owner_id = auth.uid());
$$;

-- gyms: owners manage their gym; members can see the gym they joined
drop policy if exists gyms_select on public.gyms;
create policy gyms_select on public.gyms for select to authenticated
  using (owner_id = auth.uid()
         or exists (select 1 from public.gym_members m where m.gym_id = gyms.id and m.user_id = auth.uid()));

drop policy if exists gyms_update on public.gyms;
create policy gyms_update on public.gyms for update to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists gyms_delete on public.gyms;
create policy gyms_delete on public.gyms for delete to authenticated
  using (owner_id = auth.uid());

-- gym_members: a member sees/edits only their own row; the gym owner sees all rows for their gym
drop policy if exists gym_members_select on public.gym_members;
create policy gym_members_select on public.gym_members for select to authenticated
  using (user_id = auth.uid() or public.is_gym_owner(gym_id));

drop policy if exists gym_members_update on public.gym_members;
create policy gym_members_update on public.gym_members for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists gym_members_delete on public.gym_members;
create policy gym_members_delete on public.gym_members for delete to authenticated
  using (user_id = auth.uid() or public.is_gym_owner(gym_id));

-- Column-level rights: joining/creating only through the functions below,
-- members can change only their name and face data, owners only the gym name.
revoke all on public.gyms from anon;
revoke all on public.gym_members from anon;
revoke insert, update on public.gyms from authenticated;
grant select, delete on public.gyms to authenticated;
grant update (name) on public.gyms to authenticated;
revoke insert, update on public.gym_members from authenticated;
grant select, delete on public.gym_members to authenticated;
grant update (display_name, face_descriptors, face_consent_at, updated_at) on public.gym_members to authenticated;

-- Create a gym (caller becomes the owner) with a unique 6-character join code
create or replace function public.create_gym(p_name text)
returns public.gyms
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  new_code text;
  result public.gyms;
begin
  if auth.uid() is null then
    raise exception 'Sign in required';
  end if;
  loop
    new_code := upper(substr(md5(gen_random_uuid()::text || clock_timestamp()::text), 1, 6));
    exit when new_code ~ '^[A-Z0-9]{6}$' and not exists (select 1 from public.gyms where join_code = new_code);
  end loop;
  insert into public.gyms (owner_id, name, join_code)
  values (auth.uid(), coalesce(nullif(trim(p_name), ''), 'My gym'), new_code)
  returning * into result;
  return result;
end;
$$;

-- Join a gym with its code (or update your display name there)
create or replace function public.join_gym(p_join_code text, p_display_name text default null)
returns table (gym_id uuid, gym_name text)
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  g public.gyms;
begin
  if auth.uid() is null then
    raise exception 'Sign in required';
  end if;
  select * into g from public.gyms where join_code = upper(trim(p_join_code));
  if not found then
    raise exception 'Gym code not found';
  end if;
  insert into public.gym_members (gym_id, user_id, display_name)
  values (g.id, auth.uid(), coalesce(nullif(trim(p_display_name), ''), 'Member'))
  on conflict on constraint gym_members_pkey do update
    set display_name = coalesce(nullif(trim(p_display_name), ''), public.gym_members.display_name),
        updated_at = now();
  return query select g.id, g.name;
end;
$$;

revoke all on function public.create_gym(text) from public, anon;
revoke all on function public.join_gym(text, text) from public, anon;
revoke all on function public.is_gym_owner(uuid) from public, anon;
grant execute on function public.create_gym(text) to authenticated;
grant execute on function public.join_gym(text, text) to authenticated;
grant execute on function public.is_gym_owner(uuid) to authenticated;

commit;
