begin;

create table public.timefit_receipt_endpoints (
  environment text primary key check (environment in ('staging', 'production')),
  base_url text not null check (
    base_url ~ '^https://[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.ts\.net$'
    or (environment = 'staging' and base_url ~ '^https://[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com$')
  ),
  updated_at timestamptz not null default now()
);

alter table public.timefit_receipt_endpoints enable row level security;
revoke all on public.timefit_receipt_endpoints from public, anon, authenticated, service_role;
grant select on public.timefit_receipt_endpoints to service_role;

commit;
