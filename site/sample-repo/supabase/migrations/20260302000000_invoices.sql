-- Invoices. Row-level security was never turned on for this table.
create table public.invoices (
  id bigint generated always as identity primary key,
  account_id uuid not null default auth.uid(),
  customer_id bigint not null references public.customers (id),
  number text not null unique,
  lines jsonb not null default '[]',
  status text not null default 'draft',
  sent_at timestamptz
);

create sequence public.invoice_numbers;

create or replace function public.next_invoice_number()
returns text
language sql
as $$
  select 'INV-' || lpad(nextval('public.invoice_numbers')::text, 5, '0');
$$;
