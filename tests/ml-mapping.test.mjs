import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildItemUpdate,
  diffForPush,
  extractSku,
  listingRowsFromItem,
  saleFromOrder
} from '../supabase/functions/_shared/ml-mapping.js';

test('SKU: atributo SELLER_SKU tem prioridade sobre seller_custom_field', () => {
  assert.equal(extractSku({ seller_custom_field: 'OLD', attributes: [{ id: 'SELLER_SKU', value_name: 'NEW' }] }), 'NEW');
  assert.equal(extractSku({ seller_custom_field: 'CF-1', attributes: [] }), 'CF-1');
  assert.equal(extractSku({}), '');
});

test('anúncio com variações vira uma linha por variação', () => {
  const rows = listingRowsFromItem({
    id: 'MLB1', title: 'Camiseta', price: 50, status: 'active',
    variations: [
      { id: 11, price: 50, available_quantity: 3, attribute_combinations: [{ value_name: 'P' }], attributes: [{ id: 'SELLER_SKU', value_name: 'CAM-P' }] },
      { id: 12, price: 50, available_quantity: 0, attribute_combinations: [{ value_name: 'M' }], seller_custom_field: 'CAM-M' }
    ]
  });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].id, 'mercadolivre:MLB1:11');
  assert.equal(rows[0].sku, 'CAM-P');
  assert.equal(rows[0].title, 'Camiseta — P');
  assert.equal(rows[1].sku, 'CAM-M');
  assert.equal(rows[1].stock, 0);
});

test('pedido vira venda com custo, tarifa do ML e lucro', () => {
  const products = new Map([['FUT-APT-001', { id: 'p1', sku: 'FUT-APT-001', name: 'Apito', cost: 3.99, extra_cost: 1 }]]);
  const { sale, unknown } = saleFromOrder({
    id: 2000001, status: 'paid', date_created: '2026-12-19T10:00:00.000-03:00', date_closed: '2026-12-19T10:01:00.000-03:00',
    order_items: [{ item: { id: 'MLB9', title: 'Apito ML', seller_sku: 'fut-apt-001' }, quantity: 2, unit_price: 19.9, sale_fee: 2.39 }]
  }, products, new Map());
  assert.deepEqual(unknown, []);
  assert.equal(sale.id, 'ml_2000001');
  assert.equal(sale.total, 39.8);
  assert.equal(sale.items[0].cost, 9.98);
  assert.equal(sale.items[0].fees, 4.78);
  assert.equal(sale.profit, 25.04);
  assert.equal(sale.items[0].productId, 'p1');
});

test('pedido de anúncio sem SKU usa o vínculo do anúncio; sem produto, lucro fica em branco', () => {
  const products = new Map([['X-1', { id: 'p1', sku: 'X-1', name: 'X', cost: 5 }]]);
  const listing = new Map([['MLB5', 'X-1']]);
  const linked = saleFromOrder({ id: 1, status: 'paid', date_created: 'x', order_items: [{ item: { id: 'MLB5' }, quantity: 1, unit_price: 20, sale_fee: 3 }] }, products, listing);
  assert.equal(linked.sale.profit, 12);
  const orphan = saleFromOrder({ id: 2, status: 'paid', date_created: 'x', order_items: [{ item: { id: 'MLB7', title: 'Sem vínculo' }, quantity: 1, unit_price: 20 }] }, products, listing);
  assert.equal(orphan.sale.profit, null);
  assert.deepEqual(orphan.unknown, ['MLB7']);
});

test('envio: compara estoque e (opcional) preço; ignora Full e encerrados', () => {
  const listings = [
    { id: 'l1', channel: 'mercadolivre', item_id: 'MLB1', sku: 'A', stock: 3, price: 20, status: 'active' },
    { id: 'l2', channel: 'mercadolivre', item_id: 'MLB2', sku: 'B', stock: 5, price: 30, status: 'active' },
    { id: 'l3', channel: 'mercadolivre', item_id: 'MLB3', sku: 'C', stock: 1, price: 10, status: 'active', fulfillment: true },
    { id: 'l4', channel: 'mercadolivre', item_id: 'MLB4', sku: 'A', stock: 1, price: 20, status: 'closed' }
  ];
  const products = [
    { sku: 'a', stock: 7, channel_prices: { mercadolivre: { price: 24.9 } } },
    { sku: 'B', stock: 5, channel_prices: {} },
    { sku: 'C', stock: 9, channel_prices: {} }
  ];
  const onlyStock = diffForPush(listings, products, { includePrices: false });
  assert.deepEqual(onlyStock.map((c) => c.listingId), ['l1']);
  assert.deepEqual(onlyStock[0].stock, { from: 3, to: 7 });
  assert.equal(onlyStock[0].price, undefined);
  const withPrice = diffForPush(listings, products, { includePrices: true });
  assert.deepEqual(withPrice[0].price, { from: 20, to: 24.9 });
});

test('atualização com variações manda TODAS as variações (as ausentes seriam apagadas no ML)', () => {
  const body = buildItemUpdate(
    { variations: [{ id: 11, available_quantity: 3 }, { id: 12, available_quantity: 4 }] },
    [{ variationId: '12', stock: { from: 4, to: 9 } }]
  );
  assert.deepEqual(body, { variations: [{ id: 11, available_quantity: 3 }, { id: 12, available_quantity: 9 }] });
  assert.deepEqual(buildItemUpdate({ variations: [] }, [{ stock: { from: 1, to: 2 }, price: { from: 10, to: 12 } }]), { available_quantity: 2, price: 12 });
});
