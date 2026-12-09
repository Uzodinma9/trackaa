create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  description text not null,
  category text not null,
  amount numeric(14, 2) not null check (amount > 0),
  entry_type text not null check (entry_type in ('income', 'expense')),
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table public.budgets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  category text not null,
  amount numeric(14, 2) not null check (amount > 0),
  period_start date not null,
  period_end date not null,
  created_at timestamptz not null default now(),
  check (period_end >= period_start),
  unique (user_id, category, period_start)
);

alter table public.expenses enable row level security;
alter table public.budgets enable row level security;

grant select, insert, update, delete on public.expenses to authenticated;
grant select, insert, update, delete on public.budgets to authenticated;

create policy "Users can read their expenses"
  on public.expenses for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can add their expenses"
  on public.expenses for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users can update their expenses"
  on public.expenses for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users can delete their expenses"
  on public.expenses for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can read their budgets"
  on public.budgets for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can add their budgets"
  on public.budgets for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users can update their budgets"
  on public.budgets for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users can delete their budgets"
  on public.budgets for delete to authenticated
  using ((select auth.uid()) = user_id);
