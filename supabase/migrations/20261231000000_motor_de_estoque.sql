-- =====================================================================
-- The3dig ERP — v3.0.0: motor de estoque (uma conta só, feita no banco)
-- Execute UMA vez no SQL Editor do Supabase (é idempotente: pode rodar de novo).
-- Precisa da migração 20261219000000_seguranca_e_integracoes.sql.
--
-- O que muda:
--  1. O estoque só muda por MOVIMENTAÇÃO. O aparelho manda "-1" ou "contei 5" e
--     quem faz a conta é o banco, com trava. Tela velha não grava por cima.
--  2. Kit: vender o kit baixa os itens que o compõem; o estoque do kit é calculado.
--  3. Toda mudança de estoque marca os anúncios de TODAS as lojas para corrigir.
--  4. Vendeu sem ter? O estoque fica NEGATIVO e aparece (antes sumia no zero).
--  5. O mesmo pedido nunca entra duas vezes.
--  6. Pedido esperando pagamento reserva a peça, para outra loja não vender a mesma.
--
-- Compatível com a versão 2.3.0 do ERP enquanto os aparelhos não atualizam:
-- o que ela manda como movimentação o banco aplica; o estoque que ela grava direto é ignorado.
-- As funções internas ficam no esquema "erp", que a API do Supabase não expõe.
-- =====================================================================

create schema if not exists erp;
revoke all on schema erp from public;
do $$ begin
  execute 'revoke all on schema erp from anon, authenticated';
exception when undefined_object then null; end $$;

-- ---------------------------------------------------------------------
-- 1. Colunas novas
-- ---------------------------------------------------------------------
alter table public.products add column if not exists photo_url text;
alter table public.products add column if not exists media jsonb not null default '[]'::jsonb;
alter table public.products add column if not exists packaging jsonb not null default '{}'::jsonb;
alter table public.products add column if not exists situation text not null default 'ativo';
alter table public.products add column if not exists kit jsonb not null default '[]'::jsonb; -- [{"sku":"ABC-1","qty":2}]
alter table public.products add column if not exists reserved integer not null default 0;     -- peças em pedidos esperando pagamento

alter table public.stock_movements add column if not exists apply boolean;  -- true = o banco aplica; false = só anota; vazio = ERP 2.x, que não conhece esta coluna
alter table public.stock_movements add column if not exists set_to integer; -- contagem: "tem 5 na prateleira"

alter table public.sales add column if not exists ship_by timestamptz;   -- prazo de envio dado pela loja

alter table public.marketplaces add column if not exists auto_stock boolean not null default false; -- corrige a loja sozinho
alter table public.marketplaces add column if not exists stock_reserve integer not null default 0;  -- guarda N unidades fora desta loja
alter table public.marketplaces add column if not exists stock_cap integer;                         -- mostra no máximo N nesta loja
alter table public.marketplaces add column if not exists last_poll timestamptz;
alter table public.marketplaces add column if not exists expired boolean not null default false;    -- a loja recusou o acesso: falta autorizar de novo

-- Amazon e Magalu estavam sem a tarifa por item (os preços da planilha já contavam com ela).
update public.marketplaces set fixed_fee = 2 where id = 'amazon' and commission_pct = 15 and fixed_fee = 0;
update public.marketplaces set commission_pct = 20, fixed_fee = 5 where id = 'magalu' and commission_pct = 16 and fixed_fee = 0;

alter table public.marketplace_tokens add column if not exists extra jsonb not null default '{}'::jsonb;
-- Vez de quem está renovando o acesso: a chave de renovação só vale uma vez.
alter table public.marketplace_tokens add column if not exists refreshing_until timestamptz not null default '-infinity';

alter table public.marketplace_listings add column if not exists source text not null default 'api'; -- api | manual
alter table public.marketplace_listings add column if not exists erp_sku text;          -- vínculo escolhido no ERP (vale mais que o SKU do anúncio)
alter table public.marketplace_listings add column if not exists wanted integer;        -- quantidade que a loja DEVERIA mostrar
alter table public.marketplace_listings add column if not exists sync_state text not null default 'ok'; -- ok | pendente | erro
alter table public.marketplace_listings add column if not exists sync_error text;
alter table public.marketplace_listings add column if not exists sync_attempts integer not null default 0;
alter table public.marketplace_listings add column if not exists next_try_at timestamptz;
alter table public.marketplace_listings add column if not exists synced_at timestamptz;
alter table public.marketplace_listings add column if not exists locked boolean not null default false; -- estoque é da loja (Full)
alter table public.marketplace_listings add column if not exists extra jsonb not null default '{}'::jsonb;

-- Trava do estoque: ligada, o navegador só mexe no estoque por movimentação.
alter table public.sync_meta add column if not exists strict_stock boolean not null default true;

create index if not exists marketplace_listings_fila_idx on public.marketplace_listings (sync_state, next_try_at);
create index if not exists stock_movements_ref_idx on public.stock_movements (ref);

do $$ begin
  alter table public.products add constraint products_situation_ok
    check (situation in ('ativo', 'pausado', 'descontinuado', 'duplicado'));
exception when duplicate_object then null; end $$;

-- A situação era escrita na frente do nome: "[DESCONTINUADO] Vela". Vira campo próprio.
update public.products
   set situation = lower(substring(name from '^\s*\[([A-Za-z]+)\]')),
       name = trim(regexp_replace(name, '^\s*\[[A-Za-z]+\]\s*', ''))
 where name ~* '^\s*\[(descontinuado|pausado|duplicado)\]\s*\S';

-- ---------------------------------------------------------------------
-- 2. Kits
-- ---------------------------------------------------------------------
create or replace function erp.kit_items(p_kit jsonb)
returns table (sku text, qty integer)
language sql immutable set search_path = ''
as $$
  select upper(trim(i ->> 'sku')), greatest(1, floor((i ->> 'qty')::numeric)::integer)
    from jsonb_array_elements(case when jsonb_typeof(p_kit) = 'array' then p_kit else '[]'::jsonb end) as i
   where coalesce(trim(i ->> 'sku'), '') <> ''
     and coalesce(i ->> 'qty', '') ~ '^\d+(\.\d+)?$';
$$;

/* Quantos kits dá para montar com o que tem em estoque. p_free: sem contar o que está reservado. */
create or replace function erp.kit_stock(p_kit jsonb, p_free boolean default false)
returns integer
language sql stable set search_path = ''
as $$
  select coalesce(min(coalesce(floor(greatest(0, p.stock - case when p_free then p.reserved else 0 end)::numeric / k.qty)::integer, 0)), 0)
    from erp.kit_items(p_kit) k
    left join public.products p on upper(p.sku) = k.sku;
$$;

-- ---------------------------------------------------------------------
-- 3. Produtos: trava contra tela velha + kit sempre calculado
-- ---------------------------------------------------------------------
/* Roda com o papel de quem mandou: só barra gravação direta do navegador.
   As funções do motor rodam como dono do banco e passam.
   Produto novo nasce com zero: a quantidade chega logo depois, como movimentação "inicial". */
create or replace function erp.products_guard()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if current_user = 'authenticated'
     and exists (select 1 from public.sync_meta where id = 'the3dig' and strict_stock) then
    if tg_op = 'INSERT' then
      new.stock := 0;
      new.reserved := 0;
    else
      new.stock := old.stock;
      new.reserved := old.reserved;
    end if;
  end if;
  return new;
end;
$$;

create or replace function erp.products_kit()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.kit is null or jsonb_typeof(new.kit) <> 'array' then
    new.kit := '[]'::jsonb;
  end if;
  if new.kit <> '[]'::jsonb then
    if exists (
      select 1 from erp.kit_items(new.kit) k
        left join public.products c on upper(c.sku) = k.sku
       where k.sku = upper(new.sku) or c.kit <> '[]'::jsonb
    ) then
      raise exception 'Um kit não pode ter outro kit (nem ele mesmo) dentro.';
    end if;
    new.stock := erp.kit_stock(new.kit);
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Anúncios: quanto cada loja deveria mostrar
-- ---------------------------------------------------------------------
/* Quantidade certa de um SKU em uma loja: respeita situação, pedidos esperando pagamento, reserva e teto da loja. */
create or replace function erp.wanted_for(p_sku text, p_channel text)
returns integer
language sql stable set search_path = ''
as $$
  select case when p.situation <> 'ativo' then 0
              else greatest(0, least(coalesce(m.stock_cap, 999999), f.free - coalesce(m.stock_reserve, 0)))
         end
    from public.products p
   cross join lateral (select case when p.kit = '[]'::jsonb then p.stock - p.reserved
                                   else erp.kit_stock(p.kit, true) end as free) f
    left join public.marketplaces m on m.id = p_channel
   where upper(p.sku) = upper(p_sku);
$$;

create or replace function erp.listing_before()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(trim(new.erp_sku), '') <> '' then
    new.sku := new.erp_sku;
  end if;
  new.wanted := erp.wanted_for(new.sku, new.channel); -- nulo = SKU não existe no ERP
  if new.locked or new.wanted is null or new.stock is not distinct from new.wanted then
    new.sync_state := 'ok';
    new.sync_error := null;
    new.sync_attempts := 0;
  elsif tg_op = 'INSERT'
     or new.wanted is distinct from old.wanted
     or new.stock is distinct from old.stock
     or old.sync_state = 'ok' then
    new.sync_state := 'pendente';
    new.sync_error := null;
    new.sync_attempts := 0;
    -- A loja mostra MENOS e aqui nada mudou: quase sempre é uma venda que ainda não chegou.
    -- Espera a próxima busca de pedidos (3 minutos) antes de aumentar, senão põe à venda o que já foi.
    new.next_try_at := case when tg_op = 'UPDATE' and new.wanted is not distinct from old.wanted and new.stock < new.wanted
                            then now() + interval '5 minutes' else now() end;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists marketplace_listings_regra on public.marketplace_listings;
create trigger marketplace_listings_regra before insert or update on public.marketplace_listings
for each row execute function erp.listing_before();

-- ---------------------------------------------------------------------
-- 5. Acordar o servidor das lojas (pg_net) na hora em que algo muda
-- ---------------------------------------------------------------------
create table if not exists erp.motor (
  id integer primary key default 1 check (id = 1),
  functions_url text not null default 'https://rwjheemokriawyxzkinj.supabase.co/functions/v1/lojas',
  last_wake timestamptz not null default '-infinity'
);
insert into erp.motor (id) values (1) on conflict (id) do nothing;

/* Bilhete de uso único: prova para a função "lojas" que quem chamou foi o banco.
   Assim não existe senha de agendamento para alguém guardar ou vazar. */
create table if not exists erp.tickets (
  token text primary key default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  created_at timestamptz not null default now()
);

create or replace function public.redeem_ticket(p_token text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  delete from erp.tickets where created_at < now() - interval '15 minutes';
  delete from erp.tickets where token = p_token;
  return found;
end;
$$;

create or replace function erp.wake(p_action text default 'push', p_force boolean default false)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  m record;
  v_token text;
begin
  if not exists (select 1 from public.marketplaces where api_connected and enabled) then
    return;
  end if;
  -- skip locked: se outra venda já está chamando o servidor agora, não espera.
  select * into m from erp.motor where id = 1 for update skip locked;
  if not found or (not p_force and m.last_wake > clock_timestamp() - interval '2 seconds') then
    return;
  end if;
  update erp.motor set last_wake = clock_timestamp() where id = 1;
  insert into erp.tickets default values returning token into v_token;
  perform net.http_post(
    url := m.functions_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-erp-ticket', v_token),
    body := jsonb_build_object('action', p_action),
    timeout_milliseconds := 8000
  );
exception when others then
  -- Sem pg_net ou função fora do ar, a venda e a baixa continuam valendo;
  -- o relógio de 1 minuto tenta de novo.
  null;
end;
$$;

-- ---------------------------------------------------------------------
-- 6. Produto mudou → recalcula kits e marca os anúncios de todas as lojas
-- ---------------------------------------------------------------------
create or replace function erp.products_after()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_skus text[];
  v_kits text[];
  v_pending integer;
begin
  if tg_op = 'UPDATE'
     and new.stock is not distinct from old.stock
     and new.reserved is not distinct from old.reserved
     and new.situation is not distinct from old.situation
     and new.kit is not distinct from old.kit
     and upper(new.sku) = upper(old.sku) then
    return null;
  end if;
  v_skus := array[upper(new.sku)];
  if tg_op = 'UPDATE' and upper(new.sku) <> upper(old.sku) then
    -- Trocou o código: os anúncios continuam sendo deste produto.
    v_skus := v_skus || upper(old.sku);
    update public.marketplace_listings set erp_sku = new.sku where upper(sku) = upper(old.sku);
  end if;

  -- Kits que usam este produto: o gatilho "products_b_kit" refaz a conta.
  if new.kit = '[]'::jsonb then
    with kits as (
      update public.products k
         set stock = k.stock
       where k.kit <> '[]'::jsonb
         and exists (select 1 from erp.kit_items(k.kit) i where i.sku = any (v_skus))
      returning upper(k.sku) as sku)
    select array_agg(sku) into v_kits from kits;
  end if;

  update public.marketplace_listings l
     set updated_at = now() -- o gatilho do anúncio refaz a conta
   where upper(l.sku) = any (v_skus || v_kits)
     and l.wanted is distinct from erp.wanted_for(l.sku, l.channel);
  get diagnostics v_pending = row_count;
  if v_pending > 0 then perform erp.wake('push'); end if;
  return null;
end;
$$;

drop trigger if exists products_a_trava on public.products;
create trigger products_a_trava before insert or update on public.products
for each row execute function erp.products_guard();

drop trigger if exists products_b_kit on public.products;
create trigger products_b_kit before insert or update on public.products
for each row execute function erp.products_kit();

drop trigger if exists products_z_lojas on public.products;
create trigger products_z_lojas after insert or update on public.products
for each row execute function erp.products_after();

/* Mudou a reserva, o teto ou ligou a correção automática: refaz os anúncios da loja. */
create or replace function erp.marketplace_after()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.stock_cap is distinct from old.stock_cap or new.stock_reserve is distinct from old.stock_reserve then
    update public.marketplace_listings set updated_at = now() where channel = new.id;
  end if;
  if new.api_connected and not old.api_connected then
    -- A loja vai mandar os anúncios de verdade: os digitados saem para não duplicar. Os que já
    -- tinham vindo dela ficam, com o produto que a pessoa ligou aqui.
    delete from public.marketplace_listings where channel = new.id and source = 'manual' and id not like new.id || ':%';
    update public.marketplace_listings set source = 'api' where channel = new.id;
  elsif old.api_connected and not new.api_connected then
    -- Desconectou: os anúncios continuam na lista, para corrigir na mão.
    update public.marketplace_listings set source = 'manual' where channel = new.id;
  end if;
  if new.api_connected and new.enabled and new.auto_stock then
    perform erp.wake('push');
  end if;
  return null;
end;
$$;

drop trigger if exists marketplaces_z_lojas on public.marketplaces;
create trigger marketplaces_z_lojas after update of stock_cap, stock_reserve, auto_stock, enabled, api_connected on public.marketplaces
for each row execute function erp.marketplace_after();

-- ---------------------------------------------------------------------
-- 7. Movimentação de estoque (kardex) que se aplica sozinha
-- ---------------------------------------------------------------------
/* Vendas que o banco recusou porque o pedido já tinha entrado. A baixa delas também não vale. */
create table if not exists erp.refused_sales (
  id text primary key,
  refused_at timestamptz not null default now()
);

create or replace function erp.movement_before()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  p record;
  k record;
  v_why text;
  v_out integer;
  v_back integer;
begin
  -- Este gatilho mexe no estoque antes de o banco conferir a permissão da linha: confere aqui.
  if auth.uid() is not null and not public.is_erp_member() then
    raise exception 'Usuário sem permissão no ERP.';
  end if;
  if new.apply is null then
    -- ERP 2.x: com a trava ligada o banco aplica por ele; sem a trava, só anota
    -- (o estoque foi gravado junto com o produto).
    new.apply := exists (select 1 from public.sync_meta where id = 'the3dig' and strict_stock);
  end if;
  if not new.apply then
    return new;
  end if;

  select id, sku, name, stock, kit into p
    from public.products
   where id = new.product_id or upper(sku) = upper(new.sku)
   order by (id = new.product_id) desc nulls last
   limit 1;
  if not found then
    v_why := 'produto não encontrado, nada mudou';
  elsif exists (select 1 from erp.refused_sales where id = new.ref) then
    v_why := 'pedido já estava no ERP, nada mudou';
  end if;

  if v_why is null and p.kit <> '[]'::jsonb then
    -- Kit não tem estoque próprio. Contagem ou ajuste nele não vale; venda, compra e devolução mexem nas peças.
    if new.set_to is not null or new.reason in ('ajuste', 'inicial', 'inventario') then return null; end if;
    for k in
      select i.sku, i.qty, c.id as product_id
        from erp.kit_items(p.kit) i join public.products c on upper(c.sku) = i.sku
       order by i.sku
    loop
      insert into public.stock_movements (id, moved_at, product_id, sku, delta, reason, ref, note, apply)
      values (left(new.id, 60) || '_' || left(md5(k.sku), 12), new.moved_at, k.product_id, k.sku, new.delta * k.qty,
              new.reason, new.ref, left(concat_ws(' · ', 'Kit ' || p.sku, nullif(new.note, '')), 200), true);
    end loop;
    return null;
  end if;

  if v_why is null then
    -- Sempre na mesma ordem (venda, depois produto), para dois atendimentos não travarem um ao outro.
    perform 1 from public.sales where id = new.ref for update;
    -- Trava só o produto e lê a quantidade de novo: quem chegou depois espera e usa o valor certo.
    select id, sku, name, stock, kit into p from public.products where id = p.id for update;
    -- Reenvio do mesmo movimento (a internet caiu no meio): não aplica de novo.
    if exists (select 1 from public.stock_movements where id = new.id) then
      return null;
    end if;
    new.product_id := p.id;
    new.sku := p.sku;
    new.name := p.name;
    new.qty_before := p.stock;

    if new.set_to is null then
      new.qty_after := p.stock + new.delta;
    elsif new.moved_at > now() - interval '2 minutes' then
      new.qty_after := new.set_to;
    elsif exists (select 1 from public.stock_movements
                   where product_id = p.id and set_to is not null and apply is distinct from false and moved_at > new.moved_at) then
      v_why := 'já havia uma contagem mais nova, nada mudou';
    else
      -- Contagem que chegou atrasada (aparelho sem internet): soma o que entrou e saiu depois dela.
      select new.set_to + coalesce(sum(delta), 0) into new.qty_after
        from public.stock_movements
       where product_id = p.id and apply is distinct from false and moved_at > new.moved_at;
    end if;

    -- A peça de uma venda volta uma vez só, mesmo que a loja e um aparelho cancelem ao mesmo tempo.
    if new.delta > 0 and new.reason in ('cancelamento', 'devolucao') and new.ref is not null then
      select coalesce(-sum(delta) filter (where delta < 0), 0), coalesce(sum(delta) filter (where delta > 0), 0)
        into v_out, v_back
        from public.stock_movements
       where ref = new.ref and product_id = p.id and apply is distinct from false;
      if v_back > 0 and v_back + new.delta > v_out then
        v_why := 'a peça já tinha voltado, nada mudou';
      end if;
    end if;
  end if;

  if v_why is not null then
    new.apply := false;
    new.note := left(concat_ws(' · ', nullif(new.note, ''), v_why), 200);
    return new;
  end if;

  new.delta := new.qty_after - new.qty_before;
  if new.delta <> 0 then
    update public.products set stock = new.qty_after where id = p.id;
    -- A venda sabe se está segurando peças, mesmo vinda de um aparelho com o ERP antigo.
    if new.reason = 'venda' then
      update public.sales set stock_applied = true where id = new.ref and status <> 'cancelled' and not stock_applied;
    elsif new.reason in ('cancelamento', 'devolucao') then
      update public.sales set stock_applied = false where id = new.ref and stock_applied;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists stock_movements_aplica on public.stock_movements;
create trigger stock_movements_aplica before insert on public.stock_movements
for each row execute function erp.movement_before();

/* Baixa (delta negativo) ou devolução (positivo) por SKU. Mesma assinatura da 2.1:
   as funções do Mercado Livre já publicadas passam a entender kits sem mudar nada. */
create or replace function public.adjust_stock(
  p_sku text,
  p_delta integer,
  p_reason text default 'mercadolivre',
  p_ref text default null
)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_id text;
begin
  select id into v_id from public.products where upper(sku) = upper(p_sku);
  if v_id is null then
    return null;
  end if;
  if p_delta <> 0 then
    insert into public.stock_movements (id, product_id, sku, delta, reason, ref, apply)
    values ('m_srv_' || replace(gen_random_uuid()::text, '-', ''), v_id, p_sku, p_delta,
            coalesce(p_reason, 'mercadolivre'), p_ref, true);
  end if;
  return (select stock from public.products where id = v_id);
end;
$$;

-- ---------------------------------------------------------------------
-- 8. Pedidos: o mesmo pedido nunca entra duas vezes
-- ---------------------------------------------------------------------
do $$ begin
  create unique index if not exists sales_pedido_unico on public.sales (channel_id, external_id);
exception when unique_violation then
  raise notice 'Há pedidos repetidos no banco: a trava abaixo impede novos, mas confira os antigos.';
end $$;
-- Outros números do mesmo pedido: a tela do Mercado Livre mostra o do carrinho, não o do pedido.
alter table public.sales add column if not exists aliases text[] not null default '{}';

create or replace function erp.sales_guard()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.external_id is null or new.channel_id is null
     or exists (select 1 from public.sales where id = new.id)
     or not exists (
       select 1 from public.sales
        where channel_id = new.channel_id and (external_id = new.external_id or new.external_id = any (aliases))
     ) then
    return new;
  end if;
  if auth.uid() is null or public.is_erp_member() then
    insert into erp.refused_sales (id) values (new.id) on conflict (id) do nothing;
    delete from public.cash_entries where id = 'cx_' || new.id; -- o dinheiro desta venda já está no outro lançamento
  end if;
  return null;
end;
$$;

drop trigger if exists sales_a_sem_repetir on public.sales;
create trigger sales_a_sem_repetir before insert on public.sales
for each row execute function erp.sales_guard();

-- stock_applied = "esta venda está segurando peças": vira falso quando elas voltam. Cancelada que
-- ainda segura peças é devolução para conferir; as canceladas antigas já tinham devolvido na hora.
-- Nas pagas, o ERP 2.x não preenchia a coluna: o histórico do estoque diz quais baixaram.
update public.sales s
   set stock_applied = (s.status = 'paid')
 where s.stock_applied <> (s.status = 'paid')
   and (s.status = 'cancelled' or exists (select 1 from public.stock_movements m where m.ref = s.id and m.delta < 0))
   and exists (select 1 from public.sync_meta where id = 'the3dig' and schema_version < 5);

/* Tira (-1) ou devolve (+1) as peças de uma venda. O produto é achado pelo id: o código dele pode ter mudado. */
create or replace function erp.move_sale(p_sale text, p_sign integer, p_reason text)
returns void
language sql security definer set search_path = ''
as $$
  insert into public.stock_movements (id, product_id, sku, delta, reason, ref, apply)
  select 'm_srv_' || replace(gen_random_uuid()::text, '-', ''), it ->> 'productId', min(it ->> 'sku'),
         p_sign * sum((it ->> 'qty')::integer)::integer, p_reason, p_sale, true
    from public.sales s, jsonb_array_elements(s.items) it
   where s.id = p_sale and it ->> 'productId' is not null
   group by it ->> 'productId'
   order by min(it ->> 'sku');
$$;

/*
  A venda passa a segurar as peças: baixa o estoque (com kits) e põe o dinheiro em "A receber".
  Devolve os SKUs que ficaram negativos: vendeu sem ter.
*/
create or replace function erp.hold_sale(p_sale text, p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s record;
  v_net numeric;
begin
  update public.sales set stock_applied = true where id = p_sale returning * into s;
  -- A loja que vendeu já baixou o próprio anúncio: não precisa mandar a quantidade de volta para ela.
  update public.marketplace_listings l
     set stock = greatest(0, l.stock - x.qty)
    from (select it ->> 'listing_id' as id, sum((it ->> 'qty')::integer)::integer as qty
            from jsonb_array_elements(p -> 'items') it group by 1) x
   where l.id = x.id and l.channel = s.channel_id and l.source = 'api';
  perform erp.move_sale(s.id, -1, s.channel_id);
  -- Caixa: entra em "A receber" pelo valor que a loja vai repassar, já sem a taxa dela.
  select s.total - coalesce(sum((it ->> 'fees')::numeric), 0) into v_net from jsonb_array_elements(s.items) it;
  if v_net > 0 then
    insert into public.cash_entries (id, direction, status, amount, description, channel, category, entry_date, note)
    values ('cx_' || s.id, 'in', 'previsto', v_net, left('Venda ' || s.channel, 140), s.channel_id, 'Venda',
            -- As lojas repassam depois da entrega. Sem a data certa, espera duas semanas.
            (coalesce((p ->> 'payout_at')::timestamptz, s.sale_at + interval '15 days') at time zone 'America/Sao_Paulo')::date,
            left('Pedido ' || s.external_id || ' · ' ||
                 (select string_agg((it ->> 'qty') || '× ' || coalesce(nullif(it ->> 'sku', ''), it ->> 'name'), ', ')
                    from jsonb_array_elements(s.items) it), 300))
    on conflict (id) do nothing;
  end if;
  return (select coalesce(jsonb_agg(distinct pr.sku), '[]'::jsonb)
            from public.stock_movements m join public.products pr on pr.id = m.product_id
           where m.ref = s.id and pr.stock < 0);
end;
$$;

/* Pedido esperando pagamento (Pix, boleto): as peças dele ficam reservadas até pagar, cancelar ou vencer. */
create table if not exists erp.holds (
  channel text not null,
  external_id text not null,
  product_id text not null references public.products (id) on delete cascade, -- sempre a peça, nunca o kit
  qty integer not null,
  ordered_at timestamptz not null default now(),
  primary key (channel, external_id, product_id)
);

/* Atualiza no produto quantas peças estão reservadas. Mudou, os anúncios das lojas são refeitos. */
create or replace function erp.count_holds()
returns void
language sql security definer set search_path = ''
as $$
  update public.products p
     set reserved = h.qty
    from (select o.id, coalesce(sum(x.qty), 0)::integer as qty
            from public.products o left join erp.holds x on x.product_id = o.id
           group by o.id) h
   where h.id = p.id and p.reserved <> h.qty;
$$;

/* Itens do pedido com o produto do ERP. O vínculo feito no ERP vale mais que o SKU que veio no pedido. */
create or replace function erp.order_items(p jsonb)
returns table (sku text, name text, qty integer, unit_price numeric, fees numeric, listing_id text,
               product_id text, product_sku text, product_name text, unit_cost numeric, kit jsonb)
language sql stable set search_path = ''
as $$
  select it ->> 'sku', it ->> 'name',
         greatest(0, coalesce((it ->> 'qty')::integer, 0)),
         round(coalesce((it ->> 'unit_price')::numeric, 0), 2),
         round(coalesce((it ->> 'fees')::numeric, 0), 2),
         nullif(it ->> 'listing_id', ''),
         pr.id, pr.sku, pr.name, round(coalesce(pr.cost, 0) + coalesce(pr.extra_cost, 0), 2), pr.kit
    from jsonb_array_elements(case when jsonb_typeof(p -> 'items') = 'array' then p -> 'items' else '[]'::jsonb end) it
    left join public.marketplace_listings li on li.id = it ->> 'listing_id' and li.channel = p ->> 'channel'
    left join public.products pr
      on upper(pr.sku) = upper(coalesce(nullif(trim(li.erp_sku), ''), nullif(trim(it ->> 'sku'), '')));
$$;

/*
  Recebe um pedido já traduzido de qualquer loja e faz tudo de uma vez:
  cria a venda, calcula custo e lucro, baixa o estoque (com kits) ou estorna.
  p = { channel, channel_name, external_id, status: 'paid'|'cancelled'|'waiting',
        aliases: outros números do mesmo pedido (a venda digitada à mão pode estar com um deles),
        fulfillment, at, ship_by, payout_at (quando a loja paga), customer_name, tracking, count_stock,
        items: [{ sku, name, qty, unit_price, fees, listing_id }] }
  Resultado: created | updated | cancelled | unchanged | waiting | ignored
    unknown = itens que não batem com nenhum SKU do ERP (a venda entra e fica marcada)
    short   = SKUs que ficaram negativos: vendeu sem ter
*/
create or replace function public.apply_order(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_channel text := p ->> 'channel';
  v_ext text := p ->> 'external_id';
  v_out jsonb;
begin
  if coalesce(v_channel, '') = '' or coalesce(v_ext, '') = '' then
    raise exception 'apply_order: falta canal ou número do pedido';
  end if;
  -- Um pedido por vez: dois avisos do mesmo pedido, ou dois pedidos da última peça, entram em fila.
  perform pg_advisory_xact_lock(hashtext('erp:pedidos'));

  delete from erp.holds where channel = v_channel and external_id = v_ext;
  v_out := erp.take_order(p);
  if v_out ->> 'result' = 'waiting' then
    insert into erp.holds (channel, external_id, product_id, qty, ordered_at)
    select v_channel, v_ext, c.id, sum(i.qty * coalesce(k.qty, 1))::integer, coalesce((p ->> 'at')::timestamptz, now())
      from erp.order_items(p) i
      left join lateral erp.kit_items(i.kit) k on true
      join public.products c on upper(c.sku) = coalesce(k.sku, upper(i.product_sku))
     where i.qty > 0
     group by c.id;
  end if;
  perform erp.count_holds();
  return v_out;
end;
$$;

create or replace function erp.take_order(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_channel text := p ->> 'channel';
  v_ext text := p ->> 'external_id';
  v_status text := coalesce(p ->> 'status', 'paid');
  v_id text;
  s record;
  i record;
  v_items jsonb := '[]'::jsonb;
  v_unknown jsonb := '[]'::jsonb;
  v_total numeric := 0;
  v_profit numeric := 0;
  v_known boolean := true;
  v_short jsonb := '[]'::jsonb;
  v_count boolean := coalesce((p ->> 'count_stock')::boolean, true);
  v_aliases text[] := array(select jsonb_array_elements_text(
    case when jsonb_typeof(p -> 'aliases') = 'array' then p -> 'aliases' else '[]'::jsonb end));
  v_ranks constant text[] := array['novo', 'separado', 'enviado', 'entregue'];
  v_step text := p ->> 'fulfillment';
  v_result text;
  v_here boolean;
begin
  select * into s from public.sales
   where channel_id = v_channel
     and (external_id = v_ext or external_id = any (v_aliases))
   order by external_id = v_ext desc
   limit 1;

  if found then
    if v_status = 'cancelled' then
      if s.status = 'cancelled' then
        return jsonb_build_object('result', 'unchanged', 'sale_id', s.id);
      end if;
      -- Já saiu daqui? Então a peça só volta para o estoque quando a pessoa disser que chegou (settle_return).
      v_here := s.stock_applied and coalesce(s.fulfillment, 'novo') in ('novo', 'separado')
                and coalesce(v_step, 'novo') in ('novo', 'separado');
      update public.sales set status = 'cancelled', stock_applied = s.stock_applied and not v_here where id = s.id;
      if v_here then
        perform erp.move_sale(s.id, 1, 'cancelamento');
      end if;
      delete from public.cash_entries where id = 'cx_' || s.id;
      return jsonb_build_object('result', 'cancelled', 'sale_id', s.id, 'returning', s.stock_applied and not v_here);
    end if;

    -- Anotada antes por outro programa, sem baixar o estoque: baixa agora, com o que está na venda.
    if v_count and v_status = 'paid' and s.status <> 'cancelled' and not s.stock_applied then
      v_short := erp.hold_sale(s.id, p);
      v_result := 'created';
    end if;

    -- A expedição só anda para a frente: um aviso atrasado não desfaz "enviado".
    if v_step is null or array_position(v_ranks, v_step) is null
       or array_position(v_ranks, v_step) <= coalesce(array_position(v_ranks, s.fulfillment), 0) then
      v_step := s.fulfillment;
    end if;
    if p ->> 'payout_at' is not null then
      update public.cash_entries
         set entry_date = ((p ->> 'payout_at')::timestamptz at time zone 'America/Sao_Paulo')::date
       where id = 'cx_' || s.id and status = 'previsto'
         and entry_date <> ((p ->> 'payout_at')::timestamptz at time zone 'America/Sao_Paulo')::date;
    end if;
    if v_step is not distinct from s.fulfillment
       and coalesce(nullif(p ->> 'tracking', ''), s.tracking) is not distinct from s.tracking
       and coalesce((p ->> 'ship_by')::timestamptz, s.ship_by) is not distinct from s.ship_by then
      return jsonb_build_object('result', coalesce(v_result, 'unchanged'), 'sale_id', s.id, 'short', v_short);
    end if;
    update public.sales
       set fulfillment = v_step,
           fulfillment_at = case when v_step is distinct from s.fulfillment then now() else s.fulfillment_at end,
           tracking = coalesce(nullif(p ->> 'tracking', ''), s.tracking),
           ship_by = coalesce((p ->> 'ship_by')::timestamptz, s.ship_by)
     where id = s.id;
    return jsonb_build_object('result', coalesce(v_result, 'updated'), 'sale_id', s.id, 'short', v_short);
  end if;

  if v_status <> 'paid' then
    return jsonb_build_object('result', case when v_status = 'waiting' and v_count then 'waiting' else 'ignored' end);
  end if;

  for i in select * from erp.order_items(p) loop
    continue when i.qty = 0;
    v_total := v_total + i.unit_price * i.qty;
    if i.product_id is null then
      v_known := false;
      v_unknown := v_unknown || to_jsonb(coalesce(nullif(i.sku, ''), i.name, '?'));
    else
      v_profit := v_profit + i.unit_price * i.qty - i.unit_cost * i.qty - i.fees;
    end if;
    v_items := v_items || jsonb_build_object(
      'productId', i.product_id,
      'sku', coalesce(i.product_sku, i.sku, ''),
      'name', left(coalesce(i.product_name, nullif(i.name, ''), i.sku, 'Item'), 90),
      'qty', i.qty,
      'unitPrice', i.unit_price,
      'cost', case when i.product_id is null then 0 else i.unit_cost * i.qty end,
      'fees', i.fees,
      'profit', case when i.product_id is null then null
                     else i.unit_price * i.qty - i.unit_cost * i.qty - i.fees end,
      'listingId', i.listing_id
    );
  end loop;
  if v_items = '[]'::jsonb then
    return jsonb_build_object('result', 'ignored', 'unknown', v_unknown);
  end if;

  v_id := v_channel || '_' || v_ext;
  insert into public.sales (id, sale_at, channel, channel_id, items, total, profit, margin_pct, status, external_id, aliases,
                            fulfillment, fulfillment_at, ship_by, tracking, customer_name, stock_applied, demo)
  values (v_id, coalesce((p ->> 'at')::timestamptz, now()), coalesce(p ->> 'channel_name', v_channel), v_channel, v_items,
          v_total, case when v_known then v_profit end,
          case when v_known and v_total > 0 then round(v_profit / v_total * 100, 2) end,
          'paid', v_ext, v_aliases, coalesce(v_step, 'novo'), case when coalesce(v_step, 'novo') <> 'novo' then now() end,
          (p ->> 'ship_by')::timestamptz, nullif(p ->> 'tracking', ''), left(nullif(p ->> 'customer_name', ''), 90),
          false, false);
  if v_count then
    v_short := erp.hold_sale(v_id, p);
  end if;
  return jsonb_build_object('result', 'created', 'sale_id', v_id, 'unknown', v_unknown, 'short', v_short);
end;
$$;

/* Cancelou depois de enviado: a pessoa diz se a peça voltou (entra no estoque) ou se foi perdida. */
create or replace function public.settle_return(p_sale text, p_back boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_erp_member() then
    raise exception 'Usuário sem permissão no ERP.';
  end if;
  update public.sales set stock_applied = false
   where id = p_sale and status = 'cancelled' and stock_applied;
  if found and p_back then -- senão: já respondido em outro aparelho, ou a peça se perdeu
    perform erp.move_sale(p_sale, 1, 'devolucao');
  end if;
end;
$$;

/*
  Liga um item de pedido que veio sem SKU conhecido a um produto do ERP:
  acerta custo e lucro, baixa o estoque e guarda o vínculo para as próximas vendas.
*/
create or replace function public.link_order_item(p_sale text, p_index integer, p_sku text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s record;
  pr record;
  v_item jsonb;
  v_items jsonb;
  v_qty integer;
  v_cost numeric;
  v_profit numeric;
begin
  if not public.is_erp_member() then
    raise exception 'Usuário sem permissão no ERP.';
  end if;
  select * into s from public.sales where id = p_sale for update;
  if not found then
    raise exception 'Venda não encontrada.';
  end if;
  v_item := s.items -> p_index;
  if v_item is null or v_item ->> 'productId' is not null then
    raise exception 'Este item já está ligado a um produto.';
  end if;
  select id, sku, name, cost, extra_cost into pr from public.products where upper(sku) = upper(trim(p_sku));
  if not found then
    raise exception 'Não existe produto com o SKU %.', p_sku;
  end if;

  v_qty := (v_item ->> 'qty')::integer;
  v_cost := round(coalesce(pr.cost, 0) + coalesce(pr.extra_cost, 0), 2) * v_qty;
  v_profit := (v_item ->> 'unitPrice')::numeric * v_qty - v_cost - coalesce((v_item ->> 'fees')::numeric, 0);
  v_items := jsonb_set(s.items, array[p_index::text], v_item || jsonb_build_object(
    'productId', pr.id, 'sku', pr.sku, 'name', left(pr.name, 90), 'cost', v_cost, 'profit', v_profit));

  select case when bool_and(it ->> 'profit' is not null) then sum((it ->> 'profit')::numeric) end
    into v_profit from jsonb_array_elements(v_items) it;
  update public.sales
     set items = v_items, profit = v_profit,
         margin_pct = case when v_profit is not null and total > 0 then round(v_profit / total * 100, 2) end
   where id = s.id;

  if s.stock_applied and s.status <> 'cancelled' then
    perform public.adjust_stock(pr.sku, -v_qty, coalesce(s.channel_id, 'venda'), s.id);
  end if;
  update public.marketplace_listings set erp_sku = pr.sku where id = v_item ->> 'listingId';
end;
$$;

/*
  Aparelho com tela velha não desfaz o que a loja já avisou: venda cancelada não volta a
  valer, a expedição só muda se a mudança do aparelho for a mais nova, e o que foi vendido
  (itens, valores) não muda depois de registrado.
*/
create or replace function erp.sales_stale()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if current_user = 'authenticated' then
    if old.status = 'cancelled' then
      new.status := 'cancelled';
      new.stock_applied := old.stock_applied; -- a resposta da devolução é do banco (settle_return)
    elsif new.status <> 'cancelled' then
      new.stock_applied := new.stock_applied or old.stock_applied;
    end if;
    new.items := old.items;
    new.total := old.total;
    new.profit := old.profit;
    new.margin_pct := old.margin_pct;
    new.external_id := coalesce(old.external_id, new.external_id);
    if new.fulfillment is distinct from old.fulfillment
       and old.fulfillment_at is not null
       and coalesce(new.fulfillment_at, '-infinity') <= old.fulfillment_at then
      new.fulfillment := old.fulfillment;
      new.fulfillment_at := old.fulfillment_at;
    end if;
    new.tracking := coalesce(new.tracking, old.tracking);
    new.ship_by := coalesce(new.ship_by, old.ship_by);
  end if;
  return new;
end;
$$;

drop trigger if exists sales_b_tela_velha on public.sales;
create trigger sales_b_tela_velha before update on public.sales
for each row execute function erp.sales_stale();

/*
  Loja corrigida à mão: quando a venda é registrada aqui, a loja já baixou o anúncio dela; quando é
  cancelada ou devolvida, já repôs (no TikTok, "Reposição automática"). Anota o mesmo, para o ERP não
  pedir correção do que está certo. Enquanto a peça devolvida não chega, a loja mostra uma a mais do
  que existe: aí o ERP pede a correção.
*/
create or replace function erp.sales_typed_listing()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_was boolean := tg_op = 'UPDATE' and old.stock_applied; -- já estava segurando as peças?
  v_sign integer;
begin
  if new.status = 'paid' and new.stock_applied and not v_was then
    v_sign := -1;
  elsif v_was and old.status = 'paid' and new.status = 'cancelled' then
    v_sign := 1;
  else
    return null;
  end if;
  update public.marketplace_listings l
     set stock = greatest(0, l.stock + v_sign * x.qty)
    from (select upper(it ->> 'sku') as sku, sum((it ->> 'qty')::integer)::integer as qty
            from jsonb_array_elements(new.items) it group by 1) x
   where l.channel = new.channel_id and l.source = 'manual' and upper(l.sku) = x.sku
     -- Venda mais velha que a anotação: a quantidade anotada já veio sem ela.
     and (v_sign > 0 or l.synced_at is null or new.sale_at >= l.synced_at)
     -- Dois anúncios do mesmo produto na loja: não dá para saber qual vendeu, a pessoa confere os dois.
     and not exists (select 1 from public.marketplace_listings o
                      where o.channel = l.channel and upper(o.sku) = x.sku and o.id <> l.id);
  return null;
end;
$$;

drop trigger if exists sales_c_anuncio_anotado on public.sales;
create trigger sales_c_anuncio_anotado after insert or update on public.sales
for each row execute function erp.sales_typed_listing();

-- ---------------------------------------------------------------------
-- 9. Fila de correção das lojas (usada pela função "lojas")
-- ---------------------------------------------------------------------
/* Pega os anúncios que estão com a quantidade errada nas lojas conectadas. */
create or replace function public.next_listings_to_push(p_limit integer default 40)
returns setof public.marketplace_listings
language sql security definer set search_path = ''
as $$
  update public.marketplace_listings l
     set next_try_at = now() + interval '2 minutes' -- reserva: outro trabalhador não pega o mesmo
   where l.id in (
     select f.id
       from public.marketplace_listings f
       join public.marketplaces m on m.id = f.channel and m.api_connected and m.enabled and m.auto_stock
      where f.sync_state in ('pendente', 'erro') and f.source = 'api'
        and coalesce(f.next_try_at, now()) <= now()
      order by f.wanted, f.next_try_at -- zera primeiro: é onde mora o risco de vender sem ter
      limit greatest(1, least(p_limit, 200))
        for update of f skip locked
   )
  returning l.*;
$$;

/* Anota o resultado. Se a quantidade mudou durante o envio, o anúncio volta para a fila.
   "erro" aparece na tela depois de 6 recusas, e o ERP continua tentando de hora em hora. */
create or replace function public.listing_pushed(p_id text, p_sent integer, p_error text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_error is null then
    update public.marketplace_listings set stock = p_sent, synced_at = now() where id = p_id;
  else
    update public.marketplace_listings
       set sync_attempts = sync_attempts + 1,
           sync_error = left(p_error, 300),
           sync_state = case when sync_attempts + 1 >= 6 then 'erro' else 'pendente' end,
           next_try_at = now() + make_interval(mins => least(60, (2 ^ least(sync_attempts + 1, 6))::integer))
     where id = p_id;
  end if;
end;
$$;

/* Vincula um anúncio a um produto do ERP (quando o anúncio está sem SKU ou com SKU errado). */
create or replace function public.link_listing(p_id text, p_sku text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_erp_member() then
    raise exception 'Usuário sem permissão no ERP.';
  end if;
  update public.marketplace_listings set erp_sku = nullif(trim(p_sku), '') where id = p_id;
end;
$$;

/* "Tentar de novo" nos anúncios que deram erro. */
create or replace function public.retry_listings(p_channel text default null)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  n integer;
begin
  if not public.is_erp_member() then
    raise exception 'Usuário sem permissão no ERP.';
  end if;
  update public.marketplace_listings
     set sync_state = 'pendente', sync_attempts = 0, sync_error = null, next_try_at = now()
   where sync_state in ('erro', 'pendente') and (p_channel is null or channel = p_channel);
  get diagnostics n = row_count;
  perform erp.wake('push', true);
  return n;
end;
$$;

-- ---------------------------------------------------------------------
-- 9b. Aviso de venda no celular (mesmo com o ERP fechado)
-- ---------------------------------------------------------------------
create table if not exists public.push_devices (
  endpoint text primary key,          -- endereço que o navegador do aparelho criou
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  p256dh text not null,
  auth text not null,
  device text not null default '',
  failures integer not null default 0,
  created_at timestamptz not null default now()
);
alter table public.push_devices enable row level security;
drop policy if exists push_devices_own on public.push_devices;
create policy push_devices_own on public.push_devices for all to authenticated
  using (public.is_erp_member() and user_id = auth.uid())
  with check (public.is_erp_member() and user_id = auth.uid());
revoke all on public.push_devices from anon;
grant select, insert, update, delete on public.push_devices to authenticated;

/* Gaveta trancada do servidor (ex.: chave dos avisos). Sem políticas: só a função "lojas" abre. */
create table if not exists public.server_vault (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.server_vault enable row level security;
revoke all on public.server_vault from anon, authenticated;

-- ---------------------------------------------------------------------
-- 9c. Fotos e fichas em lote
-- ---------------------------------------------------------------------
/* Junta fotos ao produto sem apagar as que outro aparelho acabou de colocar. A primeira vira capa. */
create or replace function public.add_product_media(p_sku text, p_items jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_product public.products%rowtype;
  v_media jsonb;
  v_cover text;
  v_item jsonb;
begin
  if auth.uid() is not null and not public.is_erp_member() then
    raise exception 'Usuário sem permissão no ERP.';
  end if;
  select * into v_product from public.products where upper(sku) = upper(trim(p_sku)) for update;
  if not found then
    raise exception 'O produto % não existe no ERP.', p_sku;
  end if;
  v_media := case when jsonb_typeof(v_product.media) = 'array' then v_product.media else '[]'::jsonb end;
  for v_item in select value from jsonb_array_elements(p_items) loop
    continue when coalesce(v_item ->> 'url', '') not like 'https://%';
    continue when exists (select 1 from jsonb_array_elements(v_media) as m where m ->> 'url' = v_item ->> 'url');
    v_media := v_media || jsonb_build_array(v_item);
  end loop;
  v_cover := nullif(v_product.photo_url, '');
  if v_cover is null then
    select m ->> 'url' into v_cover
      from jsonb_array_elements(v_media) with ordinality as t(m, n)
     where coalesce(m ->> 'mime', 'image/') like 'image/%'
     order by (coalesce(m ->> 'kind', '') = 'originais'), n
     limit 1;
  end if;
  update public.products set media = v_media, photo_url = v_cover where id = v_product.id;
  return jsonb_build_object('photo_url', v_cover, 'count', jsonb_array_length(v_media));
end;
$$;

/* Fichas técnicas em lote: [{"sku":"X","packaging":{"ean":"…"}}]. O que não veio continua como está. */
create or replace function public.merge_product_sheets(p_items jsonb)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  n integer;
begin
  if not public.is_erp_member() then
    raise exception 'Usuário sem permissão no ERP.';
  end if;
  update public.products p
     set packaging = (case when jsonb_typeof(p.packaging) = 'object' then p.packaging else '{}'::jsonb end) || x.packaging
    from jsonb_to_recordset(p_items) as x(sku text, packaging jsonb)
   where upper(p.sku) = upper(trim(x.sku)) and jsonb_typeof(x.packaging) = 'object';
  get diagnostics n = row_count;
  return n;
end;
$$;

/* Quanto as fotos já ocupam. heavy = foto antiga, que subiu do tamanho original. */
create or replace function public.photo_space()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_out jsonb;
begin
  if not public.is_erp_member() then
    raise exception 'Usuário sem permissão no ERP.';
  end if;
  select jsonb_build_object(
      'bytes', coalesce(sum(o.bytes), 0),
      'files', count(*),
      'heavy', count(*) filter (where o.heavy),
      'heavy_bytes', coalesce(sum(o.bytes) filter (where o.heavy), 0))
    into v_out
    from (select coalesce((metadata ->> 'size')::bigint, 0) as bytes,
                 bucket_id = 'product-media' and coalesce(metadata ->> 'mimetype', '') like 'image/%'
                   and name !~ '-[gp]\.jpg$' and coalesce((metadata ->> 'size')::bigint, 0) > 409600 as heavy
            from storage.objects) as o;
  return v_out;
end;
$$;

-- ---------------------------------------------------------------------
-- 10. Relógio de 1 minuto: rede de segurança se um aviso da loja se perder
-- ---------------------------------------------------------------------
create or replace function erp.tick()
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if extract(minute from now()) = 7 then
    -- Boleto que ninguém pagou e a loja não avisou: solta a peça.
    delete from erp.holds where ordered_at < now() - interval '7 days';
    perform erp.count_holds();
    delete from erp.refused_sales where refused_at < now() - interval '90 days';
    delete from public.integration_log where created_at < now() - interval '90 days';
    delete from public.oauth_states where created_at < now() - interval '1 day';
    begin -- o próprio relógio anota 1.440 linhas por dia
      delete from cron.job_run_details where end_time < now() - interval '2 days';
    exception when others then null;
    end;
  end if;
  perform erp.wake('tick', true);
end;
$$;

do $$
begin
  create extension if not exists pg_net;
  create extension if not exists pg_cron;
  perform cron.schedule('erp-relogio', '* * * * *', 'select erp.tick()');
exception when others then
  raise notice 'Relógio não ligado (%). Ative pg_cron e pg_net em Database > Extensions e rode este arquivo de novo.', sqlerrm;
end $$;

-- Aviso na hora para o ERP aberto. O Supabase recusa a escuta inteira se UMA das tabelas não estiver publicada.
do $$
declare
  t text;
begin
  foreach t in array array['products', 'sales', 'cash_entries', 'marketplaces', 'marketplace_listings', 'stock_movements',
                           'customers', 'suppliers', 'purchases'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
exception when undefined_object then null; -- banco de teste, sem tempo real
end $$;

-- ---------------------------------------------------------------------
-- 11. Permissões
-- ---------------------------------------------------------------------
-- Desde out/2026 o Supabase não libera mais tabela nova sozinho: o servidor precisa disto por escrito.
grant select, insert, update, delete on all tables in schema public to service_role; -- só existe no servidor
grant usage, select on all sequences in schema public to service_role; -- só existe no servidor

revoke all on function public.redeem_ticket(text) from public, anon, authenticated;
revoke all on function public.adjust_stock(text, integer, text, text) from public, anon, authenticated;
revoke all on function public.apply_order(jsonb) from public, anon, authenticated;
revoke all on function public.next_listings_to_push(integer) from public, anon, authenticated;
revoke all on function public.listing_pushed(text, integer, text) from public, anon, authenticated;
revoke all on function public.link_listing(text, text) from public, anon;
revoke all on function public.link_order_item(text, integer, text) from public, anon;
revoke all on function public.settle_return(text, boolean) from public, anon;
revoke all on function public.retry_listings(text) from public, anon;
grant execute on function public.redeem_ticket(text) to service_role; -- só existe no servidor
grant execute on function public.adjust_stock(text, integer, text, text) to service_role; -- só existe no servidor
grant execute on function public.apply_order(jsonb) to service_role; -- só existe no servidor
grant execute on function public.next_listings_to_push(integer) to service_role; -- só existe no servidor
grant execute on function public.listing_pushed(text, integer, text) to service_role; -- só existe no servidor
grant execute on function public.link_listing(text, text) to authenticated;
grant execute on function public.link_order_item(text, integer, text) to authenticated;
grant execute on function public.settle_return(text, boolean) to authenticated;
grant execute on function public.retry_listings(text) to authenticated;
revoke all on function public.add_product_media(text, jsonb) from public, anon;
revoke all on function public.merge_product_sheets(jsonb) from public, anon;
revoke all on function public.photo_space() from public, anon;
grant execute on function public.add_product_media(text, jsonb) to authenticated;
grant execute on function public.add_product_media(text, jsonb) to service_role; -- só existe no servidor
grant execute on function public.merge_product_sheets(jsonb) to authenticated;
grant execute on function public.photo_space() to authenticated;

-- Loja ainda sem conexão automática: o ERP guarda os anúncios digitados (source = 'manual').
drop policy if exists marketplace_listings_manual_insert on public.marketplace_listings;
create policy marketplace_listings_manual_insert on public.marketplace_listings for insert
  to authenticated with check (public.is_erp_member() and source = 'manual');
drop policy if exists marketplace_listings_manual_update on public.marketplace_listings;
create policy marketplace_listings_manual_update on public.marketplace_listings for update
  to authenticated using (public.is_erp_member() and source = 'manual')
  with check (public.is_erp_member() and source = 'manual');
drop policy if exists marketplace_listings_manual_delete on public.marketplace_listings;
create policy marketplace_listings_manual_delete on public.marketplace_listings for delete
  to authenticated using (public.is_erp_member() and source = 'manual');
grant insert, update, delete on public.marketplace_listings to authenticated;

-- Fotos dos produtos: qualquer um vê (é a foto do anúncio), só membros do ERP mexem.
insert into storage.buckets (id, name, public)
values ('product-media', 'product-media', true)
on conflict (id) do nothing;

drop policy if exists product_media_members_insert on storage.objects;
create policy product_media_members_insert on storage.objects for insert
  to authenticated with check (bucket_id = 'product-media' and public.is_erp_member());
drop policy if exists product_media_members_update on storage.objects;
create policy product_media_members_update on storage.objects for update
  to authenticated using (bucket_id = 'product-media' and public.is_erp_member());
drop policy if exists product_media_members_delete on storage.objects;
create policy product_media_members_delete on storage.objects for delete
  to authenticated using (bucket_id = 'product-media' and public.is_erp_member());
drop policy if exists product_media_members_select on storage.objects;
create policy product_media_members_select on storage.objects for select
  to authenticated using (bucket_id = 'product-media' and public.is_erp_member());

-- Refaz a conta de tudo que já existe.
update public.marketplace_listings set updated_at = now();

update public.sync_meta set schema_version = 5 where id = 'the3dig';
