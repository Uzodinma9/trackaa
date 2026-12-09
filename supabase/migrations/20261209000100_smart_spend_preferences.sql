create table public.smart_spend_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  payday_day integer not null default 1 check (payday_day between 1 and 31),
  weekend_weight numeric(4, 2) not null default 1.35
    check (weekend_weight >= 1 and weekend_weight <= 2),
  daily_allocations jsonb not null default '{}'::jsonb
    check (jsonb_typeof(daily_allocations) = 'object'),
  plan_start date,
  plan_end date,
  plan_start_balance numeric(14, 2)
    check (plan_start_balance is null or (plan_start_balance <> 'NaN'::numeric and plan_start_balance >= 0)),
  updated_at timestamptz not null default now(),
  check (
    (plan_start is null and plan_end is null and plan_start_balance is null)
    or (plan_start is not null and plan_end is not null and plan_start_balance is not null and plan_end > plan_start)
  )
);

alter table public.smart_spend_preferences enable row level security;

revoke all on table public.smart_spend_preferences from public, anon, authenticated;
grant select, insert, update on public.smart_spend_preferences to authenticated;

create policy "Users can read their Smart Spend preferences"
  on public.smart_spend_preferences for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can create their Smart Spend preferences"
  on public.smart_spend_preferences for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users can update their Smart Spend preferences"
  on public.smart_spend_preferences for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
