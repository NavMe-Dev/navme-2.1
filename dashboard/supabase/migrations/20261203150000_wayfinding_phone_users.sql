-- Lightweight Wayfinding visitor accounts.
-- This is intentionally separate from navme_logins/admin accounts.
create table if not exists public.wayfinding_users (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (char_length(trim(full_name)) between 1 and 120),
  phone text not null,
  phone_normalized text generated always as (regexp_replace(phone, '[^0-9+]', '', 'g')) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists wayfinding_users_phone_normalized_idx
  on public.wayfinding_users (phone_normalized);

alter table public.wayfinding_users enable row level security;

create or replace function public.wayfinding_register(p_name text, p_phone text)
returns table (id uuid, full_name text, phone text)
language plpgsql
security definer
set search_path = public
as $$
declare
  clean_name text := trim(coalesce(p_name, ''));
  clean_phone text := trim(coalesce(p_phone, ''));
begin
  if char_length(clean_name) < 1 or char_length(clean_name) > 120 then
    raise exception 'Name is required';
  end if;
  if clean_phone !~ '^[+0-9() .-]{7,30}$' then
    raise exception 'Enter a valid phone number';
  end if;
  return query
    insert into public.wayfinding_users (full_name, phone)
    values (clean_name, clean_phone)
    on conflict (phone_normalized) do update
      set full_name = excluded.full_name, phone = excluded.phone, updated_at = now()
    returning wayfinding_users.id, wayfinding_users.full_name, wayfinding_users.phone;
end;
$$;

create or replace function public.wayfinding_login(p_phone text)
returns table (id uuid, full_name text, phone text)
language sql
security definer
set search_path = public
as $$
  select u.id, u.full_name, u.phone
  from public.wayfinding_users u
  where u.phone_normalized = regexp_replace(trim(coalesce(p_phone, '')), '[^0-9+]', '', 'g')
  limit 1;
$$;

revoke all on table public.wayfinding_users from anon, authenticated;
revoke all on function public.wayfinding_register(text, text) from public;
revoke all on function public.wayfinding_login(text) from public;
grant execute on function public.wayfinding_register(text, text) to anon, authenticated;
grant execute on function public.wayfinding_login(text) to anon, authenticated;
