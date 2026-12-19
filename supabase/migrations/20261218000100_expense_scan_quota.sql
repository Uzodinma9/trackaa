create table public.expense_scan_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  usage_date date not null,
  scan_count integer not null default 0 check (scan_count >= 0),
  primary key (user_id, usage_date)
);

alter table public.expense_scan_usage enable row level security;
revoke all on table public.expense_scan_usage from public, anon, authenticated;
grant usage on schema public to service_role;

create or replace function public.consume_expense_scan_quota(
  p_user_id uuid,
  p_usage_date date,
  p_daily_limit integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  allowed boolean;
begin
  if p_daily_limit < 1 then
    return false;
  end if;

  insert into public.expense_scan_usage (user_id, usage_date, scan_count)
  values (p_user_id, p_usage_date, 1)
  on conflict (user_id, usage_date) do update
    set scan_count = public.expense_scan_usage.scan_count + 1
    where public.expense_scan_usage.scan_count < p_daily_limit
  returning true into allowed;

  return coalesce(allowed, false);
end;
$$;

revoke all on function public.consume_expense_scan_quota(uuid, date, integer)
  from public, anon, authenticated;
grant execute on function public.consume_expense_scan_quota(uuid, date, integer)
  to service_role;
