/* The3dig ERP — integrações oficiais com marketplaces.
 * O navegador só pede ações às Edge Functions do Supabase; quem fala com a
 * API do marketplace (e guarda tokens/segredos) é o servidor. */
(function () {
  'use strict';

  // Canal → prefixo das Edge Functions. Novos canais entram aqui.
  const SUPPORTED = {
    mercadolivre: { auth: 'ml-auth', sync: 'ml-sync', label: 'Mercado Livre' }
  };

  let listings = [];

  function cfg() {
    const c = window.ERP_CONFIG || {};
    return { url: String(c.supabaseUrl || '').replace(/\/$/, ''), key: c.supabasePublishableKey };
  }

  async function call(fn, body) {
    const { url, key } = cfg();
    const token = await window.ERP.Auth.getAccessToken();
    if (!token) throw new Error('Faça login novamente.');
    let response;
    try {
      response = await fetch(`${url}/functions/v1/${fn}`, {
        method: 'POST',
        headers: { apikey: key, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {})
      });
    } catch (error) {
      throw new Error('Sem conexão com o servidor de integrações.');
    }
    let data = null;
    try { data = await response.json(); } catch (error) { /* corpo vazio */ }
    if (response.status === 404) {
      throw new Error('As funções de integração ainda não foram publicadas no Supabase (veja docs/INTEGRACOES.md).');
    }
    if (!response.ok || (data && data.ok === false)) {
      throw new Error((data && data.error) || `Erro ${response.status} no servidor de integrações.`);
    }
    return data || {};
  }

  function spec(channel) {
    const found = SUPPORTED[channel];
    if (!found) throw new Error('Este canal ainda não tem integração oficial.');
    return found;
  }

  async function connect(channel) {
    const returnUrl = window.location.origin + window.location.pathname;
    const data = await call(spec(channel).auth, { action: 'start', returnUrl });
    if (!data.url) throw new Error('O servidor não devolveu o link de autorização.');
    window.location.href = data.url;
  }

  function disconnect(channel) {
    return call(spec(channel).auth, { action: 'disconnect' });
  }

  function sync(channel) {
    return call(spec(channel).sync, { action: 'pull' });
  }

  function push(channel, options) {
    const opts = options || {};
    return call(spec(channel).sync, {
      action: 'push',
      dryRun: opts.dryRun !== false,
      includePrices: opts.includePrices === true
    });
  }

  async function refreshListings() {
    try {
      const rows = [];
      const pageSize = 1000;
      for (let from = 0; ; from += pageSize) {
        const page = await window.ERP.SupabaseSync.request(
          'marketplace_listings?select=id,channel,item_id,variation_id,sku,title,price,stock,status,permalink&order=title.asc',
          { method: 'GET', headers: { Range: `${from}-${from + pageSize - 1}`, 'Range-Unit': 'items' } }
        );
        if (!Array.isArray(page)) break;
        rows.push(...page);
        if (page.length < pageSize) break;
      }
      listings = rows;
    } catch (error) {
      // Sem a migração rodada ou offline: mantém o que já tinha.
    }
    return listings;
  }

  function listingStats(channel) {
    const skus = new Set(window.ERP.Store.state.products.map((p) => p.sku.toUpperCase()));
    const mine = listings.filter((l) => l.channel === channel);
    const linked = mine.filter((l) => l.sku && skus.has(String(l.sku).toUpperCase())).length;
    return { total: mine.length, linked, unlinked: mine.length - linked };
  }

  // Volta do site do marketplace: ERP/#marketplaces?ml=ok | ml=error&msg=...
  // Lido no carregamento: o roteador do app reescreve o hash logo em seguida.
  const initialReturn = String(window.location.hash || '').match(/[?&]ml=(ok|error)(?:&msg=([^&]*))?/);

  function handleReturn() {
    const match = initialReturn;
    refreshListings().then(() => {
      if (window.ERP.App && window.ERP.App.renderAll) window.ERP.App.renderAll();
    });
    if (!match) return;
    const toast = window.ERP.Toast;
    if (match[1] === 'ok') {
      toast.success('Mercado Livre conectado', 'Clique em Sincronizar para trazer anúncios e pedidos.', 9000);
    } else {
      toast.danger('Conexão não concluída', decodeURIComponent(match[2] || 'O Mercado Livre recusou a autorização.'), 10000);
    }
    history.replaceState(null, '', window.location.pathname + '#marketplaces');
  }

  window.ERP = window.ERP || {};
  window.ERP.Integrations = {
    isSupported: (channel) => Boolean(SUPPORTED[channel]),
    connect,
    disconnect,
    sync,
    push,
    refreshListings,
    listingStats,
    handleReturn,
    get listings() { return listings; }
  };
})();
