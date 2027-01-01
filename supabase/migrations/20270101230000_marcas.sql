-- The3dig ERP 3.3.0 — Marcas: em quais lojas o anúncio de cada produto já está perfeito.
-- Roda depois de 20270101200000_taxa_certa.sql, uma ou mais vezes. Só acrescenta.

/*
 *   perfeito   foto, vídeo, texto e preço conferidos: ninguém precisa mexer
 *   arrumar    falta alguma coisa (a anotação diz o quê)
 *   naopode    a loja não aceita este produto
 * Sem marca, quem deduz é o ERP (assets/js/marks.js): tem anúncio, falta arrumar; não tem, falta anunciar.
 * A marca é do produto, não do anúncio: trocou o código ou refez o anúncio, ela continua valendo.
 */
create table if not exists public.listing_marks (
  product_id text not null references public.products (id) on delete cascade,
  channel text not null check (channel ~ '^[a-z]{2,30}$'),
  state text not null check (state in ('perfeito', 'arrumar', 'naopode')),
  note text not null default '' check (length(note) <= 500),
  marked_at timestamptz not null default now(),
  primary key (product_id, channel)
);

create or replace function erp.mark_touch()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.marked_at := now();
  return new;
end;
$$;
drop trigger if exists listing_marks_touch on public.listing_marks;
create trigger listing_marks_touch before insert or update on public.listing_marks
for each row execute function erp.mark_touch();

alter table public.listing_marks enable row level security;
drop policy if exists listing_marks_members on public.listing_marks;
create policy listing_marks_members on public.listing_marks for all to authenticated
  using (public.is_erp_member()) with check (public.is_erp_member());
revoke all on public.listing_marks from anon;
grant select, insert, update, delete on public.listing_marks to authenticated;
grant select, insert, update, delete on public.listing_marks to service_role; -- só existe no servidor

-- A marca aparece na hora em todos os aparelhos.
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'listing_marks') then
    alter publication supabase_realtime add table public.listing_marks;
  end if;
exception when undefined_object then null; -- banco de teste, sem tempo real
end $$;
