/* The3dig ERP — sincronização com o Supabase (REST + Realtime).
 *
 * Como funciona:
 *  - Toda requisição usa o token do usuário logado (RLS no banco).
 *  - Guardamos uma "impressão digital" de cada linha que o banco já tem.
 *    No envio, só vão as linhas novas/alteradas; linhas que sumiram do
 *    aparelho são apagadas no banco (exclusões propagam).
 *  - Ao puxar, o banco é a fonte da verdade e as impressões são refeitas.
 */
(function () {
  'use strict';

  const HASHES_KEY = 'the3dig.sync.hashes.v2';
  const PENDING_KEY = 'the3dig.sync.pending';
  const BUCKET = 'cash-receipts';
  const STORAGE_PREFIX = 'storage:';
  // Proteção: se um envio for apagar muita coisa de uma vez, algo está errado
  // (ex.: dados locais corrompidos). Nesse caso não apaga nada.
  const MAX_DELETE_RATIO = 0.3;
  const MAX_DELETE_FREE = 5;

  function Store() { return window.ERP.Store; }
  function Auth() { return window.ERP.Auth; }

  function config() {
    const cfg = window.ERP_CONFIG || {};
    const url = String(cfg.supabaseUrl || '').trim().replace(/\/$/, '');
    const key = String(cfg.supabasePublishableKey || '').trim();
    if (!/^https:\/\//i.test(url) || !key) return null;
    return { url, key };
  }

  async function authHeaders() {
    const cfg = config();
    if (!cfg) throw new Error('Supabase não configurado (assets/js/config.js).');
    const token = Auth() ? await Auth().getAccessToken() : null;
    if (!token) {
      const error = new Error('Faça login para sincronizar.');
      error.code = 'not-authenticated';
      throw error;
    }
    return { cfg, headers: { apikey: cfg.key, Authorization: `Bearer ${token}` } };
  }

  async function request(path, options) {
    const { cfg, headers } = await authHeaders();
    const opts = options || {};
    const response = await fetch(`${cfg.url}/rest/v1/${path}`, {
      ...opts,
      headers: { ...headers, 'Content-Type': 'application/json', ...(opts.headers || {}) }
    });
    if (!response.ok) {
      const text = await response.text();
      const error = new Error(`Supabase ${response.status}: ${text || response.statusText}`);
      error.status = response.status;
      throw error;
    }
    if (response.status === 204) return null;
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  }

  async function fetchAll(table, order) {
    const pageSize = 1000;
    let from = 0;
    const out = [];
    for (;;) {
      const rows = await request(`${table}?select=*&order=${order}`, {
        method: 'GET',
        headers: { Range: `${from}-${from + pageSize - 1}`, 'Range-Unit': 'items' }
      });
      if (!Array.isArray(rows)) break;
      out.push(...rows);
      if (rows.length < pageSize) break;
      from += pageSize;
    }
    return out;
  }

  /* ----------------------- impressões digitais ----------------------- */

  function fingerprint(row) {
    const text = JSON.stringify(row);
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < text.length; i += 1) {
      const c = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619);
      h2 = Math.imul(h2 ^ c, 2246822519);
    }
    return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36) + ':' + text.length;
  }

  function readHashes() {
    try {
      const parsed = JSON.parse(window.localStorage.getItem(HASHES_KEY) || 'null');
      if (parsed && typeof parsed === 'object') return parsed;
    } catch (error) { /* ignore */ }
    return null;
  }

  function writeHashes(hashes) {
    try { window.localStorage.setItem(HASHES_KEY, JSON.stringify(hashes)); } catch (error) { /* ignore */ }
  }

  function hashesFor(rows) {
    const out = {};
    rows.forEach((row) => { out[row.id] = fingerprint(row); });
    return out;
  }

  function hasPendingPush() {
    try { return window.localStorage.getItem(PENDING_KEY) === '1'; } catch (error) { return false; }
  }

  function setPendingPush(value) {
    try {
      if (value) window.localStorage.setItem(PENDING_KEY, '1');
      else window.localStorage.removeItem(PENDING_KEY);
    } catch (error) { /* ignore */ }
  }

  /* ------------------------- mapeamento ------------------------- */

  function productRow(product) {
    return {
      id: product.id,
      sku: product.sku,
      name: product.name,
      cost: Number(product.cost || 0),
      extra_cost: Number(product.extraCost || 0),
      price: Number(product.price || 0),
      stock: Number(product.stock || 0),
      min_stock: Number(product.minStock || 0),
      competition_price: product.competitionPrice == null ? null : Number(product.competitionPrice),
      competition_url: product.competitionUrl || '',
      channel: product.channel || 'mercadolivre',
      channel_prices: Store().channelPricesFor ? Store().channelPricesFor(product) : (product.channelPrices || {}),
      media: product.media || {},
      demo: product.demo === true,
      created_at: product.createdAt || new Date().toISOString()
    };
  }

  function productFromRow(row) {
    return {
      id: row.id,
      sku: row.sku,
      name: row.name,
      cost: Number(row.cost || 0),
      extraCost: Number(row.extra_cost || 0),
      price: Number(row.price || 0),
      stock: Number(row.stock || 0),
      minStock: Number.isFinite(Number(row.min_stock)) ? Math.max(0, Math.floor(Number(row.min_stock))) : 0,
      competitionPrice: row.competition_price == null ? null : Number(row.competition_price),
      competitionUrl: row.competition_url || '',
      channel: row.channel || 'mercadolivre',
      channelPrices: row.channel_prices && typeof row.channel_prices === 'object' ? row.channel_prices : {},
      media: row.media && typeof row.media === 'object' ? row.media : {},
      demo: row.demo === true,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  function cashRow(entry) {
    return {
      id: entry.id,
      direction: entry.direction === 'out' ? 'out' : 'in',
      status: entry.status === 'previsto' ? 'previsto' : 'realizado',
      amount: Number(entry.amount || 0),
      description: entry.description || '',
      channel: entry.channel || null,
      category: entry.category || 'Outros',
      entry_date: entry.entryDate || null,
      note: entry.note || '',
      receipt_url: entry.receiptUrl || null,
      receipt_name: entry.receiptName || null,
      created_at: entry.createdAt || new Date().toISOString()
    };
  }

  function cashFromRow(row) {
    return {
      id: row.id,
      direction: row.direction,
      status: row.status,
      amount: Number(row.amount || 0),
      description: row.description || '',
      channel: row.channel || null,
      category: row.category || 'Outros',
      entryDate: row.entry_date,
      note: row.note || '',
      receiptUrl: row.receipt_url || '',
      receiptName: row.receipt_name || '',
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  function saleRow(sale) {
    return {
      id: sale.id,
      sale_at: sale.at,
      channel: sale.channel || null,
      channel_id: sale.channelId || null,
      items: sale.items || [],
      total: Number(sale.total || 0),
      profit: sale.profit == null ? null : Number(sale.profit),
      margin_pct: sale.marginPct == null ? null : Number(sale.marginPct),
      status: sale.status === 'cancelled' ? 'cancelled' : 'paid',
      external_id: sale.externalId || null,
      note: sale.note || null,
      fulfillment: sale.fulfillment || 'novo',
      fulfillment_at: sale.fulfillmentAt || null,
      tracking: sale.tracking || null,
      customer_id: sale.customerId || null,
      customer_name: sale.customerName || null,
      demo: sale.demo === true
    };
  }

  function saleFromRow(row) {
    return {
      id: row.id,
      at: row.sale_at,
      channel: row.channel,
      channelId: row.channel_id,
      items: Array.isArray(row.items) ? row.items : [],
      total: Number(row.total || 0),
      profit: row.profit == null ? null : Number(row.profit),
      marginPct: row.margin_pct == null ? null : Number(row.margin_pct),
      status: row.status,
      externalId: row.external_id,
      note: row.note || '',
      fulfillment: row.fulfillment,
      fulfillmentAt: row.fulfillment_at,
      tracking: row.tracking || '',
      customerId: row.customer_id,
      customerName: row.customer_name || '',
      demo: row.demo === true
    };
  }

  // Só o que o ERP controla. Conexão/conta/erros são gravados pelas Edge Functions.
  function marketplaceRow(id, cfg) {
    return {
      id,
      enabled: cfg.enabled === true,
      commission_pct: Number((cfg.fees && cfg.fees.commissionPct) || 0),
      fixed_fee: Number((cfg.fees && cfg.fees.fixedFee) || 0)
    };
  }

  // Mapeamento simples camelCase <-> snake_case para as tabelas novas.
  function mapper(fields) {
    const snake = (k) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
    return {
      toRow(item) {
        const row = {};
        fields.forEach((k) => {
          const v = item[k];
          row[snake(k)] = v === undefined || v === '' ? null : v;
        });
        return row;
      },
      fromRow(row) {
        const item = {};
        fields.forEach((k) => {
          const v = row[snake(k)];
          if (v !== null && v !== undefined) item[k] = v;
        });
        return item;
      }
    };
  }

  const MAPS = {
    stock_movements: mapper(['id', 'at', 'productId', 'sku', 'name', 'delta', 'before', 'after', 'reason', 'ref', 'note']),
    customers: mapper(['id', 'name', 'doc', 'phone', 'email', 'city', 'note', 'createdAt']),
    suppliers: mapper(['id', 'name', 'doc', 'phone', 'email', 'contact', 'leadTimeDays', 'note', 'createdAt']),
    purchases: mapper(['id', 'number', 'supplierId', 'supplierName', 'status', 'items', 'freight', 'subtotal', 'total',
      'expectedAt', 'receivedAt', 'nfeKey', 'note', 'createdAt'])
  };
  // Colunas que existem no banco com nome diferente.
  const movementToRow = (m) => {
    const row = MAPS.stock_movements.toRow(m);
    row.moved_at = row.at; delete row.at;
    row.qty_before = row.before; delete row.before;
    row.qty_after = row.after; delete row.after;
    return row;
  };
  const movementFromRow = (r) => MAPS.stock_movements.fromRow({ ...r, at: r.moved_at, before: r.qty_before, after: r.qty_after });

  const TABLES = {
    products: {
      local: () => Store().state.products.map(productRow),
      conflict: 'id'
    },
    cash_entries: {
      local: () => (Store().state.cashEntries || []).map(cashRow),
      conflict: 'id'
    },
    sales: {
      local: () => Store().state.sales.map(saleRow),
      conflict: 'id'
    },
    marketplaces: {
      local: () => Object.entries(Store().state.marketplaces).map(([id, cfg]) => marketplaceRow(id, cfg)),
      conflict: 'id',
      noDelete: true
    },
    // Kardex é só de inclusão: o aparelho guarda as mais recentes, o banco guarda tudo.
    stock_movements: {
      local: () => (Store().state.movements || []).map(movementToRow),
      fromRow: movementFromRow,
      replace: (items) => Store().replaceMovements(items),
      order: 'moved_at.desc',
      conflict: 'id',
      // Histórico não pode ser alterado: insere ignorando o que já existe (não exige UPDATE).
      prefer: 'resolution=ignore-duplicates,return=minimal',
      noDelete: true,
      optional: true
    },
    customers: {
      local: () => (Store().state.customers || []).map(MAPS.customers.toRow),
      fromRow: MAPS.customers.fromRow,
      replace: (items) => Store().replaceCustomers(items),
      order: 'name.asc',
      conflict: 'id',
      optional: true
    },
    suppliers: {
      local: () => (Store().state.suppliers || []).map(MAPS.suppliers.toRow),
      fromRow: MAPS.suppliers.fromRow,
      replace: (items) => Store().replaceSuppliers(items),
      order: 'name.asc',
      conflict: 'id',
      optional: true
    },
    purchases: {
      local: () => (Store().state.purchases || []).map(MAPS.purchases.toRow),
      fromRow: MAPS.purchases.fromRow,
      replace: (items) => Store().replacePurchases(items),
      order: 'created_at.desc',
      conflict: 'id',
      optional: true
    }
  };

  // Tabela ainda não criada no banco (migração não rodada): ignora em vez de travar a sync.
  function isMissingTable(error) {
    return error && (error.status === 404 || /PGRST205|42P01/.test(String(error.message)));
  }

  /* --------------------------- envio --------------------------- */

  async function pushTable(name, known) {
    const spec = TABLES[name];
    const rows = spec.local();
    const before = known || {};
    const changed = rows.filter((row) => before[row.id] !== fingerprint(row));

    // Aparelho que nunca sincronizou nesta versão: casa produtos pelo SKU
    // (versões antigas trocavam o id local a cada leitura).
    const conflict = !known && name === 'products' ? 'sku' : spec.conflict;
    if (changed.length) {
      const send = (rows) => request(`${name}?on_conflict=${conflict}`, {
        method: 'POST',
        headers: { Prefer: spec.prefer || 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(rows)
      });
      try {
        await send(changed);
      } catch (error) {
        // Banco sem a coluna "media" (migração 20261221 ainda não rodada): envia sem ela.
        if (name !== 'products' || !/media/.test(String(error.message))) throw error;
        console.warn('[sync] coluna products.media ausente; rode a migração de mídia.');
        await send(changed.map(({ media, ...rest }) => rest));
      }
    }

    let deleted = 0;
    if (!spec.noDelete) {
      const localIds = new Set(rows.map((row) => row.id));
      const gone = Object.keys(before).filter((id) => !localIds.has(id));
      const knownCount = Object.keys(before).length;
      const tooMany = gone.length > MAX_DELETE_FREE && gone.length > knownCount * MAX_DELETE_RATIO;
      if (gone.length && tooMany) {
        console.warn(`[sync] ${name}: ${gone.length} exclusões bloqueadas por segurança.`);
      } else {
        for (let i = 0; i < gone.length; i += 100) {
          const chunk = gone.slice(i, i + 100).map((id) => `"${String(id).replace(/"/g, '')}"`).join(',');
          await request(`${name}?id=in.(${encodeURIComponent(chunk)})`, { method: 'DELETE' });
        }
        deleted = gone.length;
      }
    }
    return { sent: changed.length, deleted, hashes: hashesFor(rows) };
  }

  // Primeiro envio de um aparelho (sem impressões): só insere/atualiza, nunca apaga.
  async function pushAll() {
    const hashes = readHashes() || {};
    const result = {};
    for (const name of Object.keys(TABLES)) {
      let out;
      try {
        out = await pushTable(name, hashes[name]);
      } catch (error) {
        if (TABLES[name].optional && isMissingTable(error)) continue;
        throw error;
      }
      hashes[name] = out.hashes;
      result[name] = out.sent;
      result[`${name}Deleted`] = out.deleted;
    }
    writeHashes(hashes);
    await request('sync_meta?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([{ id: 'the3dig', last_push: new Date().toISOString() }])
    }).catch(() => {});
    return {
      products: result.products,
      sales: result.sales,
      cash: result.cash_entries,
      marketplaces: result.marketplaces,
      deleted: (result.productsDeleted || 0) + (result.cash_entriesDeleted || 0) + (result.salesDeleted || 0)
    };
  }

  /* --------------------------- leitura --------------------------- */

  async function pullAll() {
    const [productRows, cashRows, saleRows, marketRows] = await Promise.all([
      fetchAll('products', 'sku.asc'),
      fetchAll('cash_entries', 'entry_date.desc'),
      fetchAll('sales', 'sale_at.desc'),
      fetchAll('marketplaces', 'id.asc')
    ]);

    const hashes = readHashes() || {};
    const firstSync = !readHashes();
    const store = Store();

    // Banco com qualquer dado é a fonte da verdade (aparelho novo não envia dados de demonstração).
    // Banco totalmente vazio na primeira sync: preserva o local, que será enviado no próximo push.
    const remoteHasData = productRows.length > 0 || cashRows.length > 0 || saleRows.length > 0;
    const authoritative = remoteHasData || !firstSync;
    if (authoritative) {
      store.replaceProducts(productRows.map(productFromRow));
      hashes.products = hashesFor(TABLES.products.local());
    }
    if (authoritative) {
      store.replaceCashEntries(cashRows.map(cashFromRow));
      hashes.cash_entries = hashesFor(TABLES.cash_entries.local());
    }
    if (authoritative) {
      store.replaceSales(saleRows.map(saleFromRow));
      hashes.sales = hashesFor(TABLES.sales.local());
    }
    if (marketRows.length) {
      store.applyRemoteMarketplaces(marketRows);
      hashes.marketplaces = hashesFor(TABLES.marketplaces.local());
    }
    // Tabelas novas (kardex, clientes, fornecedores, compras).
    for (const name of Object.keys(TABLES).filter((n) => TABLES[n].replace)) {
      const spec = TABLES[name];
      let rows;
      try {
        rows = await fetchAll(name, spec.order);
      } catch (error) {
        if (spec.optional && isMissingTable(error)) continue;
        throw error;
      }
      if (!authoritative && !rows.length) continue;
      if (spec.noDelete) {
        // Junta o que veio do banco com o que ainda não subiu.
        const remoteIds = new Set(rows.map((r) => r.id));
        const localOnly = spec.local().filter((r) => !remoteIds.has(r.id));
        spec.replace([...localOnly, ...rows].map(spec.fromRow));
        hashes[name] = hashesFor(spec.local().filter((r) => remoteIds.has(r.id)));
      } else {
        spec.replace(rows.map(spec.fromRow));
        hashes[name] = hashesFor(spec.local());
      }
    }
    writeHashes(hashes);
    return { products: productRows.length, cash: cashRows.length, sales: saleRows.length };
  }

  // Compatibilidade com os botões manuais do ERP.
  async function pullProducts() {
    const result = await pullAll();
    return { ok: true, added: result.products, updated: 0, errors: [] };
  }

  async function testConnection() {
    await request('products?select=id&limit=1', { method: 'GET' });
    return true;
  }

  /* --------------------------- anexos --------------------------- */

  async function uploadCashReceipt(file, entryId) {
    const { cfg, headers } = await authHeaders();
    const safeName = String((file && file.name) || 'anexo')
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .slice(0, 80) || 'anexo';
    const rawPath = `cash/${entryId || 'novo'}/${Date.now()}-${safeName}`;
    const encodedPath = rawPath.split('/').map(encodeURIComponent).join('/');
    const response = await fetch(`${cfg.url}/storage/v1/object/${BUCKET}/${encodedPath}`, {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': (file && file.type) || 'application/octet-stream',
        'x-upsert': 'true'
      },
      body: file
    });
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Falha no envio do anexo (${response.status}): ${text || response.statusText}`);
    }
    return { url: `${STORAGE_PREFIX}${rawPath}`, name: String((file && file.name) || safeName), path: rawPath };
  }

  // Aceita o formato novo ("storage:cash/...") e as URLs públicas antigas.
  function receiptPath(value) {
    const text = String(value || '');
    if (text.indexOf(STORAGE_PREFIX) === 0) return text.slice(STORAGE_PREFIX.length);
    const marker = `/storage/v1/object/public/${BUCKET}/`;
    const at = text.indexOf(marker);
    if (at >= 0) return text.slice(at + marker.length).split('/').map(decodeURIComponent).join('/');
    return null;
  }

  async function receiptSignedUrl(value) {
    const path = receiptPath(value);
    if (!path) return value || null;
    const sb = Auth() && Auth().client;
    if (!sb) throw new Error('Faça login para abrir o anexo.');
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(path, 300);
    if (error) throw error;
    return data.signedUrl;
  }

  /* --------------------------- tempo real --------------------------- */

  let realtimeChannel = null;

  function startRealtime(onChange) {
    const sb = Auth() && Auth().client;
    if (!sb) return false;
    if (realtimeChannel) {
      sb.removeChannel(realtimeChannel);
      realtimeChannel = null;
    }
    realtimeChannel = sb.channel('the3dig-live');
    ['products', 'sales', 'marketplaces', 'cash_entries', 'marketplace_listings', 'stock_movements', 'purchases'].forEach((table) => {
      realtimeChannel.on('postgres_changes', { event: '*', schema: 'public', table }, (payload) => {
        if (typeof onChange === 'function') onChange(table, payload);
      });
    });
    realtimeChannel.subscribe();
    return true;
  }

  /* --------------------------- automático --------------------------- */

  let pushInFlight = false;
  let lastLocalChangeAt = 0;

  function friendly(error) {
    return {
      ok: false,
      reason: error && error.code === 'not-authenticated' ? 'not-authenticated' : 'offline',
      status: error && error.status,
      error: error && error.message
    };
  }

  async function autoPush() {
    if (!config()) return { ok: false, reason: 'not-configured' };
    if (pushInFlight) {
      setPendingPush(true);
      return { ok: true, skipped: true };
    }
    pushInFlight = true;
    lastLocalChangeAt = Date.now();
    try {
      const sent = await pushAll();
      setPendingPush(false);
      return { ok: true, sent };
    } catch (error) {
      setPendingPush(true);
      return friendly(error);
    } finally {
      pushInFlight = false;
      lastLocalChangeAt = Date.now();
    }
  }

  async function autoPull() {
    if (!config()) return { ok: false, reason: 'not-configured' };
    if (pushInFlight) return { ok: true, skipped: true };

    let pushed = false;
    let conflict = false;
    if (hasPendingPush()) {
      const retry = await autoPush();
      if (!retry.ok && retry.status === 409) {
        // Conflito (ex.: mesmo SKU criado em outro aparelho): o banco prevalece.
        setPendingPush(false);
        conflict = true;
      } else if (!retry.ok) {
        return retry;
      } else {
        pushed = true;
      }
    }
    if (Date.now() - lastLocalChangeAt < 8000) return { ok: true, skipped: true, pushed };
    try {
      await pullAll();
      return { ok: true, pushed, conflict };
    } catch (error) {
      return friendly(error);
    }
  }

  async function flushBeforeLogout() {
    if (hasPendingPush()) await autoPush();
  }

  window.ERP.SupabaseSync = {
    config,
    request,
    testConnection,
    pushAll,
    pullAll,
    pullProducts,
    uploadCashReceipt,
    receiptPath,
    receiptSignedUrl,
    autoPull,
    autoPush,
    flushBeforeLogout,
    startRealtime,
    hasPendingPush,
    _internals: { fingerprint, productRow, productFromRow, cashRow, saleRow, saleFromRow, movementToRow, movementFromRow, MAPS, TABLES }
  };
})();
