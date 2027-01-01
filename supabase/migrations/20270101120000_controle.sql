-- The3dig ERP 3.1.0 — Controle: o que já está pronto em cada produto, o que falta e quem faz.
-- Roda depois de 20261231200000_nao_mexer.sql, uma ou mais vezes. Só acrescenta.
-- Rodou o motor de estoque de novo? Rode este também: ele traz a regra nova da capa.

-- ---------------------------------------------------------------------
-- 1. Para que serve cada foto (products.media[].kind)
-- ---------------------------------------------------------------------
/*
 *   selecionadas  vale para o anúncio, em todas as lojas: está pronta e ninguém refaz
 *   anuncios      chegou e ninguém conferiu ainda
 *   originais     foto que a pessoa tirou do produto
 *   videos        vídeo do anúncio
 *   guardadas     repetida ou com erro: fica guardada, mas não vai para loja nenhuma
 */
create or replace function public.product_checklist()
returns table (sku text, ready integer, waiting integer, kept integer, originals integer, videos integer)
language sql stable set search_path = ''
as $$
  select p.sku,
         (count(*) filter (where m.photo and m.kind = 'selecionadas'))::integer,
         (count(*) filter (where m.photo and m.kind not in ('selecionadas', 'guardadas', 'originais')))::integer,
         (count(*) filter (where m.photo and m.kind = 'guardadas'))::integer,
         (count(*) filter (where m.photo and m.kind = 'originais'))::integer,
         (count(*) filter (where not m.photo and m.kind <> 'guardadas'))::integer
    from public.products as p
    left join lateral (
      select coalesce(item ->> 'kind', '') as kind,
             coalesce(item ->> 'kind', '') <> 'videos' and coalesce(item ->> 'mime', '') not like 'video/%' as photo
        from jsonb_array_elements(case when jsonb_typeof(p.media) = 'array' then p.media else '[]'::jsonb end) as t(item)
       where coalesce(item ->> 'url', '') <> ''
    ) as m on true
   group by p.sku
   order by p.sku
$$;
revoke all on function public.product_checklist() from public, anon;
grant execute on function public.product_checklist() to authenticated;

/*
 * Junta fotos ao produto sem apagar as que outro aparelho acabou de colocar.
 * A capa é a primeira que vale para o anúncio. Enquanto não há nenhuma, serve a foto que a pessoa tirou.
 */
create or replace function public.add_product_media(p_sku text, p_items jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_product public.products%rowtype;
  v_media jsonb;
  v_cover text;
  v_best text;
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
  if v_cover is null or exists (
    select 1 from jsonb_array_elements(v_media) as m
     where m ->> 'url' = v_cover and m ->> 'kind' in ('originais', 'guardadas')
  ) then
    select m ->> 'url' into v_best
      from jsonb_array_elements(v_media) with ordinality as t(m, n)
     where coalesce(m ->> 'url', '') <> '' and coalesce(m ->> 'mime', 'image/') like 'image/%' and coalesce(m ->> 'kind', '') <> 'videos'
     order by case m ->> 'kind' when 'selecionadas' then 0 when 'originais' then 2 when 'guardadas' then 3 else 1 end, n
     limit 1;
    v_cover := coalesce(v_best, v_cover);
  end if;
  update public.products set media = v_media, photo_url = v_cover where id = v_product.id;
  return jsonb_build_object('photo_url', v_cover, 'count', jsonb_array_length(v_media));
end;
$$;

-- ---------------------------------------------------------------------
-- 2. Lista do que fazer
-- ---------------------------------------------------------------------
create table if not exists public.tasks (
  id text primary key default gen_random_uuid()::text,
  area text not null default '' check (length(area) <= 40), -- TikTok, Mercado Livre, Fotos, ERP…
  title text not null check (length(trim(title)) between 1 and 200),
  detail text not null default '' check (length(detail) <= 2000),
  who text not null default 'claude' check (who in ('claude', 'voce')),
  status text not null default 'falta' check (status in ('fazendo', 'falta', 'feito')),
  position integer not null default 100,
  done_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function erp.task_touch()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  new.done_at := case when new.status = 'feito' then coalesce(new.done_at, now()) end;
  return new;
end;
$$;
drop trigger if exists tasks_touch on public.tasks;
create trigger tasks_touch before insert or update on public.tasks
for each row execute function erp.task_touch();

alter table public.tasks enable row level security;
drop policy if exists tasks_members on public.tasks;
create policy tasks_members on public.tasks for all to authenticated
  using (public.is_erp_member()) with check (public.is_erp_member());
revoke all on public.tasks from anon;
grant select, insert, update, delete on public.tasks to authenticated;
grant select, insert, update, delete on public.tasks to service_role; -- só existe no servidor

-- A lista muda na hora em todos os aparelhos.
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'tasks') then
    alter publication supabase_realtime add table public.tasks;
  end if;
exception when undefined_object then null; -- banco de teste, sem tempo real
end $$;
