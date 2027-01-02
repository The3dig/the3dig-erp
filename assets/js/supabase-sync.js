/* The3dig ERP — sincronização com o Supabase (REST + Realtime).
 *
 * Como funciona:
 *  - Toda requisição usa o token do usuário logado (RLS no banco).
 *  - Guardamos uma "impressão digital" de cada linha que o banco já tem.
 *    No envio, só vão as linhas novas/alteradas; linhas que sumiram do
 *    aparelho são apagadas no banco (exclusões propagam).
 *  - Ao puxar, o banco é a fonte da verdade e as impressões são refeitas.
 *  - Estoque (banco na versão 5 em diante): o produto sobe SEM a quantidade. O que sobe
 *    é a movimentação ("-1", "contei 5") e quem faz a conta é o banco.
 *  - Envio e leitura nunca rodam juntos. Se algo mudar aqui durante uma leitura, ela é
 *    descartada e refeita depois do envio.
 */
(function () {
  'use strict';

  const HASHES_KEY = 'the3dig.sync.hashes.v2';
  const PENDING_KEY = 'the3dig.sync.pending';
  const LEVEL_KEY = 'the3dig.sync.level';
  const ENGINE_LEVEL = 5; // versão do banco que tem o motor de estoque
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

  async function fetchAll(table, order, options) {
    const { columns = '*', limit = Infinity } = options || {};
    const pageSize = 1000;
    let from = 0;
    const out = [];
    while (out.length < limit) {
      const rows = await request(`${table}?select=${columns}&order=${order}`, {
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

  /* --------------------------- versão do banco --------------------------- */

  let level = 0;
  try { level = Number(window.localStorage.getItem(LEVEL_KEY)) || 0; } catch (error) { /* ignore */ }

  function hasEngine() { return level >= ENGINE_LEVEL; }

  /** Pergunta a versão do banco. Na virada, refaz as impressões no formato novo para não reenviar tudo. */
  async function readLevel() {
    let rows;
    try {
      rows = await request('sync_meta?select=schema_version&id=eq.the3dig', { method: 'GET' });
    } catch (error) {
      if (isMissingTable(error)) return;
      throw error;
    }
    const next = Number(rows && rows[0] && rows[0].schema_version) || 0;
    if (!next || next === level) return;

    const known = readHashes() || {};
    const names = Object.keys(TABLES).filter((name) => known[name]);
    const same = names.map((name) => TABLES[name].local().filter((row) => known[name][row.id] === fingerprint(row)).map((row) => row.id));
    level = next;
    Store().setLedger(hasEngine());
    names.forEach((name, i) => {
      const fresh = hashesFor(TABLES[name].local());
      same[i].forEach((id) => { known[name][id] = fresh[id]; });
    });
    if (names.length) writeHashes(known);
    try { window.localStorage.setItem(LEVEL_KEY, String(level)); } catch (error) { /* ignore */ }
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

  // Foto e ficha não vão aqui: são gravadas na hora, em product-details.js.
  const PRODUCT_COLUMNS = 'id,sku,name,cost,extra_cost,price,stock,min_stock,competition_price,competition_url,'
    + 'channel,channel_prices,situation,kit,reserved,photo_url,packaging,demo,created_at,updated_at';

  function productRow(product) {
    const tagged = product.situation && product.situation !== 'ativo' && !hasEngine();
    return {
      id: product.id,
      sku: product.sku,
      name: tagged ? `[${product.situation.toUpperCase()}] ${product.name}` : product.name,
      cost: Number(product.cost || 0),
      extra_cost: Number(product.extraCost || 0),
      price: Number(product.price || 0),
      ...(hasEngine()
        ? { situation: product.situation || 'ativo', kit: product.kit || [] }
        : { stock: Math.max(0, Number(product.stock || 0)) }),
      min_stock: Number(product.minStock || 0),
      competition_price: product.competitionPrice == null ? null : Number(product.competitionPrice),
      competition_url: product.competitionUrl || '',
      channel: product.channel || 'mercadolivre',
      channel_prices: Store().channelPricesFor ? Store().channelPricesFor(product) : (product.channelPrices || {}),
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
      reserved: row.reserved,
      minStock: Number.isFinite(Number(row.min_stock)) ? Math.max(0, Math.floor(Number(row.min_stock))) : 0,
      competitionPrice: row.competition_price == null ? null : Number(row.competition_price),
      competitionUrl: row.competition_url || '',
      channel: row.channel || 'mercadolivre',
      channelPrices: row.channel_prices && typeof row.channel_prices === 'object' ? row.channel_prices : {},
      situation: row.situation,
      kit: row.kit,
      photoUrl: row.photo_url || '',
      packaging: row.packaging,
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
      ...(hasEngine() ? { stock_applied: sale.stockApplied === true } : {}),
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
      aliases: row.aliases,
      note: row.note || '',
      fulfillment: row.fulfillment,
      fulfillmentAt: row.fulfillment_at,
      shipBy: row.ship_by,
      stockApplied: row.stock_applied === true,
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
      fixed_fee: Number((cfg.fees && cfg.fees.fixedFee) || 0),
      ...(hasEngine() ? {
        auto_stock: cfg.autoStock === true,
        stock_reserve: Number(cfg.stockReserve) || 0,
        stock_cap: cfg.stockCap == null ? null : Number(cfg.stockCap)
      } : {})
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
    if (hasEngine()) {
      row.apply = m.apply == null ? null : m.apply;
      row.set_to = m.setTo == null ? null : m.setTo;
    }
    return row;
  };
  const movementFromRow = (r) => ({
    ...MAPS.stock_movements.fromRow({ ...r, at: r.moved_at, before: r.qty_before, after: r.qty_after }),
    apply: r.apply,
    setTo: r.set_to
  });

  /*
   * A ordem importa no envio: o produto existe antes da movimentação dele, e a venda antes da
   * baixa dela (o banco só aplica a baixa se a venda entrou).
   */
  const TABLES = {
    products: {
      order: 'sku.asc',
      columns: () => (hasEngine() ? PRODUCT_COLUMNS : '*'),
      local: () => Store().state.products.map(productRow),
      replace: (rows) => Store().replaceProducts(rows.map(productFromRow)),
      label: (row) => `Produto ${row.sku}`
    },
    cash_entries: {
      order: 'entry_date.desc',
      local: () => (Store().state.cashEntries || []).map(cashRow),
      replace: (rows) => Store().replaceCashEntries(rows.map(cashFromRow)),
      label: (row) => `Lançamento do caixa "${row.description}"`
    },
    sales: {
      order: 'sale_at.desc',
      local: () => Store().state.sales.map(saleRow),
      replace: (rows) => Store().replaceSales(rows.map(saleFromRow), { hideDemo: true }),
      label: (row) => `Venda ${row.external_id || row.channel || row.id}`
    },
    marketplaces: {
      order: 'id.asc',
      local: () => Object.entries(Store().state.marketplaces).map(([id, cfg]) => marketplaceRow(id, cfg)),
      replace: (rows) => Store().applyRemoteMarketplaces(rows),
      label: (row) => `Loja ${row.id}`,
      noDelete: true
    },
    // Histórico de estoque: só inclui. O banco guarda tudo; o aparelho, as mais recentes.
    stock_movements: {
      order: 'moved_at.desc',
      limit: 1000,
      // Da mais antiga para a mais nova: "contei 5" e depois "vendi 1" tem que dar 4, não 5.
      local: () => (Store().state.movements || []).map(movementToRow).reverse(),
      label: (row) => `Movimentação de ${row.sku}`,
      appendOnly: true,
      // Insere ignorando o que já existe (não exige permissão de alterar).
      prefer: 'resolution=ignore-duplicates,return=minimal',
      noDelete: true,
      optional: true
    },
    customers: {
      order: 'name.asc',
      local: () => (Store().state.customers || []).map(MAPS.customers.toRow),
      replace: (rows) => Store().replaceCustomers(rows.map(MAPS.customers.fromRow)),
      label: (row) => `Cliente ${row.name}`,
      optional: true
    },
    suppliers: {
      order: 'name.asc',
      local: () => (Store().state.suppliers || []).map(MAPS.suppliers.toRow),
      replace: (rows) => Store().replaceSuppliers(rows.map(MAPS.suppliers.fromRow)),
      label: (row) => `Fornecedor ${row.name}`,
      optional: true
    },
    purchases: {
      order: 'created_at.desc',
      local: () => (Store().state.purchases || []).map(MAPS.purchases.toRow),
      replace: (rows) => Store().replacePurchases(rows.map(MAPS.purchases.fromRow)),
      label: (row) => `Compra ${row.number || row.id}`,
      optional: true
    }
  };

  // Tabela ainda não criada no banco (migração não rodada): ignora em vez de travar a sync.
  function isMissingTable(error) {
    return error && (error.status === 404 || /PGRST205|42P01/.test(String(error.message)));
  }

  // O banco recusou o conteúdo da linha (ex.: SKU repetido). Repetir não adianta.
  function isRefused(error) {
    return error && [400, 409, 422].includes(error.status);
  }

  /* --------------------------- envio --------------------------- */

  async function pushTable(name, known, rows) {
    const spec = TABLES[name];
    const before = known || {};
    const changed = rows.filter((row) => (spec.appendOnly ? !before[row.id] : before[row.id] !== fingerprint(row)));
    const rejected = [];

    // Aparelho que nunca sincronizou nesta versão: casa produtos pelo SKU
    // (versões antigas trocavam o id local a cada leitura).
    const conflict = !known && name === 'products' ? 'sku' : 'id';
    const send = (list) => request(`${name}?on_conflict=${conflict}`, {
      method: 'POST',
      headers: { Prefer: spec.prefer || 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(list)
    });
    if (changed.length) {
      try {
        await send(changed);
      } catch (error) {
        if (!isRefused(error)) throw error;
        // Uma linha com problema não pode segurar as outras: vai uma por uma.
        for (const row of changed) {
          try {
            await send([row]);
          } catch (rowError) {
            if (!isRefused(rowError)) throw rowError;
            console.warn(`[sync] ${name} ${row.id} recusado: ${rowError.message}`);
            rejected.push({ table: name, id: row.id, label: spec.label(row), error: rowError.message });
          }
        }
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
    return { sent: changed.length - rejected.length, deleted, rejected, hashes: hashesFor(rows) };
  }

  // Primeiro envio de um aparelho (sem impressões): só insere/atualiza, nunca apaga.
  async function pushAll() {
    const hashes = readHashes() || {};
    const sent = {};
    const rejected = [];
    let total = 0;
    let deleted = 0;
    // Retrato de agora: a venda feita durante o envio vai inteira na próxima volta. Senão a baixa
    // dela iria sem a venda, e o banco recusaria.
    const now = Object.entries(TABLES).map(([name, spec]) => [name, spec.local()]);
    for (const [name, rows] of now) {
      let out;
      try {
        out = await pushTable(name, hashes[name], rows);
      } catch (error) {
        if (TABLES[name].optional && isMissingTable(error)) continue;
        throw error;
      }
      hashes[name] = out.hashes;
      writeHashes(hashes); // a cada tabela: se a internet cair no meio, o que já foi não vai de novo
      sent[name] = out.sent;
      total += out.sent + out.deleted;
      deleted += out.deleted;
      rejected.push(...out.rejected);
    }
    if (total) {
      await request('sync_meta?on_conflict=id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify([{ id: 'the3dig', last_push: new Date().toISOString() }])
      }).catch(() => {});
    }
    // O banco refez a conta: mostra o número dele já, sem esperar a próxima leitura.
    let stockChanged = false;
    if (hasEngine() && sent.stock_movements) {
      const rows = await request('products?select=id,stock', { method: 'GET' }).catch(() => null);
      if (rows) {
        const store = Store();
        stockChanged = store.quietly(() => store.applyServerStock(rows, (id) => Boolean(hashes.stock_movements[id])));
      }
    }
    return {
      stockChanged,
      products: sent.products,
      sales: sent.sales,
      cash: sent.cash_entries,
      marketplaces: sent.marketplaces,
      deleted,
      rejected
    };
  }

  /* --------------------------- leitura --------------------------- */

  /** Lê as tabelas (todas ou só as pedidas) sem mexer em nada do aparelho. */
  async function readTables(only) {
    const names = Object.keys(TABLES).filter((name) => !only || only.has(name));
    const data = {};
    await Promise.all(names.map(async (name) => {
      const spec = TABLES[name];
      try {
        data[name] = await fetchAll(name, spec.order, {
          columns: spec.columns ? spec.columns() : '*',
          limit: spec.limit
        });
      } catch (error) {
        if (!(spec.optional && isMissingTable(error))) throw error;
      }
    }));
    return data;
  }

  // Retrato do que aparece na tela, para saber se precisa redesenhar (a hora da gravação não conta).
  const snapshot = (state) => JSON.stringify(state, (key, value) => (key === 'updatedAt' ? undefined : value));
  const orderKey = (sale) => (sale.externalId ? `${sale.channelId}|${sale.externalId}` : sale.id);

  /** Grava no aparelho o que veio do banco e conta o que mudou. */
  function applyTables(data) {
    const store = Store();
    const known = readHashes();
    const hashes = known || {};
    const before = snapshot(store.state);
    const salesBefore = new Map(store.state.sales.map((sale) => [orderKey(sale), sale.status]));

    // Banco com qualquer dado é a fonte da verdade (aparelho novo não envia dados de demonstração).
    // Banco totalmente vazio na primeira sync: preserva o local, que será enviado no próximo push.
    const hasData = ['products', 'cash_entries', 'sales'].some((name) => data[name] && data[name].length);
    const authoritative = Boolean(known) || hasData;

    store.quietly(() => {
      Object.keys(TABLES).filter((name) => data[name]).forEach((name) => {
        const spec = TABLES[name];
        const rows = data[name];
        if (!rows.length && (!authoritative || name === 'marketplaces')) return;
        if (spec.appendOnly) {
          // Junta o que veio do banco com o que ainda não subiu.
          const done = hashes[name] || {};
          const ids = new Set(rows.map((row) => row.id));
          const waiting = store.state.movements.filter((m) => !ids.has(m.id) && !done[m.id]);
          store.replaceMovements([...waiting, ...rows.map(movementFromRow)]);
          hashes[name] = {};
          rows.forEach((row) => { hashes[name][row.id] = 1; });
        } else {
          spec.replace(rows);
          hashes[name] = hashesFor(spec.local());
        }
      });
    });
    writeHashes(hashes);

    const changed = before !== snapshot(store.state);
    const news = { newSales: [], cancelledSales: [] };
    if (changed && known && data.sales) {
      store.state.sales.forEach((sale) => {
        const was = salesBefore.get(orderKey(sale));
        if (!was && sale.status !== 'cancelled') news.newSales.push(sale);
        if (was && was !== 'cancelled' && sale.status === 'cancelled') news.cancelledSales.push(sale);
      });
    }
    return {
      changed,
      ...news,
      products: (data.products || []).length,
      cash: (data.cash_entries || []).length,
      sales: (data.sales || []).length
    };
  }

  async function pullAll(only) {
    if (!only) await readLevel();
    return applyTables(await readTables(only));
  }

  // Compatibilidade com os botões manuais do ERP.
  async function pullProducts() {
    const result = await pull();
    if (!result.ok) throw new Error(result.error || 'Não foi possível ler o banco agora.');
    return { ok: true, added: result.products, updated: 0, errors: [] };
  }

  async function testConnection() {
    await request('products?select=id&limit=1', { method: 'GET' });
    return true;
  }

  /* --------------------------- anexos --------------------------- */

  /** Envia um arquivo para uma pasta do banco e devolve o endereço público (se a pasta for pública). */
  async function uploadFile(bucket, path, file) {
    const { cfg, headers } = await authHeaders();
    const encodedPath = path.split('/').map(encodeURIComponent).join('/');
    const response = await fetch(`${cfg.url}/storage/v1/object/${bucket}/${encodedPath}`, {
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
      throw new Error(`Falha no envio do arquivo (${response.status}): ${text || response.statusText}`);
    }
    return `${cfg.url}/storage/v1/object/public/${bucket}/${encodedPath}`;
  }

  async function uploadCashReceipt(file, entryId) {
    const safeName = String((file && file.name) || 'anexo')
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .slice(0, 80) || 'anexo';
    const rawPath = `cash/${entryId || 'novo'}/${Date.now()}-${safeName}`;
    await uploadFile(BUCKET, rawPath, file);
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

  /* ----------------- fila: envio e leitura, um de cada vez ----------------- */

  let queue = Promise.resolve();
  let changeSeq = 0;     // aumenta a cada mudança feita neste aparelho
  let waitingPush = null; // já está na fila e ainda não começou: aproveita
  let waitingPull = null;
  let wanted = null;     // tabelas pedidas para a próxima leitura (null = todas)

  function exclusive(task) {
    const run = queue.then(task);
    queue = run.catch(() => {});
    return run;
  }

  function friendly(error) {
    const auth = error && error.code === 'not-authenticated';
    return {
      ok: false,
      reason: auth ? 'not-authenticated' : (error && error.status ? 'server' : 'offline'),
      status: error && error.status,
      error: error && error.message
    };
  }

  async function push() {
    // Aparelho que nunca leu o banco não envia nada antes de ler.
    if (!readHashes()) {
      const first = await pull();
      if (!first.ok || first.products) return first;
    }
    const rejected = [];
    try {
      let seq;
      let sent;
      let changed = false;
      do {
        seq = changeSeq;
        sent = await pushAll();
        changed = changed || sent.stockChanged;
        rejected.push(...sent.rejected);
      } while (seq !== changeSeq); // mudou durante o envio: manda o resto
      setPendingPush(false);
      return { ok: true, sent, rejected, changed };
    } catch (error) {
      setPendingPush(true);
      return { ...friendly(error), rejected };
    }
  }

  async function pull(only) {
    const rejected = [];
    let pushed = false;
    let pushChanged = false;
    try {
      if (!only) await readLevel();
      for (let attempt = 0; attempt < 4; attempt += 1) {
        if (hasPendingPush() && readHashes()) {
          const out = await push();
          rejected.push(...out.rejected);
          if (!out.ok) return { ...out, rejected };
          pushed = true;
          pushChanged = pushChanged || out.changed;
        }
        const seq = changeSeq;
        const data = await readTables(only);
        if (seq !== changeSeq && readHashes()) continue;
        const firstSync = !readHashes();
        const result = applyTables(data);
        if (firstSync && result.products) setPendingPush(false);
        return { ok: true, pushed, rejected, ...result, changed: result.changed || pushChanged };
      }
      return { ok: true, skipped: true, pushed, rejected, changed: pushChanged };
    } catch (error) {
      return { ...friendly(error), rejected };
    }
  }

  function autoPush() {
    if (!config()) return Promise.resolve({ ok: false, reason: 'not-configured' });
    if (!waitingPush) {
      waitingPush = exclusive(() => { waitingPush = null; return push(); });
    }
    return waitingPush;
  }

  /** tables: lista do que mudou; sem ela, lê tudo. */
  function autoPull(tables) {
    if (!config()) return Promise.resolve({ ok: false, reason: 'not-configured' });
    if (!waitingPull) wanted = tables ? new Set(tables) : null;
    else if (!tables) wanted = null;
    else if (wanted) tables.forEach((name) => wanted.add(name));
    if (!waitingPull) {
      waitingPull = exclusive(() => {
        const only = wanted;
        waitingPull = null;
        return pull(only);
      });
    }
    return waitingPull;
  }

  async function flushBeforeLogout() {
    if (hasPendingPush()) await autoPush();
  }

  /* --------------------------- tempo real --------------------------- */

  let realtimeChannel = null;
  let live = false; // o banco está avisando na hora

  function startRealtime(onChange) {
    const sb = Auth() && Auth().client;
    if (!sb) return false;
    if (realtimeChannel) {
      sb.removeChannel(realtimeChannel);
      realtimeChannel = null;
    }
    realtimeChannel = sb.channel('the3dig-live');
    [...Object.keys(TABLES), 'marketplace_listings', 'listing_marks', 'tasks', 'store_warnings'].forEach((table) => {
      realtimeChannel.on('postgres_changes', { event: '*', schema: 'public', table }, (payload) => {
        if (typeof onChange === 'function') onChange(table, payload);
      });
    });
    realtimeChannel.subscribe((status) => {
      const back = status === 'SUBSCRIBED' && !live;
      live = status === 'SUBSCRIBED';
      // Voltou a receber avisos: lê tudo, porque algum pode ter se perdido.
      if (back) refresh();
    });
    return true;
  }

  /* --------------------------- automático --------------------------- */

  const PUSH_DELAY = 650;
  const EVENT_DELAY = 400;
  let handlers = {};
  let pushTimer = null;
  let eventTimer = null;
  let eventTables = new Set();
  let lastFullRead = 0;

  function report(result) {
    if (handlers.onResult) handlers.onResult(result);
    return result;
  }

  /** Algo mudou neste aparelho: envia daqui a pouco (junta cliques seguidos). */
  function markDirty() {
    changeSeq += 1;
    setPendingPush(true);
    if (handlers.onSaving) handlers.onSaving();
    window.clearTimeout(pushTimer);
    pushTimer = window.setTimeout(flush, PUSH_DELAY);
  }

  function flush() {
    window.clearTimeout(pushTimer);
    return autoPush().then(report);
  }

  function refresh(tables) {
    if (!tables) {
      lastFullRead = Date.now();
      if (handlers.onWarnings) handlers.onWarnings(); // sem tempo real, é assim que o aviso da loja chega
    }
    return autoPull(tables).then(report);
  }

  function onRemoteChange(table) {
    if (table === 'marketplace_listings') {
      if (handlers.onListings) handlers.onListings();
      return;
    }
    if (table === 'listing_marks') {
      if (handlers.onMarks) handlers.onMarks();
      return;
    }
    if (table === 'tasks') {
      if (handlers.onTasks) handlers.onTasks();
      return;
    }
    if (table === 'store_warnings') {
      if (handlers.onWarnings) handlers.onWarnings();
      return;
    }
    eventTables.add(table);
    if (eventTimer) return;
    eventTimer = window.setTimeout(() => {
      const tables = [...eventTables];
      eventTables = new Set();
      eventTimer = null;
      refresh(tables);
    }, EVENT_DELAY);
  }

  function heartbeat() {
    const minutes = live || document.hidden ? 5 : 1;
    if (hasPendingPush()) flush();
    if (Date.now() - lastFullRead >= minutes * 60000 - 5000) refresh();
  }

  /**
   * Liga a sincronização (depois do login).
   * onResult(resultado) depois de cada envio/leitura · onSaving() ao mudar algo ·
   * onListings() quando os anúncios das lojas mudam · onMarks() quando a marca de um anúncio muda ·
   * onTasks() quando a lista do que fazer muda · onWarnings() quando pode ter aviso novo das lojas ·
   * onReload() quando outra aba gravou.
   */
  function start(events) {
    handlers = events || {};
    Store().onChange(markDirty);
    const first = refresh();
    startRealtime(onRemoteChange);
    window.setInterval(heartbeat, 60000);
    window.addEventListener('online', () => refresh());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (hasPendingPush()) flush(); // vai fechar ou trocar de app: manda agora
      } else if (!live || Date.now() - lastFullRead > 20000) {
        refresh();
      }
    });
    window.addEventListener('storage', onOtherTab);
    return first;
  }

  /** Outra aba gravou. Se ela ainda não enviou, a leitura que esta aba estiver fazendo já ficou velha. */
  function onOtherTab(event) {
    if (event.key !== window.ERP.STORAGE_KEY || !event.newValue) return;
    if (hasPendingPush()) changeSeq += 1;
    Store().reload();
    if (handlers.onReload) handlers.onReload();
  }

  Store().setLedger(hasEngine());

  window.ERP.SupabaseSync = {
    config,
    request,
    fetchAll,
    testConnection,
    start,
    refresh,
    flush,
    pushAll,
    pullAll,
    pullProducts,
    uploadFile,
    uploadCashReceipt,
    receiptPath,
    receiptSignedUrl,
    autoPull,
    autoPush,
    flushBeforeLogout,
    hasPendingPush,
    hasEngine,
    get live() { return live; },
    _internals: {
      fingerprint, markDirty, onOtherTab, productRow, productFromRow, cashRow, saleRow, saleFromRow, movementToRow, movementFromRow, MAPS, TABLES
    }
  };
})();
