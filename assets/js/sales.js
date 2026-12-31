/* The3dig ERP — Vendas: registrar venda real, listar, filtrar, cancelar e exportar. */
(function () {
  'use strict';

  const { Store, Dialog, SALES_CHANNELS, MARKETPLACES, utils } = window.ERP;
  const $ = (sel, root) => (root || document).querySelector(sel);
  const esc = (v) => utils.escapeHtml(v);
  const money = (v) => utils.formatMoney(v);

  // Canais para venda manual: os do catálogo + canais sem integração.
  const EXTRA_CHANNELS = [
    { id: 'loja', name: 'Loja física' },
    { id: 'instagram', name: 'Instagram' },
    { id: 'outro', name: 'Outro' }
  ];
  const CHANNELS = [...SALES_CHANNELS.map((c) => ({ id: c.id, name: c.name })), ...EXTRA_CHANNELS];

  const filters = { period: '30', channel: '', status: 'paid', fulfillment: '', query: '', only: '' };
  const selected = new Set();
  let lines = [];
  const FULFILL = Store.FULFILLMENT;
  const fulfillLabel = (id) => (FULFILL.find((f) => f.id === id) || FULFILL[0]).label;
  const plural = (n, one, many) => `${utils.formatNumber(n)} ${n === 1 ? one : many}`;
  const changed = () => window.ERP.App.renderAll();
  const isWaiting = (sale) => sale.status !== 'cancelled' && ['novo', 'separado'].includes(sale.fulfillment);
  const isMarket = (channelId) => MARKETPLACES.some((m) => m.id === channelId);

  const isUnlinked = (sale) => sale.status !== 'cancelled' && sale.items.some((item) => !item.productId);

  // Listas especiais, fora dos filtros: só o que está esperando uma resposta.
  const ONLY = {
    unlinked: { test: isUnlinked, label: 'Falta dizer o produto' },
    returning: { test: (sale) => hasEngine() && Store.isReturning(sale), label: 'A peça voltou?' }
  };
  const hasEngine = () => window.ERP.SupabaseSync.hasEngine();

  /** Pedido de loja conectada: cancelamento, rastreio e envio chegam da loja. */
  const isAutomatic = (sale) => Store.isStoreOrder(sale) && Store.marketplaceStatus(sale.channelId).key === 'connected';

  /* ------------------------------ lista ------------------------------ */

  function periodRange() {
    const now = new Date();
    if (filters.period === 'today') {
      const start = new Date(now);
      start.setHours(0, 0, 0, 0);
      return [start, null];
    }
    if (filters.period === 'month') return [new Date(now.getFullYear(), now.getMonth(), 1), null];
    if (filters.period === 'all') return [null, null];
    return [new Date(now.getTime() - Number(filters.period) * 86400000), null];
  }

  function filteredSales() {
    if (filters.only) return Store.state.sales.filter(ONLY[filters.only].test);
    const [from] = periodRange();
    const q = filters.query.trim().toLowerCase();
    return Store.state.sales.filter((s) => {
      if (from && new Date(s.at) < from) return false;
      if (filters.channel && s.channel !== filters.channel) return false;
      if (filters.status === 'paid' && s.status === 'cancelled') return false;
      if (filters.status === 'cancelled' && s.status !== 'cancelled') return false;
      if (filters.fulfillment === 'pendentes' && !isWaiting(s)) return false;
      if (filters.fulfillment && filters.fulfillment !== 'pendentes' && s.fulfillment !== filters.fulfillment) return false;
      if (q) {
        const hay = [s.channel, s.note, s.externalId, s.customerName, s.tracking, ...s.items.map((i) => `${i.sku} ${i.name}`)].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function render() {
    const body = $('#salesBody');
    if (!body || !Store.state) return;
    const waiting = Object.keys(ONLY).map((key) => ({ key, count: Store.state.sales.filter(ONLY[key].test).length }))
      .filter((item) => item.count);
    if (!waiting.some((item) => item.key === filters.only)) filters.only = '';
    const list = filteredSales();
    const visibleIds = new Set(list.slice(0, 300).map((s) => s.id));
    [...selected].forEach((id) => { if (!visibleIds.has(id)) selected.delete(id); });
    const toShip = Store.salesToShip().length;
    const A = window.ERP.Analytics;
    const sum = A ? A.summary(list) : { revenue: 0, profit: 0, orders: 0, averageTicket: 0, marginPct: 0 };
    const channels = [...new Set(Store.state.sales.map((s) => s.channel).filter(Boolean))].sort();

    body.innerHTML = `
      <div class="sales-filters">
        <label class="search">
          <svg class="icon"><use href="#i-search"/></svg>
          <input type="search" data-sales-filter="query" value="${esc(filters.query)}" placeholder="Buscar por produto, SKU, cliente…" aria-label="Buscar vendas">
        </label>
        <select data-sales-filter="period" aria-label="Período">
          ${[['today', 'Hoje'], ['7', 'Últimos 7 dias'], ['30', 'Últimos 30 dias'], ['month', 'Este mês'], ['90', 'Últimos 90 dias'], ['all', 'Tudo']]
            .map(([v, l]) => `<option value="${v}" ${filters.period === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
        <select data-sales-filter="channel" aria-label="Canal">
          <option value="">Todos os canais</option>
          ${channels.map((c) => `<option ${filters.channel === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
        </select>
        <select data-sales-filter="status" aria-label="Situação">
          <option value="paid" ${filters.status === 'paid' ? 'selected' : ''}>Válidas</option>
          <option value="cancelled" ${filters.status === 'cancelled' ? 'selected' : ''}>Canceladas</option>
          <option value="all" ${filters.status === 'all' ? 'selected' : ''}>Todas</option>
        </select>
        <select data-sales-filter="fulfillment" aria-label="Expedição">
          <option value="">Toda expedição</option>
          <option value="pendentes" ${filters.fulfillment === 'pendentes' ? 'selected' : ''}>A enviar (novo + separado)</option>
          ${FULFILL.map((f) => `<option value="${f.id}" ${filters.fulfillment === f.id ? 'selected' : ''}>${f.label}</option>`).join('')}
        </select>
        ${waiting.map((item) => `<button type="button" class="btn btn-sm ${filters.only === item.key ? 'btn-primary' : 'btn-soft'}" data-sales-only="${item.key}">${filters.only === item.key ? 'Mostrar todas' : `${ONLY[item.key].label} (${item.count})`}</button>`).join('')}
      </div>

      <div class="cash-stats sales-stats">
        <div class="cash-stat"><span>Faturamento</span><strong>${money(sum.revenue)}</strong></div>
        <div class="cash-stat tone-green"><span>Lucro (${utils.formatNumber(sum.marginPct)}%)</span><strong>${money(sum.profit)}</strong></div>
        <div class="cash-stat"><span>Pedidos</span><strong>${utils.formatNumber(sum.orders)}</strong></div>
        <div class="cash-stat"><span>Ticket médio</span><strong>${money(sum.averageTicket)}</strong></div>
        <button type="button" class="cash-stat cash-stat-link ${toShip ? 'tone-amber' : ''}" data-sales-toship><span>A enviar</span><strong>${utils.formatNumber(toShip)}</strong></button>
      </div>

      <div class="bulk-bar ${selected.size ? 'is-on' : ''}" role="region" aria-label="Ações em lote">
        <strong>${plural(selected.size, 'selecionada', 'selecionadas')}</strong>
        <span class="bulk-sep"></span>
        ${FULFILL.slice(1).map((f) => `<button type="button" class="btn btn-soft btn-sm" data-bulk-fulfill="${f.id}">Marcar ${f.label.toLowerCase()}</button>`).join('')}
        <button type="button" class="btn btn-soft btn-sm" data-bulk-picking><svg class="icon"><use href="#i-print"/></svg> Lista de separação</button>
        <button type="button" class="btn btn-ghost btn-sm" data-bulk-clear>Limpar</button>
      </div>

      ${list.length ? `
        <div class="table-wrap">
          <table class="sales-table sales-orders">
            <thead>
              <tr>
                <th class="col-check"><input type="checkbox" data-sales-select-all aria-label="Selecionar todas" ${selected.size && selected.size === visibleIds.size ? 'checked' : ''}></th>
                <th>Data</th><th>Canal / cliente</th><th>Itens</th><th>Expedição</th><th class="num">Total</th><th class="num">Lucro</th><th></th>
              </tr>
            </thead>
            <tbody>
              ${list.slice(0, 300).map(rowHtml).join('')}
            </tbody>
          </table>
        </div>
        ${list.length > 300 ? `<p class="form-hint">Mostrando 300 de ${list.length}. Use os filtros ou exporte o CSV.</p>` : ''}
      ` : `
        <div class="table-empty">
          <strong>Nenhuma venda neste filtro</strong>
          <span class="muted small">Registre uma venda ou mude o período.</span>
        </div>
      `}
    `;
  }

  function rowHtml(s) {
    const cancelled = s.status === 'cancelled';
    const items = s.items.map((item, index) => `
      <div>${item.qty}× ${esc(item.name)}${item.productId || cancelled ? '' : `
        <button type="button" class="text-btn is-alert" data-sale-link="${esc(s.id)}" data-item="${index}" title="Este código da loja não existe no ERP. Diga qual é o produto para baixar o estoque.">Qual produto é?</button>`}</div>`).join('');
    const under = [
      s.externalId ? `Pedido ${esc(s.externalId)}` : '',
      s.note ? esc(s.note) : ''
    ].filter(Boolean).map((text) => `<div class="muted small">${text}</div>`).join('');
    const lastMinute = s.shipBy && new Date(s.shipBy) - Date.now() < 86400000;
    return `
      <tr class="${cancelled ? 'is-cancelled' : ''} ${selected.has(s.id) ? 'is-selected' : ''}">
        <td class="col-check">${cancelled ? '' : `<input type="checkbox" data-sale-select="${esc(s.id)}" aria-label="Selecionar venda" ${selected.has(s.id) ? 'checked' : ''}>`}</td>
        <td class="nowrap col-date">${esc(utils.formatDateTime(s.at))}</td>
        <td class="col-channel">${esc(s.channel)}${s.customerName ? `<div class="small">${esc(s.customerName)}</div>` : ''}${under}</td>
        <td class="col-items">${items}</td>
        <td class="col-ship">${cancelled ? '—' : `
          <select class="fulfill-select is-${esc(s.fulfillment)}" data-sale-fulfillment="${esc(s.id)}" aria-label="Status de expedição">
            ${FULFILL.map((f) => `<option value="${f.id}" ${s.fulfillment === f.id ? 'selected' : ''}>${f.label}</option>`).join('')}
          </select>
          ${s.shipBy && isWaiting(s) ? `<div class="small ${lastMinute ? 'ship-late' : 'muted'}">Enviar até ${esc(utils.formatDateTime(s.shipBy))}</div>` : ''}
          ${s.tracking ? `<div class="muted small">Rastreio ${esc(s.tracking)}</div>` : ''}`}</td>
        <td class="num col-total">${money(s.total)}</td>
        <td class="num col-profit ${s.profit != null && s.profit < 0 ? 'cash-neg' : ''}" data-label="Lucro">${s.profit == null ? '—' : money(s.profit)}</td>
        <td class="num col-end">
          ${cancelled ? `<span class="status-pill tone-gray"><span class="dot"></span>Cancelada</span>${ONLY.returning.test(s) ? `
            <button type="button" class="text-btn is-alert" data-sale-return="${esc(s.id)}" title="Foi cancelada depois de enviada. Se a peça voltou, ela entra no estoque de novo.">A peça voltou?</button>` : ''}`
            : isAutomatic(s) ? '' : `<button type="button" class="icon-btn danger" data-sale-cancel="${esc(s.id)}" title="Cancelar venda" aria-label="Cancelar venda"><svg class="icon"><use href="#i-x"/></svg></button>`}
        </td>
      </tr>`;
  }

  function exportCsv() {
    const list = filteredSales();
    const cell = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const rows = [['Data', 'Canal', 'Situação', 'Expedição', 'Cliente', 'SKU', 'Produto', 'Qtd', 'Preço unit.', 'Custo', 'Taxas', 'Lucro', 'Observação', 'Pedido']];
    list.forEach((s) => s.items.forEach((i) => rows.push([
      utils.formatDateTime(s.at), s.channel, s.status === 'cancelled' ? 'cancelada' : 'válida', fulfillLabel(s.fulfillment), s.customerName || '',
      i.sku, i.name, i.qty, String(i.unitPrice).replace('.', ','), String(i.cost).replace('.', ','),
      String(i.fees).replace('.', ','), i.profit == null ? '' : String(i.profit).replace('.', ','), s.note || '', s.externalId || ''
    ])));
    const blob = new Blob(['\ufeff' + rows.map((r) => r.map(cell).join(';')).join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `vendas-the3dig-${utils.dateKey(new Date())}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  async function cancelSale(id) {
    const sale = Store.state.sales.find((s) => s.id === id);
    if (!sale) return;
    const answer = await Dialog.confirm({
      title: 'Cancelar esta venda?',
      message: `${sale.channel} · ${money(sale.total)}. O valor também sai do Caixa.`,
      lines: sale.items.map((i) => `${i.qty}× ${i.name}`),
      // Já saiu daqui: só volta para o estoque depois que o produto voltar de verdade.
      checkbox: { label: 'O produto está comigo: devolver ao estoque', checked: sale.stockApplied && isWaiting(sale) },
      confirmLabel: 'Cancelar venda',
      tone: 'danger'
    });
    if (!answer) return;
    const result = Store.cancelSale(id, { restock: answer.checked });
    if (!result.ok) {
      window.ERP.Toast.warning('Não foi possível cancelar', result.error);
      return;
    }
    window.ERP.Toast.info('Venda cancelada', answer.checked ? 'Os itens voltaram ao estoque.' : 'O estoque não mudou.');
    changed();
  }

  /** Cancelada depois de enviada: só entra no estoque quando a peça chegar de verdade. */
  async function settleReturn(id) {
    const sale = Store.state.sales.find((s) => s.id === id);
    if (!sale) return;
    const answer = await Dialog.form({
      title: 'A peça voltou?',
      message: `${sale.channel}${sale.externalId ? ` · pedido ${sale.externalId}` : ''}. Foi cancelada depois de enviada.`,
      body: `
        <ul class="ask-list">${sale.items.map((i) => `<li>${i.qty}× ${esc(i.name)}</li>`).join('')}</ul>
        <label class="check-line"><input type="radio" name="back" value="yes" checked> Voltou e dá para vender: pôr no estoque</label>
        <label class="check-line"><input type="radio" name="back" value="no"> Não volta mais, ou voltou estragada</label>`,
      confirmLabel: 'Confirmar',
      cancelLabel: 'Ainda não sei',
      read: (dialog) => ({ back: dialog.querySelector('[name="back"]:checked').value === 'yes' })
    });
    if (!answer) return;
    const { SupabaseSync, Toast } = window.ERP;
    try {
      await SupabaseSync.request('rpc/settle_return', { method: 'POST', body: JSON.stringify({ p_sale: id, p_back: answer.back }) });
      await SupabaseSync.refresh();
      Toast.success('Devolução resolvida', answer.back ? 'A peça voltou para o estoque, em todas as lojas.' : 'O estoque não mudou.');
    } catch (error) {
      Toast.danger('Não consegui salvar', error.message, 9000);
    }
  }

  /** Item que veio da loja com um código que o ERP não conhece. */
  async function linkItem(saleId, index) {
    const sale = Store.state.sales.find((s) => s.id === saleId);
    const item = sale && sale.items[index];
    if (!item) return;
    const product = await Dialog.pickProduct({
      title: 'Qual produto foi vendido?',
      message: `${sale.channel}: ${item.name}${item.sku ? ` (código ${item.sku})` : ''}`,
      like: item.name
    });
    if (!product) return;
    const { SupabaseSync, Toast } = window.ERP;
    try {
      await SupabaseSync.request('rpc/link_order_item', {
        method: 'POST', body: JSON.stringify({ p_sale: saleId, p_index: index, p_sku: product.sku })
      });
      await SupabaseSync.refresh();
      Toast.success('Produto ligado', `${product.name}: o estoque baixou${item.listingId ? ' e as próximas vendas deste anúncio já entram certas' : ''}.`, 8000);
    } catch (error) {
      Toast.danger('Não consegui ligar', error.message, 9000);
    }
  }

  async function changeFulfillment(id, status) {
    const sale = Store.state.sales.find((s) => s.id === id);
    if (sale && status === 'enviado' && !sale.tracking && !isAutomatic(sale)) {
      const code = await Dialog.prompt({
        title: 'Marcar como enviado', label: 'Código de rastreio (se tiver)', maxLength: 60, confirmLabel: 'Marcar enviado'
      });
      if (code === null) { render(); return; } // desistiu: o menu volta ao que era
      if (code) Store.setSaleTracking(id, code);
    }
    setFulfillment([id], status);
  }

  function setFulfillment(ids, status) {
    const result = Store.setFulfillment(ids, status);
    if (result.count) {
      window.ERP.Toast.success('Expedição atualizada', `${plural(result.count, 'pedido', 'pedidos')}: ${fulfillLabel(status).toLowerCase()}.`);
      changed();
    }
  }

  async function printPicking(ids) {
    const sales = Store.state.sales.filter((s) => ids.includes(s.id) && s.status !== 'cancelled');
    if (!sales.length) {
      window.ERP.Toast.info('Nada para separar', 'Selecione pedidos válidos.');
      return;
    }
    const items = Store.pickingList(ids);
    const html = `
      <h1>Lista de separação</h1>
      <p class="sub">${plural(sales.length, 'pedido', 'pedidos')} · ${plural(items.reduce((s, i) => s + i.qty, 0), 'unidade', 'unidades')} · ${esc(utils.formatDateTime(new Date().toISOString()))}</p>
      <table>
        <thead><tr><th style="width:28px"></th><th>SKU</th><th>Produto</th><th class="num">Qtd</th></tr></thead>
        <tbody>${items.map((i) => `<tr><td><span class="box"></span></td><td><strong>${esc(i.sku)}</strong></td><td>${esc(i.name)}</td><td class="num"><strong>${i.qty}</strong></td></tr>`).join('')}</tbody>
      </table>
      <h1 style="margin-top:28px;font-size:15px">Pedidos</h1>
      <table>
        <thead><tr><th style="width:28px"></th><th>Pedido</th><th>Canal / cliente</th><th>Itens</th></tr></thead>
        <tbody>${sales.map((s) => `<tr><td><span class="box"></span></td><td>${esc(s.externalId || s.id.slice(-8))}<div class="muted">${esc(utils.formatDateTime(s.at))}</div></td><td>${esc(s.channel)}${s.customerName ? `<div class="muted">${esc(s.customerName)}</div>` : ''}</td><td>${s.items.map((i) => `${i.qty}× ${esc(i.sku)} — ${esc(i.name)}`).join('<br>')}</td></tr>`).join('')}</tbody>
      </table>
      <div class="sign"><div>Separado por</div><div>Conferido por</div></div>`;
    window.ERP.Print.document('Lista de separação', html);
    const fresh = sales.filter((s) => s.fulfillment === 'novo').map((s) => s.id);
    if (!fresh.length) return;
    const answer = await Dialog.confirm({
      title: 'Já separou?', message: `Marcar ${plural(fresh.length, 'pedido como separado', 'pedidos como separados')}.`, confirmLabel: 'Marcar separado', cancelLabel: 'Ainda não'
    });
    if (answer) setFulfillment(fresh, 'separado');
  }

  /* ------------------------------ registro ------------------------------ */

  function dialogHtml() {
    return `
    <dialog class="modal modal-wide" id="saleDialog" aria-labelledby="saleDialogTitle">
      <form id="saleForm" novalidate>
        <header class="modal-head">
          <div>
            <p class="modal-kicker">Vendas</p>
            <h2 id="saleDialogTitle">Registrar venda</h2>
            <p class="modal-sub">Vendeu fora do sistema? Registre aqui: o estoque baixa em todas as lojas.</p>
          </div>
          <button type="button" class="icon-btn" data-close-dialog="saleDialog" aria-label="Fechar"><svg class="icon"><use href="#i-x"/></svg></button>
        </header>
        <div class="modal-body">
          <div class="field-row">
            <label class="field"><span>Onde vendeu</span>
              <select id="saleChannel">${CHANNELS.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>
            </label>
            <label class="field"><span>Data</span><input type="datetime-local" id="saleAt"></label>
          </div>
          <label class="field" id="saleOrderField"><span>Número do pedido na loja</span><input type="text" id="saleOrder" maxlength="80" placeholder="Com o número, a venda não entra duas vezes" autocomplete="off"></label>
          <p class="modal-section-label">Produtos</p>
          <div class="sale-lines" id="saleLines"></div>
          <button type="button" class="btn btn-soft btn-sm" id="saleAddBtn"><svg class="icon"><use href="#i-plus"/></svg> Adicionar produto</button>
          <div class="field-row">
            <label class="field"><span>Dinheiro</span>
              <select id="saleCash">
                <option value="realizado">Já recebi</option>
                <option value="previsto">Vou receber depois</option>
                <option value="">Não lançar no Caixa</option>
              </select>
            </label>
            <label class="field"><span>Entrega</span>
              <select id="saleDelivery">
                <option value="novo">Ainda vou entregar</option>
                <option value="entregue">Já entreguei</option>
              </select>
            </label>
          </div>
          <div class="field-row">
            <label class="field"><span>Desconto total (R$)</span><input type="text" id="saleDiscount" inputmode="decimal" placeholder="0,00" autocomplete="off"></label>
            <label class="field"><span>Cliente <em>(opcional)</em></span><input type="text" id="saleCustomer" list="saleCustomerList" maxlength="90" placeholder="Nome do cliente" autocomplete="off"><datalist id="saleCustomerList"></datalist></label>
          </div>
          <label class="field"><span>Observação</span><input type="text" id="saleNote" maxlength="200" placeholder="Ex: retirada na loja" autocomplete="off"></label>
          <div class="sale-summary" id="saleSummary"></div>
          <p class="form-error" id="saleFormError" role="alert"></p>
        </div>
        <footer class="modal-foot">
          <button type="button" class="btn btn-ghost" data-close-dialog="saleDialog">Cancelar</button>
          <button type="submit" class="btn btn-primary">Registrar venda</button>
        </footer>
      </form>
    </dialog>`;
  }

  function channelPrice(product, channelId) {
    const prices = product.channelPrices || {};
    const entry = prices[channelId];
    return entry && Number(entry.price) > 0 ? Number(entry.price) : Number(product.price) || 0;
  }

  /** productId: já abre com o produto (botão "Vendi por fora" da lista de produtos). */
  function openDialog(productId) {
    lines = [];
    ['saleDiscount', 'saleNote', 'saleCustomer', 'saleOrder'].forEach((id) => { $(`#${id}`).value = ''; });
    $('#saleFormError').textContent = '';
    $('#saleCustomerList').innerHTML = (Store.state.customers || []).map((c) => `<option value="${esc(c.name)}"></option>`).join('');
    const now = new Date();
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
    $('#saleAt').value = now.toISOString().slice(0, 16);
    syncChannel();
    $('#saleDialog').showModal();
    const product = Store.state.products.find((p) => p.id === productId);
    if (product) addLine(product);
    else addProduct();
  }

  /** Cada canal tem seu jeito: loja repassa depois e tem número de pedido; balcão recebe e entrega na hora. */
  function syncChannel() {
    const channelId = $('#saleChannel').value;
    $('#saleOrderField').hidden = !isMarket(channelId);
    $('#saleCash').value = isMarket(channelId) ? 'previsto' : 'realizado';
    $('#saleDelivery').value = channelId === 'loja' ? 'entregue' : 'novo';
    lines.forEach((l) => { l.unitPrice = channelPrice(productOf(l), channelId); });
    renderLines();
  }

  const productOf = (line) => Store.state.products.find((p) => p.id === line.productId);

  function addLine(product) {
    const existing = lines.find((l) => l.productId === product.id);
    if (existing) existing.qty += 1;
    else lines.push({ productId: product.id, qty: 1, unitPrice: channelPrice(product, $('#saleChannel').value) });
    $('#saleFormError').textContent = '';
    renderLines();
  }

  async function addProduct() {
    const product = await Dialog.pickProduct({ title: 'O que vendeu?', filter: (p) => Store.isActive(p) || p.stock > 0 });
    if (product) addLine(product);
  }

  function renderLines() {
    $('#saleLines').innerHTML = lines.map((l, i) => {
      const product = productOf(l);
      const free = Math.max(0, Store.freeStock(product));
      const short = l.qty > free;
      return `
        <div class="sale-line">
          <div class="sale-line-name"><strong>${esc(product.name)}</strong><span class="small ${short ? 'cash-neg' : 'muted'}">${short ? `só tem ${free} para vender` : plural(free, 'disponível', 'disponíveis')}</span></div>
          <label class="field"><span>Qtd</span><input type="number" min="1" step="1" inputmode="numeric" value="${l.qty}" data-line-qty="${i}"></label>
          <label class="field"><span>Preço (R$)</span><input type="text" inputmode="decimal" value="${l.unitPrice.toFixed(2).replace('.', ',')}" data-line-price="${i}"></label>
          <button type="button" class="icon-btn danger" data-line-remove="${i}" aria-label="Remover ${esc(product.name)}"><svg class="icon"><use href="#i-trash"/></svg></button>
        </div>`;
    }).join('');
    renderSummary();
  }

  function preview() {
    const gross = lines.reduce((sum, l) => sum + l.qty * l.unitPrice, 0);
    const discount = Math.min(gross, Math.max(0, utils.parseMoney($('#saleDiscount').value || '0') || 0));
    const channelId = $('#saleChannel').value;
    const factor = gross > 0 ? (gross - discount) / gross : 1;
    let cost = 0;
    let fees = 0;
    lines.forEach((l) => {
      const unitCost = Store.totalCostOf(productOf(l));
      cost += unitCost * l.qty;
      if (isMarket(channelId)) fees += Store.priceMargin(l.unitPrice * factor, unitCost, channelId).totalFees * l.qty;
    });
    const total = gross - discount;
    return { total, cost, fees, profit: total - cost - fees };
  }

  function renderSummary() {
    const p = preview();
    const margin = p.total > 0 ? (p.profit / p.total) * 100 : 0;
    $('#saleSummary').innerHTML = lines.length ? `
      <div><span>Total</span><strong>${money(p.total)}</strong></div>
      <div><span>Custo</span><strong>${money(p.cost)}</strong></div>
      <div><span>Taxas do canal</span><strong>${money(p.fees)}</strong></div>
      <div class="${p.profit < 0 ? 'is-neg' : 'is-pos'}"><span>Lucro (${utils.formatNumber(utils.round2(margin))}%)</span><strong>${money(p.profit)}</strong></div>
    ` : '';
  }

  async function submit(event) {
    event.preventDefault();
    const error = $('#saleFormError');
    error.textContent = '';
    if (!lines.length) {
      error.textContent = 'Adicione pelo menos um produto.';
      return;
    }
    const channelId = $('#saleChannel').value;
    const atValue = $('#saleAt').value;
    const payload = {
      channelId,
      channelName: CHANNELS.find((c) => c.id === channelId).name,
      items: lines.map((l) => ({ productId: l.productId, qty: l.qty, unitPrice: l.unitPrice })),
      discount: utils.parseMoney($('#saleDiscount').value || '0') || 0,
      externalId: $('#saleOrder').value.trim(),
      cash: $('#saleCash').value,
      fulfillment: $('#saleDelivery').value,
      note: $('#saleNote').value.trim(),
      customerName: $('#saleCustomer').value.trim(),
      at: atValue ? new Date(atValue).toISOString() : undefined
    };
    let result = Store.registerSale(payload);
    if (!result.ok && result.needsConfirm) {
      const answer = await Dialog.confirm({
        title: 'Não tem tudo no estoque',
        message: `${result.error}\nSe registrar assim mesmo, o estoque fica negativo até você comprar.`,
        confirmLabel: 'Registrar assim mesmo'
      });
      if (!answer) return;
      result = Store.registerSale({ ...payload, allowNegative: true });
    }
    if (!result.ok) {
      error.textContent = result.error;
      return;
    }
    $('#saleDialog').close();
    window.ERP.Sound.sale();
    window.ERP.Toast.success('Venda registrada', `${money(result.sale.total)} · lucro ${money(result.sale.profit || 0)}`, 7000);
    window.ERP.App.warnOversold([result.sale]);
    changed();
  }

  /* ------------------------------ eventos ------------------------------ */

  function bind() {
    document.body.insertAdjacentHTML('beforeend', dialogHtml());
    const dialog = $('#saleDialog');
    Dialog.closeOutside(dialog);
    $('#saleForm').addEventListener('submit', submit);
    $('#saleAddBtn').addEventListener('click', addProduct);
    $('#saleDiscount').addEventListener('input', renderSummary);
    $('#saleChannel').addEventListener('change', syncChannel);
    $('#saleLines').addEventListener('input', (e) => {
      const qi = e.target.dataset.lineQty;
      const pi = e.target.dataset.linePrice;
      if (qi != null) lines[qi].qty = Math.max(1, Math.floor(Number(e.target.value) || 1));
      if (pi != null) {
        const v = utils.parseMoney(e.target.value || '0');
        lines[pi].unitPrice = Number.isFinite(v) && v >= 0 ? v : 0;
      }
      renderSummary();
    });
    $('#saleLines').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-line-remove]');
      if (!btn) return;
      lines.splice(Number(btn.dataset.lineRemove), 1);
      renderLines();
    });

    document.addEventListener('click', (e) => {
      if (e.target.closest('[data-new-sale]')) { openDialog(); return; }
      const sell = e.target.closest('[data-sell-product]');
      if (sell) { openDialog(sell.dataset.sellProduct); return; }
      const link = e.target.closest('[data-sale-link]');
      if (link) { linkItem(link.dataset.saleLink, Number(link.dataset.item)); return; }
      if (e.target.closest('[data-sales-export]')) { exportCsv(); return; }
      const back = e.target.closest('[data-sale-return]');
      if (back) { settleReturn(back.dataset.saleReturn); return; }
      const cancel = e.target.closest('[data-sale-cancel]');
      if (cancel) { cancelSale(cancel.dataset.saleCancel); return; }
      const bulk = e.target.closest('[data-bulk-fulfill]');
      if (bulk) { setFulfillment([...selected], bulk.dataset.bulkFulfill); selected.clear(); render(); return; }
      if (e.target.closest('[data-bulk-picking]')) { printPicking([...selected]); return; }
      if (e.target.closest('[data-bulk-clear]')) { selected.clear(); render(); return; }
      const only = e.target.closest('[data-sales-only]');
      if (only) { filters.only = filters.only === only.dataset.salesOnly ? '' : only.dataset.salesOnly; render(); return; }
      if (e.target.closest('[data-sales-toship]')) {
        filters.only = '';
        filters.fulfillment = 'pendentes';
        filters.status = 'paid';
        filters.period = 'all';
        render();
      }
    });
    document.addEventListener('change', (e) => {
      const t = e.target;
      if (!t.dataset) return;
      if (t.dataset.saleSelect) {
        if (t.checked) selected.add(t.dataset.saleSelect); else selected.delete(t.dataset.saleSelect);
        render();
      } else if (t.dataset.salesSelectAll !== undefined) {
        if (t.checked) filteredSales().slice(0, 300).filter((s) => s.status !== 'cancelled').forEach((s) => selected.add(s.id));
        else selected.clear();
        render();
      } else if (t.dataset.saleFulfillment) {
        changeFulfillment(t.dataset.saleFulfillment, t.value);
      }
    });
    const onFilter = (e) => {
      const key = e.target.dataset && e.target.dataset.salesFilter;
      if (!key) return;
      filters[key] = e.target.value;
      const keepFocus = key === 'query';
      const pos = keepFocus ? e.target.selectionStart : null;
      render();
      if (keepFocus) {
        const input = document.querySelector('[data-sales-filter="query"]');
        input.focus();
        input.setSelectionRange(pos, pos);
      }
    };
    document.addEventListener('input', (e) => { if (e.target.dataset && e.target.dataset.salesFilter === 'query') onFilter(e); });
    document.addEventListener('change', (e) => { if (e.target.dataset && e.target.dataset.salesFilter && e.target.dataset.salesFilter !== 'query') onFilter(e); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();

  function show(changes) {
    Object.assign(filters, { query: '', status: 'all', period: 'all', channel: '', fulfillment: '', only: '' }, changes);
    render();
  }
  const showToShip = () => show({ fulfillment: 'pendentes', status: 'paid' });
  const showOnly = (key) => show({ only: key });
  const search = (text) => show({ query: String(text || '') });

  window.ERP.Sales = { render, open: openDialog, exportCsv, showToShip, showOnly, isUnlinked, isReturning: ONLY.returning.test, search };
})();
