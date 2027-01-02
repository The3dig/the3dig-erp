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
  insert into public.sales (id, sale_at, channel, channel_id, external_id, total, fulfillment, stock_applied) values ('tst_carrinho', now(), 'Mercado Livre', 'mercadolivre', 'TSTPACK', 20, 'novo', true);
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
  assert r ->> 'result' = 'waiting' and not exists (select 1 from public.sales where external_id = 'TSTPED5'), 'pedido não pago não vira venda';
  r := public.apply_order('{"channel":"tiktok","external_id":"TSTPED5","status":"cancelled"}');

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

  -- Desconectar a loja mantém a lista para corrigir na mão; conectar troca os digitados pela lista da loja.
  update public.marketplace_listings set erp_sku = 'TST-B' where id = 'shopee:TST9';
  update public.marketplaces set api_connected = false where id = 'shopee';
  assert (select source from public.marketplace_listings where id = 'shopee:TST1') = 'manual', 'desconectou vira manual';
  insert into public.marketplace_listings (id, channel, item_id, sku, title, source) values ('m_shopee_tst', 'shopee', 'TST1', 'TST-B', 'Digitado', 'manual');
  update public.marketplaces set api_connected = true where id = 'shopee';
  assert not exists (select 1 from public.marketplace_listings where id = 'm_shopee_tst'), 'conectou limpa os digitados';
  assert (select source = 'api' and sku = 'TST-B' from public.marketplace_listings where id = 'shopee:TST9'), 'o vínculo feito à mão continua depois de religar';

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

-- Situações que já enganaram ERP grande: cada uma destas venderia sem ter ou sumiria com uma peça.
do $$
declare
  r jsonb;
  n integer;
  v_user uuid;
  v_far text;
begin
  insert into public.products (id, sku, name, cost, price, stock) values
    ('tsr_a', 'TSR-A', 'Pomada', 5, 20, 3), ('tsr_b', 'TSR-B', 'Bola', 5, 20, 1), ('tsr_c', 'TSR-C', 'Escova', 5, 20, 5);
  insert into public.products (id, sku, name, cost, price, kit) values ('tsr_k', 'TSR-K2', 'Kit 2 pomadas', 10, 35, '[{"sku":"TSR-A","qty":2}]');
  update public.marketplaces set stock_cap = null, stock_reserve = 0, auto_stock = true, enabled = true, api_connected = true where id in ('mercadolivre', 'shopee');
  insert into public.marketplace_listings (id, channel, item_id, sku, title, stock) values
    ('mercadolivre:TSRB', 'mercadolivre', 'TSRB', 'TSR-B', 'Bola', 1), ('shopee:TSRB', 'shopee', 'TSRB', 'TSR-B', 'Bola', 1),
    ('shopee:TSRK', 'shopee', 'TSRK', 'TSR-K2', 'Kit', 1), ('shopee:TSRC', 'shopee', 'TSRC', 'TSR-C', 'Escova', 5);
  update public.marketplace_listings set next_try_at = now() + interval '1 hour' where item_id not like 'TSR%';

  -- A última peça saiu e o aviso do anúncio chega antes do aviso da venda: não pode voltar a ficar à venda.
  update public.marketplace_listings set stock = 0 where id = 'mercadolivre:TSRB';
  assert (select sync_state = 'pendente' and wanted = 1 and next_try_at > now() + interval '4 minutes' from public.marketplace_listings where id = 'mercadolivre:TSRB'), 'espera a venda chegar antes de aumentar';
  assert not exists (select 1 from public.next_listings_to_push(50) f where f.id = 'mercadolivre:TSRB'), 'não aumenta na hora';
  r := public.apply_order('{"channel":"mercadolivre","external_id":"TSR1","status":"paid","items":[{"sku":"TSR-B","listing_id":"mercadolivre:TSRB","qty":1,"unit_price":20}]}');
  assert (select sync_state = 'ok' and stock = 0 and wanted = 0 from public.marketplace_listings where id = 'mercadolivre:TSRB'), 'a venda chegou e a conta fechou';
  assert (select wanted = 0 and sync_state = 'pendente' and next_try_at <= now() from public.marketplace_listings where id = 'shopee:TSRB'), 'baixar nas outras é na hora';

  -- Pix ou boleto ainda não pago: a peça fica reservada nas outras lojas, inclusive a que está dentro do kit.
  r := public.apply_order('{"channel":"mercadolivre","external_id":"TSR2","status":"waiting","items":[{"sku":"TSR-A","qty":2,"unit_price":20},{"sku":"TSR-C","qty":1,"unit_price":20},{"sku":"NAO-EXISTE","qty":1}]}');
  assert (select wanted from public.marketplace_listings where id = 'shopee:TSRK') = 0 and (select wanted from public.marketplace_listings where id = 'shopee:TSRC') = 4, 'peça reservada some das outras lojas';
  assert (select stock = 3 and reserved = 2 from public.products where id = 'tsr_a'), 'mas ainda não baixou';
  r := public.apply_order('{"channel":"mercadolivre","external_id":"TSR2","status":"waiting","items":[{"sku":"TSR-C","qty":1,"unit_price":20}]}');
  assert (select wanted from public.marketplace_listings where id = 'shopee:TSRK') = 1 and (select wanted from public.marketplace_listings where id = 'shopee:TSRC') = 4, 'a reserva acompanha o pedido';
  r := public.apply_order('{"channel":"mercadolivre","external_id":"TSR2","status":"paid","items":[{"sku":"TSR-C","qty":1,"unit_price":20}]}');
  assert (select stock from public.products where id = 'tsr_c') = 4 and (select wanted from public.marketplace_listings where id = 'shopee:TSRC') = 4, 'pagou: a reserva vira baixa, sem contar duas vezes';
  r := public.apply_order('{"channel":"mercadolivre","external_id":"TSR3","status":"waiting","items":[{"sku":"TSR-K2","qty":1,"unit_price":35}]}');
  assert (select wanted from public.marketplace_listings where id = 'shopee:TSRK') = 0, 'kit reserva as peças dele';
  r := public.apply_order('{"channel":"mercadolivre","external_id":"TSR3","status":"cancelled"}');
  assert (select wanted from public.marketplace_listings where id = 'shopee:TSRK') = 1 and (select sum(reserved) from public.products where id like 'tsr%') = 0, 'não pagou: solta';
  -- A loja esqueceu de avisar que o boleto venceu: o relógio solta sozinho.
  r := public.apply_order('{"channel":"mercadolivre","external_id":"TSR3B","at":"2020-01-01T10:00:00-03:00","status":"waiting","items":[{"sku":"TSR-A","qty":1,"unit_price":20}]}');
  assert (select reserved from public.products where id = 'tsr_a') = 1, 'boleto sem resposta';
  delete from erp.holds where ordered_at < now() - interval '7 days';
  perform erp.count_holds();
  assert (select reserved from public.products where id = 'tsr_a') = 0, 'boleto vencido solta a peça';

  -- Outro programa anotou a venda antes, sem baixar: a loja chega depois e a baixa é feita uma vez.
  insert into public.sales (id, sale_at, channel, channel_id, external_id, total, items) values
    ('up_TSR4', now(), 'Mercado Livre', 'mercadolivre', 'TSRPACK4', 20, '[{"productId":"tsr_c","sku":"TSR-C","name":"Escova","qty":1,"unitPrice":20,"cost":5,"fees":4,"profit":11}]');
  r := public.apply_order('{"channel":"mercadolivre","external_id":"TSR4","aliases":["TSRPACK4"],"status":"paid","fulfillment":"separado","items":[{"sku":"TSR-C","qty":1,"unit_price":20}]}');
  assert r ->> 'result' = 'created' and r ->> 'sale_id' = 'up_TSR4', 'assume a venda que já estava anotada';
  assert (select stock from public.products where id = 'tsr_c') = 3 and (select stock_applied and fulfillment = 'separado' from public.sales where id = 'up_TSR4'), 'e baixa o estoque';
  assert (select amount = 16 from public.cash_entries where id = 'cx_up_TSR4'), 'e o dinheiro entra no A receber';
  r := public.apply_order('{"channel":"mercadolivre","external_id":"TSR4","aliases":["TSRPACK4"],"status":"paid","items":[{"sku":"TSR-C","qty":1,"unit_price":20}]}');
  assert r ->> 'result' = 'unchanged' and (select stock from public.products where id = 'tsr_c') = 3, 'uma vez só';

  -- A loja diz que foi cancelado e que o pacote já tinha saído (o aviso de envio se perdeu).
  r := public.apply_order('{"channel":"mercadolivre","external_id":"TSR5","status":"paid","items":[{"sku":"TSR-C","qty":1,"unit_price":20}]}');
  r := public.apply_order('{"channel":"mercadolivre","external_id":"TSR5","status":"cancelled","fulfillment":"enviado"}');
  assert (r ->> 'returning')::boolean and (select stock from public.products where id = 'tsr_c') = 2, 'o que já saiu não volta sozinho';

  -- Trocou o código do produto: anúncio, pedido novo e cancelamento antigo continuam achando ele.
  r := public.apply_order('{"channel":"shopee","external_id":"TSR6","status":"paid","items":[{"sku":"TSR-C","listing_id":"shopee:TSRC","qty":1,"unit_price":20}]}');
  update public.products set sku = 'TSR-NOVO' where id = 'tsr_c';
  assert (select sku = 'TSR-NOVO' and wanted = 1 from public.marketplace_listings where id = 'shopee:TSRC'), 'o anúncio acompanha o código novo';
  r := public.apply_order('{"channel":"shopee","external_id":"TSR7","status":"paid","items":[{"sku":"TSR-C","listing_id":"shopee:TSRC","qty":1,"unit_price":20}]}');
  assert r -> 'unknown' = '[]'::jsonb and (select stock from public.products where id = 'tsr_c') = 0, 'a loja ainda manda o código velho';
  r := public.apply_order('{"channel":"shopee","external_id":"TSR6","status":"cancelled"}');
  assert (select stock from public.products where id = 'tsr_c') = 1, 'cancelar venda antiga devolve a peça';

  -- Loja fora do ar por horas: o erro aparece e o ERP continua tentando.
  update public.marketplace_listings set stock = 9 where id = 'shopee:TSRC';
  for n in 1..40 loop perform public.listing_pushed('shopee:TSRC', null, 'fora do ar'); end loop;
  assert (select sync_state = 'erro' and next_try_at <= now() + interval '1 hour' from public.marketplace_listings where id = 'shopee:TSRC'), 'erro à vista, com hora para tentar de novo';
  update public.marketplace_listings set next_try_at = now() where id = 'shopee:TSRC';
  assert exists (select 1 from public.next_listings_to_push(50) f where f.id = 'shopee:TSRC'), 'não desiste';

  -- Daqui para baixo, pelo aparelho da pessoa.
  r := public.apply_order('{"channel":"mercadolivre","external_id":"TSR8","aliases":["TSRPACK8"],"status":"paid","items":[{"sku":"TSR-A","qty":1,"unit_price":20}]}');
  select user_id into v_user from public.erp_members limit 1;
  perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
  set local role authenticated;

  -- Digitou à mão o número do carrinho de um pedido que já entrou: nem venda, nem baixa, nem dinheiro em dobro.
  insert into public.cash_entries (id, direction, status, amount, description, entry_date) values ('cx_tsr_mao', 'in', 'previsto', 16, 'Venda', current_date);
  insert into public.sales (id, sale_at, channel, channel_id, external_id, total, stock_applied) values ('tsr_mao', now(), 'Mercado Livre', 'mercadolivre', 'TSRPACK8', 20, true);
  insert into public.stock_movements (id, product_id, sku, delta, reason, ref, apply) values ('tsr_m1', 'tsr_a', 'TSR-A', -1, 'venda', 'tsr_mao', true);
  assert (select stock from public.products where id = 'tsr_a') = 2, 'o número do carrinho também é reconhecido';
  assert not exists (select 1 from public.sales where id = 'tsr_mao') and not exists (select 1 from public.cash_entries where id = 'cx_tsr_mao'), 'e não sobra dinheiro em dobro';

  update public.products set reserved = 9, stock = 99 where id = 'tsr_a';
  assert (select reserved = 0 and stock = 2 from public.products where id = 'tsr_a'), 'reserva e estoque não se digitam';

  -- Contagem feita sem internet, que chega depois de uma venda.
  insert into public.stock_movements (id, moved_at, product_id, sku, delta, set_to, reason, apply) values ('tsr_m2', now() - interval '3 hours', 'tsr_a', 'TSR-A', 0, 10, 'inventario', true);
  assert (select stock from public.products where id = 'tsr_a') = 9, 'contou 10 e depois vendeu 1: tem 9';
  insert into public.stock_movements (id, moved_at, product_id, sku, delta, set_to, reason, apply) values ('tsr_m3', now() - interval '4 hours', 'tsr_a', 'TSR-A', 0, 50, 'inventario', true);
  assert (select stock from public.products where id = 'tsr_a') = 9, 'contagem mais velha não apaga a mais nova';

  -- Venda feita em aparelho com o ERP antigo: ele não manda "stock_applied".
  insert into public.sales (id, sale_at, channel, channel_id, external_id, total, items) values
    ('tsr_v2', now(), 'Shopee', 'shopee', 'TSR9', 20, '[{"productId":"tsr_a","sku":"TSR-A","qty":2}]');
  insert into public.stock_movements (id, product_id, sku, delta, reason, ref) values ('tsr_m4', 'tsr_a', 'TSR-A', -2, 'venda', 'tsr_v2');
  assert (select stock_applied from public.sales where id = 'tsr_v2'), 'a venda sabe que segurou as peças';
  -- Kit não se ajusta: quem muda é a peça.
  insert into public.stock_movements (id, product_id, sku, delta, reason) values ('tsr_m5', 'tsr_k', 'TSR-K2', 5, 'ajuste');
  assert (select stock from public.products where id = 'tsr_a') = 7, 'ajuste no kit não mexe nas peças';
  reset role;

  r := public.apply_order('{"channel":"shopee","external_id":"TSR9","status":"paid","items":[{"sku":"TSR-A","qty":2,"unit_price":10}]}');
  assert r ->> 'result' = 'unchanged' and (select stock from public.products where id = 'tsr_a') = 7, 'pedido da loja não baixa de novo';
  r := public.apply_order('{"channel":"shopee","external_id":"TSR9","status":"cancelled"}');
  assert (select stock from public.products where id = 'tsr_a') = 9, 'a loja cancelou: volta';
  set local role authenticated;
  insert into public.stock_movements (id, product_id, sku, delta, reason, ref, apply) values ('tsr_m6', 'tsr_a', 'TSR-A', 2, 'cancelamento', 'tsr_v2', true);
  assert (select stock from public.products where id = 'tsr_a') = 9, 'o aparelho cancelou também: não volta de novo';
  assert (select not apply and note like '%já tinha voltado%' from public.stock_movements where id = 'tsr_m6'), 'e fica explicado no histórico';

  -- Loja corrigida à mão: a venda digitada já baixou o anúncio na própria loja.
  insert into public.marketplace_listings (id, channel, item_id, sku, title, stock, source, synced_at) values
    ('m_tiktok_tsr', 'tiktok', 'TSRT', 'TSR-A', 'Anotado', 8, 'manual', now() - interval '1 hour');
  insert into public.sales (id, sale_at, channel, channel_id, total, stock_applied, items) values
    ('tsr_t1', now(), 'TikTok Shop', 'tiktok', 20, true, '[{"productId":"tsr_a","sku":"TSR-A","qty":2}]'),
    ('tsr_t2', now() - interval '2 days', 'TikTok Shop', 'tiktok', 20, true, '[{"productId":"tsr_a","sku":"TSR-A","qty":5}]');
  assert (select stock from public.marketplace_listings where id = 'm_tiktok_tsr') = 6, 'desconta a venda nova do anúncio anotado, e só ela';
  update public.sales set note = 'enviada de novo', stock_applied = true where id = 'tsr_t1';
  assert (select stock from public.marketplace_listings where id = 'm_tiktok_tsr') = 6, 'reenviar a venda não desconta de novo';
  update public.sales set status = 'cancelled', stock_applied = false where id = 'tsr_t1';
  assert (select stock from public.marketplace_listings where id = 'm_tiktok_tsr') = 8, 'cancelou antes de enviar: a loja repôs';
  insert into public.stock_movements (id, product_id, sku, delta, reason, ref, apply) values ('tsr_m8', 'tsr_a', 'TSR-A', -5, 'venda', 'tsr_t2', true);
  update public.sales set status = 'cancelled' where id = 'tsr_t2';
  assert (select stock = 13 and sync_state = 'pendente' from public.marketplace_listings where id = 'm_tiktok_tsr'), 'devolvida: a loja repôs antes de a peça chegar';
  perform public.settle_return('tsr_t2', true);
  assert (select stock from public.marketplace_listings where id = 'm_tiktok_tsr') = 13, 'a peça chegou: a loja não repõe outra vez';
  insert into public.marketplace_listings (id, channel, item_id, sku, title, stock, source) values
    ('m_tiktok_tsr2', 'tiktok', 'TSRT2', 'TSR-A', 'Anotado de novo', 5, 'manual');
  insert into public.sales (id, sale_at, channel, channel_id, total, stock_applied, items) values
    ('tsr_t3', now(), 'TikTok Shop', 'tiktok', 20, true, '[{"productId":"tsr_a","sku":"TSR-A","qty":1}]');
  assert (select sum(stock) from public.marketplace_listings where id like 'm_tiktok_tsr%') = 18, 'dois anúncios do mesmo produto: a pessoa confere';

  -- Alguém com login mas sem acesso ao ERP.
  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  begin
    insert into public.stock_movements (id, product_id, sku, delta, reason, apply) values ('tsr_m7', 'tsr_k', 'TSR-K2', -1, 'venda', true);
    v_far := 'passou';
  exception when others then v_far := 'barrado';
  end;
  reset role;
  assert v_far = 'barrado' and (select stock from public.products where id = 'tsr_a') = 9, 'quem não é do ERP não mexe no estoque pelo kit';

  raise notice 'motor de estoque: situações difíceis passaram';
end $$;

-- "Não mexer": o anúncio que vende bem fica como está, mesmo com a correção ligada.
do $$
declare
  v_user uuid;
  v_list text[];
  v_far text;
begin
  select user_id into v_user from public.erp_members limit 1;
  insert into public.products (id, sku, name, cost, price, stock) values
    ('tsn_a', 'TSN-A', 'Pomada que vende', 5, 20, 10), ('tsn_b', 'TSN-B', 'Outro produto', 5, 20, 10);
  update public.marketplaces set stock_cap = null, stock_reserve = 0, auto_stock = true, enabled = true, api_connected = true, hands_off = '{}' where id in ('mercadolivre', 'shopee');
  insert into public.marketplace_listings (id, channel, item_id, sku, title, stock) values
    ('mercadolivre:TSN1', 'mercadolivre', 'TSN1', 'tsn-a', 'Pomada', 40),
    ('mercadolivre:TSN2', 'mercadolivre', 'TSN2', 'TSN-B', 'Outro', 40),
    ('shopee:TSN1', 'shopee', 'TSN1', 'TSN-A', 'Pomada', 40);
  assert (select count(*) from public.marketplace_listings where id like '%:TSN%' and sync_state = 'pendente') = 3, 'sem trava, os três seriam corrigidos';

  perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.set_hands_off('mercadolivre', ' tsn-a ', true);
  v_list := public.set_hands_off('mercadolivre', 'TSN-A', true);
  reset role;
  assert v_list = array['TSN-A'], 'travar duas vezes não repete: ' || v_list::text;
  assert (select sync_state = 'ok' and stock = 40 and wanted = 10 from public.marketplace_listings where id = 'mercadolivre:TSN1'), 'travado sai da fila e continua mostrando quanto tem';
  assert (select sync_state from public.marketplace_listings where id = 'mercadolivre:TSN2') = 'pendente', 'os outros da mesma loja continuam sendo corrigidos';

  perform public.adjust_stock('TSN-A', -3, 'venda', null);
  assert (select sync_state = 'ok' and wanted = 7 from public.marketplace_listings where id = 'mercadolivre:TSN1'), 'vendeu em outro lugar: o travado não entra na fila';
  assert (select sync_state = 'pendente' and wanted = 7 from public.marketplace_listings where id = 'shopee:TSN1'), 'e a outra loja recebe a quantidade nova';
  perform public.listing_pushed('mercadolivre:TSN1', null, 'erro antigo');
  insert into public.marketplace_listings (id, channel, item_id, sku, title, stock) values ('mercadolivre:TSN3', 'mercadolivre', 'TSN3', 'TSN-A', 'Anúncio novo', 99);
  update public.marketplace_listings set next_try_at = null where id like '%:TSN%';
  assert not exists (select 1 from public.next_listings_to_push(200) where sku ilike 'TSN-A' and channel = 'mercadolivre'), 'nada do produto travado é mandado, nem anúncio novo';

  update public.products set sku = 'TSN-A9' where id = 'tsn_a';
  assert (select hands_off from public.marketplaces where id = 'mercadolivre') = array['TSN-A9'], 'trocou o código: a trava vai junto';
  assert (select sync_state from public.marketplace_listings where id = 'mercadolivre:TSN1') = 'ok', 'e o anúncio continua travado';

  set local role authenticated;
  v_list := public.set_hands_off('mercadolivre', 'tsn-a9', false);
  reset role;
  assert v_list = '{}'::text[] and (select sync_state from public.marketplace_listings where id = 'mercadolivre:TSN1') = 'pendente', 'soltou: volta a ser corrigido';

  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    perform public.set_hands_off('mercadolivre', 'TSN-B', true);
    v_far := 'passou';
  exception when others then v_far := 'barrado';
  end;
  reset role;
  assert v_far = 'barrado', 'quem não é do ERP não trava nem solta';

  raise notice 'não mexer: testes passaram';
end $$;

-- Controle (20270101120000_controle.sql): papel das fotos, capa e lista do que fazer.
do $$
declare
  r record;
  v_cover text;
  v_user uuid;
  v_far text;
  v_id text;
begin
  perform set_config('request.jwt.claims', '{}', true); -- volta a ser o servidor
  insert into public.products (id, sku, name, media) values
    ('tsc_a', 'TSC-A', 'Controle teste', '[
      {"url":"https://x/o1.jpg","kind":"originais","mime":"image/jpeg"},
      {"url":"https://x/v1.mp4","kind":"anuncios","mime":"video/mp4"},
      {"url":"https://x/g1.jpg","kind":"guardadas"},
      {"url":"","kind":"selecionadas"}]'),
    ('tsc_b', 'TSC-B', 'Sem foto', '{}');
  select * into r from public.product_checklist() where sku = 'TSC-A';
  assert (r.ready, r.waiting, r.kept, r.originals, r.videos) = (0, 0, 1, 1, 1), 'conta cada papel; vídeo marcado como foto conta como vídeo; sem endereço não conta';
  select * into r from public.product_checklist() where sku = 'TSC-B';
  assert (r.ready, r.waiting, r.kept, r.originals, r.videos) = (0, 0, 0, 0, 0), 'produto sem nada aparece zerado';

  v_cover := public.add_product_media('tsc-a', '[{"url":"https://x/o2.jpg","kind":"originais"}]') ->> 'photo_url';
  assert v_cover = 'https://x/o1.jpg', 'sem foto de anúncio, a capa é a que a pessoa tirou';
  v_cover := public.add_product_media('TSC-A', '[{"url":"https://x/a1.jpg","kind":"anuncios"},{"url":"https://x/s1.jpg","kind":"selecionadas"}]') ->> 'photo_url';
  assert v_cover = 'https://x/s1.jpg', 'chegou a foto pronta: ela vira a capa';
  v_cover := public.add_product_media('TSC-A', '[{"url":"https://x/s2.jpg","kind":"selecionadas"}]') ->> 'photo_url';
  assert v_cover = 'https://x/s1.jpg', 'a capa que já vale não troca sozinha';
  select * into r from public.product_checklist() where sku = 'TSC-A';
  assert (r.ready, r.waiting, r.originals) = (2, 1, 2), 'contagem depois de chegar mais foto';

  insert into public.tasks (title, status) values ('  Ligar loja  ', 'feito') returning id into v_id;
  assert (select done_at is not null and who = 'claude' from public.tasks where id = v_id), 'feito ganha data';
  update public.tasks set status = 'falta' where id = v_id;
  assert (select done_at is null from public.tasks where id = v_id), 'reabriu: perde a data';
  begin
    insert into public.tasks (title) values ('   ');
    assert false, 'tarefa sem texto deveria ser recusada';
  exception when check_violation then null;
  end;

  select user_id into v_user from public.erp_members limit 1;
  perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update public.tasks set status = 'fazendo' where id = v_id;
  insert into public.tasks (title, who) values ('Tirar foto', 'voce');
  assert (select count(*) from public.tasks) >= 2, 'membro lê e escreve';
  assert exists (select 1 from public.product_checklist() where sku = 'TSC-A'), 'e vê o controle dos produtos';
  reset role;
  assert (select status from public.tasks where id = v_id) = 'fazendo', 'mudança do membro gravada';

  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.tasks) = 0, 'quem não é do ERP não vê as tarefas';
  assert not exists (select 1 from public.product_checklist()), 'nem o controle dos produtos';
  begin
    insert into public.tasks (title) values ('Invasor');
    v_far := 'passou';
  exception when others then v_far := 'barrado';
  end;
  reset role;
  assert v_far = 'barrado', 'nem escreve';

  raise notice 'controle: testes passaram';
end $$;

-- Taxa certa (20270101200000_taxa_certa.sql): vale a taxa cadastrada até a loja dizer quanto cobrou.
do $$
declare
  r jsonb;
begin
  perform set_config('request.jwt.claims', '{}', true); -- volta a ser o servidor
  insert into public.products (id, sku, name, cost, price, stock) values
    ('tsf_a', 'TSF-A', 'Pomada', 5, 20, 20), ('tsf_b', 'TSF-B', 'Bola', 3, 10, 20);
  update public.marketplaces set commission_pct = 20, fixed_fee = 4, auto_stock = false where id = 'shopee';

  r := public.apply_order('{"channel":"shopee","external_id":"TSF1","status":"paid","items":[{"sku":"TSF-A","qty":2,"unit_price":20,"fees":null},{"sku":"TSF-B","qty":1,"unit_price":10}]}');
  assert r ->> 'result' = 'created' and (select total = 50 and profit = 15 from public.sales where id = 'shopee_TSF1'), 'sem a taxa da loja, vale a cadastrada: 50 - 13 de custo - 22 de taxa';
  assert (select amount = 28 from public.cash_entries where id = 'cx_shopee_TSF1'), 'e o A receber também desconta a taxa';

  r := public.apply_order('{"channel":"shopee","external_id":"TSF1","status":"paid","items":[{"sku":"TSF-B","qty":1,"unit_price":10,"fees":3.25},{"sku":"tsf-a","qty":2,"unit_price":21,"fees":10.50}]}');
  assert r ->> 'result' = 'updated' and (select total = 52 and profit = 25.25 and margin_pct = 48.56 from public.sales where id = 'shopee_TSF1'), 'a loja disse o valor final: a venda usa ele';
  assert (select items -> 0 ->> 'sku' = 'TSF-A' and (items -> 0 ->> 'fees')::numeric = 10.50 and (items -> 0 ->> 'profit')::numeric = 21.50
            and (items -> 1 ->> 'fees')::numeric = 3.25 from public.sales where id = 'shopee_TSF1'), 'cada item com a taxa dele';
  assert (select amount = 38.25 from public.cash_entries where id = 'cx_shopee_TSF1'), 'o A receber acompanha';
  assert (select stock from public.products where id = 'tsf_a') = 18, 'acertar a taxa não mexe no estoque';
  r := public.apply_order('{"channel":"shopee","external_id":"TSF1","status":"paid","items":[{"sku":"TSF-B","qty":1,"unit_price":10,"fees":3.25},{"sku":"TSF-A","qty":2,"unit_price":21,"fees":10.5}]}');
  assert r ->> 'result' = 'unchanged', 'o mesmo valor de novo não muda nada';

  -- Resposta pela metade não estraga o que está certo.
  r := public.apply_order('{"channel":"shopee","external_id":"TSF1","status":"paid","items":[{"sku":"TSF-B","qty":1,"unit_price":10,"fees":9},{"sku":"TSF-A","qty":2,"unit_price":21}]}');
  r := public.apply_order('{"channel":"shopee","external_id":"TSF1","status":"paid","items":[{"sku":"TSF-A","qty":2,"unit_price":21,"fees":9}]}');
  r := public.apply_order('{"channel":"shopee","external_id":"TSF1","status":"paid","items":[{"sku":"TSF-B","qty":2,"unit_price":10,"fees":9},{"sku":"TSF-A","qty":2,"unit_price":21,"fees":9}]}');
  r := public.apply_order('{"channel":"shopee","external_id":"TSF1","status":"paid","items":[]}');
  assert r ->> 'result' = 'unchanged' and (select total = 52 and profit = 25.25 from public.sales where id = 'shopee_TSF1'), 'só acerta quando o pedido vem inteiro';

  -- Dinheiro que já caiu não muda; venda cancelada também não.
  update public.cash_entries set status = 'realizado' where id = 'cx_shopee_TSF1';
  r := public.apply_order('{"channel":"shopee","external_id":"TSF1","status":"paid","items":[{"sku":"TSF-B","qty":1,"unit_price":10,"fees":3},{"sku":"TSF-A","qty":2,"unit_price":21,"fees":10}]}');
  assert (select profit = 26 from public.sales where id = 'shopee_TSF1') and (select amount = 38.25 from public.cash_entries where id = 'cx_shopee_TSF1'), 'o que já foi recebido fica como está';
  r := public.apply_order('{"channel":"shopee","external_id":"TSF1","status":"cancelled"}');
  r := public.apply_order('{"channel":"shopee","external_id":"TSF1","status":"paid","items":[{"sku":"TSF-B","qty":1,"unit_price":10,"fees":1},{"sku":"TSF-A","qty":2,"unit_price":21,"fees":1}]}');
  assert (select status = 'cancelled' and profit = 26 from public.sales where id = 'shopee_TSF1'), 'cancelada fica como está';

  -- Venda digitada à mão, com taxa calculada: a loja conectou depois e trouxe o valor real.
  insert into public.sales (id, sale_at, channel, channel_id, external_id, total, profit, items, stock_applied) values
    ('tsf_mao', now(), 'Shopee', 'shopee', 'TSF2', 20, 7, '[{"productId":"tsf_a","sku":"TSF-A","name":"Pomada","qty":1,"unitPrice":20,"cost":5,"fees":8,"profit":7}]', true);
  r := public.apply_order('{"channel":"shopee","external_id":"TSF2","status":"paid","count_stock":false,"items":[{"sku":"TSF-A","qty":1,"unit_price":20,"fees":6.20}]}');
  assert r ->> 'result' = 'updated' and (select profit = 8.80 and total = 20 from public.sales where id = 'tsf_mao'), 'a venda digitada recebe a taxa real';

  -- Duas linhas iguais e um item que o ERP não conhece.
  r := public.apply_order('{"channel":"shopee","external_id":"TSF3","status":"paid","items":[{"sku":"TSF-B","qty":1,"unit_price":10},{"sku":"TSF-B","qty":1,"unit_price":10},{"sku":"","name":"Sem SKU","qty":1,"unit_price":30}]}');
  r := public.apply_order('{"channel":"shopee","external_id":"TSF3","status":"paid","items":[{"sku":"TSF-B","qty":1,"unit_price":10,"fees":2},{"sku":"TSF-B","qty":1,"unit_price":10,"fees":2.50},{"sku":"","name":"Sem SKU","qty":1,"unit_price":30,"fees":7}]}');
  assert r ->> 'result' = 'updated' and (select profit is null and total = 50 and (items -> 2 ->> 'fees')::numeric = 7
            and (items -> 0 ->> 'fees')::numeric + (items -> 1 ->> 'fees')::numeric = 4.50 from public.sales where id = 'shopee_TSF3'), 'linha repetida recebe a sua, e sem custo conhecido não inventa lucro';
  assert (select amount = 38.50 from public.cash_entries where id = 'cx_shopee_TSF3'), 'o A receber soma tudo';

  raise notice 'taxa certa: testes passaram';
end $$;

-- Marcas (20270101230000_marcas.sql): em quais lojas o anúncio já está perfeito.
do $$
declare
  v_user uuid;
  v_far text;
  v_at timestamptz;
begin
  perform set_config('request.jwt.claims', '{}', true); -- volta a ser o servidor
  insert into public.products (id, sku, name) values ('tsm_a', 'TSM-A', 'Marca teste');
  insert into public.listing_marks (product_id, channel, state, marked_at) values ('tsm_a', 'tiktok', 'perfeito', '2020-01-01') returning marked_at into v_at;
  assert v_at > now() - interval '1 day', 'a data é a do banco, não a do aparelho';
  insert into public.listing_marks (product_id, channel, state, note) values ('tsm_a', 'tiktok', 'arrumar', 'falta o vídeo')
    on conflict (product_id, channel) do update set state = excluded.state, note = excluded.note;
  assert (select (state, note) = ('arrumar', 'falta o vídeo') from public.listing_marks where product_id = 'tsm_a'), 'uma marca por produto e loja';
  begin
    insert into public.listing_marks (product_id, channel, state) values ('tsm_a', 'shopee', 'ótimo');
    assert false, 'marca desconhecida deveria ser recusada';
  exception when check_violation then null;
  end;

  select user_id into v_user from public.erp_members limit 1;
  perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into public.listing_marks (product_id, channel, state) values ('tsm_a', 'magalu', 'naopode');
  update public.listing_marks set state = 'perfeito', note = '' where product_id = 'tsm_a' and channel = 'tiktok';
  assert (select count(*) from public.listing_marks where product_id = 'tsm_a') = 2, 'membro lê e escreve';
  delete from public.listing_marks where product_id = 'tsm_a' and channel = 'magalu';
  reset role;
  assert (select string_agg(channel || ' ' || state, ',') from public.listing_marks where product_id = 'tsm_a') = 'tiktok perfeito', 'e tira a marca';

  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.listing_marks) = 0, 'quem não é do ERP não vê as marcas';
  begin
    insert into public.listing_marks (product_id, channel, state) values ('tsm_a', 'shopee', 'perfeito');
    v_far := 'passou';
  exception when others then v_far := 'barrado';
  end;
  reset role;
  assert v_far = 'barrado', 'nem escreve';

  perform set_config('request.jwt.claims', '{}', true);
  delete from public.products where id = 'tsm_a';
  assert not exists (select 1 from public.listing_marks where product_id = 'tsm_a'), 'apagou o produto: a marca vai junto';

  raise notice 'marcas: testes passaram';
end $$;

-- Vigia (20270102000000_vigia.sql): o que as lojas estão pedindo. A pessoa só consegue dizer "já vi".
do $$
declare
  v_user uuid;
  v_done text := '';
begin
  perform set_config('request.jwt.claims', '{}', true); -- volta a ser o servidor
  insert into public.store_warnings (id, channel, kind, title, until, link) values
    ('shopee:teste:1', 'shopee', 'anuncio', 'Anúncio parado', now() + interval '1 day', 'https://seller.shopee.com.br/');
  begin
    insert into public.store_warnings (id, channel, kind, title, link) values ('shopee:teste:2', 'shopee', 'anuncio', 'Anúncio parado', 'javascript:alert(1)');
    assert false, 'endereço que não é https deveria ser recusado';
  exception when check_violation then null;
  end;

  select user_id into v_user from public.erp_members limit 1;
  perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update public.store_warnings set seen_at = now() where id = 'shopee:teste:1';
  assert (select seen_at is not null from public.store_warnings where id = 'shopee:teste:1'), 'membro lê e diz "já vi"';
  begin
    update public.store_warnings set title = 'outro' where id = 'shopee:teste:1';
    v_done := v_done || 'mudar ';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.store_warnings (id, channel, kind, title) values ('shopee:teste:3', 'shopee', 'anuncio', 'Anúncio parado');
    v_done := v_done || 'criar ';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.store_warnings where id = 'shopee:teste:1';
    v_done := v_done || 'apagar';
  exception when insufficient_privilege then null;
  end;
  reset role;
  assert v_done = '', 'o resto é só do servidor, mas o membro conseguiu ' || v_done;

  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.store_warnings) = 0, 'quem não é do ERP não vê os avisos';
  update public.store_warnings set seen_at = null where id = 'shopee:teste:1';
  reset role;
  assert (select seen_at is not null from public.store_warnings where id = 'shopee:teste:1'), 'nem mexe neles';

  perform set_config('request.jwt.claims', '{}', true);
  delete from public.store_warnings where id = 'shopee:teste:1';
  raise notice 'vigia: testes passaram';
end $$;
