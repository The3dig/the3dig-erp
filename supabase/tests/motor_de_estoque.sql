-- Testes do motor de estoque. Pode rodar no banco de verdade: no fim desfaz tudo.
-- No SQL Editor, cole entre "begin;" e "rollback;". Se algo estiver errado, aparece um erro.
do $$
declare
  r jsonb;
  n integer;
  l record;
  v_user uuid;
begin
  insert into public.products (id, sku, name, cost, extra_cost, price, stock, min_stock) values
    ('tst_a', 'TST-A', 'Pomada teste', 5, 0, 20, 10, 0),
    ('tst_b', 'TST-B', 'Cabo teste', 6.5, 0.5, 25, 1, 0);

  -- 1. Movimentação aplicada pelo banco -------------------------------------------------
  insert into public.stock_movements (id, product_id, sku, delta, reason, apply) values ('tst_m1', 'tst_a', 'TST-A', -3, 'venda', true);
  assert (select stock from public.products where id = 'tst_a') = 7, 'baixa simples';
  assert (select qty_before = 10 and qty_after = 7 and delta = -3 from public.stock_movements where id = 'tst_m1'), 'kardex com antes e depois';

  insert into public.stock_movements (id, product_id, sku, delta, reason, apply) values ('tst_m1', 'tst_a', 'TST-A', -3, 'venda', true)
    on conflict do nothing;
  assert (select stock from public.products where id = 'tst_a') = 7, 'reenvio do mesmo movimento não baixa de novo';

  -- Contagem: vale o que foi contado, mesmo que o aparelho estivesse com número velho.
  insert into public.stock_movements (id, product_id, sku, delta, set_to, reason, apply) values ('tst_m2', 'tst_a', 'TST-A', 99, 12, 'inventario', true);
  assert (select stock from public.products where id = 'tst_a') = 12, 'contagem grava o valor contado';
  assert (select delta from public.stock_movements where id = 'tst_m2') = 5, 'diferença calculada pelo banco';

  -- ERP 2.x não conhece a coluna "apply": com a trava ligada o banco aplica por ele.
  update public.sync_meta set strict_stock = true where id = 'the3dig';
  insert into public.stock_movements (id, product_id, sku, delta, reason) values ('tst_m3', 'tst_a', 'TST-A', -1, 'ajuste');
  assert (select stock from public.products where id = 'tst_a') = 11, 'movimento da versão antiga é aplicado';
  update public.sync_meta set strict_stock = false where id = 'the3dig';
  insert into public.stock_movements (id, product_id, sku, delta, reason) values ('tst_m4', 'tst_a', 'TST-A', 1, 'ajuste');
  assert (select stock from public.products where id = 'tst_a') = 11, 'sem a trava só anota';
  update public.sync_meta set strict_stock = true where id = 'the3dig';
  insert into public.stock_movements (id, product_id, sku, delta, reason, apply) values ('tst_m5', 'tst_a', 'TST-A', 7, 'ajuste', false);
  assert (select stock from public.products where id = 'tst_a') = 11, 'apply = false só anota';
  insert into public.stock_movements (id, product_id, sku, delta, set_to, reason, apply) values ('tst_m6', 'tst_a', 'TST-A', 0, 12, 'inventario', true);

  -- 2. Kit -----------------------------------------------------------------------------------
  insert into public.products (id, sku, name, cost, price, stock, kit)
    values ('tst_k', 'TST-A-K2', 'Kit 2 pomadas', 10, 35, 0, '[{"sku":"tst-a","qty":2}]');
  assert (select stock from public.products where id = 'tst_k') = 6, 'kit nasce calculado';
  n := public.adjust_stock('TST-A-K2', -1, 'mercadolivre', 'tst_sale');
  assert (select stock from public.products where id = 'tst_a') = 10, 'vender o kit baixa 2 pomadas';
  assert n = 5 and (select stock from public.products where id = 'tst_k') = 5, 'kit recalculado depois da venda';
  perform public.adjust_stock('TST-A', -1, 'venda', null);
  assert (select stock from public.products where id = 'tst_k') = 4, 'vender a avulsa também muda o kit';
  update public.products set stock = 50 where id = 'tst_k';
  assert (select stock from public.products where id = 'tst_k') = 4, 'ninguém digita estoque de kit';
  begin
    insert into public.products (id, sku, name, kit) values ('tst_k2', 'TST-K-K', 'Kit de kit', '[{"sku":"TST-A-K2","qty":2}]');
    assert false, 'kit dentro de kit deveria ser recusado';
  exception when raise_exception then null;
  end;

  -- 3. Anúncios das lojas --------------------------------------------------------------------
  update public.marketplaces set stock_cap = null, stock_reserve = 0, auto_stock = true, enabled = true, api_connected = true where id in ('mercadolivre', 'shopee');
  update public.marketplaces set stock_cap = 8 where id = 'tiktok';
  insert into public.marketplace_listings (id, channel, item_id, sku, title, stock) values
    ('mercadolivre:TST1', 'mercadolivre', 'TST1', 'tst-a', 'Pomada', 9),
    ('mercadolivre:TST2', 'mercadolivre', 'TST2', 'TST-A-K2', 'Kit pomada', 0),
    ('shopee:TST1', 'shopee', 'TST1', 'TST-B', 'Cabo', 5),
    ('shopee:TST9', 'shopee', 'TST9', 'NAO-EXISTE', 'Sem vínculo', 5);
  insert into public.marketplace_listings (id, channel, item_id, sku, title, stock, source) values
    ('tiktok:TST1', 'tiktok', 'TST1', 'TST-A', 'Pomada', 9, 'manual');
  assert (select sync_state = 'ok' and wanted = 9 from public.marketplace_listings where id = 'mercadolivre:TST1'), 'quantidade certa fica ok';
  assert (select sync_state = 'pendente' and wanted = 4 from public.marketplace_listings where id = 'mercadolivre:TST2'), 'kit também tem quantidade certa';
  assert (select sync_state = 'pendente' and wanted = 1 from public.marketplace_listings where id = 'shopee:TST1'), 'loja com mais do que existe entra na fila';
  assert (select sync_state = 'ok' and wanted is null from public.marketplace_listings where id = 'shopee:TST9'), 'anúncio sem vínculo não é mexido';
  assert (select wanted = 8 and sync_state = 'pendente' from public.marketplace_listings where id = 'tiktok:TST1'), 'teto da loja';

  -- 4. Pedido de uma loja: cria a venda, baixa e corrige as outras ----------------------------
  r := public.apply_order('{"channel":"shopee","channel_name":"Shopee","external_id":"TSTPED1","status":"paid","at":"2026-12-31T10:00:00-03:00",
        "items":[{"sku":"TST-B","name":"Cabo","qty":1,"unit_price":24.90,"fees":9.48}]}');
  assert r ->> 'result' = 'created', 'pedido novo';
  assert (select stock from public.products where id = 'tst_b') = 0, 'pedido baixa o estoque';
  assert (select profit = 8.42 and total = 24.90 and stock_applied and fulfillment = 'novo' from public.sales where id = 'shopee_TSTPED1'), 'lucro = preço - custo - taxa';
  assert (select wanted = 0 and sync_state = 'pendente' from public.marketplace_listings where id = 'shopee:TST1'), 'loja marcada para zerar';
  assert (select amount = 15.42 and status = 'previsto' and channel = 'shopee' and entry_date = '2027-01-15' from public.cash_entries where id = 'cx_shopee_TSTPED1'), 'entra no A receber sem a taxa';
  r := public.apply_order('{"channel":"shopee","external_id":"TSTPED1","status":"paid","items":[{"sku":"TST-B","qty":1,"unit_price":24.90}]}');
  assert r ->> 'result' = 'unchanged' and (select stock from public.products where id = 'tst_b') = 0, 'aviso repetido não baixa de novo';

  -- Vendeu sem ter: fica negativo e as lojas mostram zero.
  r := public.apply_order('{"channel":"mercadolivre","external_id":"TSTPED2","status":"paid","items":[{"sku":"TST-B","qty":1,"unit_price":24.90}]}');
  assert (select stock from public.products where id = 'tst_b') = -1, 'vender sem ter aparece como -1';
  assert r -> 'short' = '["TST-B"]'::jsonb, 'avisa que vendeu sem ter: ' || r;
  assert (select wanted from public.marketplace_listings where id = 'shopee:TST1') = 0, 'loja nunca recebe número negativo';

  -- Expedição só anda para a frente.
  r := public.apply_order('{"channel":"shopee","external_id":"TSTPED1","fulfillment":"enviado","tracking":"BR123","items":[]}');
  assert r ->> 'result' = 'updated' and (select fulfillment = 'enviado' and tracking = 'BR123' from public.sales where id = 'shopee_TSTPED1'), 'marca enviado';
  r := public.apply_order('{"channel":"shopee","external_id":"TSTPED1","fulfillment":"separado","items":[]}');
  assert r ->> 'result' = 'unchanged' and (select fulfillment from public.sales where id = 'shopee_TSTPED1') = 'enviado', 'aviso atrasado não volta';

  -- Cancelamento devolve uma vez só.
  r := public.apply_order('{"channel":"mercadolivre","external_id":"TSTPED2","status":"cancelled"}');
  assert r ->> 'result' = 'cancelled' and (select stock from public.products where id = 'tst_b') = 0, 'cancelamento devolve';
  assert not exists (select 1 from public.cash_entries where id = 'cx_mercadolivre_TSTPED2'), 'cancelado sai do A receber';
  r := public.apply_order('{"channel":"mercadolivre","external_id":"TSTPED2","status":"cancelled"}');
  assert r ->> 'result' = 'unchanged' and (select stock from public.products where id = 'tst_b') = 0, 'cancelar de novo não devolve de novo';

  -- Cancelou depois de enviado: a peça está na rua, só volta quando a pessoa confirmar.
  r := public.apply_order('{"channel":"mercadolivre","external_id":"TSTDEV","aliases":["TSTCARRINHO"],"status":"paid","fulfillment":"enviado","items":[{"sku":"TST-A","qty":2,"unit_price":20}]}');
  assert (select stock from public.products where id = 'tst_a') = 7, 'enviado já baixou';
  r := public.apply_order('{"channel":"mercadolivre","external_id":"TSTDEV","status":"cancelled"}');
  assert (r ->> 'returning')::boolean and (select stock from public.products where id = 'tst_a') = 7, 'cancelar o que já saiu não devolve sozinho';
  assert (select status = 'cancelled' and stock_applied from public.sales where id = 'mercadolivre_TSTDEV'), 'fica marcada para conferir';

  -- Venda digitada com o número do carrinho: o pedido da loja reconhece.
  insert into public.sales (id, sale_at, channel, channel_id, external_id, total, fulfillment) values ('tst_carrinho', now(), 'Mercado Livre', 'mercadolivre', 'TSTPACK', 20, 'novo');
  r := public.apply_order('{"channel":"mercadolivre","external_id":"TSTDOPACK","aliases":["TSTPACK"],"status":"paid","fulfillment":"enviado","items":[{"sku":"TST-A","qty":1,"unit_price":20}]}');
  assert r ->> 'result' = 'updated' and r ->> 'sale_id' = 'tst_carrinho' and (select stock from public.products where id = 'tst_a') = 7, 'pedido do carrinho não entra de novo';

  -- A loja que vendeu já baixou o anúncio dela: só as outras precisam ser avisadas.
  update public.marketplace_listings set stock = 7 where id = 'mercadolivre:TST1';
  r := public.apply_order('{"channel":"mercadolivre","external_id":"TSTPROPRIA","status":"paid","items":[{"sku":"TST-A","listing_id":"mercadolivre:TST1","qty":1,"unit_price":20}]}');
  assert (select stock = 6 and wanted = 6 and sync_state = 'ok' from public.marketplace_listings where id = 'mercadolivre:TST1'), 'a loja da venda não recebe a quantidade de volta';
  assert (select stock = 9 and wanted = 6 and sync_state = 'pendente' from public.marketplace_listings where id = 'tiktok:TST1'), 'as outras lojas recebem';
  r := public.apply_order('{"channel":"mercadolivre","external_id":"TSTPROPRIA","status":"cancelled"}');
  perform public.adjust_stock('TST-A', 2, 'ajuste', null);

  -- Pedido com kit + item desconhecido.
  r := public.apply_order('{"channel":"tiktok","external_id":"TSTPED3","status":"paid","items":[{"sku":"TST-A-K2","qty":2,"unit_price":35},{"sku":"XYZ","name":"Outro","qty":1,"unit_price":10}]}');
  assert r -> 'unknown' = '["XYZ"]'::jsonb, 'avisa o SKU desconhecido';
  assert (select stock from public.products where id = 'tst_a') = 5, 'dois kits baixam quatro';
  assert (select profit is null and total = 80 from public.sales where id = 'tiktok_TSTPED3'), 'sem custo conhecido não inventa lucro';

  -- O vínculo feito no ERP vale mais que o SKU que a loja mandou.
  insert into public.marketplace_listings (id, channel, item_id, sku, erp_sku, title, stock)
    values ('tiktok:TST7', 'tiktok', 'TST7', 'SKU-VELHO', 'TST-B', 'Cabo no TikTok', 3);
  update public.products set stock = 5 where id = 'tst_b';
  r := public.apply_order('{"channel":"tiktok","external_id":"TSTPED7","status":"paid","items":[{"sku":"SKU-VELHO","listing_id":"tiktok:TST7","qty":1,"unit_price":25}]}');
  assert r -> 'unknown' = '[]'::jsonb and (select stock from public.products where id = 'tst_b') = 4, 'pedido usa o vínculo do anúncio';
  update public.products set stock = 0 where id = 'tst_b';

  -- Histórico (antes de conectar) entra como venda, sem baixar.
  r := public.apply_order('{"channel":"tiktok","external_id":"TSTPED4","status":"paid","count_stock":false,"items":[{"sku":"TST-A","qty":1,"unit_price":20}]}');
  assert (select stock from public.products where id = 'tst_a') = 5, 'histórico não baixa';
  r := public.apply_order('{"channel":"tiktok","external_id":"TSTPED4","status":"cancelled"}');
  assert (select stock from public.products where id = 'tst_a') = 5, 'histórico cancelado não devolve';
  r := public.apply_order('{"channel":"tiktok","external_id":"TSTPED5","status":"waiting","items":[{"sku":"TST-A","qty":1,"unit_price":20}]}');
  assert r ->> 'result' = 'ignored', 'pedido não pago não entra';

  -- Mesmo pedido já lançado com outro nome (tarefa antiga, à mão): não repete.
  insert into public.sales (id, sale_at, channel, channel_id, external_id, total) values ('up_TSTPED6', now(), 'Shopee', 'shopee', 'TSTPED6', 10);
  insert into public.sales (id, sale_at, channel, channel_id, external_id, total) values ('sh_TSTPED6', now(), 'Shopee', 'shopee', 'TSTPED6', 10);
  assert (select count(*) from public.sales where external_id = 'TSTPED6') = 1, 'pedido repetido com outro id é barrado';

  -- 5. Situação e fila ----------------------------------------------------------------------
  update public.products set situation = 'descontinuado' where id = 'tst_a';
  assert (select bool_and(wanted = 0) from public.marketplace_listings where item_id = 'TST1' and upper(sku) = 'TST-A'), 'descontinuado zera em todas as lojas';
  update public.products set situation = 'ativo' where id = 'tst_a';

  update public.marketplace_listings set next_try_at = now() + interval '1 hour' where item_id not like 'TST%';
  select count(*) into n from public.next_listings_to_push(50) f where f.item_id like 'TST%';
  assert n = 3, 'fila só tem loja conectada (o anúncio digitado do TikTok fica de fora): ' || n;
  select count(*) into n from public.next_listings_to_push(50) f where f.item_id like 'TST%';
  assert n = 0, 'o mesmo anúncio não é pego por dois trabalhadores';
  perform public.listing_pushed('shopee:TST1', 0);
  assert (select sync_state = 'ok' and stock = 0 from public.marketplace_listings where id = 'shopee:TST1'), 'enviado com sucesso';
  perform public.listing_pushed('mercadolivre:TST1', null, 'loja recusou');
  assert (select sync_state = 'pendente' and sync_attempts = 1 and sync_error = 'loja recusou' from public.marketplace_listings where id = 'mercadolivre:TST1'), 'erro fica anotado e tenta de novo';
  for n in 1..5 loop perform public.listing_pushed('mercadolivre:TST1', null, 'loja recusou'); end loop;
  assert (select sync_state from public.marketplace_listings where id = 'mercadolivre:TST1') = 'erro', 'depois de 6 falhas vira erro visível';
  perform public.adjust_stock('TST-A', -1, 'venda', null);
  assert (select sync_state = 'pendente' and sync_attempts = 0 from public.marketplace_listings where id = 'mercadolivre:TST1'), 'nova mudança recomeça as tentativas';

  -- Desconectar a loja mantém a lista para corrigir na mão; conectar troca pela lista da loja.
  update public.marketplaces set api_connected = false where id = 'shopee';
  assert (select source from public.marketplace_listings where id = 'shopee:TST1') = 'manual', 'desconectou vira manual';
  update public.marketplaces set api_connected = true where id = 'shopee';
  assert not exists (select 1 from public.marketplace_listings where id = 'shopee:TST1'), 'conectou limpa os digitados';

  -- 6. Aparelho com tela velha não grava estoque por cima --------------------------------------
  select user_id into v_user from public.erp_members limit 1;
  insert into public.marketplace_listings (id, channel, item_id, sku, title, stock) values ('tiktok:TST8', 'tiktok', 'TST8', null, 'Outro', 1);
  r := public.apply_order('{"channel":"tiktok","external_id":"TSTPED8","status":"paid","items":[{"sku":"","name":"Sem SKU","listing_id":"tiktok:TST8","qty":1,"unit_price":30,"fees":5}]}');
  assert r -> 'unknown' = '["Sem SKU"]'::jsonb, 'item sem SKU fica marcado';
  perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update public.products set stock = 77, price = 21 where id = 'tst_a';
  assert (select stock = 4 and price = 21 from public.products where id = 'tst_a'), 'preço muda, estoque não';
  insert into public.stock_movements (id, product_id, sku, delta, reason, apply) values ('tst_m9', 'tst_a', 'TST-A', -1, 'venda', true);
  assert (select stock from public.products where id = 'tst_a') = 3, 'pela movimentação o aparelho consegue';

  -- Produto novo nasce zerado e recebe a quantidade pela movimentação "inicial" (sem contar em dobro).
  insert into public.products (id, sku, name, stock) values ('tst_n', 'TST-N', 'Novo', 5);
  insert into public.stock_movements (id, product_id, sku, delta, reason) values ('tst_m10', 'tst_n', 'TST-N', 5, 'inicial');
  assert (select stock from public.products where id = 'tst_n') = 5, 'produto novo não conta em dobro';
  -- O mesmo cadastro reenviado (upsert) não zera.
  insert into public.products (id, sku, name, stock) values ('tst_n', 'TST-N', 'Novo nome', 9)
    on conflict (id) do update set name = excluded.name, stock = excluded.stock;
  assert (select stock = 5 and name = 'Novo nome' from public.products where id = 'tst_n'), 'reenvio do cadastro não mexe no estoque';

  -- Item sem SKU: a pessoa liga ao produto e o estoque baixa nessa hora.
  perform public.link_order_item('tiktok_TSTPED8', 0, 'tst-n');
  assert (select stock from public.products where id = 'tst_n') = 4, 'ligar o item baixa o estoque';
  assert (select profit = 25 and items -> 0 ->> 'sku' = 'TST-N' from public.sales where id = 'tiktok_TSTPED8'), 'ligar o item calcula o lucro';
  assert (select sku = 'TST-N' and wanted = 4 from public.marketplace_listings where id = 'tiktok:TST8'), 'o anúncio aprende o vínculo';
  begin
    perform public.link_order_item('tiktok_TSTPED8', 0, 'TST-N');
    assert false, 'não dá para ligar duas vezes';
  exception when raise_exception then null;
  end;

  -- Devolução: volta para o estoque uma vez só, mesmo que dois aparelhos respondam.
  select stock into n from public.products where id = 'tst_a';
  perform public.settle_return('mercadolivre_TSTDEV', true);
  perform public.settle_return('mercadolivre_TSTDEV', true);
  assert (select stock from public.products where id = 'tst_a') = n + 2, 'a peça voltou para o estoque';
  assert (select not stock_applied from public.sales where id = 'mercadolivre_TSTDEV'), 'devolução resolvida';
  update public.sales set stock_applied = true where id = 'mercadolivre_TSTDEV';
  assert (select not stock_applied from public.sales where id = 'mercadolivre_TSTDEV'), 'tela velha não reabre a devolução';
  insert into public.stock_movements (id, product_id, sku, delta, reason, apply) values ('tst_m13', 'tst_a', 'TST-A', -2, 'ajuste', true);

  -- Venda: tela velha não ressuscita cancelada nem volta a expedição.
  update public.sales set status = 'paid' where id = 'mercadolivre_TSTPED2';
  assert (select status from public.sales where id = 'mercadolivre_TSTPED2') = 'cancelled', 'cancelada continua cancelada';
  update public.sales set fulfillment = 'novo', fulfillment_at = null, tracking = null, customer_name = 'Ana' where id = 'shopee_TSTPED1';
  assert (select fulfillment = 'enviado' and tracking = 'BR123' and customer_name = 'Ana' from public.sales where id = 'shopee_TSTPED1'), 'tela velha não volta a expedição';
  update public.sales set items = '[]', total = 1, profit = 0 where id = 'shopee_TSTPED1';
  assert (select total = 24.90 and profit = 8.42 and jsonb_array_length(items) = 1 from public.sales where id = 'shopee_TSTPED1'), 'o que foi vendido não muda';
  update public.sales set fulfillment = 'entregue', fulfillment_at = clock_timestamp() + interval '1 second' where id = 'shopee_TSTPED1';
  assert (select fulfillment from public.sales where id = 'shopee_TSTPED1') = 'entregue', 'mudança nova do aparelho vale';

  -- Pedido digitado na mão que já tinha entrado pela loja: nem a venda nem a baixa entram de novo.
  insert into public.sales (id, sale_at, channel, channel_id, external_id, total, stock_applied)
    values ('tst_manual', now(), 'Shopee', 'shopee', 'TSTPED1', 24.90, true);
  insert into public.stock_movements (id, product_id, sku, delta, reason, ref, apply)
    values ('tst_m11', 'tst_n', 'TST-N', -1, 'venda', 'tst_manual', true);
  assert (select stock from public.products where id = 'tst_n') = 4, 'pedido repetido não baixa de novo';
  assert (select not apply and note like '%já estava no ERP%' from public.stock_movements where id = 'tst_m11'), 'fica anotado no histórico';
  insert into public.sales (id, sale_at, channel, total, stock_applied) values ('tst_loja', now(), 'Loja física', 20, true);
  insert into public.stock_movements (id, product_id, sku, delta, reason, ref, apply)
    values ('tst_m12', 'tst_n', 'TST-N', -1, 'venda', 'tst_loja', true);
  assert (select stock from public.products where id = 'tst_n') = 3, 'venda nova baixa';

  insert into public.push_devices (endpoint, p256dh, auth) values ('https://exemplo/tst', 'x', 'y');
  assert (select count(*) from public.push_devices) = 1, 'aparelho registrado para avisos';
  begin
    perform 1 from public.server_vault;
    assert false, 'o navegador não abre a gaveta do servidor';
  exception when insufficient_privilege then null;
  end;
  insert into public.marketplace_listings (id, channel, item_id, sku, title, stock, source) values ('magalu:TST1', 'magalu', 'TST1', 'TST-A', 'Pomada', 9, 'manual');
  assert (select wanted = 3 from public.marketplace_listings where id = 'magalu:TST1'), 'anúncio digitado também é conferido';
  begin
    insert into public.marketplace_listings (id, channel, item_id, title) values ('magalu:TST2', 'magalu', 'TST2', 'x');
    assert false, 'o navegador só pode criar anúncio digitado';
  exception when insufficient_privilege then null;
  end;
  -- Fotos: dois aparelhos colocam ao mesmo tempo e nada se perde; a primeira vira capa.
  assert (select public.add_product_media('tst-n', '[
    {"url":"https://x/o.jpg","kind":"originais","mime":"image/jpeg"},
    {"url":"https://x/a-g.jpg","kind":"anuncios","mime":"image/jpeg"},
    {"url":"http://x/inseguro.jpg"}]') ->> 'photo_url') = 'https://x/a-g.jpg', 'a capa é a primeira foto de anúncio';
  assert (select public.add_product_media('TST-N', '[{"url":"https://x/a-g.jpg"},{"url":"https://x/b-g.jpg","mime":"image/jpeg"}]') ->> 'count') = '3', 'foto repetida não entra de novo';
  assert (select photo_url = 'https://x/a-g.jpg' and jsonb_array_length(media) = 3 from public.products where id = 'tst_n'), 'a capa não muda sozinha';
  begin
    perform public.add_product_media('NAO-EXISTE', '[]');
    assert false, 'foto de produto que não existe';
  exception when raise_exception then null;
  end;
  update public.products set packaging = '{"ean":"1","lote":"A"}' where id = 'tst_n';
  assert public.merge_product_sheets('[{"sku":"tst-n","packaging":{"ean":"789"}},{"sku":"NAO-EXISTE","packaging":{"ean":"2"}},{"sku":"TST-A","packaging":null}]') = 1, 'só mexe em quem veio';
  assert (select packaging = '{"ean":"789","lote":"A"}'::jsonb from public.products where id = 'tst_n'), 'a ficha junta, não troca';
  assert (public.photo_space() ->> 'bytes') is not null, 'mede o espaço das fotos';

  begin
    perform public.apply_order('{"channel":"x","external_id":"1"}');
    assert false, 'o navegador não pode chamar apply_order';
  exception when insufficient_privilege then null;
  end;
  reset role;

  raise notice 'motor de estoque: todos os testes passaram';
end $$;
