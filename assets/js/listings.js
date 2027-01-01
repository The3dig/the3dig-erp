/* The3dig ERP — tela Anúncios: o que cada loja mostra × o que deveria mostrar. */
(function () {
  'use strict';

  const { Store, utils, Toast, Dialog, Thumb, Integrations, Marks, MARKETPLACES } = window.ERP;
  const esc = (v) => utils.escapeHtml(v);
  const upper = (v) => String(v || '').trim().toUpperCase();
  const plural = (n, one, many) => `${utils.formatNumber(n)} ${n === 1 ? one : many}`;
  const PAGE = 60;

  const view = { filter: null, channel: '', query: '', limit: PAGE };

  const market = (id) => MARKETPLACES.find((item) => item.id === id) || { id, name: id };
  const auto = (listing) => {
    const config = Store.state.marketplaces[listing.channel];
    return Boolean(listing.source === 'api' && config && config.apiConnected && config.enabled && config.autoStock);
  };
  const handsOff = (listing) => Integrations.isHandsOff(listing);

  /** Em que pé está o anúncio. "corrigindo" se resolve sozinho; os outros esperam alguém. */
  function stateOf(listing) {
    if (listing.sync_state === 'erro') return 'erro';
    if (!Integrations.isLinked(listing)) return 'solto';
    if (Integrations.isWrong(listing)) return auto(listing) && !handsOff(listing) ? 'corrigindo' : 'errado';
    return handsOff(listing) ? 'travado' : 'certo';
  }

  const FILTERS = [
    { id: 'errado', label: 'Corrigir' },
    { id: 'solto', label: 'Sem produto' },
    { id: 'erro', label: 'Com erro' },
    { id: 'falta', label: 'Falta anunciar' },
    { id: 'todos', label: 'Todos' }
  ];

  /** Produtos à venda, com estoque, que ainda não estão nas lojas que o ERP conhece. */
  function missing(listings) {
    const stores = view.channel ? [view.channel] : MARKETPLACES.map((item) => item.id).filter((id) => listings.some((l) => l.channel === id));
    const has = new Set(listings.map((listing) => `${listing.channel}|${upper(listing.sku)}`));
    return Store.state.products
      .filter((product) => Store.isActive(product) && product.stock > 0)
      .map((product) => ({ product, stores: stores.filter((id) => !has.has(`${id}|${upper(product.sku)}`)) }))
      .filter((entry) => entry.stores.length)
      .sort((a, b) => b.product.stock * b.product.cost - a.product.stock * a.product.cost);
  }

  /* ------------------------------ desenho ------------------------------ */

  const chip = (id) => {
    const item = market(id);
    return `<span class="store-chip">${item.logo ? `<img src="${item.logo}" alt="">` : ''}${esc(item.name)}</span>`;
  };
  const button = (attr, id, icon, label, tone) => (
    `<button type="button" class="btn ${tone || 'btn-ghost'} btn-sm" ${attr}="${esc(id)}">${icon ? `<svg class="icon"><use href="#${icon}"/></svg>` : ''}${label}</button>`
  );
  const iconButton = (attr, id, icon, label, on) => (
    `<button type="button" class="icon-btn" ${attr}="${esc(id)}" title="${label}" aria-label="${label}"${on === undefined ? '' : ` aria-pressed="${on}"`}><svg class="icon"><use href="#${icon}"/></svg></button>`
  );

  function rowHtml(listing) {
    const state = stateOf(listing);
    const product = Store.findBySku(listing.sku || '');
    const manual = listing.source === 'manual';
    const still = handsOff(listing);
    const now = listing.stock == null ? '?' : listing.stock;
    const quantity = {
      certo: `<strong>${now}</strong><span>${listing.locked ? 'estoque na loja (Full)' : 'certo'}</span>`,
      travado: `<strong>${now}</strong><span>não mexo · você tem ${listing.wanted}</span>`,
      errado: `<strong>${now} → ${listing.wanted}</strong><span>${still ? 'acabou: corrija na loja' : manual ? 'corrigir na loja' : 'errado na loja'}</span>`,
      corrigindo: `<strong>${now} → ${listing.wanted}</strong><span>corrigindo…</span>`,
      solto: `<strong>${now}</strong><span>sem produto</span>`,
      erro: `<strong>${now} → ${listing.wanted == null ? '?' : listing.wanted}</strong><span>a loja recusou</span>`
    }[state];
    const perfect = product && Marks.check(product, listing.channel).state === 'perfeito';
    const actions = [
      state === 'solto' ? button('data-listing-link', listing.id, 'i-link', 'Ligar ao produto', 'btn-primary') : '',
      state === 'errado' && manual ? button('data-listing-fixed', listing.id, 'i-check', 'Já corrigi', 'btn-soft') : '',
      state === 'errado' && !manual && !still ? button('data-market-open', listing.channel, 'i-sliders', 'Corrigir sozinho', 'btn-soft') : '',
      state === 'erro' ? button('data-listing-retry', listing.channel, 'i-refresh', 'Tentar de novo', 'btn-soft') : '',
      listing.permalink && /^https:\/\//.test(listing.permalink)
        ? `<a class="icon-btn" href="${esc(listing.permalink)}" target="_blank" rel="noopener" title="Abrir na loja" aria-label="Abrir na loja"><svg class="icon"><use href="#i-link"/></svg></a>` : '',
      state !== 'solto' && !manual ? iconButton('data-listing-lock', listing.id, 'i-lock', still ? 'O ERP não mexe neste anúncio. Toque para deixar mexer' : 'Não mexer neste anúncio', still) : '',
      state !== 'solto' && !manual ? iconButton('data-listing-link', listing.id, 'i-refresh', 'Trocar o produto ligado') : '',
      manual ? iconButton('data-listing-edit', listing.id, 'i-pencil', 'Editar') : '',
      manual ? iconButton('data-listing-remove', listing.id, 'i-trash', 'Tirar da lista') : ''
    ].join('');
    return `
      <li class="listing-row is-${state}">
        ${product ? Thumb(product) : '<span class="prod-avatar is-empty"><svg class="icon"><use href="#i-link"/></svg></span>'}
        <div class="listing-info">
          <strong>${esc(listing.title || (product && product.name) || listing.item_id)}</strong>
          <span>${chip(listing.channel)} ${perfect ? `${Marks.pill('perfeito')} ` : ''}${esc(listing.sku || 'sem código')}${listing.price ? ` · ${utils.formatMoney(listing.price)}` : ''}${listing.item_id ? ` · nº ${esc(listing.item_id)}` : ''}</span>
          ${listing.sync_error ? `<span class="listing-error">${esc(listing.sync_error)}</span>` : ''}
        </div>
        <div class="listing-qty">${quantity}</div>
        <div class="listing-actions">${actions}</div>
      </li>`;
  }

  const missingHtml = ({ product, stores }) => `
    <li class="listing-row">
      ${Thumb(product)}
      <div class="listing-info">
        <strong>${esc(product.name)}</strong>
        <span>${esc(product.sku)} · ${Store.isKit(product) ? `dá para montar ${product.stock}` : plural(product.stock, 'unidade parada', 'unidades paradas')}</span>
      </div>
      <div class="listing-stores">${stores.map(chip).join('')}</div>
      <div class="listing-actions">${button('data-edit-product', product.id, 'i-pencil', 'Ver produto')}</div>
    </li>`;

  function counts(listings) {
    const out = { errado: 0, solto: 0, erro: 0, corrigindo: 0, travado: 0, certo: 0, todos: listings.length };
    listings.forEach((listing) => { out[stateOf(listing)] += 1; });
    return out;
  }

  function render() {
    const everything = Integrations.listings;
    const pending = counts(everything);
    const body = document.getElementById('listingsBody');
    const inStore = view.channel ? everything.filter((listing) => listing.channel === view.channel) : everything;
    const totals = counts(inStore);
    const without = missing(everything);
    totals.falta = everything.length ? without.length : 0;
    // Sem escolha: abre onde tem coisa para resolver.
    const filter = view.filter || ['errado', 'solto', 'erro'].find((id) => totals[id]) || 'todos';

    const words = view.query.trim();
    let items;
    if (filter === 'falta') {
      const found = words ? new Set(Dialog.searchProducts(words).map((product) => product.id)) : null;
      items = without.filter((entry) => !found || found.has(entry.product.id));
    } else {
      const norm = (text) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const parts = norm(words).split(/\s+/).filter(Boolean);
      items = inStore.filter((listing) => (filter === 'todos' || stateOf(listing) === filter)
        && parts.every((part) => norm(`${listing.title} ${listing.sku} ${listing.item_id}`).includes(part)));
    }

    const focused = document.activeElement && document.activeElement.id === 'listingSearch';
    body.innerHTML = `
      <div class="page-head">
        <div>
          <p class="kicker">Lojas</p>
          <h1>Anúncios</h1>
          <p class="page-sub">${everything.length
            ? `${plural(everything.length, 'anúncio', 'anúncios')} · ${pending.errado ? `${plural(pending.errado, 'quantidade errada', 'quantidades erradas')}` : 'quantidades certas'}${pending.corrigindo ? ` · corrigindo ${pending.corrigindo}` : ''}`
            : 'O que cada loja mostra, comparado com o seu estoque.'}</p>
        </div>
        <div class="head-actions">
          <button type="button" class="btn btn-ghost" data-nav="marketplaces"><svg class="icon"><use href="#i-store"/></svg>Lojas</button>
          <button type="button" class="btn btn-soft" data-listing-new><svg class="icon"><use href="#i-plus"/></svg>Anotar anúncio</button>
        </div>
      </div>
      <div class="seg-tabs" role="group" aria-label="Quais anúncios mostrar">${FILTERS.map((item) => `
        <button type="button" class="seg-tab ${item.id === filter ? 'is-active' : ''}" data-listing-filter="${item.id}">${item.label} <span class="seg-count">${totals[item.id]}</span></button>`).join('')}
      </div>
      <div class="card table-card">
        <div class="table-toolbar">
          <label class="search"><svg class="icon"><use href="#i-search"/></svg>
            <input type="search" id="listingSearch" value="${esc(view.query)}" placeholder="Nome, código ou número do anúncio…" autocomplete="off" aria-label="Buscar anúncio"></label>
          <select id="listingChannel" class="mini-select" aria-label="Loja">
            <option value="">Todas as lojas</option>
            ${MARKETPLACES.map((item) => `<option value="${item.id}" ${item.id === view.channel ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}
          </select>
        </div>
        ${items.length ? `<ul class="listing-list">${items.slice(0, view.limit).map(filter === 'falta' ? missingHtml : rowHtml).join('')}</ul>` : emptyHtml(filter, everything.length)}
        ${items.length > view.limit ? `<div class="more-row"><button type="button" class="btn btn-ghost" data-listing-more>Mostrar mais (${view.limit} de ${utils.formatNumber(items.length)})</button></div>` : ''}
      </div>`;
    if (focused) {
      const input = document.getElementById('listingSearch');
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  }

  function emptyHtml(filter, any) {
    const [title, text] = !any
      ? ['Nenhum anúncio aqui ainda', 'Ligue uma loja para os anúncios aparecerem sozinhos, ou anote os da loja que ainda não dá para ligar.']
      : ({
        errado: ['Tudo certo', 'Todas as lojas mostram a quantidade que você tem.'],
        solto: ['Tudo ligado', 'Todo anúncio tem um produto do ERP.'],
        erro: ['Nenhum erro', 'As lojas aceitaram todas as correções.'],
        falta: ['Tudo anunciado', 'Todo produto com estoque está nas lojas que o ERP conhece.']
      }[filter] || ['Nada encontrado', 'Tente outra busca.']);
    return `<div class="table-empty"><span class="empty-icon"><svg class="icon"><use href="#${any ? 'i-check' : 'i-megaphone'}"/></svg></span><strong>${title}</strong><p>${text}</p></div>`;
  }

  /* ------------------------------- ações ------------------------------- */

  const byId = (id) => Integrations.listings.find((listing) => listing.id === id);

  async function act(task, done) {
    try {
      await task();
      window.ERP.App.renderAll();
      if (done) Toast.success(done);
    } catch (error) {
      Toast.danger('Não deu para salvar', error.message, 9000);
    }
  }

  async function link(id) {
    const listing = byId(id);
    const product = await Dialog.pickProduct({ title: 'Qual produto é este?', message: `${listing.title || 'Anúncio'} · ${market(listing.channel).name}`, like: listing.title });
    if (product) await act(() => Integrations.linkListing(id, product.sku), `Ligado a ${product.sku}`);
  }

  /** Está vendendo bem? Trava: o ERP só olha. Soltar pede confirmação, porque a loja pode mudar na hora. */
  async function lock(id) {
    const listing = byId(id);
    const store = market(listing.channel).name;
    const on = !handsOff(listing);
    if (!on) {
      const answer = await Dialog.confirm({
        title: 'Deixar o ERP mexer neste anúncio?',
        message: `${listing.title} · ${store}\nHoje a loja mostra ${listing.stock == null ? '?' : listing.stock} e você tem ${listing.wanted}. A quantidade volta a ser corrigida pelo ERP.`,
        confirmLabel: 'Deixar mexer'
      });
      if (!answer) return;
    }
    await act(() => Integrations.setHandsOff(listing, on), on ? `O ERP não mexe mais neste produto em ${store}` : `${store} volta a ser corrigida neste produto`);
  }

  /** Loja sem ligação automática: a pessoa anota o anúncio e o ERP avisa quando a quantidade ficar errada. */
  async function edit(id) {
    const before = id ? byId(id) : null;
    const product = before ? Store.findBySku(before.sku || '') : await Dialog.pickProduct({ title: 'Anúncio de qual produto?' });
    if (!product) return;
    const manualStores = MARKETPLACES.filter((item) => !Store.state.marketplaces[item.id].apiConnected);
    const field = (name, label, value, extra) => (
      `<label class="field"><span>${label}</span><input type="text" name="${name}" value="${esc(value == null ? '' : value)}" autocomplete="off" ${extra || ''}></label>`
    );
    const entry = await Dialog.form({
      title: product.name,
      confirmLabel: 'Salvar',
      body: `
        <label class="field"><span>Loja</span><select name="channel">${manualStores.map((item) => (
          `<option value="${item.id}" ${(before ? before.channel : view.channel) === item.id ? 'selected' : ''}>${esc(item.name)}</option>`)).join('')}</select></label>
        <div class="field-row">
          ${field('stock', 'Quantidade que está na loja', before ? before.stock : '', 'inputmode="numeric"')}
          ${field('price', 'Preço na loja (R$)', before && before.price ? String(before.price).replace('.', ',') : '', 'inputmode="decimal"')}
        </div>
        <div class="field-row">
          ${field('item_id', 'Número do anúncio', before ? before.item_id : '')}
          ${field('permalink', 'Link do anúncio', before ? before.permalink : '')}
        </div>`,
      read: (dialog, showError) => {
        const value = (name) => dialog.querySelector(`[name="${name}"]`).value.trim();
        const stock = value('stock') === '' ? null : Number(value('stock'));
        const price = value('price') === '' ? null : utils.parseMoney(value('price'));
        if (stock !== null && (!Number.isInteger(stock) || stock < 0)) return void showError('A quantidade é um número inteiro.');
        if (price !== null && !Number.isFinite(price)) return void showError('Confira o preço (ex: 24,90).');
        if (value('permalink') && !/^https:\/\//.test(value('permalink'))) return void showError('O link começa com https://');
        return { channel: value('channel'), stock, price, item_id: value('item_id') || product.sku, permalink: value('permalink') || null };
      }
    });
    if (!entry) return;
    await act(() => Integrations.saveManual({
      ...entry, id: before ? before.id : undefined, sku: product.sku, title: before ? before.title : product.name, status: 'active'
    }), 'Anúncio anotado');
  }

  async function removeListing(id) {
    const listing = byId(id);
    const answer = await Dialog.confirm({
      title: 'Tirar este anúncio da lista?',
      message: `${listing.title} · ${market(listing.channel).name}\nSó sai do ERP. O anúncio continua na loja.`,
      confirmLabel: 'Tirar'
    });
    if (answer) await act(() => Integrations.removeManual(id));
  }

  function show(options) {
    Object.assign(view, { filter: null, channel: '', query: '', limit: PAGE }, options || {});
    render();
  }

  document.addEventListener('click', (event) => {
    const at = (name) => {
      const node = event.target.closest(`[data-listing-${name}]`);
      return node ? node.getAttribute(`data-listing-${name}`) : null;
    };
    const channel = event.target.closest('[data-listings-channel]');
    if (channel) {
      show({ channel: channel.dataset.listingsChannel });
      window.ERP.App.navigate('listings');
    } else if (at('filter')) {
      view.filter = at('filter');
      view.limit = PAGE;
      render();
    } else if (at('link')) link(at('link'));
    else if (at('lock')) lock(at('lock'));
    else if (at('fixed')) act(() => Integrations.markFixed(byId(at('fixed'))), 'Quantidade conferida');
    else if (at('retry')) act(() => Integrations.retry(at('retry')), 'Tentando de novo');
    else if (at('new') !== null) edit(null);
    else if (at('edit')) edit(at('edit'));
    else if (at('remove')) removeListing(at('remove'));
    else if (at('more') !== null) {
      view.limit += PAGE;
      render();
    }
  });
  document.addEventListener('input', (event) => {
    if (event.target.id !== 'listingSearch') return;
    view.query = event.target.value;
    view.limit = PAGE;
    render();
  });
  document.addEventListener('change', (event) => {
    if (event.target.id !== 'listingChannel') return;
    view.channel = event.target.value;
    view.limit = PAGE;
    render();
  });

  window.ERP.Listings = { render, show, counts: () => counts(Integrations.listings) };
})();
