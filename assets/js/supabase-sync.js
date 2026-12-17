/* The3dig ERP — Supabase REST sync (pure JavaScript) */
(function () {
  'use strict';

  function config() {
    const settings = window.ERP.Store.state.settings;
    const url = String(settings.supabaseUrl || '').trim().replace(/\/$/, '');
    const key = String(settings.supabaseAnonKey || '').trim();
    if (!url || !/^https:\/\//i.test(url) || !key) {
      return null;
    }
    return { url, key };
  }

  function headers(cfg) {
    return {
      apikey: cfg.key,
      Authorization: `Bearer ${cfg.key}`,
      'Content-Type': 'application/json'
    };
  }

  async function request(path, options) {
    const cfg = config();
    if (!cfg) throw new Error('Configure a URL e a anon key do Supabase primeiro.');
    const response = await fetch(`${cfg.url}/rest/v1/${path}`, {
      ...options,
      headers: { ...headers(cfg), ...(options && options.headers ? options.headers : {}) }
    });
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Supabase ${response.status}: ${text || response.statusText}`);
    }
    if (response.status === 204) return null;
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  }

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
      channel_prices: window.ERP.Store.channelPricesFor ? window.ERP.Store.channelPricesFor(product) : (product.channelPrices || {}),
      demo: product.demo === true,
      created_at: product.createdAt || new Date().toISOString(),
      updated_at: product.updatedAt || new Date().toISOString()
    };
  }

  async function pushProducts() {
    const products = window.ERP.Store.state.products.map(productRow);
    if (!products.length) throw new Error('Não há produtos para enviar.');
    await request('products?on_conflict=sku', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(products)
    });
    return products.length;
  }

  async function pullProducts() {
    const rows = await request('products?select=*&order=sku.asc', { method: 'GET' });
    if (!Array.isArray(rows) || !rows.length) {
      return { ok: true, mode: 'preserve-local', added: 0, updated: 0, errors: [] };
    }

    const products = rows.map((row) => ({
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
      demo: row.demo === true,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }));

    return window.ERP.Store.importProducts(products, { mode: 'replace' });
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
      created_at: entry.createdAt || new Date().toISOString(),
      updated_at: entry.updatedAt || new Date().toISOString()
    };
  }

  async function pushCash() {
    const entries = (window.ERP.Store.state.cashEntries || []).map(cashRow);
    if (entries.length) {
      await request('cash_entries?on_conflict=id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(entries)
      });
    }
    return entries.length;
  }

  async function pullCash() {
    const rows = await request('cash_entries?select=*&order=entry_date.desc', { method: 'GET' });
    if (!Array.isArray(rows) || !rows.length) {
      return { ok: true, count: 0, preserved: true };
    }
    const entries = rows.map((row) => ({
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
    }));
    return window.ERP.Store.replaceCashEntries(entries);
  }

  async function uploadCashReceipt(file, entryId) {
    const cfg = config();
    if (!cfg) throw new Error('Supabase não configurado neste navegador.');
    const safeName = String((file && file.name) || 'anexo')
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .slice(0, 80) || 'anexo';
    const rawPath = `cash/${entryId || 'novo'}/${Date.now()}-${safeName}`;
    const encodedPath = rawPath.split('/').map(encodeURIComponent).join('/');
    const response = await fetch(`${cfg.url}/storage/v1/object/cash-receipts/${encodedPath}`, {
      method: 'POST',
      headers: {
        apikey: cfg.key,
        Authorization: `Bearer ${cfg.key}`,
        'Content-Type': (file && file.type) || 'application/octet-stream',
        'x-upsert': 'true'
      },
      body: file
    });
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Falha no envio do anexo (${response.status}): ${text || response.statusText}`);
    }
    return {
      url: `${cfg.url}/storage/v1/object/public/cash-receipts/${encodedPath}`,
      name: String((file && file.name) || safeName),
      path: rawPath
    };
  }

  async function pushSales() {
    const sales = window.ERP.Store.state.sales.map((sale) => ({
      id: sale.id,
      sale_at: sale.at,
      channel: sale.channel || null,
      channel_id: sale.channelId || null,
      items: sale.items || [],
      total: Number(sale.total || 0),
      profit: sale.profit == null ? null : Number(sale.profit),
      margin_pct: sale.marginPct == null ? null : Number(sale.marginPct),
      demo: sale.demo === true
    }));

    if (sales.length) {
      await request('sales?on_conflict=id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(sales)
      });
    }
    return sales.length;
  }

  async function pushMarketplaces() {
    const marketplaces = Object.entries(window.ERP.Store.state.marketplaces).map(([id, config]) => ({
      id,
      enabled: config.enabled === true,
      commission_pct: Number((config.fees && config.fees.commissionPct) || 0),
      fixed_fee: Number((config.fees && config.fees.fixedFee) || 0),
      account: (config.credentials && config.credentials.account) || null,
      environment: (config.credentials && config.credentials.environment) || null,
      updated_at: config.updatedAt || new Date().toISOString()
    }));

    await request('marketplaces?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(marketplaces)
    });
    return marketplaces.length;
  }

  async function pushAll() {
    const products = await pushProducts();
    const cash = await pushCash();
    const sales = await pushSales();
    const marketplaces = await pushMarketplaces();
    await request('sync_meta?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([{ id: 'the3dig', last_push: new Date().toISOString(), last_pull: null, schema_version: 3 }])
    });
    return { products, sales, marketplaces, cash };
  }

  async function testConnection() {
    await request('products?select=sku&limit=1', { method: 'GET' });
    return true;
  }

  let realtimeClient = null;
  let realtimeChannel = null;

  function startRealtime(onChange) {
    const cfg = config();
    if (!cfg || !window.supabase || typeof window.supabase.createClient !== 'function') {
      return false;
    }

    if (!realtimeClient) {
      realtimeClient = window.supabase.createClient(cfg.url, cfg.key);
    }

    if (realtimeChannel) {
      realtimeClient.removeChannel(realtimeChannel);
      realtimeChannel = null;
    }

    realtimeChannel = realtimeClient.channel('the3dig-live');

    ['products', 'sales', 'marketplaces', 'cash_entries'].forEach((table) => {
      realtimeChannel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table },
        (payload) => {
          if (typeof onChange === 'function') onChange(table, payload);
        }
      );
    });

    realtimeChannel.subscribe();
    return true;
  }

  let pushInFlight = false;
  let lastLocalChangeAt = 0;
  const PENDING_KEY = 'the3dig.sync.pending';

  function hasPendingPush() {
    try { return window.localStorage.getItem(PENDING_KEY) === '1'; } catch (error) { return false; }
  }

  function setPendingPush(value) {
    try {
      if (value) window.localStorage.setItem(PENDING_KEY, '1');
      else window.localStorage.removeItem(PENDING_KEY);
    } catch (error) { /* armazenamento indisponível */ }
  }

  async function autoPull() {
    const cfg = config();
    if (!cfg) return { ok: false, reason: 'not-configured' };
    if (pushInFlight) return { ok: true, skipped: true };

    let pushed = false;
    if (hasPendingPush()) {
      const retry = await autoPush();
      if (!retry.ok) return { ok: false, reason: 'offline', error: retry.error };
      pushed = true;
    }

    if (Date.now() - lastLocalChangeAt < 8000) {
      return { ok: true, skipped: true, pushed };
    }
    try {
      await pullProducts();
      await pullCash();
      return { ok: true, pushed };
    } catch (error) {
      return { ok: false, reason: 'offline', error: error.message };
    }
  }

  async function autoPush() {
    const cfg = config();
    if (!cfg) return { ok: false, reason: 'not-configured' };
    if (pushInFlight) return { ok: true, skipped: true };
    pushInFlight = true;
    lastLocalChangeAt = Date.now();
    try {
      const sent = await pushAll();
      setPendingPush(false);
      return { ok: true, sent };
    } catch (error) {
      setPendingPush(true);
      return { ok: false, reason: 'offline', error: error.message };
    } finally {
      pushInFlight = false;
      lastLocalChangeAt = Date.now();
    }
  }

  window.ERP.SupabaseSync = {
    config,
    testConnection,
    pushProducts,
    pushSales,
    pushMarketplaces,
    pushAll,
    pullProducts,
    pullCash,
    pushCash,
    uploadCashReceipt,
    autoPull,
    autoPush,
    startRealtime
  };
})();
