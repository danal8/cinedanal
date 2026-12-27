create table public.cinedanal_overview_el (
 path text primary key, source_text text not null, translation text not null,
 saved_at timestamptz not null default now()
);
alter table public.cinedanal_overview_el enable row level security;
revoke all on public.cinedanal_overview_el from public, anon, authenticated;
grant select,insert,update on public.cinedanal_overview_el to service_role;
select cron.schedule('cinedanal_expire_overview_el','39 2 * * *',
$$delete from public.cinedanal_overview_el where saved_at < now() - interval '90 days'$$);