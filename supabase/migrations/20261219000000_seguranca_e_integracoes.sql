-- =====================================================================
-- The3dig ERP — v2.1.0: segurança + integrações com marketplaces
-- Execute UMA vez no SQL Editor do Supabase (é idempotente: pode rodar de novo).
--
-- Antes de rodar:
--   1. Authentication → Users → "Add user": crie seu usuário (e-mail + senha).
--   2. Authentication → Sign In / Providers → desligue "Allow new users to sign up".
-- Depois de rodar:
--   3. Rode o bloco "LIBERAR MEU USUÁRIO" no final, trocando o e-mail.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Quem pode usar o ERP
-- ---------------------------------------------------------------------
create table if not exists public.erp_members (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text,
  role text not null default 'owner',
  created_at timestamptz not null default now()
);

alter table public.erp_members enable row level security;

create or replace function public.is_erp_member()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.erp_members where user_id = auth.uid());
$$;

revoke all on function public.is_erp_member() from public;
grant execute on function public.is_erp_member() to authenticated;

drop policy if exists erp_members_self on public.erp_members;
create policy erp_members_self on public.erp_members for select
  to authenticated using (user_id = auth.uid());

-- ---------------------------------------------------------------------
-- 2. Colunas que faltavam / novas
-- ---------------------------------------------------------------------
alter table public.cash_entries add column if not exists receipt_url text;
alter table public.cash_entries add column if not exists receipt_name text;

alter table public.sales add column if not exists status text not null default 'paid';
alter table public.sales add column if not exists external_id text;
alter table public.sales add column if not exists updated_at timestamptz not null default now();
alter table public.sales add column if not exists stock_applied boolean not null default false;
alter table public.sales add column if not exists note text;

alter table public.marketplaces add column if not exists api_connected boolean not null default false;
alter table public.marketplaces add column if not exists external_user_id text;
alter table public.marketplaces add column if not exists last_sync timestamptz;
alter table public.marketplaces add column if not exists last_error text;

drop trigger if exists cash_entries_updated_at on public.cash_entries;
create trigger cash_entries_updated_at before update on public.cash_entries
for each row execute procedure public.set_updated_at();

drop trigger if exists sales_updated_at on public.sales;
create trigger sales_updated_at before update on public.sales
for each row execute procedure public.set_updated_at();

-- Anúncios vindos dos marketplaces (ligados ao ERP pelo SKU)
create table if not exists public.marketplace_listings (
  id text primary key,                 -- ex.: mercadolivre:MLB123 ou mercadolivre:MLB123:VAR456
  channel text not null,
  item_id text not null,
  variation_id text,
  sku text,
  title text not null default '',
  price numeric(12,2),
  stock integer,
  status text,
  permalink text,
  thumbnail text,
  updated_at timestamptz not null default now()
);

create index if not exists marketplace_listings_sku_idx on public.marketplace_listings (channel, upper(sku));

-- Tokens OAuth: SEM policies → só as Edge Functions (service role) leem/gravam.
create table if not exists public.marketplace_tokens (
  channel text primary key,
  external_user_id text not null,
  access_token text not null,
  refresh_token text,
  expires_at timestamptz not null,
  connected_at timestamptz not null default now(), -- pedidos anteriores não baixam estoque
  updated_at timestamptz not null default now()
);

create table if not exists public.oauth_states (
  state text primary key,
  channel text not null,
  user_id uuid not null,
  return_url text,
  code_verifier text,
  created_at timestamptz not null default now()
);

create table if not exists public.integration_log (
  id bigserial primary key,
  channel text not null,
  kind text not null,
  message text not null,
  detail jsonb,
  created_at timestamptz not null default now()
);

create index if not exists integration_log_created_idx on public.integration_log (created_at desc);

-- Baixa/estorno de estoque atômico por SKU (usado pelas integrações)
create or replace function public.adjust_stock(p_sku text, p_delta integer)
returns integer
language sql
security definer
set search_path = public
as $$
  update public.products
     set stock = greatest(0, stock + p_delta)
   where upper(sku) = upper(p_sku)
  returning stock;
$$;

revoke all on function public.adjust_stock(text, integer) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Row Level Security: só membros do ERP
-- ---------------------------------------------------------------------
alter table public.products enable row level security;
alter table public.sales enable row level security;
alter table public.marketplaces enable row level security;
alter table public.sync_meta enable row level security;
alter table public.cash_entries enable row level security;
alter table public.marketplace_listings enable row level security;
alter table public.marketplace_tokens enable row level security;
alter table public.oauth_states enable row level security;
alter table public.integration_log enable row level security;

do $$
declare
  t text;
begin
  foreach t in array array['products', 'sales', 'marketplaces', 'sync_meta', 'cash_entries'] loop
    execute format('drop policy if exists %I on public.%I', t || '_all', t);
    execute format('drop policy if exists %I on public.%I', t || '_members', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using (public.is_erp_member()) with check (public.is_erp_member())',
      t || '_members', t
    );
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

drop policy if exists marketplace_listings_read on public.marketplace_listings;
create policy marketplace_listings_read on public.marketplace_listings for select
  to authenticated using (public.is_erp_member());
revoke all on public.marketplace_listings from anon;
grant select on public.marketplace_listings to authenticated;

drop policy if exists integration_log_read on public.integration_log;
create policy integration_log_read on public.integration_log for select
  to authenticated using (public.is_erp_member());
revoke all on public.integration_log from anon;
grant select on public.integration_log to authenticated;

revoke all on public.marketplace_tokens from anon, authenticated;
revoke all on public.oauth_states from anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. Comprovantes do caixa: bucket PRIVADO, só membros
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('cash-receipts', 'cash-receipts', false)
on conflict (id) do update set public = false;

drop policy if exists cash_receipts_members_read on storage.objects;
create policy cash_receipts_members_read on storage.objects for select
  to authenticated using (bucket_id = 'cash-receipts' and public.is_erp_member());

drop policy if exists cash_receipts_members_write on storage.objects;
create policy cash_receipts_members_write on storage.objects for insert
  to authenticated with check (bucket_id = 'cash-receipts' and public.is_erp_member());

drop policy if exists cash_receipts_members_update on storage.objects;
create policy cash_receipts_members_update on storage.objects for update
  to authenticated using (bucket_id = 'cash-receipts' and public.is_erp_member());

drop policy if exists cash_receipts_members_delete on storage.objects;
create policy cash_receipts_members_delete on storage.objects for delete
  to authenticated using (bucket_id = 'cash-receipts' and public.is_erp_member());

-- ---------------------------------------------------------------------
-- 5. Realtime (atualização ao vivo entre aparelhos)
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['products', 'sales', 'marketplaces', 'cash_entries', 'marketplace_listings'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

update public.sync_meta set schema_version = 4 where id = 'the3dig';

-- =====================================================================
-- LIBERAR MEU USUÁRIO (troque o e-mail e rode)
-- =====================================================================
-- insert into public.erp_members (user_id, email)
-- select id, email from auth.users where email = 'SEU-EMAIL@exemplo.com'
-- on conflict (user_id) do nothing;
