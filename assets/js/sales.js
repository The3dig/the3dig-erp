/* The3dig ERP — Vendas: registrar venda real, listar, filtrar, cancelar e exportar. */
(function () {
  'use strict';

  const { Store, SALES_CHANNELS, MARKETPLACES, utils } = window.ERP;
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

  const filters = { period: '30', channel: '', status: 'paid', fulfillment: '', query: '' };
  const selected = new Set();
  let lines = [];
  const FULFILL = Store.FULFILLMENT;
  const fulfillLabel = (id) => (FULFILL.find((f) => f.id === id) || FULFILL[0]).label;

  function hooks() {
    return window.ERP.App || {};
  }

  function changed() {
    const app = hooks();
    if (app.renderAll) app.renderAll();
    if (app.queueAutoSync) app.queueAutoSync();
  }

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
    const [from] = periodRange();
    const q = filters.query.trim().toLowerCase();
    return Store.state.sales.filter((s) => {
      if (from && new Date(s.at) < from) return false;
      if (filters.channel && s.channel !== filters.channel) return false;
      if (filters.status === 'paid' && s.status === 'cancelled') return false;
      if (filters.status === 'cancelled' && s.status !== 'cancelled') return false;
      if (filters.fulfillment === 'pendentes' && (s.status === 'cancelled' || !['novo', 'separado'].includes(s.fulfillment))) return false;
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
    const list = filteredSales();
    const visibleIds = new Set(list.slice(0, 300).map((s) => s.id));
    [...selected].forEach((id) => { if (!visibleIds.has(id)) selected.delete(id); });
    const toShip = Store.state.sales.filter((s) => s.status !== 'cancelled' && ['novo', 'separado'].includes(s.fulfillment)).length;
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
      </div>

      <div class="cash-stats sales-stats">
        <div class="cash-stat"><span>Faturamento</span><strong>${money(sum.revenue)}</strong></div>
        <div class="cash-stat tone-green"><span>Lucro (${utils.formatNumber(sum.marginPct)}%)</span><strong>${money(sum.profit)}</strong></div>
        <div class="cash-stat"><span>Pedidos</span><strong>${utils.formatNumber(sum.orders)}</strong></div>
        <div class="cash-stat"><span>Ticket médio</span><strong>${money(sum.averageTicket)}</strong></div>
        <button type="button" class="cash-stat cash-stat-link ${toShip ? 'tone-amber' : ''}" data-sales-toship><span>A enviar</span><strong>${utils.formatNumber(toShip)}</strong></button>
      </div>

      <div class="bulk-bar ${selected.size ? 'is-on' : ''}" role="region" aria-label="Ações em lote">
        <strong>${selected.size} selecionada(s)</strong>
        <span class="bulk-sep"></span>
        ${FULFILL.slice(1).map((f) => `<button type="button" class="btn btn-soft btn-sm" data-bulk-fulfill="${f.id}">Marcar ${f.label.toLowerCase()}</button>`).join('')}
        <button type="button" class="btn btn-soft btn-sm" data-bulk-picking><svg class="icon"><use href="#i-print"/></svg> Lista de separação</button>
        <button type="button" class="btn btn-ghost btn-sm" data-bulk-clear>Limpar</button>
      </div>

      ${list.length ? `
        <div class="table-wrap">
          <table class="sales-table">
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
    const items = s.items.map((i) => `${i.qty}× ${esc(i.name)}`).join('<br>');
    const fromMl = String(s.id).startsWith('ml_');
    return `
      <tr class="${cancelled ? 'is-cancelled' : ''} ${selected.has(s.id) ? 'is-selected' : ''}">
        <td class="col-check">${cancelled ? '' : `<input type="checkbox" data-sale-select="${esc(s.id)}" aria-label="Selecionar venda" ${selected.has(s.id) ? 'checked' : ''}>`}</td>
        <td class="nowrap">${esc(utils.formatDateTime(s.at))}</td>
        <td>${esc(s.channel)}${s.customerName ? `<div class="small">${esc(s.customerName)}</div>` : ''}${s.note ? `<div class="muted small">${esc(s.note)}</div>` : ''}${fromMl ? `<div class="muted small">Pedido ${esc(s.externalId || '')}</div>` : ''}</td>
        <td>${items}</td>
        <td>${cancelled ? '—' : `
          <select class="fulfill-select is-${esc(s.fulfillment)}" data-sale-fulfillment="${esc(s.id)}" aria-label="Status de expedição">
            ${FULFILL.map((f) => `<option value="${f.id}" ${s.fulfillment === f.id ? 'selected' : ''}>${f.label}</option>`).join('')}
          </select>
          ${s.tracking ? `<div class="muted small">Rastreio ${esc(s.tracking)}</div>` : ''}`}</td>
        <td class="num">${money(s.total)}</td>
        <td class="num ${s.profit != null && s.profit < 0 ? 'cash-neg' : ''}">${s.profit == null ? '—' : money(s.profit)}</td>
        <td class="num">
          ${cancelled ? '<span class="status-pill tone-gray"><span class="dot"></span>Cancelada</span>'
            : fromMl ? '' : `<button type="button" class="icon-btn danger" data-sale-cancel="${esc(s.id)}" title="Cancelar venda e devolver ao estoque" aria-label="Cancelar venda"><svg class="icon"><use href="#i-x"/></svg></button>`}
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

  function cancelSale(id) {
    const sale = Store.state.sales.find((s) => s.id === id);
    if (!sale) return;
    const ok = window.confirm(
      `Cancelar a venda de ${money(sale.total)} (${sale.channel})?\n\nOs itens voltam para o estoque. Se ela entrou no caixa, ajuste o lançamento lá.`
    );
    if (!ok) return;
    const result = Store.cancelSale(id);
    if (!result.ok) {
      window.ERP.Toast.warning('Não foi possível cancelar', result.error);
      return;
    }
    window.ERP.Toast.info('Venda cancelada', 'Itens devolvidos ao estoque.');
    changed();
  }

  function setFulfillment(ids, status) {
    const result = Store.setFulfillment(ids, status);
    if (result.count) {
      window.ERP.Toast.success('Expedição atualizada', `${result.count} pedido(s) marcados como ${fulfillLabel(status).toLowerCase()}.`);
      changed();
    }
  }

  function printPicking(ids) {
    const sales = Store.state.sales.filter((s) => ids.includes(s.id) && s.status !== 'cancelled');
    if (!sales.length) {
      window.ERP.Toast.info('Nada para separar', 'Selecione pedidos válidos.');
      return;
    }
    const items = Store.pickingList(ids);
    const stockOf = (sku) => {
      const p = Store.state.products.find((x) => x.sku.toUpperCase() === String(sku).toUpperCase());
      return p ? p.stock : '—';
    };
    const html = `
      <h1>Lista de separação</h1>
      <p class="sub">${sales.length} pedido(s) · ${items.reduce((s, i) => s + i.qty, 0)} unidade(s) · ${esc(utils.formatDateTime(new Date().toISOString()))}</p>
      <table>
        <thead><tr><th style="width:28px"></th><th>SKU</th><th>Produto</th><th class="num">Qtd</th><th class="num">Estoque</th></tr></thead>
        <tbody>${items.map((i) => `<tr><td><span class="box"></span></td><td><strong>${esc(i.sku)}</strong></td><td>${esc(i.name)}</td><td class="num"><strong>${i.qty}</strong></td><td class="num">${esc(stockOf(i.sku))}</td></tr>`).join('')}</tbody>
      </table>
      <h1 style="margin-top:28px;font-size:15px">Pedidos</h1>
      <table>
        <thead><tr><th style="width:28px"></th><th>Pedido</th><th>Canal / cliente</th><th>Itens</th></tr></thead>
        <tbody>${sales.map((s) => `<tr><td><span class="box"></span></td><td>${esc(s.externalId || s.id.slice(-8))}<div class="muted">${esc(utils.formatDateTime(s.at))}</div></td><td>${esc(s.channel)}${s.customerName ? `<div class="muted">${esc(s.customerName)}</div>` : ''}</td><td>${s.items.map((i) => `${i.qty}× ${esc(i.sku)} — ${esc(i.name)}`).join('<br>')}</td></tr>`).join('')}</tbody>
      </table>
      <div class="sign"><div>Separado por</div><div>Conferido por</div></div>`;
    window.ERP.Print.document('Lista de separação', html);
    if (window.confirm('Marcar estes pedidos como "Separado"?')) setFulfillment(ids, 'separado');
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
            <p class="modal-sub">Baixa o estoque na hora e calcula custo, taxas e lucro.</p>
          </div>
          <button type="button" class="icon-btn" data-close-dialog="saleDialog" aria-label="Fechar"><svg class="icon"><use href="#i-x"/></svg></button>
        </header>
        <div class="modal-body">
          <div class="field-row">
            <label class="field"><span>Canal</span>
              <select id="saleChannel">${CHANNELS.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>
            </label>
            <label class="field"><span>Data</span><input type="datetime-local" id="saleAt"></label>
          </div>
          <p class="modal-section-label">Itens</p>
          <div class="sale-lines" id="saleLines"></div>
          <div class="sale-add">
            <input type="search" id="saleProductSearch" list="saleProductList" placeholder="Digite o nome ou SKU e escolha…" autocomplete="off" aria-label="Adicionar produto">
            <datalist id="saleProductList"></datalist>
            <button type="button" class="btn btn-soft btn-sm" id="saleAddBtn"><svg class="icon"><use href="#i-plus"/></svg> Adicionar</button>
          </div>
          <div class="field-row">
            <label class="field"><span>Desconto total (R$)</span><input type="text" id="saleDiscount" inputmode="decimal" placeholder="0,00" autocomplete="off"></label>
            <label class="field"><span>Cliente <em>(opcional)</em></span><input type="text" id="saleCustomer" list="saleCustomerList" maxlength="90" placeholder="Nome do cliente" autocomplete="off"><datalist id="saleCustomerList"></datalist></label>
          </div>
          <label class="field"><span>Observação</span><input type="text" id="saleNote" maxlength="200" placeholder="Ex: retirada na loja" autocomplete="off"></label>
          <label class="check-line"><input type="checkbox" id="saleToCash" checked> Lançar o valor no Caixa como receita recebida</label>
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

  function productLabel(p) {
    return `${p.sku} — ${p.name} (estoque ${p.stock})`;
  }

  function openDialog() {
    const dialog = $('#saleDialog');
    lines = [];
    $('#saleFormError').textContent = '';
    $('#saleDiscount').value = '';
    $('#saleNote').value = '';
    $('#saleCustomer').value = '';
    $('#saleCustomerList').innerHTML = (Store.state.customers || []).map((c) => `<option value="${esc(c.name)}"></option>`).join('');
    $('#saleToCash').checked = true;
    $('#saleProductSearch').value = '';
    const now = new Date();
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
    $('#saleAt').value = now.toISOString().slice(0, 16);
    $('#saleProductList').innerHTML = Store.state.products
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
      .map((p) => `<option value="${esc(productLabel(p))}"></option>`)
      .join('');
    renderLines();
    dialog.showModal();
    setTimeout(() => $('#saleProductSearch').focus(), 40);
  }

  function addFromSearch() {
    const text = $('#saleProductSearch').value.trim();
    if (!text) return;
    const sku = text.split(' — ')[0].trim().toUpperCase();
    const product = Store.state.products.find((p) => p.sku.toUpperCase() === sku)
      || Store.state.products.find((p) => p.name.toLowerCase() === text.toLowerCase());
    if (!product) {
      $('#saleFormError').textContent = 'Escolha um produto da lista.';
      return;
    }
    const existing = lines.find((l) => l.productId === product.id);
    if (existing) existing.qty += 1;
    else lines.push({ productId: product.id, qty: 1, unitPrice: channelPrice(product, $('#saleChannel').value) });
    $('#saleProductSearch').value = '';
    $('#saleFormError').textContent = '';
    renderLines();
    $('#saleProductSearch').focus();
  }

  function renderLines() {
    const box = $('#saleLines');
    if (!lines.length) {
      box.innerHTML = '<p class="form-hint">Nenhum item ainda. Busque o produto abaixo.</p>';
    } else {
      box.innerHTML = lines.map((l, i) => {
        const p = Store.state.products.find((x) => x.id === l.productId);
        return `
          <div class="sale-line">
            <div class="sale-line-name"><strong>${esc(p ? p.name : '?')}</strong><span class="muted small">${esc(p ? p.sku : '')} · estoque ${p ? p.stock : 0}</span></div>
            <label class="field"><span>Qtd</span><input type="number" min="1" step="1" value="${l.qty}" data-line-qty="${i}"></label>
            <label class="field"><span>Preço (R$)</span><input type="text" inputmode="decimal" value="${String(l.unitPrice.toFixed(2)).replace('.', ',')}" data-line-price="${i}"></label>
            <button type="button" class="icon-btn danger" data-line-remove="${i}" aria-label="Remover item"><svg class="icon"><use href="#i-trash"/></svg></button>
          </div>`;
      }).join('');
    }
    renderSummary();
  }

  function preview() {
    const gross = lines.reduce((s, l) => s + l.qty * l.unitPrice, 0);
    const discount = Math.min(gross, Math.max(0, utils.parseMoney($('#saleDiscount').value || '0') || 0));
    const channelId = $('#saleChannel').value;
    const isMarket = MARKETPLACES.some((m) => m.id === channelId);
    const factor = gross > 0 ? (gross - discount) / gross : 1;
    let cost = 0;
    let fees = 0;
    lines.forEach((l) => {
      const p = Store.state.products.find((x) => x.id === l.productId);
      if (!p) return;
      cost += Store.totalCostOf(p) * l.qty;
      if (isMarket) fees += Store.priceMargin(l.unitPrice * factor, Store.totalCostOf(p), channelId).totalFees * l.qty;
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

  function submit(event) {
    event.preventDefault();
    const error = $('#saleFormError');
    error.textContent = '';
    if (!lines.length) {
      error.textContent = 'Adicione pelo menos um produto.';
      return;
    }
    const channelId = $('#saleChannel').value;
    const channel = CHANNELS.find((c) => c.id === channelId);
    const atValue = $('#saleAt').value;
    const payload = {
      channelId,
      channelName: channel ? channel.name : 'Outro',
      items: lines.map((l) => ({ productId: l.productId, qty: l.qty, unitPrice: l.unitPrice })),
      discount: utils.parseMoney($('#saleDiscount').value || '0') || 0,
      note: $('#saleNote').value.trim(),
      customerName: $('#saleCustomer').value.trim(),
      at: atValue ? new Date(atValue).toISOString() : undefined
    };
    let result = Store.registerSale(payload);
    if (!result.ok && result.needsConfirm) {
      if (!window.confirm(`${result.error}\n\nRegistrar mesmo assim? O estoque fica zerado.`)) return;
      result = Store.registerSale({ ...payload, allowNegative: true });
    }
    if (!result.ok) {
      error.textContent = result.error;
      return;
    }
    if ($('#saleToCash').checked && result.sale.total > 0) {
      Store.saveCashEntry({
        direction: 'in',
        status: 'realizado',
        amount: result.sale.total,
        description: `Venda ${result.sale.channel}${result.sale.customerName ? ` — ${result.sale.customerName}` : (payload.note ? ` — ${payload.note}` : '')}`.slice(0, 140),
        channel: SALES_CHANNELS.some((c) => c.id === channelId) ? channelId : null,
        category: 'Venda',
        entryDate: utils.dateKey(new Date(result.sale.at)),
        note: result.sale.items.map((i) => `${i.qty}× ${i.sku}`).join(', ').slice(0, 300)
      });
    }
    $('#saleDialog').close();
    if (window.ERP.Sound && window.ERP.Sound.sale) window.ERP.Sound.sale();
    window.ERP.Toast.success(
      'Venda registrada',
      `${money(result.sale.total)} · lucro ${money(result.sale.profit || 0)}${result.lowStock && result.lowStock.length ? ` · ${result.lowStock.length} produto(s) com estoque baixo` : ''}`,
      7000
    );
    changed();
  }

  /* ------------------------------ eventos ------------------------------ */

  function bind() {
    document.body.insertAdjacentHTML('beforeend', dialogHtml());
    const dialog = $('#saleDialog');
    dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
    $('#saleForm').addEventListener('submit', submit);
    $('#saleAddBtn').addEventListener('click', addFromSearch);
    $('#saleProductSearch').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); addFromSearch(); }
    });
    $('#saleProductSearch').addEventListener('change', addFromSearch);
    $('#saleDiscount').addEventListener('input', renderSummary);
    $('#saleChannel').addEventListener('change', () => {
      const channelId = $('#saleChannel').value;
      lines.forEach((l) => {
        const p = Store.state.products.find((x) => x.id === l.productId);
        if (p) l.unitPrice = channelPrice(p, channelId);
      });
      renderLines();
    });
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
      if (e.target.closest('[data-sales-export]')) { exportCsv(); return; }
      const cancel = e.target.closest('[data-sale-cancel]');
      if (cancel) { cancelSale(cancel.dataset.saleCancel); return; }
      const bulk = e.target.closest('[data-bulk-fulfill]');
      if (bulk) { setFulfillment([...selected], bulk.dataset.bulkFulfill); selected.clear(); render(); return; }
      if (e.target.closest('[data-bulk-picking]')) { printPicking([...selected]); return; }
      if (e.target.closest('[data-bulk-clear]')) { selected.clear(); render(); return; }
      if (e.target.closest('[data-sales-toship]')) {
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
        const status = t.value;
        if (status === 'enviado') {
          const sale = Store.state.sales.find((s) => s.id === t.dataset.saleFulfillment);
          const code = window.prompt('Código de rastreio (opcional):', sale && sale.tracking ? sale.tracking : '');
          if (code != null && code.trim()) Store.setSaleTracking(t.dataset.saleFulfillment, code);
        }
        setFulfillment([t.dataset.saleFulfillment], status);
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

  function showToShip() {
    Object.assign(filters, { fulfillment: 'pendentes', status: 'paid', period: 'all', channel: '', query: '' });
    render();
  }

  function search(text) {
    Object.assign(filters, { query: String(text || ''), status: 'all', period: 'all', channel: '', fulfillment: '' });
    render();
  }

  window.ERP.Sales = { render, open: openDialog, exportCsv, showToShip, search };
})();
