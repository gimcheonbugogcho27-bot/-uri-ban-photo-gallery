-- 우리반 사진전시관 DB 스키마 (비밀번호·계정 데이터는 포함하지 않습니다)
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.users (
  id uuid primary key default gen_random_uuid(),
  username text unique not null,
  display_name text not null,
  role text not null check (role in ('admin','student')),
  password_hash text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.exhibitions (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  created_by uuid references public.users(id) on delete set null,
  draw_end_at timestamptz not null,
  view_seconds int not null default 90,
  created_at timestamptz not null default now()
);

create table if not exists public.artworks (
  id uuid primary key default gen_random_uuid(),
  exhibition_id uuid not null references public.exhibitions(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  kind text not null check (kind in ('drawing','photo')),
  image_path text not null,
  created_at timestamptz not null default now(),
  unique (exhibition_id, user_id)
);

create table if not exists public.ratings (
  id uuid primary key default gen_random_uuid(),
  artwork_id uuid not null references public.artworks(id) on delete cascade,
  rater_id uuid not null references public.users(id) on delete cascade,
  stars int not null check (stars between 1 and 5),
  created_at timestamptz not null default now(),
  unique (artwork_id, rater_id)
);

alter table public.users enable row level security;
alter table public.exhibitions enable row level security;
alter table public.artworks enable row level security;
alter table public.ratings enable row level security;

create or replace function public.check_login(p_username text, p_password text)
returns table (id uuid, username text, display_name text, role text)
language sql
security definer
set search_path = public, extensions
as $$
  select u.id, u.username, u.display_name, u.role
  from public.users u
  where u.username = p_username
    and u.password_hash = extensions.crypt(p_password, u.password_hash);
$$;

revoke all on function public.check_login(text, text) from public, anon, authenticated;
grant execute on function public.check_login(text, text) to service_role;

insert into storage.buckets (id, name, public)
values ('artworks', 'artworks', true)
on conflict (id) do nothing;
