/* The3dig ERP — Pendências do dia (Painel) e busca rápida Ctrl+K (produtos, clientes, vendas, ações). */
(function () {
  'use strict';

  const { Store, Dialog, utils } = window.ERP;
  const $ = (sel, root) => (root || document).querySelector(sel);
  const esc = (v) => utils.escapeHtml(v);
  const money = (v) => utils.formatMoney(v);

  const go = (view) => window.ERP.App.navigate(view);

  /* ------------------------------ pendências ------------------------------ */

  function pendingItems() {
    const { Analytics, Sales, Purchases, Listings, App, Control } = window.ERP;
    const S = Store.state;
    const today = utils.dateKey(new Date());
    const toShip = Store.salesToShip();
    const ready = toShip.filter((s) => s.fulfillment === 'separado').length;
    const hurry = toShip.filter((s) => s.shipBy && new Date(s.shipBy) - Date.now() < 86400000).length;
    const oversold = Store.stockAlerts().filter((alert) => alert.level === 'negativo');
    const unlinked = S.sales.filter(Sales.isUnlinked);
    const returning = S.sales.filter(Sales.isReturning);
    const listings = Listings.counts();
    const mine = Control.waiting();
    const stuck = Object.values(S.marketplaces).filter((m) => m.apiConnected && m.enabled && m.lastError);
    const due = (direction) => S.cashEntries.filter((e) => e.direction === direction && e.status === 'previsto' && e.entryDate <= today);
    const total = (list, key) => money(list.reduce((sum, item) => sum + item[key], 0));
    const payable = due('out');
    const receivable = due('in');
    const openPurchases = S.purchases.filter((p) => p.status === 'enviado' || p.status === 'rascunho');
    const restock = Analytics.stockCoverage(S.products, S.sales, { windowDays: 30, leadTimeDays: 15, coverDays: 30 })
      .filter((c) => c.suggestion > 0 && (c.risk === 'ruptura' || c.risk === 'critico'));
    return [
      { key: 'stuck', count: stuck.length, tone: 'red', label: ['loja com problema', 'lojas com problema'], sub: (stuck[0] || {}).lastError, action: () => go('marketplaces') },
      { key: 'oversold', count: oversold.length, tone: 'red', label: ['vendido sem ter no estoque', 'vendidos sem ter no estoque'], sub: 'compre para entregar ou cancele', action: () => App.showProducts('repor') },
      { key: 'ship', count: toShip.length, tone: hurry ? 'red' : 'blue', label: ['pedido a enviar', 'pedidos a enviar'], sub: hurry ? `${hurry} com prazo até amanhã` : (ready ? `${ready} já ${ready === 1 ? 'separado' : 'separados'}` : 'separe e despache'), action: () => { go('sales'); Sales.showToShip(); } },
      { key: 'unlinked', count: unlinked.length, tone: 'red', label: ['pedido sem produto', 'pedidos sem produto'], sub: 'diga qual é para baixar o estoque', action: () => { go('sales'); Sales.showOnly('unlinked'); } },
      { key: 'returning', count: returning.length, tone: 'amber', label: ['cancelado depois de enviado', 'cancelados depois de enviados'], sub: 'a peça voltou para você?', action: () => { go('sales'); Sales.showOnly('returning'); } },
      { key: 'listings', count: listings.errado, tone: 'amber', label: ['anúncio com quantidade errada', 'anúncios com quantidade errada'], sub: 'corrija antes que vendam', action: () => { go('listings'); Listings.show({ filter: 'errado' }); } },
      { key: 'refused', count: listings.erro, tone: 'red', label: ['anúncio que a loja não deixou corrigir', 'anúncios que a loja não deixou corrigir'], sub: 'veja o motivo', action: () => { go('listings'); Listings.show({ filter: 'erro' }); } },
      { key: 'tasks', count: mine.length, tone: 'amber', label: ['coisa esperando você', 'coisas esperando você'], sub: (mine[0] || {}).title, action: () => go('control') },
      { key: 'pay', count: payable.length, tone: 'red', label: ['conta a pagar vencida ou hoje', 'contas a pagar vencidas ou hoje'], sub: total(payable, 'amount'), action: () => go('cash') },
      { key: 'receive', count: receivable.length, tone: 'amber', label: ['valor a receber atrasado', 'valores a receber atrasados'], sub: total(receivable, 'amount'), action: () => go('cash') },
      { key: 'restock', count: restock.length, tone: 'red', label: ['produto para repor já', 'produtos para repor já'], sub: 'acabam antes do fornecedor entregar', action: () => { go('purchases'); Purchases.showTab('restock'); } },
      { key: 'purchases', count: openPurchases.length, tone: 'gray', label: ['compra em aberto', 'compras em aberto'], sub: total(openPurchases, 'total'), action: () => { go('purchases'); Purchases.showTab('orders'); } }
    ];
  }

  function renderPending() {
    const box = $('#pendingStrip');
    if (!box || !Store.state) return;
    const items = pendingItems().filter((i) => i.count > 0);
    const isCalm = !items.length && !window.ERP.Vigia.count(); // com aviso de loja aberto, não está tudo em dia
    box.innerHTML = items.length ? `
      <div class="pending-head"><h2>Pendências</h2><span class="muted small">o que precisa de você agora</span></div>
      <div class="pending-grid">
        ${items.map((i) => `
          <button type="button" class="pending-item tone-${i.tone}" data-pending="${i.key}">
            <strong>${i.count}</strong>
            <span>${esc(i.label[i.count === 1 ? 0 : 1])}<em>${esc(i.sub)}</em></span>
            <svg class="icon"><use href="#i-chevron"/></svg>
          </button>`).join('')}
      </div>` : isCalm ? `
      <div class="pending-ok"><svg class="icon"><use href="#i-check"/></svg><span><strong>Tudo em dia.</strong> Nenhum pedido a enviar, conta vencida ou produto para repor.</span></div>` : '';
  }

  /* ------------------------------ busca rápida ------------------------------ */

  let results = [];
  let active = 0;

  const ACTIONS = [
    { label: 'Controle: o que fazer e o que está pronto', hint: 'Controle', icon: 'i-check', run: () => go('control') },
    { label: 'Registrar venda por fora', hint: 'Vendas', icon: 'i-bag', run: () => window.ERP.Sales.open() },
    { label: 'Novo produto', hint: 'Produtos', icon: 'i-box', run: () => window.ERP.App.openProduct() },
    { label: 'Subir produtos e fotos em lote', hint: 'Produtos', icon: 'i-upload', run: () => go('bulk') },
    { label: 'Novo pedido de compra', hint: 'Compras', icon: 'i-truck', run: () => { go('purchases'); window.ERP.Purchases.openPurchase(null); } },
    { label: 'Importar XML da NF-e', hint: 'Compras', icon: 'i-file', run: () => { go('purchases'); document.getElementById('nfeFileInput').click(); } },
    { label: 'Novo cliente', hint: 'Clientes', icon: 'i-users', run: () => { go('customers'); window.ERP.Customers.open(null); } },
    { label: 'Novo lançamento no caixa', hint: 'Caixa', icon: 'i-chart', run: () => { go('cash'); const b = document.querySelector('[data-new-cash]'); if (b) b.click(); } },
    { label: 'Pedidos a enviar', hint: 'Vendas', icon: 'i-truck', run: () => { go('sales'); window.ERP.Sales.showToShip(); } },
    { label: 'Sugestão de reposição', hint: 'Compras', icon: 'i-refresh', run: () => { go('purchases'); window.ERP.Purchases.showTab('restock'); } },
    { label: 'DRE e relatórios', hint: 'Relatórios', icon: 'i-trend', run: () => go('reports') },
    { label: 'Anúncios nas lojas', hint: 'Lojas', icon: 'i-megaphone', run: () => go('listings') },
    { label: 'Conectar lojas', hint: 'Lojas', icon: 'i-store', run: () => go('marketplaces') }
  ];

  const norm = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  function search(query) {
    const q = norm(query).trim();
    const out = [];
    const match = (text) => !q || norm(text).includes(q);
    ACTIONS.filter((a) => match(`${a.label} ${a.hint}`)).slice(0, q ? 5 : ACTIONS.length)
      .forEach((a) => out.push({ group: 'Ações', ...a }));
    if (q) {
      Dialog.searchProducts(query).slice(0, 6).forEach((p) => out.push({
        group: 'Produtos', icon: 'i-box', label: p.name, hint: `${p.sku} · ${p.stock} à venda`,
        run: () => window.ERP.App.openProduct(p.id)
      }));
      (Store.state.customers || []).filter((c) => match(`${c.name} ${c.phone} ${c.email}`)).slice(0, 4).forEach((c) => out.push({
        group: 'Clientes', icon: 'i-users', label: c.name, hint: c.phone || c.email || '',
        run: () => { go('customers'); window.ERP.Customers.open(c.id); }
      }));
      Store.state.sales.filter((s) => match(`${s.externalId || ''} ${s.customerName} ${s.items.map((i) => i.sku).join(' ')}`)).slice(0, 4).forEach((s) => out.push({
        group: 'Vendas', icon: 'i-bag', label: `${s.channel} · ${money(s.total)}`, hint: `${utils.formatDateTime(s.at)}${s.customerName ? ` · ${s.customerName}` : ''}${s.externalId ? ` · pedido ${s.externalId}` : ''}`,
        run: () => { go('sales'); window.ERP.Sales.search(s.externalId || s.customerName || s.items[0].sku); }
      }));
      (Store.state.purchases || []).filter((p) => match(`${p.number} ${p.supplierName}`)).slice(0, 3).forEach((p) => out.push({
        group: 'Compras', icon: 'i-truck', label: `${p.number} · ${p.supplierName || 'sem fornecedor'}`, hint: `${Store.PURCHASE_STATUS[p.status]} · ${money(p.total)}`,
        run: () => { go('purchases'); window.ERP.Purchases.openPurchase(p); }
      }));
    }
    return out;
  }

  function renderResults() {
    const list = $('#cmdResults');
    if (!results.length) {
      list.innerHTML = '<p class="cmd-empty">Nada encontrado.</p>';
      return;
    }
    let lastGroup = '';
    list.innerHTML = results.map((r, i) => {
      const head = r.group !== lastGroup ? `<p class="cmd-group">${esc(r.group)}</p>` : '';
      lastGroup = r.group;
      return `${head}<button type="button" class="cmd-item ${i === active ? 'is-active' : ''}" data-cmd-index="${i}" role="option" aria-selected="${i === active}">
        <svg class="icon"><use href="#${r.icon}"/></svg><span class="cmd-label">${esc(r.label)}</span><span class="cmd-hint">${esc(r.hint || '')}</span></button>`;
    }).join('');
    const el = list.querySelector('.cmd-item.is-active');
    if (el) el.scrollIntoView({ block: 'nearest' });
  }

  function openPalette() {
    if (!Store.state || document.body.classList.contains('auth-pending')) return;
    const dialog = $('#cmdDialog');
    $('#cmdInput').value = '';
    results = search('');
    active = 0;
    renderResults();
    if (!dialog.open) dialog.showModal();
    setTimeout(() => $('#cmdInput').focus(), 20);
  }

  function runActive(index) {
    const item = results[index == null ? active : index];
    if (!item) return;
    $('#cmdDialog').close();
    setTimeout(() => item.run(), 30);
  }

  function bind() {
    document.body.insertAdjacentHTML('beforeend', `
      <dialog class="modal cmd-dialog" id="cmdDialog" aria-label="Busca rápida">
        <div class="cmd-box">
          <label class="cmd-search"><svg class="icon"><use href="#i-search"/></svg>
            <input type="text" id="cmdInput" placeholder="Buscar produto, cliente, pedido ou ação…" autocomplete="off" spellcheck="false" aria-controls="cmdResults">
            <kbd>Esc</kbd>
          </label>
          <div class="cmd-results" id="cmdResults" role="listbox"></div>
          <p class="cmd-foot"><kbd>↑</kbd><kbd>↓</kbd> navegar · <kbd>Enter</kbd> abrir · <kbd>Ctrl</kbd>+<kbd>K</kbd> em qualquer tela</p>
        </div>
      </dialog>`);
    const dialog = $('#cmdDialog');
    dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
    $('#cmdInput').addEventListener('input', (e) => { results = search(e.target.value); active = 0; renderResults(); });
    $('#cmdInput').addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(results.length - 1, active + 1); renderResults(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); renderResults(); }
      else if (e.key === 'Enter') { e.preventDefault(); runActive(); }
    });
    $('#cmdResults').addEventListener('click', (e) => {
      const item = e.target.closest('[data-cmd-index]');
      if (item) runActive(Number(item.dataset.cmdIndex));
    });
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        openPalette();
      }
    });
    document.addEventListener('click', (e) => {
      if (e.target.closest && e.target.closest('[data-open-search]')) { openPalette(); return; }
      const p = e.target.closest && e.target.closest('[data-pending]');
      if (p) {
        const item = pendingItems().find((i) => i.key === p.dataset.pending);
        if (item) item.action();
      }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();

  window.ERP.Command = { open: openPalette, renderPending, search };
})();
