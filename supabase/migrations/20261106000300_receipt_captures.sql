create table public.receipt_captures (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  image_path text not null unique,
  original_name text not null,
  content_type text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  file_size integer not null check (file_size > 0 and file_size <= 10485760),
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'rejected')),
  expense_id uuid references public.expenses(id) on delete set null,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  constraint receipt_image_path_owned check (split_part(image_path, '/', 1) = user_id::text)
);

alter table public.receipt_captures enable row level security;
grant select, insert, update, delete on public.receipt_captures to authenticated;

create policy "Users can read their receipt captures"
  on public.receipt_captures for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can add their receipt captures"
  on public.receipt_captures for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users can update their receipt captures"
  on public.receipt_captures for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users can delete their receipt captures"
  on public.receipt_captures for delete to authenticated
  using ((select auth.uid()) = user_id);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'transactions-receipt',
  'transactions-receipt',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = 10485760,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

create policy "Users can upload their private transaction receipts"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'transactions-receipt'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "Users can read their private transaction receipts"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'transactions-receipt'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "Users can delete their private transaction receipts"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'transactions-receipt'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create function public.confirm_receipt_capture(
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
    or p_entry_type not in ('income', 'expense')
  then
    raise exception 'A description, valid transaction type, and positive amount are required';
  end if;

  if p_entry_type = 'expense' then
    select *
      into selected_category
      from public.categories
      where id = p_category_id
        and (user_id is null or user_id = (select auth.uid()))
        and archived_at is null;

    if not found then
      raise exception 'Select an active category available to your account';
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

revoke all on function public.confirm_receipt_capture(uuid, text, uuid, numeric, text, timestamptz) from public;
grant execute on function public.confirm_receipt_capture(uuid, text, uuid, numeric, text, timestamptz) to authenticated;

create index receipt_captures_user_status_created_idx
  on public.receipt_captures (user_id, status, created_at desc);
