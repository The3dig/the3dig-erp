-- The3dig ERP 3.2.0 — Taxa certa: o lucro da venda usa o que a loja cobrou de verdade.
-- Roda depois de 20270101120000_controle.sql, uma ou mais vezes. Só acrescenta.
-- Rodou o motor de estoque de novo? Rode este também: ele traz a conta nova da taxa.

/*
  Itens do pedido com o produto do ERP. O vínculo feito no ERP vale mais que o SKU que veio no pedido.
  A loja ainda não disse quanto cobra (fees vazio)? Vale a taxa cadastrada dela, para o lucro não nascer
  maior do que é.
*/
create or replace function erp.order_items(p jsonb)
returns table (sku text, name text, qty integer, unit_price numeric, fees numeric, listing_id text,
               product_id text, product_sku text, product_name text, unit_cost numeric, kit jsonb)
language sql stable set search_path = ''
as $$
  select it ->> 'sku', it ->> 'name', x.qty, x.unit_price,
         round(coalesce((it ->> 'fees')::numeric,
                        x.qty * (x.unit_price * coalesce(m.commission_pct, 0) / 100 + coalesce(m.fixed_fee, 0))), 2),
         nullif(it ->> 'listing_id', ''),
         pr.id, pr.sku, pr.name, round(coalesce(pr.cost, 0) + coalesce(pr.extra_cost, 0), 2), pr.kit
    from jsonb_array_elements(case when jsonb_typeof(p -> 'items') = 'array' then p -> 'items' else '[]'::jsonb end) it
   cross join lateral (select greatest(0, coalesce((it ->> 'qty')::integer, 0)) as qty,
                              round(coalesce((it ->> 'unit_price')::numeric, 0), 2) as unit_price) x
    left join public.marketplaces m on m.id = p ->> 'channel'
    left join public.marketplace_listings li on li.id = it ->> 'listing_id' and li.channel = p ->> 'channel'
    left join public.products pr
      on upper(pr.sku) = upper(coalesce(nullif(trim(li.erp_sku), ''), nullif(trim(it ->> 'sku'), '')));
$$;

/*
  A loja disse o valor final: acerta preço, taxa e lucro da venda e quanto ela ainda vai pagar.
  Só mexe se a taxa veio em todos os itens e eles são os mesmos da venda (produto e quantidade).
  Devolve se alguma coisa mudou.
*/
create or replace function erp.settle_fees(p_sale text, p jsonb)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_items jsonb;
  v_same boolean;
  v_total numeric;
  v_fees numeric;
  v_profit numeric;
begin
  if jsonb_typeof(p -> 'items') is distinct from 'array'
     or exists (select 1 from jsonb_array_elements(p -> 'items') it where it ->> 'fees' is null) then
    return false;
  end if;

  with told as (
    select coalesce(i.product_id, upper(i.sku), '') as who, i.qty, i.unit_price, i.fees,
           row_number() over (partition by coalesce(i.product_id, upper(i.sku), ''), i.qty order by i.unit_price, i.fees) as turn
      from erp.order_items(p) i
     where i.qty > 0
  ), mine as (
    select x.it, x.place, coalesce(x.it ->> 'productId', upper(x.it ->> 'sku'), '') as who, (x.it ->> 'qty')::integer as qty,
           row_number() over (partition by coalesce(x.it ->> 'productId', upper(x.it ->> 'sku'), ''), (x.it ->> 'qty')::integer
                              order by (x.it ->> 'unitPrice')::numeric, (x.it ->> 'fees')::numeric, x.place) as turn
      from public.sales s, jsonb_array_elements(s.items) with ordinality as x(it, place)
     where s.id = p_sale and s.status <> 'cancelled'
  )
  select jsonb_agg(m.it || jsonb_build_object(
                     'unitPrice', t.unit_price, 'fees', t.fees,
                     'profit', case when m.it ->> 'productId' is not null
                                    then t.unit_price * m.qty - coalesce((m.it ->> 'cost')::numeric, 0) - t.fees end)
                   order by m.place),
         count(*) = count(t.who) and count(*) = (select count(*) from told)
    into v_items, v_same
    from mine m left join told t on t.who = m.who and t.qty = m.qty and t.turn = m.turn;
  if v_items is null or not v_same then
    return false;
  end if;

  select sum((it ->> 'unitPrice')::numeric * (it ->> 'qty')::integer), sum((it ->> 'fees')::numeric),
         case when bool_and(it ->> 'profit' is not null) then sum((it ->> 'profit')::numeric) end
    into v_total, v_fees, v_profit
    from jsonb_array_elements(v_items) it;
  update public.sales
     set items = v_items, total = v_total, profit = v_profit,
         margin_pct = case when v_profit is not null and v_total > 0 then round(v_profit / v_total * 100, 2) end
   where id = p_sale and items is distinct from v_items;
  if not found then
    return false;
  end if;
  update public.cash_entries set amount = greatest(0, v_total - v_fees)
   where id = 'cx_' || p_sale and status = 'previsto';
  return true;
end;
$$;

/* Recebe um pedido de qualquer loja. O que vai em "p" está explicado no motor de estoque. */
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
  if coalesce(p ->> 'status', 'paid') = 'paid' and v_out ? 'sale_id' then
    if erp.settle_fees(v_out ->> 'sale_id', p) and v_out ->> 'result' = 'unchanged' then
      v_out := v_out || '{"result":"updated"}';
    end if;
  end if;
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
revoke all on function public.apply_order(jsonb) from public, anon, authenticated;
grant execute on function public.apply_order(jsonb) to service_role; -- só existe no servidor
