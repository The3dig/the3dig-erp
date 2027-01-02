/* The3dig ERP — servidor das lojas (núcleo).
 *
 * Quem chama:
 *   o ERP        POST /lojas {action}            com o login da pessoa
 *   o banco      POST /lojas {action}            com um bilhete de uso único (x-erp-ticket)
 *   a loja       POST /lojas/aviso/<canal>       "tem pedido novo"
 *   a loja       GET  /lojas/retorno/<canal>     volta da autorização
 *
 * Cada loja tem um arquivo que só traduz o jeito dela. Estoque, custo, lucro e "não repetir
 * pedido" são do banco (apply_order), então um aviso repetido ou atrasado nunca estraga nada. */
import { cancelMessage, createAvisos, saleMessage, troubleMessage } from './avisos.js';
import { base64url, chunk, DAY, ERP_URL, inList, iso, MINUTE, Recusa, revoked, textOf } from './base.js';
import { magalu } from './magalu.js';
import { mercadolivre } from './mercadolivre.js';
import { shopee } from './shopee.js';
import { createVigia } from './vigia.js';

const REVIEW_EVERY = 60 * MINUTE;   // confere os anúncios e os pedidos que ainda não chegaram ao fim
const HISTORY = 30 * DAY;           // pedidos trazidos ao ligar a loja (não mexem no estoque)
const WORK_TIME = 100_000;          // o Supabase encerra a função em 150 s: para antes, o relógio continua

const STORES = { mercadolivre, shopee, magalu };

/** Faz várias coisas ao mesmo tempo, sem passar de `size` por vez. */
async function pool(list, size, work) {
  const queue = list.slice();
  await Promise.all(Array.from({ length: Math.min(size, queue.length) }, async () => {
    while (queue.length) await work(queue.shift());
  }));
}

/** Faz todos os passos, mesmo que um falhe, e só no fim conta o primeiro problema. */
async function allSteps(...steps) {
  const results = [];
  let problem = null;
  for (const step of steps) {
    results.push(await step().catch((error) => { problem = problem || error; }));
  }
  if (problem) throw problem;
  return results;
}

/* =================================== banco =================================== */

/** Banco pela API do próprio Supabase, com a chave que só existe no servidor. */
export function restDb({ url, key, fetch }) {
  const identity = key.startsWith('sb_') ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };

  async function call(method, path, { body, prefer, headers } = {}) {
    const response = await fetch(`${url}/rest/v1/${path}`, {
      method,
      headers: {
        ...identity,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(prefer ? { Prefer: prefer } : {}),
        ...headers
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (_) { /* resposta sem JSON */ }
    if (!response.ok) throw new Recusa(response.status === 401 ? 401 : 500, `Banco de dados: ${(data && data.message) || response.status}`);
    return data;
  }

  return {
    /** Lê tudo, de mil em mil (é o teto do Supabase por leitura). */
    async select(table, query) {
      const rows = [];
      for (let offset = 0; ; offset += 1000) {
        const page = await call('GET', `${table}?${query}&limit=1000&offset=${offset}`);
        rows.push(...page);
        if (page.length < 1000) return rows;
      }
    },
    insert: (table, rows) => call('POST', table, { body: rows, prefer: 'return=minimal' }),
    /** Só grava o que ainda não existe. Devolve as linhas que entraram. */
    insertNew: (table, rows, conflict) => call('POST', `${table}?on_conflict=${conflict}`, { body: rows, prefer: 'resolution=ignore-duplicates,return=representation' }),
    upsert: (table, rows, conflict) => call('POST', `${table}?on_conflict=${conflict}`, { body: rows, prefer: 'resolution=merge-duplicates,return=minimal' }),
    /** Devolve as linhas que mudaram. */
    update: (table, query, values) => call('PATCH', `${table}?${query}`, { body: values, prefer: 'return=representation' }),
    remove: (table, query) => call('DELETE', `${table}?${query}`, { prefer: 'return=minimal' }),
    rpc: (name, args) => call('POST', `rpc/${name}`, { body: args || {} }),
    /** É gente liberada no ERP? Quem confere a assinatura do login é o próprio banco. */
    async member(token) {
      const ok = await call('POST', 'rpc/is_erp_member', { body: {}, headers: { Authorization: `Bearer ${token}` } });
      if (ok !== true) return null;
      const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      return payload.sub;
    }
  };
}

/* ================================== o servidor ================================ */

export function createLojas(options) {
  const env = options.env;
  const now = options.now || (() => Date.now());
  const sleep = options.sleep || ((ms) => new Promise((resolve) => { setTimeout(resolve, ms); }));
  const net = options.fetch || ((...args) => fetch(...args));
  const stores = options.stores || STORES;
  const background = options.waitUntil || (() => {});
  const functionsUrl = `${env('SUPABASE_URL')}/functions/v1`;

  function serverKey() {
    const old = env('SUPABASE_SERVICE_ROLE_KEY'); // só existe no servidor
    if (old) return old;
    try { return Object.values(JSON.parse(env('SUPABASE_SECRET_KEYS')))[0] || ''; } catch (_) { return ''; }
  }
  const db = options.db || restDb({ url: env('SUPABASE_URL'), key: serverKey(), fetch: net });

  function storeOf(channel) {
    const store = Object.prototype.hasOwnProperty.call(stores, channel) ? stores[channel] : null;
    if (!store) throw new Recusa(400, 'Esta loja ainda não tem ligação automática.');
    return store;
  }

  const log = (channel, kind, message, detail) => db.insert('integration_log', [{
    channel, kind, message: String(message).slice(0, 500), detail: detail || null
  }]).catch((error) => console.error(error.message)); // anotação nunca derruba o serviço

  /* ------------------------- conversa com a loja ------------------------- */

  /** Chamada à loja, com espera quando ela pede calma (429) ou tropeça (5xx). */
  async function http(name, url, { method = 'GET', headers = {}, json, form, text } = {}) {
    const body = json !== undefined ? JSON.stringify(json) : (form ? new URLSearchParams(form).toString() : text);
    const type = json !== undefined ? 'application/json' : (form ? 'application/x-www-form-urlencoded' : null);
    for (let attempt = 0; ; attempt += 1) {
      const wait = 700 * 2 ** attempt;
      let response;
      try {
        response = await net(url, {
          method, body,
          headers: { Accept: 'application/json', ...(type ? { 'Content-Type': type } : {}), ...headers },
          signal: AbortSignal.timeout(20_000)
        });
      } catch (_) {
        if (attempt < 2) { await sleep(wait); continue; }
        throw new Recusa(502, `${name} não respondeu. O ERP tenta de novo sozinho.`);
      }
      if ((response.status === 429 || response.status >= 500) && attempt < 3) {
        await sleep(Math.min(15_000, Number(response.headers.get('retry-after')) * 1000 || wait));
        continue;
      }
      const raw = await response.text();
      let data = null;
      try { data = raw ? JSON.parse(raw) : null; } catch (_) { /* resposta sem JSON */ }
      return { ok: response.ok, status: response.status, data, headers: response.headers };
    }
  }

  const avisos = (options.createAvisos || createAvisos)({ db, http, now });
  const tell = (message) => avisos.send(message).catch((error) => console.error(error.message)); // celular mudo não trava a venda
  const vigia = createVigia({ db, log, tell, now });

  /* --------------------------- chaves e acesso --------------------------- */

  /** Chaves do aplicativo: as do cofre do ERP valem mais; as antigas do Mercado Livre estão no ambiente. */
  async function keysOf(store) {
    const [saved] = await db.select('server_vault', `key=eq.loja:${store.id}&select=value`);
    const keys = {};
    store.keyNames.forEach((name) => {
      const value = (saved && saved.value[name]) || env((store.envKeys || {})[name] || '');
      if (value) keys[name] = value;
    });
    return keys;
  }
  const isReady = (store, keys) => store.keyNames.every((name) => keys[name] || (store.optionalKeys || []).includes(name));

  const redirectOf = (store) => (store.legacyRedirect ? env(store.legacyRedirect.env) || `${functionsUrl}/${store.legacyRedirect.path}` : `${functionsUrl}/lojas/retorno/${store.id}`);

  const noticeOf = (store) => `${functionsUrl}/${store.legacyNotice || `lojas/aviso/${store.id}`}`;

  const isStale = (row) => Date.parse(row.expires_at) <= now() + 2 * MINUTE;

  function tokenRow(store, fresh, old) {
    return {
      channel: store.id,
      external_user_id: String(fresh.account || (old && old.external_user_id) || ''),
      access_token: fresh.access_token,
      refresh_token: fresh.refresh_token || (old && old.refresh_token) || null,
      expires_at: iso(now() + Number(fresh.expires_in) * 1000),
      extra: { ...(old && old.extra), ...fresh.extra },
      refreshing_until: '-infinity',
      updated_at: iso(now())
    };
  }

  /**
   * Renova o acesso. A chave de renovação só vale uma vez: se dois atendimentos renovarem juntos,
   * o segundo derruba a loja. Por isso um só ganha a vez e os outros esperam o resultado.
   */
  async function renew(store, keys, stale) {
    const isNew = (row) => row && row.access_token !== stale.access_token && !isStale(row);
    for (let attempt = 0; attempt < 15; attempt += 1) {
      const [mine] = await db.update('marketplace_tokens',
        `channel=eq.${store.id}&refreshing_until=lt.${iso(now())}`, { refreshing_until: iso(now() + 90_000) });
      if (mine) {
        const release = (row) => db.update('marketplace_tokens', `channel=eq.${store.id}`, row);
        if (isNew(mine)) {
          await release({ refreshing_until: '-infinity' });
          return mine;
        }
        try {
          if (!mine.refresh_token) throw revoked(store.name);
          const [row] = await release(tokenRow(store, await store.refresh({ keys, token: mine, http: http.bind(null, store.name), now }), mine));
          return row;
        } catch (error) {
          // Recusa definitiva: não adianta (nem convém) insistir a cada minuto.
          await release({ refreshing_until: '-infinity', ...(error.revoked ? { refresh_token: null } : {}) });
          throw error;
        }
      }
      await sleep(800);
      const [row] = await db.select('marketplace_tokens', `channel=eq.${store.id}`);
      if (!row) break;
      if (isNew(row)) return row;
    }
    throw new Recusa(503, `${store.name} está renovando o acesso. Tente de novo em um minuto.`, { passing: true });
  }

  /** A loja aberta e pronta para usar: `shop.call(url, opções)` já vai com o acesso em dia. */
  async function open(store) {
    let [row] = await db.select('marketplace_tokens', `channel=eq.${store.id}`);
    if (!row) throw new Recusa(409, `${store.name} não está ligado. Toque em Conectar.`);
    const keys = await keysOf(store);
    if (isStale(row)) row = await renew(store, keys, row);
    const shop = {
      keys,
      account: row.external_user_id,
      connectedAt: Date.parse(row.connected_at),
      extra: row.extra || {},
      now,
      get token() { return row.access_token; },
      http: http.bind(null, store.name),
      async call(url, request) {
        const send = async () => shop.http(...await store.sign({ shop, url, request: request || {} }));
        const reply = await send();
        const expired = reply.status === 401 || (store.isExpired && store.isExpired(reply));
        // Acesso novinho recusado não é acesso vencido: renovar de novo só gastaria a chave.
        if (!expired || Date.parse(row.updated_at) > now() - 5 * MINUTE) return reply;
        row = await renew(store, keys, row);
        return send();
      }
    };
    return shop;
  }

  /** Deixa o erro da loja à vista no ERP (e apaga quando volta ao normal). O relógio bate todo minuto: anota uma vez só. */
  async function note(channel, error) {
    if (error && error.passing) return; // passa sozinho no próximo minuto
    const message = error ? textOf(error) : null;
    const [market] = await db.select('marketplaces', `id=eq.${channel}&select=last_error`);
    if (!market || (market.last_error || null) === message) return;
    await db.update('marketplaces', `id=eq.${channel}`, { last_error: message, expired: Boolean(error && error.revoked) });
    if (!message) return;
    await log(channel, 'erro', message);
    if (error.revoked || error.order) await tell(troubleMessage(stores[channel], message));
  }

  /* ---------------------------------- vendas --------------------------------- */

  /**
   * Um pedido traduzido vira venda. Pedido pago antes de ligar a loja entra só como histórico:
   * a contagem do estoque já considerou que ele saiu.
   */
  async function applyOrder(store, shop, { own_stock: ownStock, paid_at: paidAt, ...order }) {
    const isNew = Date.parse(paidAt || order.at) >= shop.connectedAt;
    const out = await db.rpc('apply_order', {
      p: { ...order, channel: store.id, channel_name: store.name, count_stock: isNew && ownStock !== false }
    });
    const news = { order, sale: out.sale_id, unknown: out.unknown || [], short: out.short || [] };
    if (out.result === 'created' && (news.unknown.length || news.short.length)) {
      await log(store.id, 'venda', `Pedido ${order.external_id}: ${news.short.length ? 'vendeu sem ter em estoque' : 'produto desconhecido'}`,
        { short: news.short, unknown: news.unknown });
    }
    const message = isNew && ({ created: saleMessage, cancelled: cancelMessage }[out.result]);
    if (message) await tell(message(store, { ...news, gone: await soldOut(out.sale_id) }));
    // A loja mexeu no próprio anúncio quando vendeu ou cancelou: lê de novo em vez de adivinhar.
    // Não deu para ler? "Não sei quanto ela mostra" faz o ERP mandar a quantidade certa.
    if (isNew && ['created', 'cancelled', 'waiting'].includes(out.result)) {
      const items = new Set(order.items.map((item) => String(item.listing_id || '').split(':')[1]).filter(Boolean));
      for (const id of items) {
        await readListing(store, shop, id)
          .catch(() => db.update('marketplace_listings', `channel=eq.${store.id}&item_id=eq.${encodeURIComponent(id)}`, { stock: null }));
      }
    }
    return out;
  }

  /** Produtos que esta venda zerou. Não deu para saber? O aviso da venda sai do mesmo jeito. */
  async function soldOut(sale) {
    const moves = await db.select('stock_movements', `ref=eq.${encodeURIComponent(sale)}&qty_after=eq.0&delta=lt.0&select=name&order=id`).catch(() => []);
    return moves.map((move) => move.name);
  }

  async function syncOrders(store, shop, market, deadline) {
    const started = now();
    const since = market.last_poll ? Date.parse(market.last_poll) - 15 * MINUTE : started - HISTORY;
    const orders = await store.orders(shop, since);
    const count = { created: 0, cancelled: 0 };
    // Do mais antigo para o mais novo: na falta de estoque, quem comprou primeiro fica com a peça.
    orders.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    let problem = null;
    for (const order of orders) {
      if (now() > deadline) return count; // sem gravar last_poll: a próxima volta retoma daqui
      try {
        const out = await applyOrder(store, shop, order);
        if (out.result in count) count[out.result] += 1;
      } catch (error) { // um pedido com defeito não segura os outros, e volta na próxima
        problem = problem || new Recusa(500, `O pedido ${order.external_id} não entrou no ERP (${textOf(error)}). Confira na loja.`, { order: true });
      }
    }
    // Com defeito, insiste por um dia: mais que isso, cada volta releria pedidos demais.
    const done = problem ? Math.max(Date.parse(market.last_poll) || 0, started - DAY) : started;
    await db.update('marketplaces', `id=eq.${store.id}`, { last_poll: iso(done) });
    if (problem) throw problem;
    return count;
  }

  /** Relê os pedidos que ainda não chegaram ao fim: aviso de envio, entrega ou cancelamento pode se perder. */
  async function reviewOrders(store, shop, deadline) {
    const open = await db.select('sales', `channel_id=eq.${store.id}&status=eq.paid&fulfillment=neq.entregue&external_id=not.is.null&demo=is.false&sale_at=gte.${iso(now() - HISTORY)}&select=external_id&order=sale_at,id`);
    await pool(open, 4, async (sale) => {
      if (now() > deadline) return;
      // Número digitado errado à mão não existe na loja: não é problema dela.
      const order = await store.order(shop, sale.external_id).catch(() => null);
      if (order) await applyOrder(store, shop, order);
    });
  }

  /* --------------------------------- anúncios -------------------------------- */

  const listingRow = (store, row) => ({
    id: [store.id, row.item_id, row.variation_id].filter(Boolean).join(':'),
    channel: store.id,
    item_id: String(row.item_id),
    variation_id: row.variation_id ? String(row.variation_id) : null,
    sku: row.sku || null,
    title: String(row.title || '').slice(0, 200),
    price: row.price == null ? null : Number(row.price),
    stock: row.stock == null ? null : Math.max(0, Math.floor(Number(row.stock))),
    status: row.status || null,
    permalink: row.permalink || null,
    thumbnail: row.thumbnail ? String(row.thumbnail).replace(/^http:/, 'https:') : null,
    locked: row.locked === true,
    extra: row.extra || {},
    source: 'api'
  });

  async function saveListings(rows) {
    for (const part of chunk(rows, 300)) await db.upsert('marketplace_listings', part, 'id');
  }

  const readListing = async (store, shop, id) => saveListings((await store.listing(shop, id)).map((row) => listingRow(store, row)));

  async function syncListings(store, shop) {
    const found = await store.listings(shop);
    const rows = found.filter((row) => !row.unread).map((row) => listingRow(store, row));
    await saveListings(rows);
    // Anúncio que sumiu da loja sai da lista; se a pessoa ligou à mão, o vínculo fica guardado.
    const current = new Set(rows.map((row) => row.id));
    const unread = new Set(found.filter((row) => row.unread).map((row) => String(row.item_id))); // existe, só não deu para ler agora
    const old = await db.select('marketplace_listings', `channel=eq.${store.id}&source=eq.api&select=id,item_id,erp_sku,status&order=id`);
    const gone = rows.length ? old.filter((row) => !current.has(row.id) && !unread.has(row.item_id)) : [];
    const these = (list) => `id=${inList(list.map((row) => row.id))}`;
    for (const part of chunk(gone.filter((row) => !row.erp_sku), 100)) await db.remove('marketplace_listings', these(part));
    for (const part of chunk(gone.filter((row) => row.erp_sku && row.status !== 'closed'), 100)) {
      await db.update('marketplace_listings', these(part), { status: 'closed', locked: true });
    }
    await db.update('marketplaces', `id=eq.${store.id}`, { last_sync: iso(now()) });
    return rows;
  }

  /** Manda para as lojas a quantidade certa dos anúncios que ficaram errados. */
  async function pushStock(deadline) {
    const shops = new Map();
    const shopOf = (store) => {
      if (!shops.has(store.id)) {
        shops.set(store.id, open(store).catch(async (error) => { await note(store.id, error); return null; }));
      }
      return shops.get(store.id);
    };
    const result = { sent: 0, failed: 0 };
    while (now() < deadline) {
      const rows = await db.rpc('next_listings_to_push', { p_limit: 40 });
      if (!rows.length) break;
      const groups = new Map(); // um anúncio com variações vai em uma chamada só
      rows.forEach((row) => {
        const key = `${row.channel}:${row.item_id}`;
        groups.set(key, [...(groups.get(key) || []), row]);
      });
      await pool([...groups.values()], 4, async (group) => {
        const store = stores[group[0].channel];
        const shop = await shopOf(store);
        if (!shop) return; // loja sem acesso: o anúncio espera na fila, a culpa não é dele
        let error = null;
        try {
          await store.setStock(shop, group);
          result.sent += group.length;
        } catch (failure) {
          error = textOf(failure);
          result.failed += group.length;
        }
        for (const row of group) await db.rpc('listing_pushed', { p_id: row.id, p_sent: error ? null : row.wanted, p_error: error });
      });
    }
    return result;
  }

  /** O que muda de preço nesta loja para ficar igual ao ERP. Produto em que a pessoa pediu para não mexer fica fora. */
  async function pricePlan(store) {
    const [market, listings, products] = await Promise.all([
      marketOf(store.id),
      db.select('marketplace_listings', `channel=eq.${store.id}&source=eq.api&select=id,item_id,variation_id,sku,title,price,status&order=id`),
      db.select('products', 'select=sku,situation,channel_prices&order=id')
    ]);
    const bySku = new Map(products.map((product) => [product.sku.toUpperCase(), product]));
    (market.hands_off || []).forEach((sku) => bySku.delete(sku));
    return listings.reduce((changes, listing) => {
      const product = bySku.get(String(listing.sku || '').toUpperCase());
      const saved = product && product.situation === 'ativo' && product.channel_prices && product.channel_prices[store.id];
      const to = saved ? Number(saved.price) : 0;
      if (to > 0 && listing.status !== 'closed' && to !== Number(listing.price)) {
        changes.push({ ...listing, from: listing.price == null ? null : Number(listing.price), to });
      }
      return changes;
    }, []);
  }

  async function prices(store, dryRun) {
    const plan = await pricePlan(store);
    if (dryRun) return { changes: plan.map(({ sku, title, from, to }) => ({ sku, title, from, to })) };
    const shop = await open(store);
    const groups = new Map();
    plan.forEach((change) => groups.set(change.item_id, [...(groups.get(change.item_id) || []), change]));
    const failed = [];
    let updated = 0;
    await pool([...groups.values()], 4, async (group) => {
      try {
        await store.setPrice(shop, group);
        for (const change of group) await db.update('marketplace_listings', `id=eq.${encodeURIComponent(change.id)}`, { price: change.to });
        updated += group.length;
      } catch (error) {
        group.forEach((change) => failed.push({ sku: change.sku, error: textOf(error) }));
      }
    });
    await log(store.id, 'preço', `Preços: ${updated} atualizados, ${failed.length} recusados`, failed.length ? { failed } : null);
    return { updated, failed };
  }

  /* --------------------------------- rotinas --------------------------------- */

  const marketOf = async (channel) => (await db.select('marketplaces', `id=eq.${channel}`))[0] || { id: channel };

  async function sync(store, deadline) {
    const round = { store };
    try {
      const shop = await open(store);
      round.shop = shop;
      const [listings, orders] = await allSteps(
        async () => {
          const rows = await syncListings(store, shop);
          round.full = true;
          return rows;
        },
        async () => syncOrders(store, shop, await marketOf(store.id), deadline),
        () => reviewOrders(store, shop, deadline)
      );
      await note(store.id, null);
      const linked = await db.select('marketplace_listings', `channel=eq.${store.id}&wanted=is.null&select=id&order=id`);
      return { listings: listings.length, unlinked: linked.length, newOrders: orders.created, cancelled: orders.cancelled };
    } catch (error) {
      round.trouble = error;
      await note(store.id, error);
      throw error;
    } finally {
      // Arrumou na loja e tocou em Atualizar: o aviso sai da tela sem esperar o relógio.
      if (round.shop) background(vigia.look(round, deadline));
    }
  }

  /** Relógio do banco: rede de segurança para aviso perdido e quantidade mexida direto na loja. */
  async function tick(deadline) {
    const markets = await db.select('marketplaces', 'api_connected=is.true&enabled=is.true');
    const due = (time, every) => !time || Date.parse(time) <= now() - every;
    const rounds = [];
    await Promise.all(markets.filter((market) => stores[market.id]).map(async (market) => {
      const store = stores[market.id];
      const wantsOrders = due(market.last_poll, store.pollEvery);
      const wantsReview = due(market.last_sync, REVIEW_EVERY);
      if (!wantsOrders && !wantsReview) return;
      const round = { store };
      rounds.push(round);
      try {
        const shop = await open(store);
        round.shop = shop;
        await allSteps(
          async () => { if (wantsOrders) await syncOrders(store, shop, market, deadline); },
          async () => {
            if (!wantsReview) return;
            await syncListings(store, shop);
            round.full = true;
            await reviewOrders(store, shop, deadline);
          }
        );
        await note(store.id, null);
      } catch (error) {
        round.trouble = error;
        await note(store.id, error);
      }
    }));
    // O vigia olha enquanto o estoque sobe: nenhum espera o outro.
    const [sent] = await Promise.all([pushStock(deadline), ...rounds.map((round) => vigia.look(round, deadline))]);
    return sent;
  }

  /** Aviso da loja: só diz "olhe o pedido X". O pedido em si é sempre lido de volta na loja. */
  async function handleNotice(store, notice) {
    try {
      const market = await marketOf(store.id);
      if (!market.api_connected || !market.enabled) return;
      const shop = await open(store);
      if (notice.account && String(notice.account) !== String(shop.account)) return;
      const id = notice.order || (notice.shipment && await store.orderOfShipment(shop, notice.shipment));
      const order = id && await store.order(shop, id);
      if (order) await applyOrder(store, shop, order);
      if (notice.item) await readListing(store, shop, notice.item);
      await pushStock(now() + WORK_TIME);
    } catch (error) {
      await log(store.id, 'aviso', textOf(error), notice); // o relógio traz o pedido em seguida
    }
  }

  /* -------------------------------- autorização ------------------------------- */

  const appUrls = () => (env('APP_URL') || ERP_URL).split(',').map((url) => url.trim()).filter(Boolean);
  const isLocal = (url) => ['localhost', '127.0.0.1'].includes(url.hostname);

  /** Só volta para o próprio ERP: endereço de fora é trocado pelo oficial. */
  function safeReturn(candidate) {
    try {
      const url = new URL(candidate);
      const ours = appUrls().some((app) => url.origin === new URL(app).origin && url.pathname.startsWith(new URL(app).pathname));
      if (ours || isLocal(url)) return `${url.origin}${url.pathname}`;
    } catch (_) { /* endereço inválido */ }
    return appUrls()[0];
  }

  const comeback = (returnUrl, channel, message) => `${returnUrl}#marketplaces?loja=${channel}${message ? `&msg=${encodeURIComponent(message)}` : '&ok=1'}`;

  async function connect(store, user, returnUrl) {
    const keys = await keysOf(store);
    if (!isReady(store, keys)) throw new Recusa(409, `Faltam as chaves do aplicativo de ${store.name}.`);
    const back = safeReturn(returnUrl);
    if (store.direct) { // a loja entrega o acesso junto com as chaves
      await link(store, await store.exchange({ keys, http: http.bind(null, store.name), now }));
      return { url: comeback(back, store.id) };
    }
    const state = base64url(crypto.getRandomValues(new Uint8Array(24)));
    const verifier = base64url(crypto.getRandomValues(new Uint8Array(48)));
    const challenge = base64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    await db.remove('oauth_states', `created_at=lt.${iso(now() - 60 * MINUTE)}`);
    await db.insert('oauth_states', [{ state, channel: store.id, user_id: user, return_url: back, code_verifier: verifier }]);
    return { url: await store.authorizeUrl({ keys, redirectUri: redirectOf(store), state, challenge, now }) };
  }

  /**
   * Guarda o acesso e liga a loja. Religar a mesma conta mantém a data: os pedidos do intervalo baixam o
   * estoque. Vale também para quem desligou e ligou no mesmo dia; depois disso, a contagem é que manda.
   */
  async function link(store, fresh) {
    const [[old], market] = await Promise.all([db.select('marketplace_tokens', `channel=eq.${store.id}`), marketOf(store.id)]);
    const isSame = (account) => String(account) === String(fresh.account);
    let since = null;
    if (old && isSame(old.external_user_id)) since = old.connected_at;
    else if (!old && isSame(market.external_user_id) && Date.parse(market.last_poll) > now() - DAY) since = market.last_poll;
    await db.upsert('marketplace_tokens', [{
      ...tokenRow(store, fresh, since ? old : null),
      connected_at: since || iso(now())
    }], 'channel');
    await db.upsert('marketplaces', [{
      id: store.id,
      api_connected: true,
      enabled: true,
      account: fresh.name || null,
      external_user_id: String(fresh.account),
      last_error: null,
      expired: false,
      last_sync: null,
      ...(since ? {} : { last_poll: null })
    }], 'id');
    await log(store.id, 'ligação', `Ligada como ${fresh.name || fresh.account}`);
    background(sync(store, now() + WORK_TIME).catch(() => {}));
  }

  async function comeBack(store, query) {
    const [saved] = await db.select('oauth_states', `state=eq.${encodeURIComponent(query.get('state') || '')}&channel=eq.${store.id}`);
    if (!saved) return comeback(appUrls()[0], store.id, 'O pedido de ligação venceu. Toque em Conectar de novo.');
    await db.remove('oauth_states', `state=eq.${encodeURIComponent(saved.state)}`);
    const back = safeReturn(saved.return_url);
    if (Date.parse(saved.created_at) < now() - 15 * MINUTE) return comeback(back, store.id, 'O pedido de ligação venceu. Toque em Conectar de novo.');
    if (!query.get('code')) return comeback(back, store.id, 'A autorização não foi concluída no site da loja.');
    try {
      await link(store, await store.exchange({
        keys: await keysOf(store), query, redirectUri: redirectOf(store), noticeUrl: noticeOf(store), verifier: saved.code_verifier, http: http.bind(null, store.name), now
      }));
      return comeback(back, store.id);
    } catch (error) {
      await log(store.id, 'ligação', textOf(error));
      return comeback(back, store.id, textOf(error));
    }
  }

  async function disconnect(store) {
    await db.remove('marketplace_tokens', `channel=eq.${store.id}`);
    await db.update('marketplaces', `id=eq.${store.id}`, { api_connected: false, auto_stock: false, last_error: null, expired: false });
    await vigia.forget(store);
    await log(store.id, 'ligação', 'Desligada no ERP');
  }

  async function status() {
    const [tokens, markets] = await Promise.all([
      db.select('marketplace_tokens', 'select=channel,extra,updated_at'),
      db.select('marketplaces', 'select=id,account,last_error')
    ]);
    const channels = {};
    await Promise.all(Object.values(stores).map(async (store) => {
      const token = tokens.find((row) => row.channel === store.id);
      const market = markets.find((row) => row.id === store.id) || {};
      const keys = await keysOf(store);
      channels[store.id] = {
        ready: isReady(store, keys),
        saved: Object.keys(keys), // só os nomes: a tela pede apenas o que falta
        returnUrl: redirectOf(store),
        noticeUrl: noticeOf(store),
        connected: Boolean(token),
        account: market.account || null,
        error: market.last_error || null,
        expires: token && store.expires ? store.expires(token) : null
      };
    }));
    return { channels, push: await avisos.status() };
  }

  async function saveKeys(store, given) {
    const value = {};
    store.keyNames.forEach((name) => {
      const text = String((given || {})[name] || '').trim();
      if (text) value[name] = text.slice(0, 1000);
    });
    const [saved] = await db.select('server_vault', `key=eq.loja:${store.id}&select=value`);
    const merged = { ...(saved && saved.value), ...value };
    if (!isReady(store, { ...await keysOf(store), ...value })) throw new Recusa(400, 'Preencha todas as chaves.');
    await db.upsert('server_vault', [{ key: `loja:${store.id}`, value: merged, updated_at: iso(now()) }], 'key');
    await log(store.id, 'ligação', 'Chaves do aplicativo guardadas');
  }

  /* ----------------------------------- portas ---------------------------------- */

  function cors(request) {
    const origin = request.headers.get('origin') || '';
    let allowed = new URL(appUrls()[0]).origin;
    try {
      if (appUrls().some((app) => new URL(app).origin === origin) || isLocal(new URL(origin))) allowed = origin;
    } catch (_) { /* chamada sem origem: servidor, não navegador */ }
    return {
      'Access-Control-Allow-Origin': allowed,
      'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      Vary: 'Origin'
    };
  }

  async function act(request) {
    const body = await request.json().catch(() => ({}));
    const deadline = now() + WORK_TIME;
    const ticket = request.headers.get('x-erp-ticket');
    if (ticket) {
      if (await db.rpc('redeem_ticket', { p_token: ticket }) !== true) throw new Recusa(401, 'Bilhete inválido.');
      const work = body.action === 'tick' ? tick(deadline) : pushStock(deadline);
      background(work.catch((error) => log('erp', 'erro', textOf(error))));
      return { queued: true };
    }

    const login = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const user = login ? await db.member(login).catch(() => null) : null;
    if (!user) throw new Recusa(401, 'Entre no ERP de novo.');
    if (body.action === 'status') return status();
    if (body.action === 'test_push') {
      return { delivered: await avisos.send({ title: 'Avisos ligados', body: 'Quando vender, o aviso chega assim.', tag: 'teste', hash: '#painel' }, user) };
    }
    const store = storeOf(body.channel);
    switch (body.action) {
      case 'connect': return connect(store, user, body.returnUrl);
      case 'disconnect': await disconnect(store); return {};
      case 'keys': await saveKeys(store, body.keys); return {};
      case 'sync': return sync(store, deadline);
      case 'prices': return prices(store, body.dryRun !== false);
      default: throw new Recusa(400, 'Ação desconhecida.');
    }
  }

  async function handle(request) {
    const url = new URL(request.url);
    const [, door, channel] = /\/(aviso|retorno)\/([a-z]+)\/?$/.exec(url.pathname) || [];
    try {
      if (request.method === 'OPTIONS') return new Response('ok', { headers: cors(request) });
      if (door === 'retorno') return new Response(null, { status: 302, headers: { Location: await comeBack(storeOf(channel), url.searchParams) } });
      if (door === 'aviso') {
        const store = storeOf(channel);
        const raw = request.method === 'POST' ? await request.text() : '';
        const notice = raw ? await store.notice({
          raw, request, url, noticeUrl: noticeOf(store), keys: () => keysOf(store),
          // O que a loja entregou ao ligar (no Magalu, as senhas que assinam os avisos).
          extra: async () => ((await db.select('marketplace_tokens', `channel=eq.${store.id}&select=extra`))[0] || {}).extra || {}
        }) : null;
        if (notice) background(handleNotice(store, notice));
        return new Response(null); // 200 sem corpo: é o que as lojas esperam
      }
      if (request.method !== 'POST') return new Response('ok');
      return Response.json({ ok: true, ...(await act(request)) }, { headers: cors(request) });
    } catch (error) {
      const known = error instanceof Recusa;
      if (!known) console.error(error);
      if (door === 'aviso') return new Response(null);
      return Response.json({ ok: false, error: known ? error.message : 'O servidor das lojas tropeçou. Tente de novo.' },
        { status: known ? error.status : 500, headers: cors(request) });
    }
  }

  return { handle };
}
