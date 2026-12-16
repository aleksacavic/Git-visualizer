-- Orders: protected by policies.
create table public.orders (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid(),
  total numeric not null
);

alter table public.orders enable row level security;

create policy "own orders are readable" on public.orders
  for select using (auth.uid() = user_id);

create policy "own orders are insertable" on public.orders
  for insert with check (auth.uid() = user_id);

create or replace function public.get_totals(since date)
returns numeric
language sql
as $$
  select sum(total) from public.orders where created_at >= since;
$$;
