create table public.categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  name text not null,
  group_name text not null,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint categories_name_nonempty check (length(btrim(name)) > 0),
  constraint categories_no_slash check (position('/' in name) = 0)
);

create unique index categories_default_name_unique
  on public.categories (lower(name))
  where user_id is null;

create unique index categories_user_name_unique
  on public.categories (user_id, lower(name))
  where user_id is not null;

create table public.category_spending_limits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  category_id uuid not null references public.categories(id) on delete cascade,
  amount numeric(14, 2) not null check (amount > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, category_id)
);

alter table public.expenses
  add column category_id uuid references public.categories(id) on delete set null;

alter table public.budgets
  add column category_id uuid references public.categories(id) on delete set null;

insert into public.categories (name, group_name) values
  ('Rent', 'Housing and utilities'),
  ('House Maintenance', 'Housing and utilities'),
  ('Electricity', 'Housing and utilities'),
  ('Water', 'Housing and utilities'),
  ('Waste Disposal', 'Housing and utilities'),
  ('Security', 'Housing and utilities'),
  ('Internet', 'Housing and utilities'),
  ('Generator Fuel', 'Housing and utilities'),
  ('Gas', 'Housing and utilities'),
  ('Household Supplies', 'Housing and utilities'),
  ('Groceries', 'Food and groceries'),
  ('Restaurants', 'Food and groceries'),
  ('Fast Food', 'Food and groceries'),
  ('Food Delivery', 'Food and groceries'),
  ('Snacks', 'Food and groceries'),
  ('Drinking Water', 'Food and groceries'),
  ('Beverages', 'Food and groceries'),
  ('Market Shopping', 'Food and groceries'),
  ('Cooking Ingredients', 'Food and groceries'),
  ('Fuel', 'Transportation'),
  ('Public Transport', 'Transportation'),
  ('Ride Hailing', 'Transportation'),
  ('Motorcycle Transport', 'Transportation'),
  ('Tricycle Transport', 'Transportation'),
  ('Vehicle Maintenance', 'Transportation'),
  ('Vehicle Insurance', 'Transportation'),
  ('Car Wash', 'Transportation'),
  ('Parking', 'Transportation'),
  ('Road Tolls', 'Transportation'),
  ('Vehicle Purchase', 'Transportation'),
  ('Airtime', 'Communication and technology'),
  ('Data', 'Communication and technology'),
  ('Phone Accessories', 'Communication and technology'),
  ('Phone Repairs', 'Communication and technology'),
  ('Software Subscriptions', 'Communication and technology'),
  ('Cloud Storage', 'Communication and technology'),
  ('Internet Devices', 'Communication and technology'),
  ('Hospital Bills', 'Health and wellness'),
  ('Medication', 'Health and wellness'),
  ('Medical Tests', 'Health and wellness'),
  ('Health Insurance', 'Health and wellness'),
  ('Dental Care', 'Health and wellness'),
  ('Eye Care', 'Health and wellness'),
  ('Fitness', 'Health and wellness'),
  ('Gym Membership', 'Health and wellness'),
  ('Personal Wellness', 'Health and wellness'),
  ('School Fees', 'Education'),
  ('Tuition', 'Education'),
  ('Books', 'Education'),
  ('School Uniforms', 'Education'),
  ('School Supplies', 'Education'),
  ('Online Courses', 'Education'),
  ('Professional Certifications', 'Education'),
  ('Training', 'Education'),
  ('Clothing', 'Personal care and lifestyle'),
  ('Footwear', 'Personal care and lifestyle'),
  ('Haircut', 'Personal care and lifestyle'),
  ('Hair Styling', 'Personal care and lifestyle'),
  ('Skincare', 'Personal care and lifestyle'),
  ('Cosmetics', 'Personal care and lifestyle'),
  ('Laundry', 'Personal care and lifestyle'),
  ('Dry Cleaning', 'Personal care and lifestyle'),
  ('Accessories', 'Personal care and lifestyle'),
  ('Personal Grooming', 'Personal care and lifestyle'),
  ('Childcare', 'Family and dependants'),
  ('Children Expenses', 'Family and dependants'),
  ('Family Support', 'Family and dependants'),
  ('Parents Support', 'Family and dependants'),
  ('Household Support', 'Family and dependants'),
  ('Domestic Staff', 'Family and dependants'),
  ('Family Medical Expenses', 'Family and dependants'),
  ('Movies', 'Entertainment and leisure'),
  ('Music', 'Entertainment and leisure'),
  ('Gaming', 'Entertainment and leisure'),
  ('Streaming Services', 'Entertainment and leisure'),
  ('Events', 'Entertainment and leisure'),
  ('Nightlife', 'Entertainment and leisure'),
  ('Hobbies', 'Entertainment and leisure'),
  ('Sports', 'Entertainment and leisure'),
  ('Recreation', 'Entertainment and leisure'),
  ('Flights', 'Travel'),
  ('Accommodation', 'Travel'),
  ('Local Travel', 'Travel'),
  ('International Travel', 'Travel'),
  ('Visa Fees', 'Travel'),
  ('Travel Insurance', 'Travel'),
  ('Holiday Expenses', 'Travel'),
  ('Loan Repayment', 'Financial obligations'),
  ('Debt Repayment', 'Financial obligations'),
  ('Bank Charges', 'Financial obligations'),
  ('Transfer Charges', 'Financial obligations'),
  ('Interest Payments', 'Financial obligations'),
  ('Taxes', 'Financial obligations'),
  ('Insurance', 'Financial obligations'),
  ('Emergency Savings', 'Savings and investments'),
  ('Personal Savings', 'Savings and investments'),
  ('Investments', 'Savings and investments'),
  ('Fixed Deposits', 'Savings and investments'),
  ('Retirement Savings', 'Savings and investments'),
  ('Cooperative Contributions', 'Savings and investments'),
  ('Charity', 'Giving and social responsibilities'),
  ('Donations', 'Giving and social responsibilities'),
  ('Religious Giving', 'Giving and social responsibilities'),
  ('Gifts', 'Giving and social responsibilities'),
  ('Weddings', 'Giving and social responsibilities'),
  ('Funerals', 'Giving and social responsibilities'),
  ('Social Contributions', 'Giving and social responsibilities'),
  ('Business Supplies', 'Business and professional expenses'),
  ('Office Supplies', 'Business and professional expenses'),
  ('Business Rent', 'Business and professional expenses'),
  ('Staff Salaries', 'Business and professional expenses'),
  ('Marketing', 'Business and professional expenses'),
  ('Advertising', 'Business and professional expenses'),
  ('Business Transport', 'Business and professional expenses'),
  ('Inventory Purchases', 'Business and professional expenses'),
  ('Packaging', 'Business and professional expenses'),
  ('Delivery', 'Business and professional expenses'),
  ('Business Internet', 'Business and professional expenses'),
  ('Business Equipment', 'Business and professional expenses'),
  ('Business Maintenance', 'Business and professional expenses'),
  ('Professional Services', 'Business and professional expenses'),
  ('Miscellaneous', 'Other'),
  ('Unexpected Expenses', 'Other'),
  ('Other Expenses', 'Other');

create function public.validate_category_name()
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
      and lower(default_category.name) = lower(new.name)
  ) then
    raise exception 'This category name is already available as a default category';
  end if;

  new.updated_at := now();
  return new;
end;
$$;

create trigger categories_validate_name
  before insert or update of name, user_id
  on public.categories
  for each row execute function public.validate_category_name();

update public.expenses as expense
set category_id = category.id
from public.categories as category
where category.user_id is null
  and lower(category.name) = lower(expense.category);

update public.budgets as budget
set category_id = category.id
from public.categories as category
where category.user_id is null
  and lower(category.name) = lower(budget.category);

alter table public.categories enable row level security;
alter table public.category_spending_limits enable row level security;

grant select, insert, update, delete on public.categories to authenticated;
grant select, insert, update, delete on public.category_spending_limits to authenticated;

create policy "Users can read default and their own categories"
  on public.categories for select to authenticated
  using (user_id is null or (select auth.uid()) = user_id);

create policy "Users can add their own categories"
  on public.categories for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users can update their own categories"
  on public.categories for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users can delete their own categories"
  on public.categories for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can read their category limits"
  on public.category_spending_limits for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can set their category limits"
  on public.category_spending_limits for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.categories
      where categories.id = category_id
        and (categories.user_id is null or categories.user_id = (select auth.uid()))
        and categories.archived_at is null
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
    )
  );

create policy "Users can delete their category limits"
  on public.category_spending_limits for delete to authenticated
  using ((select auth.uid()) = user_id);

drop policy "Users can add their expenses" on public.expenses;
drop policy "Users can update their expenses" on public.expenses;
drop policy "Users can add their budgets" on public.budgets;
drop policy "Users can update their budgets" on public.budgets;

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
        )
      )
    )
  );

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
      )
    )
  );

create index expenses_user_category_occurred_at_idx
  on public.expenses (user_id, category_id, occurred_at desc);

create index categories_user_active_name_idx
  on public.categories (user_id, lower(name))
  where archived_at is null;
