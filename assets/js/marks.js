/* The3dig ERP — marca de cada produto em cada loja: já está perfeito, falta arrumar, não mexer ou não pode.
 * Serve para ninguém refazer um anúncio que já está bom e para saber qual é o próximo. */
(function () {
  'use strict';

  const { Store, utils, Toast, Dialog, Integrations, SupabaseSync, MARKETPLACES } = window.ERP;
  const esc = (v) => utils.escapeHtml(v);
  const upper = (v) => String(v || '').trim().toUpperCase();
  const keyOf = (productId, channel) => `${channel}|${productId}`;

  const STATES = {
    arrumar: { label: 'Falta arrumar', tone: 'amber', icon: 'i-pencil' },
    sem: { label: 'Sem anúncio', tone: 'gray', icon: '' },
    perfeito: { label: 'Perfeito', tone: 'green', icon: 'i-check' },
    travado: { label: 'Não mexer', tone: 'blue', icon: 'i-lock' },
    naopode: { label: 'Não pode', tone: 'gray', icon: 'i-x' },
    fora: { label: 'Loja não ligada', tone: 'gray', icon: '' }
  };

  let marks = new Map(); // loja|produto → { state, note, marked_at }

  /* ============================== regras ============================== */

  // Procurar o anúncio de mil produtos em cinco lojas precisa ser rápido: um índice por leitura da lista.
  let indexOf = null;
  let index = new Map();
  let known = new Set(); // lojas de que o ERP conhece os anúncios
  function listingsAt(channel, sku) {
    if (indexOf !== Integrations.listings) {
      indexOf = Integrations.listings;
      index = new Map();
      known = new Set();
      indexOf.forEach((listing) => {
        const key = keyOf(upper(listing.sku), listing.channel);
        index.set(key, (index.get(key) || []).concat(listing));
        known.add(listing.channel);
      });
    }
    return index.get(keyOf(upper(sku), channel)) || [];
  }

  /** Por que este anúncio não está vendendo. Pausado com zero é só falta de estoque: o anúncio continua bom. */
  function troubleOf(listing) {
    if (!listing.status || listing.status === 'active') return '';
    if (listing.status === 'paused') return listing.stock > 0 ? 'Está pausado na loja.' : '';
    return 'A loja tirou do ar ou está analisando.';
  }

  /**
   * Em que pé está o produto nesta loja: { state, note, at, listing, trouble }.
   * A marca da pessoa vale mais que a dedução. Só "perfeito" cai sozinho: quando o anúncio some,
   * é pausado ou vai para análise (trouble diz qual), alguém precisa olhar de novo.
   */
  function check(product, channel) {
    const listings = listingsAt(channel, product.sku);
    const listing = listings.find((item) => !troubleOf(item)) || listings[0] || null;
    const mark = marks.get(keyOf(product.id, channel));
    const gone = mark && mark.state === 'perfeito' && known.has(channel) && !listing;
    const trouble = gone ? 'O anúncio não está mais na loja.' : listing ? troubleOf(listing) : '';
    const out = (state, note) => ({ state, note, at: mark ? mark.marked_at : null, listing, trouble });
    if (mark && (mark.state !== 'perfeito' || !trouble)) return out(mark.state, mark.note);
    if (Integrations.isHandsOff({ channel, sku: product.sku })) return out('travado', trouble);
    if (listing || gone) return out('arrumar', trouble);
    return out(known.has(channel) ? 'sem' : 'fora', '');
  }

  /** Lojas em que a pessoa vende: as que têm anúncio aqui ou preço cadastrado em algum produto. */
  function stores() {
    listingsAt('', ''); // atualiza as lojas conhecidas
    const priced = (id) => Store.state.products.some((product) => Number(((product.channelPrices || {})[id] || {}).price) > 0);
    return MARKETPLACES.filter((market) => known.has(market.id) || priced(market.id));
  }

  /** Quantos produtos ativos estão em cada situação nesta loja. */
  function progress(channel) {
    const out = Object.fromEntries(Object.keys(STATES).map((state) => [state, 0]));
    out.anunciar = 0; // sem anúncio, mas com estoque: dá para vender hoje
    Store.state.products.filter(Store.isActive).forEach((product) => {
      const { state } = check(product, channel);
      out[state] += 1;
      if (state === 'sem' && product.stock > 0) out.anunciar += 1;
    });
    return out;
  }

  /** Em quantas lojas o produto está perfeito, de quantas ele pode estar. */
  function summary(product) {
    const states = stores().map((market) => check(product, market.id).state);
    const done = states.filter((state) => state === 'perfeito').length;
    const possible = states.filter((state) => state !== 'naopode' && state !== 'travado').length;
    if (!done) return 'Ainda não está perfeito em nenhuma loja.';
    return done === possible ? 'Perfeito em todas as lojas.' : `Perfeito em ${done} de ${possible} lojas.`;
  }

  /* =============================== banco =============================== */

  async function load() {
    try {
      const rows = await SupabaseSync.fetchAll('listing_marks', 'product_id.asc,channel.asc');
      marks = new Map(rows.map((row) => [keyOf(row.product_id, row.channel), row]));
    } catch (error) {
      // Sem internet (ou banco na versão antiga): fica com o que já tinha.
    }
    paint();
  }

  function paint() {
    window.ERP.App.renderAll();
    window.ERP.ProductDetails.renderStores();
  }

  // O banco avisa uma vez por marca: junta a rajada em uma leitura só.
  let timer = null;
  function changed() {
    window.clearTimeout(timer);
    timer = window.setTimeout(load, 500);
  }

  /** state vazio tira a marca. Devolve se gravou. */
  async function save(product, channel, state, note) {
    const row = { product_id: product.id, channel, state, note: note || '' };
    try {
      await SupabaseSync.flush(); // produto novo precisa existir no banco antes
      if (state) {
        await SupabaseSync.request('listing_marks?on_conflict=product_id,channel', {
          method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify([row])
        });
        marks.set(keyOf(product.id, channel), { ...row, marked_at: new Date().toISOString() });
      } else {
        await SupabaseSync.request(`listing_marks?product_id=eq.${encodeURIComponent(product.id)}&channel=eq.${channel}`, {
          method: 'DELETE', headers: { Prefer: 'return=minimal' }
        });
        marks.delete(keyOf(product.id, channel));
      }
    } catch (error) {
      Toast.danger('A marca não foi salva', 'Confira a internet e tente de novo.', 9000);
      return false;
    }
    paint();
    return true;
  }

  /* ============================== desenho ============================== */

  const nameOf = (channel) => MARKETPLACES.find((market) => market.id === channel).name;
  const dateOf = (at) => (at ? new Date(at).toLocaleDateString('pt-BR') : '');
  const logo = (market) => (market.logo ? `<img src="${market.logo}" alt="">` : esc(market.short));
  const pill = (state) => `<span class="status-pill tone-${STATES[state].tone}">${STATES[state].label}</span>`;

  /** Uma linha de texto: quando foi marcado e o que está anotado. */
  const detail = (now) => [now.state === 'perfeito' ? dateOf(now.at) : '', now.note].filter(Boolean).join(' · ');

  /** As lojas do produto, cada uma com o sinal de como está. Tocar abre a marca. */
  function icons(product) {
    return stores().map((market) => {
      const now = check(product, market.id);
      const { label, icon } = STATES[now.state];
      const text = `${market.name}: ${label.toLowerCase()}${detail(now) ? ` (${detail(now)})` : ''}`;
      return `
        <button type="button" class="mark is-${now.state}" data-mark="${esc(product.id)}" data-mark-channel="${market.id}" title="${esc(text)}" aria-label="${esc(text)}">
          ${logo(market)}${icon ? `<svg class="icon"><use href="#${icon}"/></svg>` : ''}
        </button>`;
    }).join('');
  }

  /** Lista para a janela do produto: uma loja por linha. */
  function rows(product) {
    return `
      <p class="form-hint">${summary(product)}</p>
      <ul class="mark-list">${stores().map((market) => {
        const now = check(product, market.id);
        const link = now.listing && /^https:\/\//.test(now.listing.permalink || '') ? now.listing.permalink : '';
        return `
          <li>
            <span class="mark is-${now.state}">${logo(market)}</span>
            <div class="listing-info"><strong>${esc(market.name)} ${pill(now.state)}</strong>${detail(now) ? `<span>${esc(detail(now))}</span>` : ''}</div>
            <div class="listing-actions">
              ${link ? `<a class="icon-btn" href="${esc(link)}" target="_blank" rel="noopener" title="Abrir na loja" aria-label="Abrir em ${esc(market.name)}"><svg class="icon"><use href="#i-link"/></svg></a>` : ''}
              <button type="button" class="btn btn-ghost btn-sm" data-mark="${esc(product.id)}" data-mark-channel="${market.id}">Mudar</button>
            </div>
          </li>`;
      }).join('')}</ul>`;
  }

  async function edit(product, channel) {
    const mark = marks.get(keyOf(product.id, channel)) || { state: '', note: '' };
    const option = (value, label) => `<label class="check-line"><input type="radio" name="state" value="${value}" ${value === mark.state ? 'checked' : ''}><span>${label}</span></label>`;
    const answer = await Dialog.form({
      title: product.name,
      message: `Como está o anúncio em ${nameOf(channel)}?`,
      confirmLabel: 'Salvar',
      body: `
        <div class="mark-options">
          ${option('perfeito', 'Perfeito: ninguém precisa mexer')}
          ${option('arrumar', 'Falta arrumar')}
          ${option('naopode', 'A loja não deixa vender este produto')}
          ${option('', 'Sem marca')}
        </div>
        <label class="field"><span>Anotação</span><textarea name="note" rows="3" maxlength="500" placeholder="O que já está pronto ou o que ainda falta…">${esc(mark.note)}</textarea></label>`,
      read: (dialog) => ({ state: dialog.querySelector('[name="state"]:checked').value, note: dialog.querySelector('[name="note"]').value.trim() })
    });
    if (answer) await save(product, channel, answer.state, answer.note);
  }

  document.addEventListener('click', (event) => {
    const at = (name) => event.target.closest(`[data-mark${name}]`);
    const find = (id) => Store.state.products.find((product) => product.id === id);
    if (at('-perfect')) {
      const { markPerfect, markChannel } = at('-perfect').dataset;
      save(find(markPerfect), markChannel, 'perfeito', '');
    } else if (at('')) {
      const { mark, markChannel } = at('').dataset;
      edit(find(mark), markChannel);
    }
  });

  window.ERP.Marks = { load, changed, save, check, stores, progress, summary, icons, rows, pill, detail };
})();
