alter table public.expenses
  add constraint expenses_id_user_id_unique unique (id, user_id);

create table public.safe_to_spend_setups (
  user_id uuid primary key references auth.users(id) on delete cascade,
  opening_available_amount numeric(14, 2) not null
    check (opening_available_amount <> 'NaN'::numeric and opening_available_amount >= 0),
  setup_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table public.safe_to_spend_opening_adjustments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  old_opening_amount numeric(14, 2) not null check (old_opening_amount <> 'NaN'::numeric),
  new_opening_amount numeric(14, 2) not null
    check (new_opening_amount <> 'NaN'::numeric and new_opening_amount >= 0),
  amount_delta numeric(14, 2) not null
    check (amount_delta <> 'NaN'::numeric and amount_delta <> 0),
  reason text not null check (length(btrim(reason)) > 0),
  actor_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  check (new_opening_amount = old_opening_amount + amount_delta)
);

create table public.commitments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(btrim(name)) > 0),
  amount numeric(14, 2) not null check (amount <> 'NaN'::numeric and amount > 0),
  frequency text not null check (frequency in ('once', 'monthly')),
  first_due_on date not null,
  period_generation_start date not null,
  ends_on date,
  category_id uuid,
  category_name text not null check (length(btrim(category_name)) > 0),
  status text not null default 'active' check (status in ('active', 'cancelled')),
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  check (ends_on is null or ends_on >= first_due_on),
  check (period_generation_start = date_trunc('month', period_generation_start::timestamp)::date),
  check ((status = 'active' and cancelled_at is null) or (status = 'cancelled' and cancelled_at is not null))
);

create table public.commitment_periods (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  commitment_id uuid not null,
  period_start date not null,
  due_on date not null,
  amount_due numeric(14, 2) not null check (amount_due <> 'NaN'::numeric and amount_due > 0),
  category_id uuid,
  category_name text not null check (length(btrim(category_name)) > 0),
  status text not null default 'open' check (status in ('open', 'cancelled')),
  created_at timestamptz not null default now(),
  unique (commitment_id, period_start),
  unique (id, user_id),
  foreign key (commitment_id, user_id)
    references public.commitments (id, user_id) on delete cascade,
  check (period_start = date_trunc('month', period_start::timestamp)::date)
);

create table public.commitment_payment_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  commitment_period_id uuid not null,
  expense_id uuid not null,
  amount numeric(14, 2) not null check (amount <> 'NaN'::numeric and amount > 0),
  paid_at timestamptz not null default now(),
  unlinked_at timestamptz,
  unlinked_by uuid references auth.users(id) on delete cascade,
  unlink_reason text,
  created_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (commitment_period_id, user_id)
    references public.commitment_periods (id, user_id) on delete cascade,
  foreign key (expense_id, user_id)
    references public.expenses (id, user_id)
    on delete no action deferrable initially deferred,
  check (
    (unlinked_at is null and unlinked_by is null and unlink_reason is null)
    or (unlinked_at is not null and unlinked_by is not null and length(btrim(unlink_reason)) > 0)
  )
);

create table public.commitment_period_waivers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  commitment_period_id uuid not null,
  amount_released numeric(14, 2) not null
    check (amount_released <> 'NaN'::numeric and amount_released > 0),
  reason text not null check (length(btrim(reason)) > 0),
  actor_id uuid not null references auth.users(id) on delete cascade,
  released_at timestamptz not null default now(),
  foreign key (commitment_period_id, user_id)
    references public.commitment_periods (id, user_id) on delete cascade
);

create table public.commitment_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  commitment_id uuid not null,
  event_type text not null check (event_type in ('created', 'updated', 'cancelled')),
  old_values jsonb,
  new_values jsonb,
  reason text,
  actor_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (commitment_id, user_id)
    references public.commitments (id, user_id) on delete cascade
);

create table public.commitment_payment_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  payment_link_id uuid not null,
  event_type text not null check (event_type in ('linked', 'unlinked')),
  amount numeric(14, 2) not null check (amount <> 'NaN'::numeric and amount > 0),
  reason text,
  actor_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (payment_link_id, user_id)
    references public.commitment_payment_links (id, user_id) on delete cascade
);

create table public.commitment_period_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  commitment_period_id uuid not null,
  event_type text not null check (event_type in ('future_cancelled', 'waived', 'category_reassigned')),
  amount_released numeric(14, 2),
  old_category_id uuid,
  old_category_name text,
  new_category_id uuid,
  new_category_name text,
  reason text not null check (length(btrim(reason)) > 0),
  actor_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (commitment_period_id, user_id)
    references public.commitment_periods (id, user_id) on delete cascade
);

create index commitments_user_status_due_idx
  on public.commitments (user_id, status, first_due_on);

create index commitment_periods_user_status_due_idx
  on public.commitment_periods (user_id, status, due_on);

create index commitment_periods_category_idx
  on public.commitment_periods (category_id);

create index safe_to_spend_opening_adjustments_user_created_idx
  on public.safe_to_spend_opening_adjustments (user_id, created_at desc);

create unique index commitment_payment_links_active_expense_unique
  on public.commitment_payment_links (expense_id)
  where unlinked_at is null;

create index commitment_payment_links_period_active_idx
  on public.commitment_payment_links (commitment_period_id, unlinked_at);

create index commitment_payment_links_user_paid_idx
  on public.commitment_payment_links (user_id, paid_at desc);

create index commitment_period_waivers_period_released_idx
  on public.commitment_period_waivers (commitment_period_id, released_at desc);

create index commitment_events_user_commitment_created_idx
  on public.commitment_events (user_id, commitment_id, created_at desc);

create index commitment_payment_events_user_link_created_idx
  on public.commitment_payment_events (user_id, payment_link_id, created_at desc);

create index commitment_period_events_user_period_created_idx
  on public.commitment_period_events (user_id, commitment_period_id, created_at desc);

alter table public.safe_to_spend_setups enable row level security;
alter table public.safe_to_spend_opening_adjustments enable row level security;
alter table public.commitments enable row level security;
alter table public.commitment_periods enable row level security;
alter table public.commitment_payment_links enable row level security;
alter table public.commitment_period_waivers enable row level security;
alter table public.commitment_events enable row level security;
alter table public.commitment_payment_events enable row level security;
alter table public.commitment_period_events enable row level security;

revoke all on table public.safe_to_spend_setups from public, anon, authenticated;
revoke all on table public.safe_to_spend_opening_adjustments from public, anon, authenticated;
revoke all on table public.commitments from public, anon, authenticated;
revoke all on table public.commitment_periods from public, anon, authenticated;
revoke all on table public.commitment_payment_links from public, anon, authenticated;
revoke all on table public.commitment_period_waivers from public, anon, authenticated;
revoke all on table public.commitment_events from public, anon, authenticated;
revoke all on table public.commitment_payment_events from public, anon, authenticated;
revoke all on table public.commitment_period_events from public, anon, authenticated;

grant select on public.safe_to_spend_setups to authenticated;
grant select on public.safe_to_spend_opening_adjustments to authenticated;
grant select on public.commitments to authenticated;
grant select on public.commitment_periods to authenticated;
grant select on public.commitment_payment_links to authenticated;
grant select on public.commitment_period_waivers to authenticated;
grant select on public.commitment_events to authenticated;
grant select on public.commitment_payment_events to authenticated;
grant select on public.commitment_period_events to authenticated;

create policy "Users can read their safe-to-spend setup"
  on public.safe_to_spend_setups for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can read their opening adjustments"
  on public.safe_to_spend_opening_adjustments for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can read their commitments"
  on public.commitments for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can read their commitment periods"
  on public.commitment_periods for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can read their commitment payment links"
  on public.commitment_payment_links for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can read their commitment period waivers"
  on public.commitment_period_waivers for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can read their commitment events"
  on public.commitment_events for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can read their commitment payment events"
  on public.commitment_payment_events for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can read their commitment period events"
  on public.commitment_period_events for select to authenticated
  using ((select auth.uid()) = user_id);

create function public.reject_commitment_history_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE'
    and not exists (
      select 1
        from auth.users
        where id = old.user_id
    )
  then
    return old;
  end if;

  raise exception 'Commitment audit history is append-only';
end;
$$;

create trigger safe_to_spend_opening_adjustments_append_only
  before update or delete on public.safe_to_spend_opening_adjustments
  for each row execute function public.reject_commitment_history_mutation();

create trigger commitment_period_waivers_append_only
  before update or delete on public.commitment_period_waivers
  for each row execute function public.reject_commitment_history_mutation();

create trigger commitment_events_append_only
  before update or delete on public.commitment_events
  for each row execute function public.reject_commitment_history_mutation();

create trigger commitment_payment_events_append_only
  before update or delete on public.commitment_payment_events
  for each row execute function public.reject_commitment_history_mutation();

create trigger commitment_period_events_append_only
  before update or delete on public.commitment_period_events
  for each row execute function public.reject_commitment_history_mutation();

create function public.guard_commitment_payment_link_update()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
    or new.user_id is distinct from old.user_id
    or new.commitment_period_id is distinct from old.commitment_period_id
    or new.expense_id is distinct from old.expense_id
    or new.amount is distinct from old.amount
    or new.paid_at is distinct from old.paid_at
    or new.created_at is distinct from old.created_at
    or old.unlinked_at is not null
    or new.unlinked_at is null
    or new.unlinked_by is null
    or new.unlink_reason is null
    or length(btrim(new.unlink_reason)) = 0
  then
    raise exception 'Payment links may only be unlinked once and cannot otherwise be changed';
  end if;

  return new;
end;
$$;

create trigger commitment_payment_links_guard_update
  before update on public.commitment_payment_links
  for each row execute function public.guard_commitment_payment_link_update();

create function public.guard_linked_commitment_expense()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.amount = 'NaN'::numeric then
    raise exception 'Expense amount must be a finite numeric value';
  end if;

  if new.created_at is distinct from old.created_at then
    raise exception 'Expense recording time cannot be changed';
  end if;

  if exists (
    select 1
      from public.commitment_payment_links
      where commitment_payment_links.expense_id = old.id
        and commitment_payment_links.user_id = old.user_id
        and commitment_payment_links.unlinked_at is null
  ) and (
    new.id is distinct from old.id
    or new.user_id is distinct from old.user_id
    or new.amount is distinct from old.amount
    or new.entry_type is distinct from old.entry_type
    or new.category_id is distinct from old.category_id
    or new.category is distinct from old.category
  ) then
    raise exception 'Unlink the commitment payment before changing its expense amount, type, owner, or category';
  end if;

  return new;
end;
$$;

create trigger expenses_guard_linked_commitment_payment
  before update on public.expenses
  for each row execute function public.guard_linked_commitment_expense();

create function public.set_expense_recorded_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.amount = 'NaN'::numeric then
    raise exception 'Expense amount must be a finite numeric value';
  end if;

  new.created_at := pg_catalog.statement_timestamp();
  return new;
end;
$$;

create trigger expenses_set_recorded_at
  before insert on public.expenses
  for each row execute function public.set_expense_recorded_at();

create function public.create_safe_to_spend_setup(p_opening_amount numeric)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
  saved_setup_at timestamptz;
begin
  if caller_id is null then
    raise exception 'Authentication is required';
  end if;
  if p_opening_amount is null
    or p_opening_amount = 'NaN'::numeric
    or p_opening_amount < 0
  then
    raise exception 'Opening available amount must be zero or greater';
  end if;

  insert into public.safe_to_spend_setups (user_id, opening_available_amount)
  values (caller_id, p_opening_amount)
  returning setup_at into saved_setup_at;

  return saved_setup_at;
end;
$$;

create function public.adjust_safe_to_spend_opening(
  p_new_opening_amount numeric,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
  setup_row public.safe_to_spend_setups%rowtype;
  current_opening numeric(14, 2);
  adjustment_id uuid;
begin
  if caller_id is null then
    raise exception 'Authentication is required';
  end if;
  if p_new_opening_amount is null
    or p_new_opening_amount = 'NaN'::numeric
    or p_new_opening_amount < 0
  then
    raise exception 'Corrected opening amount must be zero or greater';
  end if;
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'A reason is required for an opening amount correction';
  end if;

  select *
    into setup_row
    from public.safe_to_spend_setups
    where user_id = caller_id
    for update;
  if not found then
    raise exception 'Create Safe-to-Spend setup before adjusting the opening amount';
  end if;

  select setup_row.opening_available_amount
      + coalesce(sum(adjustments.amount_delta), 0)
    into current_opening
    from public.safe_to_spend_opening_adjustments as adjustments
    where adjustments.user_id = caller_id;

  if p_new_opening_amount = current_opening then
    raise exception 'Corrected opening amount must differ from the current amount';
  end if;

  insert into public.safe_to_spend_opening_adjustments (
    user_id,
    old_opening_amount,
    new_opening_amount,
    amount_delta,
    reason,
    actor_id
  )
  values (
    caller_id,
    current_opening,
    p_new_opening_amount,
    p_new_opening_amount - current_opening,
    btrim(p_reason),
    caller_id
  )
  returning id into adjustment_id;

  return adjustment_id;
end;
$$;

create function public.create_commitment(
  p_name text,
  p_amount numeric,
  p_frequency text,
  p_first_due_on date,
  p_ends_on date,
  p_category_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
  selected_category public.categories%rowtype;
  saved_commitment_id uuid;
  saved_commitment jsonb;
  initial_period_generation_start date;
begin
  if caller_id is null then
    raise exception 'Authentication is required';
  end if;
  if p_name is null or length(btrim(p_name)) = 0
    or p_amount is null or p_amount = 'NaN'::numeric or p_amount <= 0
    or p_frequency not in ('once', 'monthly')
    or p_first_due_on is null
    or (p_ends_on is not null and p_ends_on < p_first_due_on)
  then
    raise exception 'Commitment details are invalid';
  end if;

  select *
    into selected_category
    from public.categories
    where id = p_category_id
      and (user_id is null or user_id = caller_id)
      and archived_at is null
      and category_type = 'expense';
  if not found then
    raise exception 'Select an active expense category available to your account';
  end if;

  initial_period_generation_start :=
    date_trunc('month', p_first_due_on::timestamp)::date;

  insert into public.commitments as inserted_commitment (
    user_id, name, amount, frequency, first_due_on, period_generation_start,
    ends_on, category_id, category_name
  )
  values (
    caller_id, btrim(p_name), p_amount, p_frequency, p_first_due_on,
    initial_period_generation_start, p_ends_on,
    selected_category.id, selected_category.name
  )
  returning inserted_commitment.id, to_jsonb(inserted_commitment)
    into saved_commitment_id, saved_commitment;

  insert into public.commitment_events (
    user_id, commitment_id, event_type, new_values, actor_id
  )
  values (caller_id, saved_commitment_id, 'created', saved_commitment, caller_id);

  return saved_commitment_id;
end;
$$;

create function public.update_commitment(
  p_commitment_id uuid,
  p_name text,
  p_amount numeric,
  p_frequency text,
  p_first_due_on date,
  p_ends_on date,
  p_category_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
  commitment_row public.commitments%rowtype;
  selected_category public.categories%rowtype;
  old_values jsonb;
  new_values jsonb;
  next_period_generation_start date := (
    date_trunc(
      'month',
      pg_catalog.timezone('Africa/Lagos', pg_catalog.statement_timestamp())
    ) + interval '1 month'
  )::date;
begin
  if caller_id is null then
    raise exception 'Authentication is required';
  end if;
  if p_name is null or length(btrim(p_name)) = 0
    or p_amount is null or p_amount = 'NaN'::numeric or p_amount <= 0
    or p_frequency not in ('once', 'monthly')
    or p_first_due_on is null
    or (p_ends_on is not null and p_ends_on < p_first_due_on)
  then
    raise exception 'Commitment details are invalid';
  end if;

  if p_frequency = 'once'
    and date_trunc('month', p_first_due_on::timestamp)::date < next_period_generation_start
  then
    raise exception 'A revised one-time commitment must be due no earlier than next month';
  end if;

  perform public.ensure_commitment_periods();

  select *
    into commitment_row
    from public.commitments
    where id = p_commitment_id
      and user_id = caller_id
    for update;
  if not found then
    raise exception 'Commitment was not found';
  end if;
  if commitment_row.status <> 'active' then
    raise exception 'Cancelled commitments cannot be edited';
  end if;
  if commitment_row.frequency = 'once'
    and p_first_due_on is distinct from commitment_row.first_due_on
    and exists (
      select 1
        from public.commitment_periods
        where commitment_id = commitment_row.id
          and user_id = caller_id
    )
  then
    raise exception 'A one-time commitment due date cannot be changed after its period has been generated';
  end if;

  select *
    into selected_category
    from public.categories
    where id = p_category_id
      and (user_id is null or user_id = caller_id)
      and archived_at is null
      and category_type = 'expense';
  if not found then
    raise exception 'Select an active expense category available to your account';
  end if;

  old_values := to_jsonb(commitment_row);
  update public.commitments as updated_commitment
    set name = btrim(p_name),
        amount = p_amount,
        frequency = p_frequency,
        first_due_on = p_first_due_on,
        period_generation_start = next_period_generation_start,
        ends_on = p_ends_on,
        category_id = selected_category.id,
        category_name = selected_category.name,
        updated_at = now()
    where id = commitment_row.id
      and user_id = caller_id
  returning to_jsonb(updated_commitment) into new_values;

  insert into public.commitment_events (
    user_id, commitment_id, event_type, old_values, new_values, actor_id
  )
  values (caller_id, commitment_row.id, 'updated', old_values, new_values, caller_id);
end;
$$;

create function public.ensure_commitment_periods()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
  current_month date := date_trunc(
    'month',
    pg_catalog.timezone('Africa/Lagos', pg_catalog.statement_timestamp())
  )::date;
  commitment_row public.commitments%rowtype;
  period_month date;
  month_last_day date;
  due_date date;
  periods_created integer := 0;
  rows_inserted integer;
begin
  if caller_id is null then
    raise exception 'Authentication is required';
  end if;

  for commitment_row in
    select *
      from public.commitments
      where user_id = caller_id
        and status = 'active'
        and first_due_on <= (current_month + interval '1 month - 1 day')::date
      order by id
      for update
  loop
    if commitment_row.frequency = 'once' then
      period_month := date_trunc('month', commitment_row.first_due_on::timestamp)::date;
      period_month := greatest(
        period_month,
        date_trunc('month', commitment_row.period_generation_start::timestamp)::date
      );
      if period_month <= current_month
        and (commitment_row.ends_on is null or commitment_row.first_due_on <= commitment_row.ends_on)
      then
        insert into public.commitment_periods (
          user_id, commitment_id, period_start, due_on, amount_due, category_id, category_name
        )
        values (
          caller_id,
          commitment_row.id,
          period_month,
          commitment_row.first_due_on,
          commitment_row.amount,
          commitment_row.category_id,
          commitment_row.category_name
        )
        on conflict (commitment_id, period_start) do nothing;
        get diagnostics rows_inserted = row_count;
        periods_created := periods_created + rows_inserted;
      end if;
    else
      period_month := greatest(
        date_trunc('month', commitment_row.first_due_on::timestamp)::date,
        date_trunc('month', commitment_row.period_generation_start::timestamp)::date
      );
      while period_month <= current_month loop
        month_last_day := (period_month + interval '1 month - 1 day')::date;
        due_date := make_date(
          extract(year from period_month)::integer,
          extract(month from period_month)::integer,
          least(
            extract(day from commitment_row.first_due_on)::integer,
            extract(day from month_last_day)::integer
          )
        );

        if commitment_row.ends_on is null or due_date <= commitment_row.ends_on then
          insert into public.commitment_periods (
            user_id, commitment_id, period_start, due_on, amount_due, category_id, category_name
          )
          values (
            caller_id,
            commitment_row.id,
            period_month,
            due_date,
            commitment_row.amount,
            commitment_row.category_id,
            commitment_row.category_name
          )
          on conflict (commitment_id, period_start) do nothing;
          get diagnostics rows_inserted = row_count;
          periods_created := periods_created + rows_inserted;
        end if;
        period_month := (period_month + interval '1 month')::date;
      end loop;
    end if;
  end loop;

  return periods_created;
end;
$$;

create function public.cancel_commitment(p_commitment_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
  commitment_row public.commitments%rowtype;
  period_row public.commitment_periods%rowtype;
  current_month date := date_trunc(
    'month',
    pg_catalog.timezone('Africa/Lagos', pg_catalog.statement_timestamp())
  )::date;
  released_amount numeric(14, 2);
  old_values jsonb;
begin
  if caller_id is null then
    raise exception 'Authentication is required';
  end if;
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'A reason is required to cancel a commitment';
  end if;

  select *
    into commitment_row
    from public.commitments
    where id = p_commitment_id
      and user_id = caller_id
    for update;
  if not found then
    raise exception 'Commitment was not found';
  end if;
  if commitment_row.status = 'cancelled' then
    raise exception 'Commitment is already cancelled';
  end if;

  old_values := to_jsonb(commitment_row);
  update public.commitments
    set status = 'cancelled',
        cancelled_at = now(),
        updated_at = now()
    where id = commitment_row.id
      and user_id = caller_id;

  for period_row in
    select *
      from public.commitment_periods
      where commitment_id = commitment_row.id
        and user_id = caller_id
        and status = 'open'
        and period_start > current_month
      order by period_start
      for update
  loop
    select greatest(
      period_row.amount_due
        - coalesce((
          select sum(payment.amount)
            from public.commitment_payment_links as payment
            where payment.commitment_period_id = period_row.id
              and payment.user_id = caller_id
              and payment.unlinked_at is null
        ), 0)
        - coalesce((
          select sum(waiver.amount_released)
            from public.commitment_period_waivers as waiver
            where waiver.commitment_period_id = period_row.id
              and waiver.user_id = caller_id
        ), 0),
      0
    )
    into released_amount;

    insert into public.commitment_period_events (
      user_id, commitment_period_id, event_type, amount_released, reason, actor_id
    )
    values (
      caller_id, period_row.id, 'future_cancelled', released_amount, btrim(p_reason), caller_id
    );

    update public.commitment_periods
      set status = 'cancelled'
      where id = period_row.id
        and user_id = caller_id;
  end loop;

  insert into public.commitment_events (
    user_id, commitment_id, event_type, old_values, new_values, reason, actor_id
  )
  values (
    caller_id,
    commitment_row.id,
    'cancelled',
    old_values,
    jsonb_build_object('status', 'cancelled', 'cancelled_at', now()),
    btrim(p_reason),
    caller_id
  );
end;
$$;

create function public.record_commitment_payment(
  p_commitment_period_id uuid,
  p_description text,
  p_amount numeric,
  p_occurred_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
  period_row public.commitment_periods%rowtype;
  setup_row public.safe_to_spend_setups%rowtype;
  selected_category public.categories%rowtype;
  paid_amount numeric(14, 2);
  waived_amount numeric(14, 2);
  saved_expense_id uuid;
  saved_link_id uuid;
begin
  if caller_id is null then
    raise exception 'Authentication is required';
  end if;
  if p_amount is null or p_amount = 'NaN'::numeric or p_amount <= 0
    or p_description is null or length(btrim(p_description)) = 0
    or p_occurred_at is null
  then
    raise exception 'Payment description, positive amount, and date are required';
  end if;

  select *
    into period_row
    from public.commitment_periods
    where id = p_commitment_period_id
      and user_id = caller_id
    for update;
  if not found or period_row.status <> 'open' then
    raise exception 'Open commitment period was not found';
  end if;

  select *
    into setup_row
    from public.safe_to_spend_setups
    where user_id = caller_id;
  if not found then
    raise exception 'Create Safe-to-Spend setup before recording commitment payments';
  end if;

  select *
    into selected_category
    from public.categories
    where id = period_row.category_id
      and (user_id is null or user_id = caller_id)
      and archived_at is null
      and category_type = 'expense';
  if not found then
    raise exception 'Reassign this period to an active expense category before paying it';
  end if;

  select coalesce(sum(payment.amount), 0)
    into paid_amount
    from public.commitment_payment_links as payment
    where payment.commitment_period_id = period_row.id
      and payment.user_id = caller_id
      and payment.unlinked_at is null;

  select coalesce(sum(waiver.amount_released), 0)
    into waived_amount
    from public.commitment_period_waivers as waiver
    where waiver.commitment_period_id = period_row.id
      and waiver.user_id = caller_id;

  if p_amount > period_row.amount_due - paid_amount - waived_amount then
    raise exception 'Payment exceeds the outstanding commitment balance';
  end if;

  insert into public.expenses (
    user_id, description, category, category_id, amount, entry_type, occurred_at
  )
  values (
    caller_id,
    btrim(p_description),
    selected_category.name,
    selected_category.id,
    p_amount,
    'expense',
    p_occurred_at
  )
  returning id into saved_expense_id;

  insert into public.commitment_payment_links (
    user_id, commitment_period_id, expense_id, amount, paid_at
  )
  values (
    caller_id, period_row.id, saved_expense_id, p_amount, now()
  )
  returning id into saved_link_id;

  insert into public.commitment_payment_events (
    user_id, payment_link_id, event_type, amount, actor_id
  )
  values (caller_id, saved_link_id, 'linked', p_amount, caller_id);

  return saved_expense_id;
end;
$$;

create function public.link_existing_commitment_expense(
  p_commitment_period_id uuid,
  p_expense_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
  period_row public.commitment_periods%rowtype;
  expense_row public.expenses%rowtype;
  setup_row public.safe_to_spend_setups%rowtype;
  selected_category public.categories%rowtype;
  paid_amount numeric(14, 2);
  waived_amount numeric(14, 2);
  saved_link_id uuid;
begin
  if caller_id is null then
    raise exception 'Authentication is required';
  end if;

  select *
    into period_row
    from public.commitment_periods
    where id = p_commitment_period_id
      and user_id = caller_id
    for update;
  if not found or period_row.status <> 'open' then
    raise exception 'Open commitment period was not found';
  end if;

  select *
    into setup_row
    from public.safe_to_spend_setups
    where user_id = caller_id;
  if not found then
    raise exception 'Create Safe-to-Spend setup before linking payments';
  end if;

  select *
    into expense_row
    from public.expenses
    where id = p_expense_id
      and user_id = caller_id
    for update;
  if not found then
    raise exception 'Expense was not found';
  end if;
  if expense_row.entry_type <> 'expense'
    or expense_row.created_at < setup_row.setup_at
    or expense_row.category_id is distinct from period_row.category_id
  then
    raise exception 'Only a post-setup ordinary expense in the commitment category can be linked';
  end if;

  select *
    into selected_category
    from public.categories
    where id = period_row.category_id
      and (user_id is null or user_id = caller_id)
      and archived_at is null
      and category_type = 'expense';
  if not found then
    raise exception 'Reassign this period to an active expense category before linking a payment';
  end if;

  select coalesce(sum(payment.amount), 0)
    into paid_amount
    from public.commitment_payment_links as payment
    where payment.commitment_period_id = period_row.id
      and payment.user_id = caller_id
      and payment.unlinked_at is null;

  select coalesce(sum(waiver.amount_released), 0)
    into waived_amount
    from public.commitment_period_waivers as waiver
    where waiver.commitment_period_id = period_row.id
      and waiver.user_id = caller_id;

  if expense_row.amount > period_row.amount_due - paid_amount - waived_amount then
    raise exception 'Expense amount exceeds the outstanding commitment balance';
  end if;

  insert into public.commitment_payment_links (
    user_id, commitment_period_id, expense_id, amount, paid_at
  )
  values (
    caller_id, period_row.id, expense_row.id, expense_row.amount, now()
  )
  returning id into saved_link_id;

  insert into public.commitment_payment_events (
    user_id, payment_link_id, event_type, amount, actor_id
  )
  values (caller_id, saved_link_id, 'linked', expense_row.amount, caller_id);

  return saved_link_id;
end;
$$;

create function public.unlink_commitment_payment(p_payment_link_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
  payment_row public.commitment_payment_links%rowtype;
begin
  if caller_id is null then
    raise exception 'Authentication is required';
  end if;
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'A reason is required to unlink a commitment payment';
  end if;

  select *
    into payment_row
    from public.commitment_payment_links
    where id = p_payment_link_id
      and user_id = caller_id;
  if not found then
    raise exception 'Commitment payment link was not found';
  end if;

  perform 1
    from public.commitment_periods
    where id = payment_row.commitment_period_id
      and user_id = caller_id
    for update;
  if not found then
    raise exception 'Commitment period was not found';
  end if;

  select *
    into payment_row
    from public.commitment_payment_links
    where id = p_payment_link_id
      and user_id = caller_id
    for update;
  if not found or payment_row.unlinked_at is not null then
    raise exception 'Only an active payment link can be unlinked';
  end if;

  update public.commitment_payment_links
    set unlinked_at = now(),
        unlinked_by = caller_id,
        unlink_reason = btrim(p_reason)
    where id = payment_row.id
      and user_id = caller_id;

  insert into public.commitment_payment_events (
    user_id, payment_link_id, event_type, amount, reason, actor_id
  )
  values (
    caller_id, payment_row.id, 'unlinked', payment_row.amount, btrim(p_reason), caller_id
  );
end;
$$;

create function public.reassign_commitment_period_category(
  p_commitment_period_id uuid,
  p_new_category_id uuid,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
  period_row public.commitment_periods%rowtype;
  selected_category public.categories%rowtype;
  old_category_available boolean;
begin
  if caller_id is null then
    raise exception 'Authentication is required';
  end if;
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'A reason is required to reassign a period category';
  end if;

  select *
    into period_row
    from public.commitment_periods
    where id = p_commitment_period_id
      and user_id = caller_id
    for update;
  if not found or period_row.status <> 'open' then
    raise exception 'Open commitment period was not found';
  end if;

  if exists (
    select 1
      from public.commitment_payment_links
      where commitment_period_id = period_row.id
        and user_id = caller_id
        and unlinked_at is null
  ) then
    raise exception 'Cannot reassign a commitment period category while active payment links exist';
  end if;

  select exists (
    select 1 from public.categories
    where id = period_row.category_id
      and (user_id is null or user_id = caller_id)
      and archived_at is null
      and category_type = 'expense'
  )
  into old_category_available;
  if old_category_available then
    raise exception 'A period category can only be reassigned when its current category is unavailable';
  end if;

  select *
    into selected_category
    from public.categories
    where id = p_new_category_id
      and (user_id is null or user_id = caller_id)
      and archived_at is null
      and category_type = 'expense';
  if not found then
    raise exception 'Select an active expense category available to your account';
  end if;
  if selected_category.id = period_row.category_id then
    raise exception 'Select a different active category';
  end if;

  insert into public.commitment_period_events (
    user_id,
    commitment_period_id,
    event_type,
    old_category_id,
    old_category_name,
    new_category_id,
    new_category_name,
    reason,
    actor_id
  )
  values (
    caller_id,
    period_row.id,
    'category_reassigned',
    period_row.category_id,
    period_row.category_name,
    selected_category.id,
    selected_category.name,
    btrim(p_reason),
    caller_id
  );

  update public.commitment_periods
    set category_id = selected_category.id,
        category_name = selected_category.name
    where id = period_row.id
      and user_id = caller_id;
end;
$$;

create function public.waive_commitment_period(
  p_commitment_period_id uuid,
  p_amount numeric,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
  period_row public.commitment_periods%rowtype;
  current_month date := date_trunc(
    'month',
    pg_catalog.timezone('Africa/Lagos', pg_catalog.statement_timestamp())
  )::date;
  paid_amount numeric(14, 2);
  waived_amount numeric(14, 2);
  outstanding_amount numeric(14, 2);
  waiver_id uuid;
begin
  if caller_id is null then
    raise exception 'Authentication is required';
  end if;
  if p_amount is null or p_amount = 'NaN'::numeric or p_amount <= 0
    or p_reason is null or length(btrim(p_reason)) = 0
  then
    raise exception 'A positive release amount and reason are required';
  end if;

  select *
    into period_row
    from public.commitment_periods
    where id = p_commitment_period_id
      and user_id = caller_id
    for update;
  if not found
    or period_row.status <> 'open'
    or period_row.period_start > current_month
  then
    raise exception 'Only current-month or overdue open periods can be waived';
  end if;

  select coalesce(sum(payment.amount), 0)
    into paid_amount
    from public.commitment_payment_links as payment
    where payment.commitment_period_id = period_row.id
      and payment.user_id = caller_id
      and payment.unlinked_at is null;

  select coalesce(sum(waiver.amount_released), 0)
    into waived_amount
    from public.commitment_period_waivers as waiver
    where waiver.commitment_period_id = period_row.id
      and waiver.user_id = caller_id;

  outstanding_amount := period_row.amount_due - paid_amount - waived_amount;
  if p_amount > outstanding_amount then
    raise exception 'Release amount exceeds the outstanding commitment balance';
  end if;

  insert into public.commitment_period_waivers (
    user_id, commitment_period_id, amount_released, reason, actor_id
  )
  values (
    caller_id, period_row.id, p_amount, btrim(p_reason), caller_id
  )
  returning id into waiver_id;

  insert into public.commitment_period_events (
    user_id, commitment_period_id, event_type, amount_released, reason, actor_id
  )
  values (
    caller_id, period_row.id, 'waived', p_amount, btrim(p_reason), caller_id
  );

  return waiver_id;
end;
$$;

create function public.get_safe_to_spend()
returns table (tracked_money numeric, reserved_money numeric, safe_to_spend numeric)
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
  current_month date := date_trunc(
    'month',
    pg_catalog.timezone('Africa/Lagos', pg_catalog.statement_timestamp())
  )::date;
  has_invalid_transaction_amount boolean;
begin
  if caller_id is null then
    raise exception 'Authentication is required';
  end if;

  perform public.ensure_commitment_periods();

  with tracked as (
    select
      setup.opening_available_amount
        + adjustments.amount_delta
        + transactions.amount_delta as tracked_amount,
      transactions.has_invalid_amount
    from public.safe_to_spend_setups as setup
    cross join lateral (
      select coalesce(sum(adjustment.amount_delta), 0) as amount_delta
      from public.safe_to_spend_opening_adjustments as adjustment
      where adjustment.user_id = caller_id
    ) as adjustments
    cross join lateral (
      select
        coalesce(sum(
          case
            when expense.entry_type = 'income' then expense.amount
            when expense.entry_type in ('expense', 'savings') then -expense.amount
            else 0
          end
        ), 0) as amount_delta,
        coalesce(bool_or(expense.amount = 'NaN'::numeric), false) as has_invalid_amount
      from public.expenses as expense
      where expense.user_id = caller_id
        and expense.created_at >= setup.setup_at
    ) as transactions
    where setup.user_id = caller_id
  ),
  reserved as (
    select coalesce(sum(greatest(
      period.amount_due
        - coalesce(payments.amount, 0)
        - coalesce(waivers.amount, 0),
      0
    )), 0) as reserved_amount
    from public.commitment_periods as period
    left join lateral (
      select sum(payment.amount) as amount
      from public.commitment_payment_links as payment
      where payment.commitment_period_id = period.id
        and payment.user_id = caller_id
        and payment.unlinked_at is null
    ) as payments on true
    left join lateral (
      select sum(waiver.amount_released) as amount
      from public.commitment_period_waivers as waiver
      where waiver.commitment_period_id = period.id
        and waiver.user_id = caller_id
    ) as waivers on true
    where period.user_id = caller_id
      and period.status = 'open'
      and period.period_start <= current_month
  )
  select tracked.tracked_amount, reserved.reserved_amount, tracked.has_invalid_amount
    into tracked_money, reserved_money, has_invalid_transaction_amount
    from tracked
    cross join reserved;

  if not found then
    raise exception 'Safe-to-Spend setup has not been created';
  end if;
  if has_invalid_transaction_amount then
    raise exception 'Cannot calculate Safe-to-Spend while a post-setup transaction has an invalid NaN amount';
  end if;

  safe_to_spend := tracked_money - reserved_money;
  return next;
end;
$$;

revoke all on function public.reject_commitment_history_mutation() from public, anon, authenticated;
revoke all on function public.guard_commitment_payment_link_update() from public, anon, authenticated;
revoke all on function public.guard_linked_commitment_expense() from public, anon, authenticated;
revoke all on function public.set_expense_recorded_at() from public, anon, authenticated;
revoke all on function public.create_safe_to_spend_setup(numeric) from public, anon, authenticated;
revoke all on function public.adjust_safe_to_spend_opening(numeric, text) from public, anon, authenticated;
revoke all on function public.create_commitment(text, numeric, text, date, date, uuid) from public, anon, authenticated;
revoke all on function public.update_commitment(uuid, text, numeric, text, date, date, uuid) from public, anon, authenticated;
revoke all on function public.ensure_commitment_periods() from public, anon, authenticated;
revoke all on function public.cancel_commitment(uuid, text) from public, anon, authenticated;
revoke all on function public.record_commitment_payment(uuid, text, numeric, timestamptz) from public, anon, authenticated;
revoke all on function public.link_existing_commitment_expense(uuid, uuid) from public, anon, authenticated;
revoke all on function public.unlink_commitment_payment(uuid, text) from public, anon, authenticated;
revoke all on function public.reassign_commitment_period_category(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.waive_commitment_period(uuid, numeric, text) from public, anon, authenticated;
revoke all on function public.get_safe_to_spend() from public, anon, authenticated;

grant execute on function public.create_safe_to_spend_setup(numeric) to authenticated;
grant execute on function public.adjust_safe_to_spend_opening(numeric, text) to authenticated;
grant execute on function public.create_commitment(text, numeric, text, date, date, uuid) to authenticated;
grant execute on function public.update_commitment(uuid, text, numeric, text, date, date, uuid) to authenticated;
grant execute on function public.ensure_commitment_periods() to authenticated;
grant execute on function public.cancel_commitment(uuid, text) to authenticated;
grant execute on function public.record_commitment_payment(uuid, text, numeric, timestamptz) to authenticated;
grant execute on function public.link_existing_commitment_expense(uuid, uuid) to authenticated;
grant execute on function public.unlink_commitment_payment(uuid, text) to authenticated;
grant execute on function public.reassign_commitment_period_category(uuid, uuid, text) to authenticated;
grant execute on function public.waive_commitment_period(uuid, numeric, text) to authenticated;
grant execute on function public.get_safe_to_spend() to authenticated;
