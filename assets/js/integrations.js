/* The3dig ERP — lojas ligadas por API.
 * O navegador só pede; quem fala com a loja (e guarda as chaves) é a função
 * "lojas" no servidor. Aqui ficam os anúncios e a situação de cada loja. */
(function () {
  'use strict';

  const COLUMNS = 'id,channel,item_id,variation_id,sku,erp_sku,title,price,stock,wanted,status,permalink,source,sync_state,sync_error,synced_at,locked,extra';

  /*
   * Como ligar cada loja. `setup` é o que fazer antes de ter as chaves; `fields` são as chaves que a
   * própria loja entrega para quem cadastra o aplicativo: a pessoa cola aqui e elas vão direto para
   * o cofre do servidor. `of` é como se fala da loja ("a chave do Magalu").
   * O terceiro item de cada campo é o formato da chave: size, o tamanho exato; min, o menor que serve;
   * digits, só número; starts, o começo. Só entra o que é certo: regra errada recusaria a chave verdadeira.
   */
  const GUIDES = {
    mercadolivre: {
      of: 'do Mercado Livre',
      setup: [
        'Abra o site abaixo e entre com a conta da loja.',
        'Em Minhas aplicações, toque nos três pontinhos do aplicativo do ERP e em Editar. O site pode pedir um código do seu celular.',
        'Toque no olho ao lado de Chave secreta, copie, cole aqui e toque em Guardar. Depois é só conectar.'
      ],
      site: ['Abrir o Mercado Livre Developers', 'https://developers.mercadolivre.com.br/devcenter'],
      fields: [['client_id', 'ID do aplicativo', { digits: true }], ['client_secret', 'Chave secreta', { size: 32 }]]
    },
    magalu: {
      of: 'do Magalu',
      note: 'Não tem fila de aprovação. Precisa do login da empresa (CNPJ) no Magalu.',
      setup: [
        'O Magalu cria o aplicativo por um programa dele, no computador. Peça para o Claude abrir.',
        'Quando a tela do Magalu aparecer, entre com a conta da loja e autorize.',
        'Cole aqui as duas chaves que o programa mostrar e toque em Guardar. Depois é só conectar.'
      ],
      site: ['Ver a explicação do Magalu', 'https://developers.magalu.com/docs/first-steps/create-an-application/create-application'],
      fields: [['client_id', 'Client ID', { size: 43 }], ['client_secret', 'Client Secret', { size: 43 }]]
    },
    shopee: {
      of: 'da Shopee',
      note: 'A Shopee só aceita loja com CNPJ e pelo menos 1 pedido nos últimos 30 dias. Ela responde em até 3 dias úteis.',
      setup: [
        'Abra o site abaixo e crie um login de desenvolvedor. Pode ser com outro e-mail e outra senha.',
        'Em App List, escolha "Shopee Seller", entre com o login da loja, marque "Registered Business Seller", preencha os dados da empresa e envie.',
        'Depois de aprovado, crie o aplicativo "Seller In-House System" e coloque no ar ("Go Live") com os endereços abaixo.',
        'Cole aqui o Partner ID e a Partner Key do tipo "Live" e toque em Guardar. Depois é só conectar.'
      ],
      site: ['Abrir a Shopee Open Platform', 'https://open.shopee.com/'],
      fields: [['partner_id', 'Partner ID', { digits: true }], ['partner_key', 'Partner Key', { min: 40 }]]
    },
    amazon: {
      of: 'da Amazon',
      note: 'A Amazon só libera para conta no plano Profissional, e a aprovação costuma passar de 2 semanas.',
      setup: [
        'No Seller Central, abra Apps e serviços → Desenvolver apps e peça acesso como desenvolvedor privado.',
        'Com o acesso aprovado, crie o aplicativo e autorize a sua própria loja.',
        'Cole aqui as chaves.'
      ],
      fields: [
        ['client_id', 'Client ID (LWA)', { min: 40, starts: 'amzn1.application-oa2-client.' }],
        ['client_secret', 'Client Secret', { min: 40 }], // a antiga não tem começo fixo
        ['refresh_token', 'Refresh Token', { min: 40, starts: 'Atzr|' }],
        ['seller_id', 'ID do vendedor', { min: 10 }]
      ]
    },
    tiktok: {
      note: 'O TikTok só libera a ligação para lojas que têm gerente de conta. Enquanto isso, anote os anúncios no ERP: ele mostra qual quantidade corrigir.',
      setup: [],
      fields: []
    },
    shein: { note: 'Esta loja ainda não tem ligação automática no ERP.', setup: [], fields: [] }
  };

  let listings = [];
  // online: null = ainda não perguntei; false = a função "lojas" não está publicada
  let server = { online: null, channels: {}, push: {} };
  let notify = () => {};

  const Store = () => window.ERP.Store;
  const Sync = () => window.ERP.SupabaseSync;
  const upper = (value) => String(value || '').trim().toUpperCase();

  /* ----------------------- conversa com o servidor ----------------------- */

  function base() {
    const c = window.ERP_CONFIG || {};
    return { url: `${String(c.supabaseUrl || '').replace(/\/$/, '')}/functions/v1/lojas`, key: c.supabasePublishableKey };
  }

  async function call(action, body) {
    const { url, key } = base();
    const token = await window.ERP.Auth.getAccessToken();
    if (!token) throw new Error('Entre no ERP de novo.');
    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { apikey: key, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...(body || {}) })
      });
    } catch (error) {
      throw new Error('Sem internet, ou o servidor das lojas não respondeu.');
    }
    let data = null;
    try { data = await response.json(); } catch (error) { /* corpo vazio */ }
    if (response.status === 404) {
      const error = new Error('O servidor das lojas ainda não foi publicado.');
      error.missing = true;
      throw error;
    }
    if (!response.ok || (data && data.ok === false)) {
      throw new Error((data && data.error) || `O servidor das lojas respondeu com erro ${response.status}.`);
    }
    return data || {};
  }

  const rpc = (name, args) => Sync().request(`rpc/${name}`, { method: 'POST', body: JSON.stringify(args) });

  /* --------------------------- situação da loja --------------------------- */

  async function loadStatus() {
    try {
      const data = await call('status');
      server = { online: true, channels: data.channels || {}, push: data.push || {} };
    } catch (error) {
      if (error.missing) server = { online: false, channels: {}, push: {} };
    }
    return server;
  }

  /** ready: as chaves do aplicativo já estão no servidor; é só autorizar. */
  function channelState(channel) {
    return { online: server.online, ready: false, ...(server.channels[channel] || {}) };
  }

  function guide(channel) {
    const found = GUIDES[channel] || GUIDES.shein;
    const state = channelState(channel);
    const saved = state.saved || [];
    const fields = found.fields.map(([name, label]) => ({ name, label }));
    return {
      note: found.note || '',
      setup: found.setup,
      site: found.site || null,
      connect: [
        'Toque em Conectar.',
        'No site da loja, entre com a conta da loja e autorize.',
        'Você volta para o ERP com a loja ligada.'
      ],
      fields,
      missing: fields.filter((field) => !saved.includes(field.name)),
      isNew: !saved.length, // aplicativo ainda por criar: precisa dos endereços
      returnUrl: state.returnUrl || `${base().url}/retorno/${channel}`,
      noticeUrl: state.noticeUrl || `${base().url}/aviso/${channel}`
    };
  }

  /** Dá para ligar esta loja? (falso: a loja não oferece ligação para nós) */
  const isSupported = (channel) => (GUIDES[channel] || GUIDES.shein).fields.length > 0;

  async function connect(channel) {
    const data = await call('connect', { channel, returnUrl: window.location.origin + window.location.pathname });
    if (!data.url) throw new Error('A loja não devolveu o endereço para autorizar.');
    window.location.href = data.url;
  }

  const disconnect = (channel) => call('disconnect', { channel });
  const sync = (channel) => call('sync', { channel });
  const prices = (channel, dryRun) => call('prices', { channel, dryRun });

  /**
   * O que dizer da chave colada: só a quantidade, nunca o conteúdo.
   * bad: claramente não é a chave (a senha que o navegador ofereceu, um e-mail, um pedaço) e não se guarda.
   * warn: maior do que a que conhecemos. A loja pode ter mudado o formato, então avisa e deixa guardar.
   */
  function checkKey(channel, name, text) {
    const { of, fields } = GUIDES[channel];
    const [, label, rule] = fields.find(([id]) => id === name);
    const value = String(text || '').trim();
    const count = value.length;
    const letters = `${count} ${count === 1 ? 'letra' : 'letras'}`;
    const came = `${count === 1 ? 'Veio' : 'Vieram'} ${letters}`;
    const least = rule.size || rule.min;
    const bad = (why) => ({ tone: 'bad', text: why });

    if (!count) return bad('Falta colar a chave.');
    if (rule.digits) {
      return /\D/.test(value)
        ? bad(`${came}, e aqui vai só número. Cole o ${label} que a loja mostrou.`)
        : { tone: 'good', text: `${count} ${count === 1 ? 'número' : 'números'}, parece certo` };
    }
    if (count < least) {
      return bad(`${came}, e a chave ${of} tem ${rule.size ? '' : 'pelo menos '}${least}. ${count * 2 < least
        ? 'Parece uma senha: cole a chave que a loja mostrou.'
        : 'Veio cortada: copie a chave inteira.'}`);
    }
    if (/[\s@]/.test(value)) return bad('Tem espaço ou @ no meio, e chave de loja não tem. Cole só a chave que a loja mostrou.');
    if (rule.starts && !value.startsWith(rule.starts)) return bad(`O ${label} ${of} começa com “${rule.starts}”. Confira se copiou o campo certo.`);
    if (rule.size && count > rule.size) return { tone: 'warn', text: `${came}, e a chave ${of} tem ${rule.size}. Confira se copiou só a chave.` };
    return { tone: 'good', text: `${letters}, ${rule.size ? 'tamanho certo' : 'parece certo'}` };
  }

  async function saveKeys(channel, keys) {
    const refused = Object.entries(keys).map(([name, text]) => checkKey(channel, name, text)).find((said) => said.tone === 'bad');
    if (refused) throw new Error(refused.text);
    await call('keys', { channel, keys });
    await loadStatus();
  }

  /* ------------------------------- anúncios ------------------------------- */

  async function refreshListings() {
    try {
      const rows = [];
      const pageSize = 1000;
      for (let from = 0; ; from += pageSize) {
        const page = await Sync().request(`marketplace_listings?select=${COLUMNS}&order=title.asc,id.asc`, {
          method: 'GET', headers: { Range: `${from}-${from + pageSize - 1}`, 'Range-Unit': 'items' }
        });
        if (!Array.isArray(page)) break;
        rows.push(...page);
        if (page.length < pageSize) break;
      }
      listings = rows;
    } catch (error) {
      // Sem internet (ou banco na versão antiga): fica com o que já tinha.
    }
    return listings;
  }

  // O banco avisa uma vez por anúncio mudado: junta a rajada em uma leitura só.
  let refreshTimer = null;
  function listingsChanged() {
    window.clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(() => refreshListings().then(() => notify()), 400);
  }

  const isLinked = (listing) => listing.wanted !== null && listing.wanted !== undefined;

  const handsOffOf = (channel) => {
    const store = Store();
    return (store && store.state && (store.state.marketplaces[channel] || {}).handsOff) || [];
  };

  /** Anúncio que está vendendo bem: a pessoa pediu para o ERP só olhar, sem mudar quantidade nem preço. */
  const isHandsOff = (listing) => handsOffOf(listing.channel).includes(upper(listing.sku));

  /** Nomes dos produtos em que o ERP não mexe nesta loja. */
  const handsOffNames = (channel) => handsOffOf(channel).map((sku) => {
    const product = Store().findBySku(sku);
    return product ? product.name : sku;
  });

  /**
   * Loja mostrando uma quantidade que precisa de correção. Na loja corrigida à mão, mostrar um pouco
   * menos não atrapalha: só pede quando mostra mais do que deveria (venderia sem ter) ou menos da
   * metade (deixa de vender).
   */
  function isWrong(listing) {
    if (!isLinked(listing) || listing.locked || listing.stock === null) return false;
    if (isHandsOff(listing)) return listing.wanted === 0 && listing.stock > 0; // acabou aqui e a loja continua vendendo
    if (listing.source === 'manual' && listing.stock <= listing.wanted) return listing.stock * 2 < listing.wanted;
    return listing.stock !== listing.wanted;
  }

  function listingStats(channel) {
    const mine = channel ? listings.filter((listing) => listing.channel === channel) : listings;
    const linked = mine.filter(isLinked).length;
    return {
      total: mine.length,
      linked,
      unlinked: mine.length - linked,
      wrong: mine.filter(isWrong).length,
      errors: mine.filter((listing) => listing.sync_state === 'erro').length
    };
  }

  const listingsOf = (sku) => listings.filter((listing) => upper(listing.sku) === upper(sku));

  /** O que muda nos anúncios desta loja com estes limites (para a pessoa conferir antes de ligar). */
  function differences(channel, limits) {
    const products = new Map(Store().state.products.map((product) => [upper(product.sku), product]));
    return listings.filter((listing) => listing.channel === channel && !listing.locked && !isHandsOff(listing)).reduce((out, listing) => {
      const product = products.get(upper(listing.sku));
      if (!product) return out;
      const cap = limits.stockCap == null ? Infinity : limits.stockCap;
      const to = Store().isActive(product)
        ? Math.max(0, Math.min(cap, Store().freeStock(product) - (limits.stockReserve || 0)))
        : 0;
      if (to !== listing.stock) out.push({ listing, from: listing.stock, to });
      return out;
    }, []);
  }

  async function linkListing(id, sku) {
    await rpc('link_listing', { p_id: id, p_sku: sku });
    await refreshListings();
  }

  /** Trava (ou solta) o produto deste anúncio nesta loja. */
  async function setHandsOff(listing, on) {
    await rpc('set_hands_off', { p_channel: listing.channel, p_sku: listing.sku, p_on: on });
    await Promise.all([Sync().refresh(['marketplaces']), refreshListings()]);
  }

  async function retry(channel) {
    await rpc('retry_listings', { p_channel: channel || null });
    await refreshListings();
  }

  /* Loja sem ligação automática: o anúncio é anotado e corrigido à mão. */

  async function saveManual(entry) {
    const id = entry.id || `m_${entry.channel}_${window.ERP.utils.uid('l')}`;
    await Sync().request('marketplace_listings?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([{ ...entry, id, source: 'manual', synced_at: new Date().toISOString() }])
    });
    await refreshListings();
  }

  async function markFixed(listing) {
    await Sync().request(`marketplace_listings?id=eq.${encodeURIComponent(listing.id)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ stock: listing.wanted, synced_at: new Date().toISOString() })
    });
    await refreshListings();
  }

  async function removeManual(id) {
    await Sync().request(`marketplace_listings?id=eq.${encodeURIComponent(id)}&source=eq.manual`, {
      method: 'DELETE', headers: { Prefer: 'return=minimal' }
    });
    await refreshListings();
  }

  /* -------------------------------- partida ------------------------------- */

  // Volta do site da loja: ERP/#marketplaces?loja=<canal>&ok=1 (ou &msg=<motivo>).
  // Lido no carregamento: o roteador do app reescreve o endereço logo em seguida.
  const comeback = /[?&]loja=([a-z]+)(?:&ok=(1))?(?:&msg=([^&]*))?/.exec(String(window.location.hash || ''));

  function showComeback() {
    if (!comeback) return;
    const [, channel, ok, message] = comeback;
    const market = window.ERP.MARKETPLACES.find((item) => item.id === channel);
    const name = market ? market.name : 'Loja';
    if (ok) {
      window.ERP.Toast.success(`${name} ligada!`, 'Buscando os anúncios e os pedidos. As próximas vendas entram sozinhas.', 10000);
    } else {
      window.ERP.Toast.danger(`${name} não foi ligada`, decodeURIComponent(message || 'A autorização não foi concluída.'), 12000);
    }
    window.history.replaceState(null, '', `${window.location.pathname}#marketplaces`);
  }

  async function start(onChange) {
    notify = onChange;
    showComeback();
    await Promise.all([loadStatus(), refreshListings()]);
    notify();
  }

  window.ERP = window.ERP || {};
  window.ERP.Integrations = {
    start,
    call,
    loadStatus,
    channelState,
    guide,
    isSupported,
    connect,
    disconnect,
    sync,
    prices,
    checkKey,
    saveKeys,
    refreshListings,
    listingsChanged,
    listingStats,
    listingsOf,
    isLinked,
    isWrong,
    isHandsOff,
    handsOffNames,
    setHandsOff,
    differences,
    linkListing,
    retry,
    saveManual,
    markFixed,
    removeManual,
    get listings() { return listings; },
    get pushKey() { return server.push.publicKey || null; }
  };
})();
