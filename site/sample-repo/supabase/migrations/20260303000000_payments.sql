-- Payments: written by the server and the edge functions only.
create table public.payments (
  id bigint generated always as identity primary key,
  invoice_id bigint not null references public.invoices (id),
  amount_cents integer,
  status text not null default 'pending',
  created_at timestamptz not null default now()
);

alter table public.payments enable row level security;

create policy "payments of own invoices are readable" on public.payments
  for select using (exists (select 1 from public.invoices i where i.id = invoice_id and i.account_id = auth.uid()));
