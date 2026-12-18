-- Customers: each account sees only its own.
create table public.customers (
  id bigint generated always as identity primary key,
  account_id uuid not null default auth.uid(),
  name text not null,
  email text not null
);

alter table public.customers enable row level security;

create policy "own customers are readable" on public.customers
  for select using (auth.uid() = account_id);

create policy "own customers are writable" on public.customers
  for insert with check (auth.uid() = account_id);
