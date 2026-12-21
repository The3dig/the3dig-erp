-- The3dig ERP — controle de mídia do produto (fotos, vídeo, pasta no Google Drive).
-- Pode rodar mais de uma vez.
alter table public.products add column if not exists media jsonb not null default '{}'::jsonb;

-- Ajuda a listar produtos sem mídia pronta direto no banco:
-- select sku, name, media->>'status' from public.products where coalesce(media->>'status', 'falta') <> 'pronto';
