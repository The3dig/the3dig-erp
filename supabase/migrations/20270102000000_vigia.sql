-- The3dig ERP 3.4.0 — Vigia: o que as lojas estão pedindo e ninguém viu.
-- Roda depois de 20270101230000_marcas.sql, uma ou mais vezes. Só acrescenta.
-- Rode ANTES de publicar o site novo: ele já abre escutando esta tabela.

/*
 * Quem descobre, guarda e dá por resolvido é o servidor das lojas (supabase/functions/lojas/vigia.js).
 * A pessoa só diz "já vi" (seen_at): o aviso some da tela, mas continua aberto até o problema acabar.
 *   id           <loja>:<assunto>:<número>, sempre o mesmo para o mesmo problema: por isso o celular toca uma vez só
 *   until        até quando dá para resolver
 *   resolved_at  quando o problema acabou (o servidor apaga 30 dias depois)
 */
create table if not exists public.store_warnings (
  id text primary key,
  channel text not null check (channel ~ '^[a-z]{2,30}$'),
  kind text not null check (kind ~ '^[a-z]{2,30}$'),
  title text not null check (length(title) between 1 and 200),
  body text not null default '' check (length(body) <= 1000),
  until timestamptz,
  link text check (link ~ '^https://'),
  item_id text,
  sku text,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  resolved_at timestamptz,
  seen_at timestamptz
);

-- Membro lê tudo e só consegue mudar o "já vi": o resto é do servidor.
alter table public.store_warnings enable row level security;
drop policy if exists store_warnings_read on public.store_warnings;
create policy store_warnings_read on public.store_warnings for select to authenticated
  using (public.is_erp_member());
drop policy if exists store_warnings_seen on public.store_warnings;
create policy store_warnings_seen on public.store_warnings for update to authenticated
  using (public.is_erp_member()) with check (public.is_erp_member());
revoke all on public.store_warnings from anon, authenticated;
grant select on public.store_warnings to authenticated;
grant update (seen_at) on public.store_warnings to authenticated;
grant select, insert, update, delete on public.store_warnings to service_role; -- só existe no servidor

-- O aviso aparece na hora em todos os aparelhos.
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'store_warnings') then
    alter publication supabase_realtime add table public.store_warnings;
  end if;
exception when undefined_object then null; -- banco de teste, sem tempo real
end $$;
