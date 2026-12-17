-- The3dig ERP — Supabase schema
-- Execute no SQL Editor do projeto Supabase.
-- Migração v2.0.19 (bancos já existentes):
-- alter table public.products add column if not exists channel_prices jsonb not null default '{}'::jsonb;
-- alter table public.products add column if not exists extra_cost numeric(12,2) not null default 0;
-- Caixa: crie public.cash_entries com o SQL acima + grant select,insert,update,delete ... to anon, authenticated;

create table if not exists public.products (
  id text primary key,
  sku text not null,
  name text not null,
  cost numeric(12,2) not null default 0,
  extra_cost numeric(12,2) not null default 0,
  price numeric(12,2) not null default 0,
  stock integer not null default 0,
  min_stock integer not null default 5,
  competition_price numeric(12,2),
  competition_url text,
  channel text not null default 'mercadolivre',
  channel_prices jsonb not null default '{}'::jsonb,
  demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists products_sku_unique on public.products (upper(sku));

create table if not exists public.sales (
  id text primary key,
  sale_at timestamptz not null,
  channel text,
  channel_id text,
  items jsonb not null default '[]'::jsonb,
  total numeric(12,2) not null default 0,
  profit numeric(12,2),
  margin_pct numeric(8,2),
  demo boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.marketplaces (
  id text primary key,
  enabled boolean not null default false,
  commission_pct numeric(8,2) not null default 0,
  fixed_fee numeric(12,2) not null default 0,
  account text,
  environment text,
  updated_at timestamptz not null default now()
);

create table if not exists public.cash_entries (
  id text primary key,
  direction text not null,
  status text not null default 'realizado',
  amount numeric(12,2) not null default 0,
  description text not null default '',
  channel text,
  category text not null default 'Outros',
  entry_date date not null default current_date,
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists cash_entries_date_idx on public.cash_entries (entry_date desc);

create table if not exists public.sync_meta (
  id text primary key,
  last_push timestamptz,
  last_pull timestamptz,
  schema_version integer not null default 3
);

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists products_updated_at on public.products;
create trigger products_updated_at before update on public.products
for each row execute procedure public.set_updated_at();

drop trigger if exists marketplaces_updated_at on public.marketplaces;
create trigger marketplaces_updated_at before update on public.marketplaces
for each row execute procedure public.set_updated_at();

alter table public.products enable row level security;
alter table public.sales enable row level security;
alter table public.marketplaces enable row level security;
alter table public.sync_meta enable row level security;
alter table public.cash_entries enable row level security;

-- MVP local/privado: permite uso apenas por sessão autenticada ou chave anon.
-- Troque estas políticas por policies autenticadas antes de publicar o ERP para terceiros.
drop policy if exists products_all on public.products;
create policy products_all on public.products for all
using (true) with check (true);

drop policy if exists sales_all on public.sales;
create policy sales_all on public.sales for all
using (true) with check (true);

drop policy if exists marketplaces_all on public.marketplaces;
create policy marketplaces_all on public.marketplaces for all
using (true) with check (true);

drop policy if exists cash_entries_all on public.cash_entries;
create policy cash_entries_all on public.cash_entries for all
using (true) with check (true);

drop policy if exists sync_meta_all on public.sync_meta;
create policy sync_meta_all on public.sync_meta for all
using (true) with check (true);
