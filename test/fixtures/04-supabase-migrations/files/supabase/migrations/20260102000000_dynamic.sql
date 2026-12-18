create table public.dynamic_t (id bigint primary key);

-- A DO block naming its table: that table's RLS is unknown (UnderGit doesn't follow IF branches). One that runs
-- EXECUTE would make every table that exists by then unknown.
do $$
begin
  if not exists (select 1 from pg_class where relname = 'dynamic_t' and relrowsecurity) then
    alter table public.dynamic_t enable row level security;
  end if;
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
