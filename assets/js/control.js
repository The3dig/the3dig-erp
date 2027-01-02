/* The3dig ERP — tela Controle: o que já está pronto em cada produto e em cada loja, o que falta e quem faz.
 * Serve para ninguém refazer foto ou anúncio que já existe e para saber de onde continuar. */
(function () {
  'use strict';

  const { Store, utils, Toast, Dialog, Thumb, Photos, Marks, SupabaseSync } = window.ERP;
  const esc = (v) => utils.escapeHtml(v);
  const upper = (v) => String(v || '').trim().toUpperCase();
  const plural = (n, one, many) => `${utils.formatNumber(n)} ${n === 1 ? one : many}`;
  const PAGE = 60;
  const FRESH = 60000; // a tela aberta confere de novo depois disto
  const NOTHING = { ready: 0, waiting: 0, kept: 0, originals: 0, videos: 0 };

  const view = { store: null, filter: null, query: '', limit: PAGE, showDone: false, allPhotos: false }; // store: loja aberta (null = fotos e vídeos)
  const sending = new Map(); // produto → andamento do envio das fotos
  let counts = null;  // código → quantas fotos de cada papel (null = ainda não li)
  let tasks = [];
  let readAt = 0;
  let reading = null;
  let problem = '';
  let drawn = '';
  let sendTo = null;  // produto que vai receber as fotos escolhidas

  /* ==================== regras (sem tela: dá para testar) ==================== */

  /** Em que pé está a foto: pronta | conferir | fazer (tem a da pessoa) | tirar (não tem nenhuma). */
  function photoState(count) {
    if (count.ready) return 'pronta';
    if (count.waiting) return 'conferir';
    return count.originals ? 'fazer' : 'tirar';
  }

  /** O que falta no produto. Vídeo só conta depois que a foto está pronta: ele é feito com ela. */
  function missingIn(product, count) {
    const photo = photoState(count);
    const out = photo === 'pronta' ? [] : [photo];
    if (photo === 'pronta' && !count.videos) out.push('video');
    if (!Store.isKit(product) && !(product.packaging && product.packaging.ean)) out.push('codigo');
    return out;
  }

  const FILTERS = [
    { id: 'tirar', label: 'Falta você fotografar', has: (entry) => entry.photo === 'tirar' },
    { id: 'fazer', label: 'Claude vai fazer', has: (entry) => entry.photo === 'fazer' || entry.count.waiting > 0 },
    { id: 'video', label: 'Falta vídeo', has: (entry) => entry.missing.includes('video') },
    { id: 'codigo', label: 'Falta código de barras', has: (entry) => entry.missing.includes('codigo') },
    { id: 'pronta', label: 'Fotos prontas', has: (entry) => entry.photo === 'pronta' },
    { id: 'todos', label: 'Todos', has: () => true }
  ];

  /** Com uma loja aberta, os filtros são as marcas dela. */
  const STORE_FILTERS = [['arrumar', 'Falta arrumar'], ['sem', 'Sem anúncio'], ['perfeito', 'Perfeitos'], ['travado', 'Não mexer'], ['naopode', 'Não pode']]
    .map(([id, label]) => ({ id, label, has: (entry) => Marks.check(entry.product, view.store).state === id }));

  /** Produtos ativos com a situação de cada um; o que tem na prateleira vem antes. */
  function board(products, byCode) {
    return products.filter(Store.isActive)
      .map((product) => {
        const count = byCode.get(upper(product.sku)) || NOTHING;
        return { product, count, photo: photoState(count), missing: missingIn(product, count) };
      })
      .sort((a, b) => (b.product.stock > 0) - (a.product.stock > 0) || a.product.name.localeCompare(b.product.name, 'pt-BR'));
  }

  /** Pedido de foto: é uma tarefa com o código do produto no id ("foto-FER-MAC-001"). Tem lista própria, com o botão de mandar. */
  const PHOTO_TASK = /^foto-(.+)$/;
  const FIRST_PHOTOS = 3;
  const isPhotoTask = (task) => PHOTO_TASK.test(task.id) && task.status !== 'feito';
  const wasSent = (task) => task.status === 'fazendo';

  /** Fotos que a pessoa vai tirar, na ordem combinada. As que ela já mandou vão para o fim. */
  function photoList(list) {
    return list.filter(isPhotoTask)
      .map((task) => ({ task, product: Store.findBySku(PHOTO_TASK.exec(task.id)[1]) }))
      .filter((item) => item.product)
      .sort((a, b) => wasSent(a.task) - wasSent(b.task) || a.task.position - b.task.position);
  }

  const GROUPS = [
    { id: 'agora', label: 'Agora', has: (task) => task.status === 'fazendo' },
    { id: 'voce', label: 'Esperando você', has: (task) => task.status === 'falta' && task.who === 'voce' },
    { id: 'proximo', label: 'Próximos', has: (task) => task.status === 'falta' && task.who !== 'voce' },
    { id: 'feito', label: 'Feito', has: (task) => task.status === 'feito' }
  ];

  /** Tarefas separadas por momento, sem os pedidos de foto. As feitas vêm da mais nova para a mais antiga. */
  function groupTasks(list) {
    const ordered = list.filter((task) => !isPhotoTask(task)).sort((a, b) => a.position - b.position || String(a.created_at).localeCompare(String(b.created_at)));
    const out = Object.fromEntries(GROUPS.map((group) => [group.id, ordered.filter(group.has)]));
    out.feito.sort((a, b) => String(b.done_at).localeCompare(String(a.done_at)));
    return out;
  }

  /* ============================== banco ============================== */

  async function read() {
    const [rows, list] = await Promise.all([
      SupabaseSync.request('rpc/product_checklist', { method: 'POST', body: '{}' }),
      SupabaseSync.request('tasks?select=*&order=position.asc,created_at.asc&limit=1000', { method: 'GET' })
    ]);
    counts = new Map(rows.map((row) => [upper(row.sku), row]));
    tasks = list;
  }

  /** Lê o banco e redesenha. Duas leituras ao mesmo tempo viram uma. */
  function refresh() {
    if (!reading) {
      readAt = Date.now();
      reading = read()
        .then(() => { problem = ''; })
        .catch((error) => {
          problem = error.status === 404 ? 'O banco ainda não tem a parte do Controle.' : 'Não deu para ler agora. Confira a internet.';
        })
        .finally(() => {
          reading = null;
          render();
          paintWaiting();
        });
    }
    return reading;
  }

  /** As fotos mudaram em outra tela: a próxima vez que esta aparecer, lê de novo. */
  function outdated() { readAt = 0; }

  /** Outro aparelho mexeu na lista. Espera um pouco: mudanças seguidas viram uma leitura só. */
  let timer = null;
  function changed() {
    window.clearTimeout(timer);
    timer = window.setTimeout(refresh, 800);
  }

  /** O que só a pessoa pode fazer. */
  const waiting = () => groupTasks(tasks).voce;

  function paintWaiting() {
    const badge = document.getElementById('navControlCount');
    badge.hidden = !waiting().length;
    badge.textContent = String(waiting().length);
    window.ERP.Command.renderPending();
  }

  const visible = () => {
    const section = document.getElementById('controlBody');
    return Boolean(section && section.closest('.view').classList.contains('is-active'));
  };

  /* ============================== desenho ============================== */

  const PHOTO = {
    pronta: (count) => ['green', plural(count.ready, 'foto pronta', 'fotos prontas')],
    conferir: () => ['amber', 'Fotos para conferir'],
    fazer: () => ['blue', 'Falta fazer a do anúncio'],
    tirar: () => ['red', 'Sem foto']
  };
  const pill = ([tone, text]) => `<span class="status-pill tone-${tone}">${esc(text)}</span>`;

  /** O que mostrar do produto: a marca da loja aberta ou, sem loja, as fotos, o vídeo e o código. */
  function marksHtml({ product, count, photo, missing }) {
    if (view.store) {
      const now = Marks.check(product, view.store);
      return `${Marks.pill(now.state)} ${esc(Marks.detail(now))}`;
    }
    return [
      pill(PHOTO[photo](count)),
      photo === 'pronta' && count.waiting ? pill(['amber', `${count.waiting} para conferir`]) : '',
      photo === 'pronta' ? pill(count.videos ? ['green', 'Vídeo'] : ['gray', 'Falta vídeo']) : '',
      missing.includes('codigo') ? pill(['gray', 'Falta código']) : ''
    ].join('');
  }

  function rowHtml(entry) {
    const { product, photo } = entry;
    const id = esc(product.id);
    const busy = sending.get(product.id);
    const now = view.store && Marks.check(product, view.store);
    const button = now
      ? (now.state === 'arrumar' && !now.trouble ? `<button type="button" class="btn btn-soft btn-sm" data-mark-perfect="${id}" data-mark-channel="${esc(view.store)}"><svg class="icon"><use href="#i-check"/></svg>Está perfeito</button>` : '')
      : (['tirar', 'fazer'].includes(photo) ? `<button type="button" class="btn ${photo === 'tirar' ? 'btn-primary' : 'btn-soft'} btn-sm" data-control-send="${id}" ${busy ? 'disabled' : ''}><svg class="icon"><use href="#i-image"/></svg>${esc(busy || 'Mandar fotos')}</button>` : '');
    const tab = now ? 'stores' : view.filter === 'codigo' ? 'sheet' : 'photos';
    return `
      <li class="listing-row control-row">
        ${Thumb(product)}
        <div class="listing-info">
          <strong>${esc(product.name)}</strong>
          <span>${esc(product.sku)} · ${Store.isKit(product) ? 'kit' : `${utils.formatNumber(product.stock)} em estoque`}</span>
          <span class="control-marks">${marksHtml(entry)}</span>
        </div>
        <div class="mark-row">${Marks.icons(product)}</div>
        <div class="listing-actions">
          ${button}
          <button type="button" class="btn btn-ghost btn-sm" data-edit-product="${id}" data-edit-tab="${tab}">Abrir</button>
        </div>
      </li>`;
  }

  /** Um cartão por loja: quantos anúncios já estão perfeitos. Tocar abre a lista daquela loja. */
  function storesHtml() {
    const card = (market) => {
      const now = Marks.progress(market.id);
      const total = now.perfeito + now.arrumar;
      const rest = [
        now.arrumar ? plural(now.arrumar, 'falta arrumar', 'faltam arrumar') : '',
        now.anunciar ? plural(now.anunciar, 'falta anunciar', 'faltam anunciar') : '',
        now.travado ? plural(now.travado, 'travado', 'travados') : ''
      ].filter(Boolean).join(' · ');
      const open = view.store === market.id;
      return `
        <button type="button" class="store-progress ${open ? 'is-active' : ''}" data-control-store="${market.id}" aria-pressed="${open}">
          <span class="store-progress-top">${market.logo ? `<img src="${market.logo}" alt="">` : ''}<strong>${esc(market.name)}</strong>${total ? `<em>${now.perfeito} de ${total}</em>` : ''}</span>
          <span class="space-bar"><span style="width:${total ? Math.round((now.perfeito / total) * 100) : 0}%"></span></span>
          <small>${now.fora ? 'Falta ligar esta loja' : rest || 'Tudo perfeito'}</small>
        </button>`;
    };
    return `
      <section class="card control-stores">
        <div class="bulk-top"><div><h2>Anúncios perfeitos</h2><p class="page-sub">O que já está pronto em cada loja e ninguém precisa refazer. Toque em uma loja para ver a lista dela.</p></div></div>
        <div class="store-progress-grid">${Marks.stores().map(card).join('')}</div>
      </section>`;
  }

  function taskHtml(task) {
    const done = task.status === 'feito';
    const id = esc(task.id);
    return `
      <li class="task-row ${done ? 'is-done' : ''}">
        <button type="button" class="task-check" data-control-toggle="${id}" aria-pressed="${done}" aria-label="${done ? 'Reabrir' : 'Marcar como feito'}: ${esc(task.title)}"><svg class="icon"><use href="#i-check"/></svg></button>
        <div class="task-text"><strong>${esc(task.title)}</strong>${task.detail ? `<span>${esc(task.detail)}</span>` : ''}</div>
        ${task.area ? pill(['gray', task.area]) : ''}
        <button type="button" class="icon-btn" data-control-edit="${id}" title="Mudar" aria-label="Mudar: ${esc(task.title)}"><svg class="icon"><use href="#i-pencil"/></svg></button>
      </li>`;
  }

  function tasksHtml() {
    const groups = groupTasks(tasks);
    const open = groups.agora.length + groups.voce.length + groups.proximo.length;
    const list = (id, items) => (items.length ? `
      <h3 class="task-group is-${id}">${GROUPS.find((group) => group.id === id).label} <span class="seg-count">${items.length}</span></h3>
      <ul class="task-list">${items.map(taskHtml).join('')}</ul>` : '');
    return `
      <section class="card control-tasks">
        <div class="bulk-top">
          <div><h2>O que fazer</h2><p class="page-sub">${open ? 'De onde continuar, sem depender da memória de ninguém.' : 'Nada na lista.'}</p></div>
          <button type="button" class="btn btn-soft" data-control-new><svg class="icon"><use href="#i-plus"/></svg>Anotar</button>
        </div>
        ${list('agora', groups.agora)}${list('voce', groups.voce)}${list('proximo', groups.proximo)}
        ${groups.feito.length ? `
        <details class="task-done" ${view.showDone ? 'open' : ''}><summary>Feito (${utils.formatNumber(groups.feito.length)})</summary>
          <ul class="task-list">${groups.feito.slice(0, 60).map(taskHtml).join('')}</ul></details>` : ''}
      </section>`;
  }

  /** Uma foto por vez, com o botão do lado do pedido: é a primeira coisa da tela, feita para o celular. */
  function photosHtml() {
    const items = photoList(tasks);
    if (!items.length) return '';
    const left = items.filter((item) => !wasSent(item.task)).length;
    const shown = view.allPhotos ? items : items.slice(0, FIRST_PHOTOS);
    return `
      <section class="card control-photos">
        <div class="bulk-top"><div><h2>Fotos para tirar</h2><p class="page-sub">Perto da janela, sem flash, com fundo branco e o produto em pé, inteiro. Mandou uma, aparece a próxima.</p></div>
          ${pill(left ? ['amber', left === 1 ? 'Falta 1 produto' : `Faltam ${left} produtos`] : ['green', 'Recebi todas'])}</div>
        <ul class="shoot-list">${shown.map(shootHtml).join('')}</ul>
        ${items.length > FIRST_PHOTOS ? `<div class="more-row"><button type="button" class="btn btn-ghost" data-control-photos>${view.allPhotos ? 'Mostrar só as próximas' : `Ver a lista inteira (${items.length})`}</button></div>` : ''}
      </section>`;
  }

  function shootHtml({ task, product }) {
    const busy = sending.get(product.id);
    const sent = wasSent(task);
    return `
      <li class="shoot-row">
        ${Thumb(product)}
        <div class="shoot-info"><strong>${esc(task.title)}</strong>${sent ? pill(['green', 'Já recebi']) : `<p>${esc(task.detail)}</p>`}</div>
        <button type="button" class="btn ${sent ? 'btn-soft' : 'btn-primary'}" data-control-send="${esc(product.id)}" ${busy ? 'disabled' : ''}><svg class="icon"><use href="#i-image"/></svg>${esc(busy || (sent ? 'Mandar mais' : 'Mandar fotos'))}</button>
      </li>`;
  }

  const EMPTY = {
    tirar: ['Nenhuma foto esperando você', 'Todo produto ativo já tem pelo menos uma foto sua.'],
    fazer: ['Nada para fazer', 'Toda foto que você mandou já virou foto de anúncio.'],
    video: ['Nenhum vídeo faltando', 'Todo produto com foto pronta já tem vídeo.'],
    codigo: ['Todos têm código', 'Nenhum produto ativo sem código de barras.'],
    fora: ['Falta ligar esta loja', 'Quando ela for ligada, os anúncios aparecem aqui sozinhos.'],
    arrumar: ['Nada para arrumar', 'Todo anúncio desta loja já está perfeito.'],
    sem: ['Tudo anunciado', 'Todo produto ativo tem anúncio nesta loja.']
  };

  function productsHtml() {
    const all = board(Store.state.products, counts);
    const filters = view.store ? STORE_FILTERS : FILTERS;
    const totals = Object.fromEntries(filters.map((item) => [item.id, all.filter(item.has).length]));
    const filter = view.filter || (filters.find((item) => totals[item.id]) || filters[0]).id;
    const words = view.query.trim();
    const found = words ? new Set(Dialog.searchProducts(words).map((product) => product.id)) : null;
    const items = all.filter(filters.find((item) => item.id === filter).has).filter((entry) => !found || found.has(entry.product.id));
    const outside = view.store && Marks.progress(view.store).fora > 0;
    const [title, text] = (!words && EMPTY[outside ? 'fora' : filter]) || ['Nada encontrado', 'Tente outra busca.'];
    return `
      <div class="seg-tabs" role="group" aria-label="Quais produtos mostrar">${filters.map((item) => `
        <button type="button" class="seg-tab ${item.id === filter ? 'is-active' : ''}" data-control-filter="${item.id}">${item.label} <span class="seg-count">${totals[item.id]}</span></button>`).join('')}
      </div>
      <div class="card table-card">
        <div class="table-toolbar">
          <label class="search"><svg class="icon"><use href="#i-search"/></svg>
            <input type="search" id="controlSearch" value="${esc(view.query)}" placeholder="Nome, código ou código de barras…" autocomplete="off" aria-label="Buscar produto"></label>
        </div>
        ${items.length ? `<ul class="listing-list">${items.slice(0, view.limit).map(rowHtml).join('')}</ul>`
          : `<div class="table-empty"><span class="empty-icon"><svg class="icon"><use href="#i-check"/></svg></span><strong>${title}</strong><p>${text}</p></div>`}
        ${items.length > view.limit ? `<div class="more-row"><button type="button" class="btn btn-ghost" data-control-more>Mostrar mais (${view.limit} de ${utils.formatNumber(items.length)})</button></div>` : ''}
      </div>`;
  }

  /** Resumo de uma linha: quantos produtos já têm foto pronta. */
  function summary() {
    const all = board(Store.state.products, counts);
    const ready = all.filter((entry) => entry.photo === 'pronta').length;
    return `${utils.formatNumber(ready)} de ${plural(all.length, 'produto', 'produtos')} com foto pronta para todas as lojas.`;
  }

  function render() {
    const body = document.getElementById('controlBody');
    if (!body || !visible()) return;
    if (Date.now() - readAt > FRESH) refresh();
    const html = `
      <div class="page-head">
        <div><p class="kicker">Organização</p><h1>Controle</h1><p class="page-sub">${counts ? summary() : 'O que está pronto, o que falta e quem faz.'}</p></div>
        <div class="head-actions"><button type="button" class="btn btn-ghost" data-control-refresh><svg class="icon"><use href="#i-refresh"/></svg>Atualizar</button></div>
      </div>
      ${problem ? `<p class="form-error" role="alert">${esc(problem)}</p>` : ''}
      ${counts ? photosHtml() + window.ERP.Team.html(tasks) + tasksHtml() + storesHtml() + productsHtml() : (problem ? '' : '<p class="form-hint">Lendo o banco…</p>')}`;
    if (html === drawn && body.firstChild) return;
    const focused = document.activeElement && document.activeElement.id === 'controlSearch';
    drawn = html;
    body.innerHTML = html;
    if (focused) {
      const input = document.getElementById('controlSearch');
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  }

  /* ============================== ações ============================== */

  const byId = (id) => tasks.find((task) => task.id === id);

  async function save(task, changes) {
    const body = JSON.stringify(changes);
    const headers = { Prefer: 'return=representation' };
    try {
      const rows = task
        ? await SupabaseSync.request(`tasks?id=eq.${encodeURIComponent(task.id)}`, { method: 'PATCH', headers, body })
        : await SupabaseSync.request('tasks', { method: 'POST', headers, body });
      tasks = tasks.filter((item) => !task || item.id !== task.id).concat(rows);
      render();
      paintWaiting();
    } catch (error) {
      Toast.danger('Não deu para salvar', 'Confira a internet e tente de novo.', 9000);
    }
  }

  async function edit(task) {
    const before = task || { title: '', detail: '', area: '', who: 'claude', status: 'falta' };
    const option = (value, label, current) => `<option value="${value}" ${value === current ? 'selected' : ''}>${label}</option>`;
    const changes = await Dialog.form({
      title: task ? 'Mudar tarefa' : 'O que precisa ser feito?',
      confirmLabel: 'Salvar',
      body: `
        <label class="field"><span>O que fazer</span><input type="text" name="title" maxlength="200" value="${esc(before.title)}" autocomplete="off"></label>
        <label class="field"><span>Detalhes</span><textarea name="detail" rows="3" maxlength="2000">${esc(before.detail)}</textarea></label>
        <div class="field-row">
          <label class="field"><span>Quem faz</span><select name="who">${option('claude', 'Claude', before.who)}${option('voce', 'Eu', before.who)}</select></label>
          <label class="field"><span>Situação</span><select name="status">${option('falta', 'Falta fazer', before.status)}${option('fazendo', 'Fazendo agora', before.status)}${option('feito', 'Feito', before.status)}</select></label>
        </div>
        <label class="field"><span>Assunto</span><input type="text" name="area" maxlength="40" value="${esc(before.area)}" placeholder="TikTok, Mercado Livre, Fotos…" autocomplete="off"></label>`,
      read: (dialog, showError) => {
        const value = (name) => dialog.querySelector(`[name="${name}"]`).value.trim();
        if (!value('title')) return void showError('Escreva o que precisa ser feito.');
        return { title: value('title'), detail: value('detail'), who: value('who'), status: value('status'), area: value('area') };
      }
    });
    if (changes) await save(task, changes);
  }

  /** Foto tirada na hora, pelo celular: vai para o produto como "foto que você tirou". */
  async function sendPhotos(product, files) {
    const step = (text) => { sending.set(product.id, text); render(); };
    step('Subindo…');
    try {
      const result = await Photos.add(product, files, 'originais', (done, total) => step(`Subindo ${done} de ${total}…`));
      if (result.failed.length) Toast.warning('Nem todas subiram', result.failed.slice(0, 3).join(' · '), 10000);
      else Toast.success('Fotos recebidas', `${plural(result.added, 'foto', 'fotos')} de ${product.name}. Agora é só fazer as do anúncio.`, 7000);
      const asked = photoList(tasks).find((item) => item.product.id === product.id && !wasSent(item.task));
      if (result.added && asked) await save(asked.task, { status: 'fazendo' });
    } catch (error) {
      Toast.danger('As fotos não subiram', error.message, 9000);
    }
    sending.delete(product.id);
    await refresh();
  }

  document.addEventListener('click', (event) => {
    const at = (name) => {
      const node = event.target.closest(`[data-control-${name}]`);
      return node ? node.getAttribute(`data-control-${name}`) : null;
    };
    if (at('filter')) {
      view.filter = at('filter');
      view.limit = PAGE;
      render();
    } else if (at('store')) {
      view.store = view.store === at('store') ? null : at('store');
      view.filter = null;
      view.limit = PAGE;
      render();
    } else if (at('toggle')) {
      const task = byId(at('toggle'));
      save(task, { status: task.status === 'feito' ? 'falta' : 'feito' });
    } else if (at('send')) {
      // O campo de arquivo mora fora da lista: ela pode ser redesenhada enquanto a pessoa escolhe as fotos.
      const input = document.getElementById('controlFiles');
      sendTo = at('send');
      input.value = '';
      input.click();
    } else if (at('photos') !== null) {
      view.allPhotos = !view.allPhotos;
      render();
    } else if (at('edit')) edit(byId(at('edit')));
    else if (at('new') !== null) edit(null);
    else if (at('refresh') !== null) refresh();
    else if (at('more') !== null) {
      view.limit += PAGE;
      render();
    }
  });
  document.addEventListener('toggle', (event) => {
    if (event.target.classList && event.target.classList.contains('task-done')) view.showDone = event.target.open;
  }, true);
  document.addEventListener('input', (event) => {
    if (event.target.id !== 'controlSearch') return;
    view.query = event.target.value;
    view.limit = PAGE;
    render();
  });
  document.addEventListener('change', (event) => {
    if (event.target.id !== 'controlFiles') return;
    const product = Store.state.products.find((item) => item.id === sendTo);
    const files = Array.from(event.target.files);
    if (product && files.length) sendPhotos(product, files);
  });

  window.ERP.Control = { render, refresh, outdated, changed, waiting, photoState, missingIn, board, photoList, groupTasks };
})();
