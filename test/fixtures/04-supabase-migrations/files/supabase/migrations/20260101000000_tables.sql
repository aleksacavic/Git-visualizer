/* Every RLS state the report can show. */
create table public.orders (id bigint primary key, user_id uuid);
alter table public.orders enable row level security;
create policy "read own" on public.orders for select using (auth.uid() = user_id);
create policy "insert own" on public.orders for insert with check (auth.uid() = user_id);
create policy "temporary" on public.orders for delete using (false);
drop policy "temporary" on public.orders;

-- Enabled with no policies: nobody but the service role gets in.
create table if not exists audit_log (id bigint primary key, entry text);
alter table only public.audit_log enable row level security;

-- Explicitly off.
create table public.legacy (id bigint primary key);
alter table public.legacy disable row level security;

-- Policies written, but RLS switched off: the policies do nothing.
create table public.posts (id bigint primary key, body text);
create policy "public read" on public.posts for select using (true);
alter table public.posts disable row level security;

-- Never mentioned: RLS may be set in the dashboard.
create table public.notes (id bigint primary key, body text);
-- alter table public.notes enable row level security;   (a comment: must not count)
comment on table public.notes is 'create policy fake on public.notes; alter table public.notes enable row level security';

create table public."Mixed Case" (id bigint primary key);
alter table public."Mixed Case" enable row level security;

create view public.order_totals as select count(*) from public.orders;
