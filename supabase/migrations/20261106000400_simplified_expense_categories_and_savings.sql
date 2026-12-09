alter table public.categories
  add column category_type text not null default 'expense'
  check (category_type in ('expense', 'savings'));

alter table public.expenses
  drop constraint if exists expenses_entry_type_check;

alter table public.expenses
  add constraint expenses_entry_type_check
  check (entry_type in ('income', 'expense', 'savings'));

update public.categories
set archived_at = coalesce(archived_at, now())
where user_id is null
  and lower(name) not in (
    'food & drinks',
    'transport',
    'housing',
    'utilities',
    'shopping',
    'health',
    'education',
    'data & internet',
    'entertainment',
    'personal care',
    'family',
    'financial',
    'savings',
    'gifts & donations',
    'travel',
    'business',
    'other'
  );

insert into public.categories (name, group_name, category_type)
values
  ('Food & Drinks', 'Food & Drinks', 'expense'),
  ('Transport', 'Transport', 'expense'),
  ('Housing', 'Housing', 'expense'),
  ('Utilities', 'Utilities', 'expense'),
  ('Shopping', 'Shopping', 'expense'),
  ('Health', 'Health', 'expense'),
  ('Education', 'Education', 'expense'),
  ('Data & Internet', 'Data & Internet', 'expense'),
  ('Entertainment', 'Entertainment', 'expense'),
  ('Personal Care', 'Personal Care', 'expense'),
  ('Family', 'Family', 'expense'),
  ('Financial', 'Financial', 'expense'),
  ('Savings', 'Savings', 'savings'),
  ('Gifts & Donations', 'Gifts & Donations', 'expense'),
  ('Travel', 'Travel', 'expense'),
  ('Business', 'Business', 'expense'),
  ('Other', 'Other', 'expense')
on conflict (lower(name)) where user_id is null
do update set
  group_name = excluded.group_name,
  category_type = excluded.category_type,
  archived_at = null;

create or replace function public.validate_category_name()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.name := btrim(new.name);

  if new.name = '' or position('/' in new.name) > 0 then
    raise exception 'Category names must be non-empty and cannot contain a slash';
  end if;

  if new.user_id is not null and exists (
    select 1
    from public.categories as default_category
    where default_category.user_id is null
      and default_category.archived_at is null
      and lower(default_category.name) = lower(new.name)
  ) then
    raise exception 'This category name is already available as a default category';
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop policy if exists "Users can add expenses with an available category" on public.expenses;
drop policy if exists "Users can update expenses with an available category" on public.expenses;

create policy "Users can add expenses with an available category"
  on public.expenses for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and (
      (entry_type = 'income' and category_id is null)
      or (
        entry_type = 'expense'
        and exists (
          select 1 from public.categories
          where categories.id = category_id
            and (categories.user_id is null or categories.user_id = (select auth.uid()))
            and categories.archived_at is null
            and categories.category_type = 'expense'
        )
      )
      or (
        entry_type = 'savings'
        and exists (
          select 1 from public.categories
          where categories.id = category_id
            and (categories.user_id is null or categories.user_id = (select auth.uid()))
            and categories.archived_at is null
            and categories.category_type = 'savings'
        )
      )
    )
  );

create policy "Users can update expenses with an available category"
  on public.expenses for update to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and (
      (entry_type = 'income' and category_id is null)
      or (
        entry_type = 'expense'
        and exists (
          select 1 from public.categories
          where categories.id = category_id
            and (categories.user_id is null or categories.user_id = (select auth.uid()))
            and categories.archived_at is null
            and categories.category_type = 'expense'
        )
      )
      or (
        entry_type = 'expense'
        and exists (
          select 1 from public.categories
          where categories.id = category_id
            and (categories.user_id is null or categories.user_id = (select auth.uid()))
            and categories.archived_at is not null
            and categories.category_type = 'expense'
        )
      )
      or (
        entry_type = 'savings'
        and exists (
          select 1 from public.categories
          where categories.id = category_id
            and (categories.user_id is null or categories.user_id = (select auth.uid()))
            and categories.archived_at is null
            and categories.category_type = 'savings'
        )
      )
      or (
        entry_type = 'expense'
        and (
          (
            category_id is null
            and lower(btrim(category)) = 'savings'
          )
          or exists (
            select 1 from public.categories
            where categories.id = category_id
              and categories.user_id is null
              and lower(categories.name) = 'savings'
              and categories.category_type = 'savings'
              and categories.archived_at is null
          )
        )
      )
    )
  );

create or replace function public.prevent_unearned_historical_savings_expenses()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  old_is_historical_savings boolean;
  new_is_historical_savings boolean;
begin
  old_is_historical_savings := old.entry_type = 'expense'
    and (
      (
        old.category_id is null
        and lower(btrim(old.category)) = 'savings'
      )
      or exists (
        select 1 from public.categories
        where categories.id = old.category_id
          and categories.user_id is null
          and lower(categories.name) = 'savings'
          and categories.category_type = 'savings'
          and categories.archived_at is null
      )
    );

  new_is_historical_savings := new.entry_type = 'expense'
    and (
      (
        new.category_id is null
        and lower(btrim(new.category)) = 'savings'
      )
      or exists (
        select 1 from public.categories
        where categories.id = new.category_id
          and categories.user_id is null
          and lower(categories.name) = 'savings'
          and categories.category_type = 'savings'
          and categories.archived_at is null
      )
    );

  if new_is_historical_savings and not old_is_historical_savings then
    raise exception 'Only existing historical Savings expenses can retain the legacy expense category';
  end if;

  return new;
end;
$$;

create trigger expenses_prevent_unearned_historical_savings
  before update on public.expenses
  for each row execute function public.prevent_unearned_historical_savings_expenses();

create or replace function public.prevent_new_archived_expense_category_links()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  selected_category_archived_at timestamptz;
begin
  if new.entry_type = 'expense' and new.category_id is not null then
    select categories.archived_at
      into selected_category_archived_at
      from public.categories
      where categories.id = new.category_id;

    if found
      and selected_category_archived_at is not null
      and (
        old.entry_type <> 'expense'
        or new.category_id is distinct from old.category_id
      )
    then
      raise exception 'Archived expense categories can only be retained by their existing transactions';
    end if;
  end if;

  return new;
end;
$$;

create trigger expenses_prevent_new_archived_category_links
  before update on public.expenses
  for each row execute function public.prevent_new_archived_expense_category_links();

drop policy if exists "Users can set their category limits" on public.category_spending_limits;
drop policy if exists "Users can update their category limits" on public.category_spending_limits;

create policy "Users can set their category limits"
  on public.category_spending_limits for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.categories
      where categories.id = category_id
        and (categories.user_id is null or categories.user_id = (select auth.uid()))
        and categories.archived_at is null
        and categories.category_type = 'expense'
    )
  );

create policy "Users can update their category limits"
  on public.category_spending_limits for update to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.categories
      where categories.id = category_id
        and (categories.user_id is null or categories.user_id = (select auth.uid()))
        and categories.archived_at is null
        and categories.category_type = 'expense'
    )
  );

drop policy if exists "Users can add budgets with their categories" on public.budgets;
drop policy if exists "Users can update budgets with their categories" on public.budgets;

create policy "Users can add budgets with their categories"
  on public.budgets for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and (
      category_id is null
      or exists (
        select 1 from public.categories
        where categories.id = category_id
          and (categories.user_id is null or categories.user_id = (select auth.uid()))
          and categories.category_type = 'expense'
          and categories.archived_at is null
      )
    )
  );

create policy "Users can update budgets with their categories"
  on public.budgets for update to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and (
      category_id is null
      or exists (
        select 1 from public.categories
        where categories.id = category_id
          and (categories.user_id is null or categories.user_id = (select auth.uid()))
          and categories.category_type = 'expense'
      )
    )
  );

create or replace function public.prevent_budget_category_change_to_archived()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  selected_category_archived_at timestamptz;
begin
  if new.category_id is distinct from old.category_id
    and new.category_id is not null
  then
    select categories.archived_at
      into selected_category_archived_at
      from public.categories
      where categories.id = new.category_id;

    if found and selected_category_archived_at is not null then
      raise exception 'Budgets cannot be assigned to archived categories';
    end if;
  end if;

  return new;
end;
$$;

create trigger budgets_prevent_category_change_to_archived
  before update on public.budgets
  for each row execute function public.prevent_budget_category_change_to_archived();

create or replace function public.confirm_receipt_capture(
  p_capture_id uuid,
  p_description text,
  p_category_id uuid,
  p_amount numeric,
  p_entry_type text,
  p_occurred_at timestamptz
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  capture public.receipt_captures%rowtype;
  selected_category public.categories%rowtype;
  saved_expense_id uuid;
begin
  select *
    into capture
    from public.receipt_captures
    where id = p_capture_id
      and user_id = (select auth.uid())
    for update;

  if not found then
    raise exception 'Receipt capture was not found';
  end if;

  if capture.status = 'confirmed' and capture.expense_id is not null then
    return capture.expense_id;
  end if;

  if capture.status <> 'pending' then
    raise exception 'Only pending receipts can be confirmed';
  end if;

  if p_amount <= 0
    or p_description is null
    or length(btrim(p_description)) = 0
    or p_entry_type not in ('income', 'expense', 'savings')
  then
    raise exception 'A description, valid transaction type, and positive amount are required';
  end if;

  if p_entry_type in ('expense', 'savings') then
    select *
      into selected_category
      from public.categories
      where id = p_category_id
        and (user_id is null or user_id = (select auth.uid()))
        and archived_at is null;

    if not found then
      raise exception 'Select an active category available to your account';
    end if;

    if (p_entry_type = 'savings' and selected_category.category_type <> 'savings')
      or (p_entry_type = 'expense' and selected_category.category_type <> 'expense')
    then
      raise exception 'Select a category matching the transaction type';
    end if;
  elsif p_category_id is not null then
    raise exception 'Income transactions cannot be assigned an expense category';
  end if;

  insert into public.expenses (
    user_id,
    description,
    category,
    category_id,
    amount,
    entry_type,
    occurred_at
  )
  values (
    (select auth.uid()),
    btrim(p_description),
    case when p_entry_type = 'income' then 'Income' else selected_category.name end,
    case when p_entry_type = 'income' then null else selected_category.id end,
    p_amount,
    p_entry_type,
    p_occurred_at
  )
  returning id into saved_expense_id;

  update public.receipt_captures
    set status = 'confirmed',
        expense_id = saved_expense_id,
        reviewed_at = now()
    where id = p_capture_id
      and user_id = (select auth.uid());

  return saved_expense_id;
end;
$$;
