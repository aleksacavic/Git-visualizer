create table public.dynamic_t (id bigint primary key);

do $$
begin
  execute format('alter table public.%I enable row level security', 'dynamic_t');
end
$$;

create table public.temp_rename (id bigint primary key);
alter table public.temp_rename enable row level security;
alter table public.temp_rename rename to renamed;

create function public.not_rls() returns trigger language plpgsql as $fn$
begin
  -- Text inside a function body is not run by the migration.
  perform 'alter table public.notes enable row level security';
  return new;
end
$fn$;
