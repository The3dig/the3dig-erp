/* The3dig ERP — Clientes: cadastro, histórico de compras, ticket médio e recompra. */
(function () {
  'use strict';

  const { Store, Dialog, utils } = window.ERP;
  const $ = (sel, root) => (root || document).querySelector(sel);
  const esc = (v) => utils.escapeHtml(v);
  const money = (v) => utils.formatMoney(v);
  const DAY = 86400000;
  const changed = () => window.ERP.App.renderAll();

  const ui = { query: '', sort: 'total', segment: 'all' };

  function segmentOf(c) {
    if (!c.orders) return 'novo';
    const days = (Date.now() - new Date(c.lastAt).getTime()) / DAY;
    if (days > 90) return 'inativo';
    if (c.orders >= 3) return 'fiel';
    return 'ativo';
  }

  const SEGMENTS = {
    all: 'Todos',
    fiel: 'Fiéis (3+ compras)',
    ativo: 'Ativos',
    inativo: 'Sem comprar há 90+ dias',
    novo: 'Sem compras'
  };
  const SEGMENT_TONE = { fiel: 'green', ativo: 'blue', inativo: 'amber', novo: 'gray' };
  const SEGMENT_LABEL = { fiel: 'Fiel', ativo: 'Ativo', inativo: 'Inativo', novo: 'Sem compras' };

  function render() {
    const body = $('#customersBody');
    if (!body || !Store.state) return;
    const all = Store.customerStats().map((c) => ({ ...c, segment: segmentOf(c) }));
    const q = ui.query.trim().toLowerCase();
    const list = all.filter((c) => {
      if (ui.segment !== 'all' && c.segment !== ui.segment) return false;
      if (q && ![c.name, c.phone, c.email, c.doc, c.city].join(' ').toLowerCase().includes(q)) return false;
      return true;
    }).sort((a, b) => {
      if (ui.sort === 'name') return a.name.localeCompare(b.name, 'pt-BR');
      if (ui.sort === 'recent') return new Date(b.lastAt || 0) - new Date(a.lastAt || 0);
      return b.total - a.total;
    });
    const buyers = all.filter((c) => c.orders > 0);
    const repeat = buyers.filter((c) => c.orders > 1).length;
    const revenue = buyers.reduce((s, c) => s + c.total, 0);
    const orders = buyers.reduce((s, c) => s + c.orders, 0);

    body.innerHTML = `
      <div class="cash-stats">
        <div class="cash-stat"><span>Clientes</span><strong>${all.length}</strong></div>
        <div class="cash-stat tone-green"><span>Taxa de recompra</span><strong>${buyers.length ? utils.formatNumber(utils.round2((repeat / buyers.length) * 100)) : 0}%</strong></div>
        <div class="cash-stat"><span>Ticket médio</span><strong>${money(orders ? revenue / orders : 0)}</strong></div>
        <div class="cash-stat tone-amber"><span>Inativos (90+ dias)</span><strong>${all.filter((c) => c.segment === 'inativo').length}</strong></div>
      </div>

      <div class="sales-filters">
        <label class="search">
          <svg class="icon"><use href="#i-search"/></svg>
          <input type="search" data-customer-filter="query" value="${esc(ui.query)}" placeholder="Buscar por nome, telefone, e-mail…" aria-label="Buscar clientes">
        </label>
        <select data-customer-filter="segment" aria-label="Segmento">
          ${Object.entries(SEGMENTS).map(([v, l]) => `<option value="${v}" ${ui.segment === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
        <select data-customer-filter="sort" aria-label="Ordenar">
          ${[['total', 'Mais compraram'], ['recent', 'Compra mais recente'], ['name', 'Nome (A–Z)']].map(([v, l]) => `<option value="${v}" ${ui.sort === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
      </div>

      ${list.length ? `
        <div class="table-wrap"><table class="sales-table">
          <thead><tr><th>Cliente</th><th>Contato</th><th>Segmento</th><th class="num">Pedidos</th><th class="num">Total</th><th class="num">Ticket</th><th class="num">Última compra</th><th></th></tr></thead>
          <tbody>${list.map((c) => `
            <tr>
              <td><strong>${esc(c.name)}</strong>${c.city ? `<div class="muted small">${esc(c.city)}</div>` : ''}</td>
              <td>${[c.phone ? `<a href="https://wa.me/${esc(waNumber(c.phone))}" target="_blank" rel="noopener">${esc(c.phone)}</a>` : '', c.email ? esc(c.email) : ''].filter(Boolean).join('<br>') || '<span class="muted">—</span>'}</td>
              <td data-label="Segmento"><span class="status-pill tone-${SEGMENT_TONE[c.segment]}"><span class="dot"></span>${SEGMENT_LABEL[c.segment]}</span></td>
              <td class="num" data-label="Pedidos">${c.orders}</td>
              <td class="num" data-label="Total">${money(c.total)}</td>
              <td class="num" data-label="Ticket">${c.orders ? money(c.ticket) : '—'}</td>
              <td class="num nowrap" data-label="Última compra">${c.lastAt ? esc(utils.formatDateTime(c.lastAt).split(' ')[0]) : '—'}</td>
              <td class="num nowrap">
                <button type="button" class="icon-btn" data-customer-edit="${esc(c.id)}" aria-label="Editar cliente"><svg class="icon"><use href="#i-pencil"/></svg></button>
                <button type="button" class="icon-btn danger" data-customer-delete="${esc(c.id)}" aria-label="Excluir cliente"><svg class="icon"><use href="#i-trash"/></svg></button>
              </td>
            </tr>`).join('')}</tbody>
        </table></div>` : `
        <div class="table-empty">
          <strong>${all.length ? 'Nenhum cliente neste filtro' : 'Nenhum cliente ainda'}</strong>
          <span class="muted small">Informe o nome do cliente ao registrar uma venda e ele é cadastrado sozinho.</span>
        </div>`}`;
  }

  function waNumber(phone) {
    const digits = String(phone || '').replace(/\D/g, '');
    if (digits.length === 10 || digits.length === 11) return `55${digits}`;
    return digits;
  }

  function dialogHtml() {
    return `
    <dialog class="modal" id="customerDialog" aria-labelledby="customerTitle">
      <form id="customerForm" novalidate>
        <header class="modal-head">
          <div><p class="modal-kicker">Clientes</p><h2 id="customerTitle">Cliente</h2></div>
          <button type="button" class="icon-btn" data-close-dialog="customerDialog" aria-label="Fechar"><svg class="icon"><use href="#i-x"/></svg></button>
        </header>
        <div class="modal-body">
          <input type="hidden" id="customerId">
          <label class="field"><span>Nome</span><input type="text" id="customerName" maxlength="90" autocomplete="off" required></label>
          <div class="field-row">
            <label class="field"><span>Telefone / WhatsApp</span><input type="tel" id="customerPhone" maxlength="30" autocomplete="off"></label>
            <label class="field"><span>CPF / CNPJ</span><input type="text" id="customerDoc" maxlength="20" autocomplete="off"></label>
          </div>
          <div class="field-row">
            <label class="field"><span>E-mail</span><input type="email" id="customerEmail" maxlength="120" autocomplete="off"></label>
            <label class="field"><span>Cidade</span><input type="text" id="customerCity" maxlength="60" autocomplete="off"></label>
          </div>
          <label class="field"><span>Observação</span><textarea id="customerNote" rows="2" maxlength="300"></textarea></label>
          <div id="customerHistory"></div>
          <p class="form-error" id="customerError" role="alert"></p>
        </div>
        <footer class="modal-foot">
          <button type="button" class="btn btn-ghost" data-close-dialog="customerDialog">Cancelar</button>
          <button type="submit" class="btn btn-primary">Salvar</button>
        </footer>
      </form>
    </dialog>`;
  }

  function open(id) {
    const c = id ? Store.state.customers.find((x) => x.id === id) : null;
    $('#customerTitle').textContent = c ? c.name : 'Novo cliente';
    $('#customerId').value = c ? c.id : '';
    $('#customerName').value = c ? c.name : '';
    $('#customerPhone').value = c ? c.phone : '';
    $('#customerDoc').value = c ? c.doc : '';
    $('#customerEmail').value = c ? c.email : '';
    $('#customerCity').value = c ? c.city : '';
    $('#customerNote').value = c ? c.note : '';
    $('#customerError').textContent = '';
    const sales = c ? Store.state.sales.filter((s) => s.customerId === c.id).slice(0, 15) : [];
    $('#customerHistory').innerHTML = sales.length ? `
      <p class="modal-section-label">Últimas compras</p>
      <div class="table-wrap"><table class="report-table">
        <tbody>${sales.map((s) => `<tr class="${s.status === 'cancelled' ? 'is-cancelled' : ''}"><td class="nowrap">${esc(utils.formatDateTime(s.at).split(' ')[0])}</td>
          <td>${s.items.map((i) => `${i.qty}× ${esc(i.name)}`).join('<br>')}</td><td class="num">${money(s.total)}</td></tr>`).join('')}</tbody>
      </table></div>` : '';
    $('#customerDialog').showModal();
    setTimeout(() => $('#customerName').focus(), 40);
  }

  function save(event) {
    event.preventDefault();
    const result = Store.saveCustomer({
      id: $('#customerId').value || undefined,
      name: $('#customerName').value,
      phone: $('#customerPhone').value,
      doc: $('#customerDoc').value,
      email: $('#customerEmail').value,
      city: $('#customerCity').value,
      note: $('#customerNote').value
    });
    if (!result.ok) {
      $('#customerError').textContent = result.error || Object.values(result.errors || {})[0];
      return;
    }
    // Vendas antigas guardam o nome: mantém em dia quando o cliente é renomeado.
    Store.state.sales.forEach((s) => { if (s.customerId === result.customer.id) s.customerName = result.customer.name; });
    Store.persist();
    $('#customerDialog').close();
    window.ERP.Toast.success('Cliente salvo', result.customer.name);
    changed();
  }

  async function remove(customer) {
    const answer = await Dialog.confirm({
      title: 'Excluir este cliente?',
      message: `${customer.name}. As vendas continuam com o nome.`,
      confirmLabel: 'Excluir',
      tone: 'danger'
    });
    if (!answer) return;
    Store.deleteCustomer(customer.id);
    changed();
  }

  function exportCsv() {
    const rows = [['Nome', 'Telefone', 'E-mail', 'CPF/CNPJ', 'Cidade', 'Pedidos', 'Total', 'Última compra']];
    Store.customerStats().forEach((c) => rows.push([
      c.name, c.phone, c.email, c.doc, c.city, c.orders, String(c.total).replace('.', ','), c.lastAt ? utils.formatDateTime(c.lastAt) : ''
    ]));
    const cell = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const blob = new Blob(['\ufeff' + rows.map((r) => r.map(cell).join(';')).join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `clientes-the3dig-${utils.dateKey(new Date())}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  function bind() {
    document.body.insertAdjacentHTML('beforeend', dialogHtml());
    const dialog = $('#customerDialog');
    Dialog.closeOutside(dialog);
    $('#customerForm').addEventListener('submit', save);
    document.addEventListener('click', (e) => {
      const t = e.target.closest ? e.target : null;
      if (!t) return;
      if (t.closest('[data-new-customer]')) { open(null); return; }
      if (t.closest('[data-customers-export]')) { exportCsv(); return; }
      const edit = t.closest('[data-customer-edit]');
      if (edit) { open(edit.dataset.customerEdit); return; }
      const del = t.closest('[data-customer-delete]');
      if (del) {
        const c = Store.state.customers.find((x) => x.id === del.dataset.customerDelete);
        if (c) remove(c);
      }
    });
    document.addEventListener('change', (e) => {
      const key = e.target.dataset && e.target.dataset.customerFilter;
      if (!key || key === 'query') return;
      ui[key] = e.target.value;
      render();
    });
    document.addEventListener('input', (e) => {
      const t = e.target;
      if (!t.dataset || t.dataset.customerFilter !== 'query') return;
      ui.query = t.value;
      const pos = t.selectionStart;
      render();
      const input = document.querySelector('[data-customer-filter="query"]');
      if (input) { input.focus(); input.setSelectionRange(pos, pos); }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();

  window.ERP.Customers = { render, open };
})();
