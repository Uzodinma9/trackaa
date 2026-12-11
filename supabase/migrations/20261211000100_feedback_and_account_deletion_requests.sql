create table public.feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  message text not null check (length(btrim(message)) > 0),
  rating integer not null check (rating between 1 and 5),
  page text,
  created_at timestamptz not null default now()
);

create table public.account_deletion_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  status text not null default 'requested' check (status in ('requested', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.feedback enable row level security;
alter table public.account_deletion_requests enable row level security;

revoke all on table public.feedback from public, anon, authenticated;
revoke all on table public.account_deletion_requests from public, anon, authenticated;

grant select, insert on public.feedback to authenticated;
grant select, insert on public.account_deletion_requests to authenticated;

create policy "Users can read their own feedback"
  on public.feedback for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can submit their own feedback"
  on public.feedback for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users can read their own deletion requests"
  on public.account_deletion_requests for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can request account deletion"
  on public.account_deletion_requests for insert to authenticated
  with check ((select auth.uid()) = user_id);
