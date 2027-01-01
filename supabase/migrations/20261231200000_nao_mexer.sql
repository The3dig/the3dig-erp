-- The3dig ERP 3.0.3 — "Não mexer": o anúncio que está vendendo bem fica do jeito que está.
-- O ERP continua baixando as vendas dele, mas não manda quantidade nem preço para a loja.
-- Roda depois de 20261231000000_motor_de_estoque.sql, uma ou mais vezes. Só acrescenta: rodar o motor
-- de novo não tira a trava.

alter table public.marketplaces add column if not exists hands_off text[] not null default '{}'; -- SKUs (em maiúsculas) em que o ERP não mexe nesta loja

/* Travado nunca entra na fila de correção. Pela ordem alfabética, roda logo depois de "marketplace_listings_regra". */
create or replace function erp.listing_hands_off()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.sync_state <> 'ok'
     and exists (select 1 from public.marketplaces m where m.id = new.channel and upper(trim(new.sku)) = any (m.hands_off)) then
    new.sync_state := 'ok';
    new.sync_error := null;
    new.sync_attempts := 0;
  end if;
  return new;
end;
$$;

drop trigger if exists marketplace_listings_trava on public.marketplace_listings;
create trigger marketplace_listings_trava before insert or update on public.marketplace_listings
for each row execute function erp.listing_hands_off();

/* Travou ou soltou: refaz os anúncios da loja na hora. */
create or replace function erp.hands_off_changed()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  update public.marketplace_listings set updated_at = now() where channel = new.id;
  if new.api_connected and new.enabled and new.auto_stock then
    perform erp.wake('push');
  end if;
  return null;
end;
$$;

drop trigger if exists marketplaces_y_trava on public.marketplaces;
create trigger marketplaces_y_trava after update of hands_off on public.marketplaces
for each row when (new.hands_off is distinct from old.hands_off) execute function erp.hands_off_changed();

/* Trocou o código do produto: a trava vai junto. */
create or replace function erp.hands_off_follows()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  update public.marketplaces set hands_off = array_replace(hands_off, upper(trim(old.sku)), upper(trim(new.sku)))
   where upper(trim(old.sku)) = any (hands_off);
  return null;
end;
$$;

drop trigger if exists products_y_trava on public.products;
create trigger products_y_trava after update of sku on public.products
for each row when (upper(trim(new.sku)) <> upper(trim(old.sku))) execute function erp.hands_off_follows();

/* Trava (ou solta) um produto em uma loja. Devolve os travados da loja. */
create or replace function public.set_hands_off(p_channel text, p_sku text, p_on boolean)
returns text[]
language plpgsql security definer set search_path = ''
as $$
declare
  v_sku text := upper(trim(p_sku));
  v_list text[];
begin
  if not public.is_erp_member() then
    raise exception 'Usuário sem permissão no ERP.';
  end if;
  update public.marketplaces
     set hands_off = case when p_on then array_append(array_remove(hands_off, v_sku), v_sku) else array_remove(hands_off, v_sku) end
   where id = p_channel and v_sku <> ''
  returning hands_off into v_list;
  return v_list;
end;
$$;

revoke all on function public.set_hands_off(text, text, boolean) from public, anon;
grant execute on function public.set_hands_off(text, text, boolean) to authenticated;
