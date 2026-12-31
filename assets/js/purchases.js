/* The3dig ERP — Compras: fornecedores, pedidos de compra, recebimento com custo médio,
 * importação do XML da NF-e e pedido gerado pela sugestão de reposição. */
(function () {
  'use strict';

  const { Store, Dialog, utils } = window.ERP;
  const $ = (sel, root) => (root || document).querySelector(sel);
  const esc = (v) => utils.escapeHtml(v);
  const money = (v) => utils.formatMoney(v);
  const toInput = (n) => String((Number(n) || 0).toFixed(2)).replace('.', ',');

  const changed = () => window.ERP.App.renderAll();

  const ui = { tab: 'orders', status: 'open', query: '' };
  let draft = null; // pedido em edição no diálogo
  let receivingId = null;
  const restockPicks = new Map(); // productId -> qty

  const STATUS_TONE = { rascunho: 'gray', enviado: 'amber', recebido: 'green', cancelado: 'red' };

  function pill(status) {
    return `<span class="status-pill tone-${STATUS_TONE[status] || 'gray'}"><span class="dot"></span>${esc(Store.PURCHASE_STATUS[status] || status)}</span>`;
  }

  function productLabel(p) {
    return `${p.sku} — ${p.name}`;
  }

  function findByLabel(text) {
    const t = String(text || '').trim();
    if (!t) return null;
    const sku = t.split(' — ')[0].trim().toUpperCase();
    return Store.state.products.find((p) => p.sku.toUpperCase() === sku)
      || Store.state.products.find((p) => p.name.toLowerCase() === t.toLowerCase())
      || null;
  }

  /* ------------------------------ página ------------------------------ */

  function render() {
    const body = $('#purchasesBody');
    if (!body || !Store.state) return;
    const purchases = Store.state.purchases || [];
    const open = purchases.filter((p) => p.status === 'rascunho' || p.status === 'enviado');
    const openValue = open.reduce((s, p) => s + p.total, 0);
    const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const receivedMonth = purchases.filter((p) => p.status === 'recebido' && p.receivedAt && new Date(p.receivedAt) >= monthStart);

    body.innerHTML = `
      <div class="cash-stats">
        <div class="cash-stat"><span>Pedidos em aberto</span><strong>${open.length}</strong></div>
        <div class="cash-stat tone-amber"><span>Valor em aberto</span><strong>${money(openValue)}</strong></div>
        <div class="cash-stat tone-green"><span>Recebido no mês</span><strong>${money(receivedMonth.reduce((s, p) => s + p.total, 0))}</strong></div>
        <div class="cash-stat"><span>Fornecedores</span><strong>${(Store.state.suppliers || []).length}</strong></div>
      </div>

      <div class="seg-tabs" role="tablist">
        ${[['orders', 'Pedidos de compra'], ['restock', 'Sugestão de reposição'], ['suppliers', 'Fornecedores']]
          .map(([id, label]) => `<button type="button" role="tab" class="seg-tab ${ui.tab === id ? 'is-active' : ''}" aria-selected="${ui.tab === id}" data-purchase-tab="${id}">${label}</button>`).join('')}
      </div>

      ${ui.tab === 'orders' ? ordersHtml(purchases) : ui.tab === 'restock' ? restockHtml() : suppliersHtml()}
    `;
  }

  function ordersHtml(purchases) {
    const q = ui.query.trim().toLowerCase();
    const list = purchases.filter((p) => {
      if (ui.status === 'open' && !(p.status === 'rascunho' || p.status === 'enviado')) return false;
      if (ui.status !== 'open' && ui.status !== 'all' && p.status !== ui.status) return false;
      if (q) {
        const hay = [p.number, p.supplierName, p.note, p.nfeKey, ...p.items.map((i) => `${i.sku} ${i.name}`)].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return `
      <div class="sales-filters">
        <label class="search">
          <svg class="icon"><use href="#i-search"/></svg>
          <input type="search" data-purchase-filter="query" value="${esc(ui.query)}" placeholder="Buscar por número, fornecedor, produto…" aria-label="Buscar compras">
        </label>
        <select data-purchase-filter="status" aria-label="Situação">
          ${[['open', 'Em aberto'], ['recebido', 'Recebidos'], ['cancelado', 'Cancelados'], ['all', 'Todos']]
            .map(([v, l]) => `<option value="${v}" ${ui.status === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
      </div>
      ${list.length ? `
        <div class="table-wrap"><table class="sales-table">
          <thead><tr><th>Pedido</th><th>Fornecedor</th><th>Itens</th><th>Situação</th><th class="num">Total</th><th class="num">Ações</th></tr></thead>
          <tbody>${list.map((p) => `
            <tr class="${p.status === 'cancelado' ? 'is-cancelled' : ''}">
              <td class="nowrap"><strong>${esc(p.number)}</strong><div class="muted small">${esc(utils.formatDateTime(p.createdAt))}</div>${p.nfeKey ? '<div class="muted small">via NF-e</div>' : ''}</td>
              <td>${esc(p.supplierName || '—')}</td>
              <td>${p.items.slice(0, 4).map((i) => `${i.qty}× ${esc(i.name)}`).join('<br>')}${p.items.length > 4 ? `<div class="muted small">+${p.items.length - 4} item(ns)</div>` : ''}</td>
              <td data-label="Situação">${pill(p.status)}${p.receivedAt ? `<div class="muted small">${esc(utils.formatDateTime(p.receivedAt))}</div>` : ''}</td>
              <td class="num" data-label="Total">${money(p.total)}${p.freight ? `<div class="muted small">frete ${money(p.freight)}</div>` : ''}</td>
              <td class="num nowrap">
                ${p.status === 'rascunho' || p.status === 'enviado' ? `
                  <button type="button" class="btn btn-primary btn-sm" data-purchase-receive="${esc(p.id)}">Receber</button>
                  <button type="button" class="icon-btn" data-purchase-edit="${esc(p.id)}" title="Editar" aria-label="Editar pedido"><svg class="icon"><use href="#i-pencil"/></svg></button>` : ''}
                <button type="button" class="icon-btn" data-purchase-print="${esc(p.id)}" title="Imprimir / PDF" aria-label="Imprimir pedido"><svg class="icon"><use href="#i-print"/></svg></button>
                ${p.status === 'rascunho' ? `<button type="button" class="icon-btn" data-purchase-send="${esc(p.id)}" title="Marcar como enviado ao fornecedor" aria-label="Marcar como enviado"><svg class="icon"><use href="#i-truck"/></svg></button>` : ''}
                ${p.status === 'rascunho' || p.status === 'enviado' ? `<button type="button" class="icon-btn danger" data-purchase-cancel="${esc(p.id)}" title="Cancelar pedido" aria-label="Cancelar pedido"><svg class="icon"><use href="#i-x"/></svg></button>` : ''}
              </td>
            </tr>`).join('')}</tbody>
        </table></div>` : `
        <div class="table-empty">
          <strong>Nenhum pedido de compra aqui</strong>
          <span class="muted small">Crie um pedido, importe o XML da nota do fornecedor ou gere pela sugestão de reposição.</span>
        </div>`}`;
  }

  function restockHtml() {
    const A = window.ERP.Analytics;
    const coverage = A ? A.stockCoverage(Store.state.products, Store.state.sales, { windowDays: 30, leadTimeDays: 15, coverDays: 30 }) : [];
    const unitCost = (id) => {
      const p = Store.state.products.find((x) => x.id === id);
      return p ? Number(p.cost) || 0 : 0;
    };
    const rows = coverage.filter((c) => c.suggestion > 0);
    const total = rows.reduce((s, c) => s + (restockPicks.has(c.id) ? restockPicks.get(c.id) * unitCost(c.id) : 0), 0);
    return `
      <p class="form-hint">Calculado pelas vendas dos últimos 30 dias para cobrir 15 dias de prazo + 30 dias de venda. Ajuste as quantidades e gere o pedido.</p>
      ${rows.length ? `
        <div class="table-wrap"><table class="sales-table">
          <thead><tr><th class="col-check"></th><th>Produto</th><th class="num">Estoque</th><th class="num">Vende/dia</th><th class="num">Dura</th><th class="num">Comprar</th><th class="num">Custo</th></tr></thead>
          <tbody>${rows.map((c) => {
            const picked = restockPicks.has(c.id);
            const qty = picked ? restockPicks.get(c.id) : c.suggestion;
            return `<tr>
              <td class="col-check"><input type="checkbox" data-restock-pick="${esc(c.id)}" data-qty="${c.suggestion}" ${picked ? 'checked' : ''} aria-label="Incluir ${esc(c.name)}"></td>
              <td>${esc(c.name)}<div class="muted small">${esc(c.sku)}</div></td>
              <td class="num" data-label="Estoque">${c.stock}</td><td class="num" data-label="Vende por dia">${utils.formatNumber(c.perDay)}</td>
              <td class="num" data-label="Dura">${c.daysLeft == null ? '—' : `${c.daysLeft} d`}</td>
              <td class="num" data-label="Comprar"><input class="qty-input" type="number" min="1" step="1" value="${qty}" data-restock-qty="${esc(c.id)}" aria-label="Quantidade de ${esc(c.name)}"></td>
              <td class="num" data-label="Custo">${money(qty * unitCost(c.id))}</td>
            </tr>`;
          }).join('')}</tbody>
        </table></div>
        <div class="restock-foot">
          <select id="restockSupplier" aria-label="Fornecedor">
            <option value="">Fornecedor (opcional)</option>
            ${(Store.state.suppliers || []).map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}
          </select>
          <span class="muted small">${restockPicks.size} item(ns) · ${money(total)}</span>
          <button type="button" class="btn btn-soft btn-sm" data-restock-all>Selecionar todos</button>
          <button type="button" class="btn btn-primary btn-sm" data-restock-create ${restockPicks.size ? '' : 'disabled'}>Gerar pedido de compra</button>
        </div>` : `
        <div class="table-empty"><strong>Nada para repor agora</strong><span class="muted small">Nenhum produto vai acabar dentro do prazo do fornecedor.</span></div>`}`;
  }

  function suppliersHtml() {
    const suppliers = Store.state.suppliers || [];
    const totals = new Map();
    (Store.state.purchases || []).filter((p) => p.status === 'recebido').forEach((p) => {
      const key = p.supplierId || p.supplierName;
      const row = totals.get(key) || { total: 0, count: 0, last: null };
      row.total += p.total;
      row.count += 1;
      if (!row.last || new Date(p.receivedAt) > new Date(row.last)) row.last = p.receivedAt;
      totals.set(key, row);
    });
    return `
      <div class="sales-filters"><span class="spacer"></span>
        <button type="button" class="btn btn-soft btn-sm" data-supplier-new><svg class="icon"><use href="#i-plus"/></svg> Novo fornecedor</button>
      </div>
      ${suppliers.length ? `
        <div class="table-wrap"><table class="sales-table">
          <thead><tr><th>Fornecedor</th><th>Contato</th><th class="num">Prazo</th><th class="num">Compras</th><th class="num">Última</th><th></th></tr></thead>
          <tbody>${suppliers.map((s) => {
            const t = totals.get(s.id) || totals.get(s.name) || { total: 0, count: 0, last: null };
            return `<tr>
              <td><strong>${esc(s.name)}</strong>${s.doc ? `<div class="muted small">${esc(formatDoc(s.doc))}</div>` : ''}</td>
              <td>${[s.contact, s.phone, s.email].filter(Boolean).map(esc).join('<br>') || '—'}</td>
              <td class="num" data-label="Prazo">${s.leadTimeDays == null ? '—' : `${s.leadTimeDays} d`}</td>
              <td class="num" data-label="Compras">${money(t.total)}<div class="muted small">${t.count} pedido(s)</div></td>
              <td class="num" data-label="Última">${t.last ? esc(utils.formatDateTime(t.last).split(' ')[0]) : '—'}</td>
              <td class="num nowrap">
                <button type="button" class="icon-btn" data-supplier-edit="${esc(s.id)}" aria-label="Editar fornecedor"><svg class="icon"><use href="#i-pencil"/></svg></button>
                <button type="button" class="icon-btn danger" data-supplier-delete="${esc(s.id)}" aria-label="Excluir fornecedor"><svg class="icon"><use href="#i-trash"/></svg></button>
              </td>
            </tr>`;
          }).join('')}</tbody>
        </table></div>` : `
        <div class="table-empty"><strong>Nenhum fornecedor cadastrado</strong><span class="muted small">Ao importar o XML de uma nota, o fornecedor é cadastrado sozinho.</span></div>`}`;
  }

  function formatDoc(doc) {
    const d = String(doc || '').replace(/\D/g, '');
    if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
    if (d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
    return doc;
  }

  /* ------------------------------ diálogo do pedido ------------------------------ */

  function dialogsHtml() {
    return `
    <dialog class="modal modal-wide" id="purchaseDialog" aria-labelledby="purchaseTitle">
      <form id="purchaseForm" novalidate>
        <header class="modal-head">
          <div>
            <p class="modal-kicker">Compras</p>
            <h2 id="purchaseTitle">Pedido de compra</h2>
            <p class="modal-sub" id="purchaseSub">Itens, custos e frete. O estoque só muda quando você receber.</p>
          </div>
          <button type="button" class="icon-btn" data-close-dialog="purchaseDialog" aria-label="Fechar"><svg class="icon"><use href="#i-x"/></svg></button>
        </header>
        <div class="modal-body">
          <div class="field-row">
            <label class="field"><span>Fornecedor</span>
              <input type="text" id="purchaseSupplier" list="purchaseSupplierList" maxlength="90" placeholder="Nome do fornecedor" autocomplete="off">
              <datalist id="purchaseSupplierList"></datalist>
            </label>
            <label class="field"><span>Previsão de chegada</span><input type="date" id="purchaseExpected"></label>
          </div>
          <p class="modal-section-label">Itens</p>
          <div id="purchaseLines" class="purchase-lines"></div>
          <div class="sale-add">
            <input type="search" id="purchaseProductSearch" list="purchaseProductList" placeholder="Adicionar produto do catálogo (nome ou SKU)…" autocomplete="off" aria-label="Adicionar produto">
            <datalist id="purchaseProductList"></datalist>
            <button type="button" class="btn btn-soft btn-sm" id="purchaseAddBtn"><svg class="icon"><use href="#i-plus"/></svg> Adicionar</button>
          </div>
          <div class="field-row">
            <label class="field"><span>Frete + outras despesas (R$)</span><input type="text" id="purchaseFreight" inputmode="decimal" placeholder="0,00" autocomplete="off"></label>
            <label class="field"><span>Observação</span><input type="text" id="purchaseNote" maxlength="300" placeholder="Ex: pagamento 30 dias" autocomplete="off"></label>
          </div>
          <div class="sale-summary" id="purchaseSummary"></div>
          <p class="form-hint" id="purchaseWarnings"></p>
          <p class="form-error" id="purchaseError" role="alert"></p>
        </div>
        <footer class="modal-foot">
          <button type="button" class="btn btn-ghost" data-close-dialog="purchaseDialog">Cancelar</button>
          <span class="spacer"></span>
          <button type="button" class="btn btn-soft" id="purchaseSaveReceive">Salvar e receber</button>
          <button type="submit" class="btn btn-primary">Salvar pedido</button>
        </footer>
      </form>
    </dialog>

    <dialog class="modal" id="receiveDialog" aria-labelledby="receiveTitle">
      <form id="receiveForm" novalidate>
        <header class="modal-head">
          <div>
            <p class="modal-kicker">Compras</p>
            <h2 id="receiveTitle">Receber mercadoria</h2>
            <p class="modal-sub" id="receiveSub"></p>
          </div>
          <button type="button" class="icon-btn" data-close-dialog="receiveDialog" aria-label="Fechar"><svg class="icon"><use href="#i-x"/></svg></button>
        </header>
        <div class="modal-body">
          <div id="receiveItems"></div>
          <label class="check-line"><input type="checkbox" id="receiveCash" checked> Lançar no Caixa como conta a pagar (categoria "Compra de estoque")</label>
          <div class="field-row" id="receiveCashFields">
            <label class="field"><span>Vencimento</span><input type="date" id="receiveDue"></label>
            <label class="field"><span>Situação</span>
              <select id="receiveCashStatus"><option value="previsto">A pagar</option><option value="realizado">Já paguei</option></select>
            </label>
          </div>
          <label class="check-line" id="receiveCreateWrap" hidden><input type="checkbox" id="receiveCreate" checked> Cadastrar os itens que ainda não existem no catálogo</label>
          <p class="form-error" id="receiveError" role="alert"></p>
        </div>
        <footer class="modal-foot">
          <button type="button" class="btn btn-ghost" data-close-dialog="receiveDialog">Cancelar</button>
          <button type="submit" class="btn btn-primary">Confirmar recebimento</button>
        </footer>
      </form>
    </dialog>

    <dialog class="modal" id="supplierDialog" aria-labelledby="supplierTitle">
      <form id="supplierForm" novalidate>
        <header class="modal-head">
          <div><p class="modal-kicker">Compras</p><h2 id="supplierTitle">Fornecedor</h2></div>
          <button type="button" class="icon-btn" data-close-dialog="supplierDialog" aria-label="Fechar"><svg class="icon"><use href="#i-x"/></svg></button>
        </header>
        <div class="modal-body">
          <input type="hidden" id="supplierId">
          <label class="field"><span>Nome</span><input type="text" id="supplierName" maxlength="90" required autocomplete="off"></label>
          <div class="field-row">
            <label class="field"><span>CNPJ / CPF</span><input type="text" id="supplierDoc" maxlength="20" autocomplete="off"></label>
            <label class="field"><span>Prazo de entrega (dias)</span><input type="number" id="supplierLead" min="0" max="180" step="1"></label>
          </div>
          <div class="field-row">
            <label class="field"><span>Contato</span><input type="text" id="supplierContact" maxlength="60" autocomplete="off"></label>
            <label class="field"><span>Telefone / WhatsApp</span><input type="text" id="supplierPhone" maxlength="30" autocomplete="off"></label>
          </div>
          <label class="field"><span>E-mail</span><input type="email" id="supplierEmail" maxlength="120" autocomplete="off"></label>
          <label class="field"><span>Observação</span><textarea id="supplierNote" rows="2" maxlength="300"></textarea></label>
          <p class="form-error" id="supplierError" role="alert"></p>
        </div>
        <footer class="modal-foot">
          <button type="button" class="btn btn-ghost" data-close-dialog="supplierDialog">Cancelar</button>
          <button type="submit" class="btn btn-primary">Salvar</button>
        </footer>
      </form>
    </dialog>
    <input type="file" id="nfeFileInput" accept=".xml,text/xml,application/xml" hidden>`;
  }

  function fillDatalists() {
    $('#purchaseSupplierList').innerHTML = (Store.state.suppliers || []).map((s) => `<option value="${esc(s.name)}"></option>`).join('');
    $('#purchaseProductList').innerHTML = Store.state.products.slice()
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
      .map((p) => `<option value="${esc(productLabel(p))}"></option>`).join('');
  }

  function openPurchase(purchase, extras) {
    const src = purchase || {};
    draft = {
      id: src.id || null,
      number: src.number || '',
      nfeKey: src.nfeKey || '',
      items: (src.items || []).map((i) => ({ ...i }))
    };
    fillDatalists();
    $('#purchaseTitle').textContent = src.id ? `Pedido ${src.number}` : (draft.nfeKey ? `NF-e ${src.number || ''}`.trim() : 'Novo pedido de compra');
    $('#purchaseSub').textContent = draft.nfeKey
      ? 'Importado do XML. Confira o produto do catálogo de cada item; o vínculo fica salvo para as próximas notas deste fornecedor.'
      : 'Itens, custos e frete. O estoque só muda quando você receber.';
    $('#purchaseSupplier').value = src.supplierName || '';
    $('#purchaseExpected').value = src.expectedAt ? src.expectedAt.slice(0, 10) : '';
    $('#purchaseFreight').value = src.freight ? toInput(src.freight) : '';
    $('#purchaseNote').value = src.note || '';
    $('#purchaseError').textContent = '';
    $('#purchaseWarnings').textContent = extras && extras.warnings && extras.warnings.length ? extras.warnings.join(' ') : '';
    $('#purchaseSaveReceive').hidden = false;
    renderPurchaseLines();
    $('#purchaseDialog').showModal();
  }

  function renderPurchaseLines() {
    const box = $('#purchaseLines');
    if (!draft.items.length) {
      box.innerHTML = '<p class="form-hint">Nenhum item. Busque o produto abaixo.</p>';
    } else {
      box.innerHTML = draft.items.map((item, i) => {
        const product = item.productId ? Store.state.products.find((p) => p.id === item.productId) : null;
        return `
          <div class="purchase-line ${product ? '' : 'is-unlinked'}">
            <div class="purchase-line-name">
              <strong>${esc(item.name)}</strong>
              <span class="muted small">${item.supplierCode ? `cód. fornecedor ${esc(item.supplierCode)} · ` : ''}${product ? `estoque ${product.stock} · custo atual ${money(product.cost)}` : 'sem vínculo: escolha o produto ou deixe para cadastrar'}</span>
              <input type="search" list="purchaseProductList" class="purchase-link" data-pline-link="${i}" value="${product ? esc(productLabel(product)) : ''}" placeholder="Produto do catálogo…" aria-label="Produto do catálogo">
            </div>
            <label class="field"><span>Qtd</span><input type="number" min="1" step="1" value="${item.qty}" data-pline-qty="${i}"></label>
            <label class="field"><span>Custo un. (R$)</span><input type="text" inputmode="decimal" value="${toInput(item.unitCost)}" data-pline-cost="${i}"></label>
            <button type="button" class="icon-btn danger" data-pline-remove="${i}" aria-label="Remover item"><svg class="icon"><use href="#i-trash"/></svg></button>
          </div>`;
      }).join('');
    }
    renderPurchaseSummary();
  }

  function renderPurchaseSummary() {
    const subtotal = draft.items.reduce((s, i) => s + i.qty * i.unitCost, 0);
    const freight = utils.parseMoney($('#purchaseFreight').value || '0') || 0;
    const units = draft.items.reduce((s, i) => s + i.qty, 0);
    const unlinked = draft.items.filter((i) => !i.productId).length;
    $('#purchaseSummary').innerHTML = draft.items.length ? `
      <div><span>Itens</span><strong>${draft.items.length} · ${units} un.</strong></div>
      <div><span>Produtos</span><strong>${money(subtotal)}</strong></div>
      <div><span>Frete/outros</span><strong>${money(freight)}</strong></div>
      <div class="is-pos"><span>Total</span><strong>${money(subtotal + freight)}</strong></div>
      ${unlinked ? `<div class="is-neg"><span>Sem vínculo</span><strong>${unlinked}</strong></div>` : ''}` : '';
  }

  function addProductLine() {
    const input = $('#purchaseProductSearch');
    const product = findByLabel(input.value);
    if (!product) {
      $('#purchaseError').textContent = 'Escolha um produto da lista.';
      return;
    }
    const existing = draft.items.find((i) => i.productId === product.id);
    if (existing) existing.qty += 1;
    else draft.items.push({ productId: product.id, sku: product.sku, name: product.name, qty: 1, unitCost: Number(product.cost) || 0 });
    input.value = '';
    $('#purchaseError').textContent = '';
    renderPurchaseLines();
    input.focus();
  }

  function collectPurchase() {
    const supplierName = $('#purchaseSupplier').value.trim();
    const supplier = supplierName ? Store.ensureSupplier(supplierName) : null;
    const expected = $('#purchaseExpected').value;
    return {
      id: draft.id || undefined,
      supplierId: supplier ? supplier.id : null,
      supplierName,
      expectedAt: expected ? new Date(`${expected}T12:00:00`).toISOString() : null,
      freight: utils.parseMoney($('#purchaseFreight').value || '0') || 0,
      note: $('#purchaseNote').value.trim(),
      nfeKey: draft.nfeKey,
      number: draft.number || undefined,
      items: draft.items
    };
  }

  function savePurchase(thenReceive) {
    const error = $('#purchaseError');
    if (!draft.items.length) {
      error.textContent = 'Adicione pelo menos um item.';
      return;
    }
    if (draft.nfeKey && !draft.id) {
      const dup = (Store.state.purchases || []).find((p) => p.nfeKey === draft.nfeKey && p.status !== 'cancelado');
      if (dup) {
        error.textContent = `Esta nota já foi lançada no pedido ${dup.number}.`;
        return;
      }
    }
    const result = Store.savePurchase(collectPurchase());
    if (!result.ok) {
      error.textContent = result.error;
      return;
    }
    $('#purchaseDialog').close();
    changed();
    if (thenReceive) openReceive(result.purchase.id);
    else window.ERP.Toast.success('Pedido salvo', `${result.purchase.number} · ${money(result.purchase.total)}`);
  }

  /* ------------------------------ recebimento ------------------------------ */

  function openReceive(id) {
    const purchase = Store.state.purchases.find((p) => p.id === id);
    if (!purchase) return;
    receivingId = id;
    const missing = purchase.items.filter((i) => !(i.productId && Store.state.products.some((p) => p.id === i.productId))
      && !(i.sku && Store.state.products.some((p) => p.sku.toUpperCase() === i.sku.toUpperCase())));
    $('#receiveSub').textContent = `${purchase.number} · ${purchase.supplierName || 'sem fornecedor'} · ${money(purchase.total)}`;
    $('#receiveItems').innerHTML = `<div class="table-wrap"><table class="report-table">
      <thead><tr><th>Item</th><th class="num">Qtd</th><th class="num">Custo un.</th></tr></thead>
      <tbody>${purchase.items.map((i) => `<tr><td>${esc(i.name)}<div class="muted small">${esc(i.sku || i.supplierCode || '')}</div></td><td class="num">+${i.qty}</td><td class="num">${money(i.unitCost)}</td></tr>`).join('')}</tbody>
    </table></div>
    <p class="form-hint">O custo dos produtos passa a ser o <strong>custo médio ponderado</strong> (estoque atual + esta compra, com o frete rateado pelo valor).</p>`;
    $('#receiveCreateWrap').hidden = !missing.length;
    if (missing.length) {
      $('#receiveCreateWrap').lastChild.textContent = ` Cadastrar ${missing.length} item(ns) que ainda não existem no catálogo (preço de venda fica zerado para você definir)`;
    }
    const due = new Date();
    due.setDate(due.getDate() + 30);
    $('#receiveDue').value = utils.dateKey(due);
    $('#receiveCashStatus').value = 'previsto';
    $('#receiveCash').checked = true;
    $('#receiveCashFields').hidden = false;
    $('#receiveError').textContent = '';
    $('#receiveDialog').showModal();
  }

  function confirmReceive(event) {
    event.preventDefault();
    const result = Store.receivePurchase(receivingId, {
      createMissing: $('#receiveCreate').checked,
      launchCash: $('#receiveCash').checked,
      cashStatus: $('#receiveCashStatus').value,
      dueDate: $('#receiveDue').value || undefined
    });
    if (!result.ok) {
      $('#receiveError').textContent = result.needsProducts
        ? `${result.error} Marque a opção para cadastrá-los ou vincule cada item a um produto (editar pedido).`
        : result.error;
      return;
    }
    $('#receiveDialog').close();
    const changes = result.updated.filter((u) => u.oldCost && Math.abs(u.cost - u.oldCost) >= 0.01).length;
    window.ERP.Toast.success(
      'Mercadoria recebida',
      `${result.updated.reduce((s, u) => s + u.qty, 0)} un. no estoque${result.created.length ? ` · ${result.created.length} produto(s) cadastrado(s)` : ''}${changes ? ` · custo médio atualizado em ${changes}` : ''}${result.cashEntry ? ' · conta lançada no Caixa' : ''}.`,
      8000
    );
    changed();
  }

  /* ------------------------------ NF-e ------------------------------ */

  // Vincula itens da nota a produtos: SKU = código do fornecedor, ou vínculo aprendido em notas anteriores.
  function learnedLink(supplierId, supplierName, code) {
    if (!code) return null;
    for (const p of Store.state.purchases || []) {
      if (p.status !== 'recebido') continue;
      if (supplierId ? p.supplierId !== supplierId : p.supplierName !== supplierName) continue;
      const item = p.items.find((i) => i.supplierCode === code && i.productId);
      if (item && Store.state.products.some((x) => x.id === item.productId)) return item.productId;
    }
    return null;
  }

  async function importNfe(file) {
    let nf;
    try {
      nf = window.ERP.NFe.parse(await file.text());
    } catch (error) {
      window.ERP.Toast.warning('XML não importado', error.message);
      return;
    }
    if (nf.key && (Store.state.purchases || []).some((p) => p.nfeKey === nf.key && p.status !== 'cancelado')) {
      window.ERP.Toast.warning('Nota já lançada', `A NF-e ${nf.number} já está em um pedido de compra.`);
      return;
    }
    const supplier = Store.ensureSupplier(nf.supplier.name || nf.supplier.legalName, nf.supplier.doc);
    const items = nf.items.map((item) => {
      const bySku = Store.state.products.find((p) => p.sku.toUpperCase() === item.supplierCode.toUpperCase());
      const productId = (bySku && bySku.id) || learnedLink(supplier && supplier.id, supplier && supplier.name, item.supplierCode);
      const product = productId ? Store.state.products.find((p) => p.id === productId) : null;
      return {
        productId: product ? product.id : null,
        sku: product ? product.sku : '',
        supplierCode: item.supplierCode,
        name: product ? product.name : item.name,
        qty: item.qty,
        unitCost: item.unitCost
      };
    });
    changed();
    openPurchase({
      number: nf.number ? `NF ${nf.number}` : '',
      supplierName: supplier ? supplier.name : nf.supplier.name,
      freight: nf.freight,
      nfeKey: nf.key,
      note: nf.key ? `NF-e ${nf.number} · chave ${nf.key}` : '',
      items
    }, { warnings: nf.warnings });
  }

  /* ------------------------------ impressão ------------------------------ */

  function printPurchase(id) {
    const p = Store.state.purchases.find((x) => x.id === id);
    if (!p) return;
    const supplier = p.supplierId ? Store.state.suppliers.find((s) => s.id === p.supplierId) : null;
    window.ERP.Print.document(`Pedido de compra ${p.number}`, `
      <h1>Pedido de compra ${esc(p.number)}</h1>
      <p class="sub">The3dig · ${esc(utils.formatDateTime(p.createdAt))}${p.expectedAt ? ` · entrega prevista ${esc(utils.formatDateTime(p.expectedAt).split(' ')[0])}` : ''}</p>
      <p><strong>Fornecedor:</strong> ${esc(p.supplierName || '—')}${supplier && supplier.doc ? ` · ${esc(formatDoc(supplier.doc))}` : ''}${supplier && supplier.phone ? ` · ${esc(supplier.phone)}` : ''}</p>
      <table>
        <thead><tr><th>Código</th><th>Produto</th><th class="num">Qtd</th><th class="num">Custo un.</th><th class="num">Total</th></tr></thead>
        <tbody>
          ${p.items.map((i) => `<tr><td>${esc(i.supplierCode || i.sku)}</td><td>${esc(i.name)}</td><td class="num">${i.qty}</td><td class="num">${money(i.unitCost)}</td><td class="num">${money(i.qty * i.unitCost)}</td></tr>`).join('')}
          ${p.freight ? `<tr><td></td><td>Frete / outras despesas</td><td></td><td></td><td class="num">${money(p.freight)}</td></tr>` : ''}
          <tr class="tot"><td></td><td>Total</td><td class="num">${p.items.reduce((s, i) => s + i.qty, 0)}</td><td></td><td class="num">${money(p.total)}</td></tr>
        </tbody>
      </table>
      ${p.note ? `<p class="muted" style="margin-top:12px">${esc(p.note)}</p>` : ''}
      <div class="sign"><div>Comprador</div><div>Fornecedor</div></div>`);
  }

  /* ------------------------------ fornecedores ------------------------------ */

  function openSupplier(id) {
    const s = id ? Store.state.suppliers.find((x) => x.id === id) : null;
    $('#supplierTitle').textContent = s ? 'Editar fornecedor' : 'Novo fornecedor';
    $('#supplierId').value = s ? s.id : '';
    $('#supplierName').value = s ? s.name : '';
    $('#supplierDoc').value = s ? s.doc : '';
    $('#supplierLead').value = s && s.leadTimeDays != null ? s.leadTimeDays : '';
    $('#supplierContact').value = s ? s.contact : '';
    $('#supplierPhone').value = s ? s.phone : '';
    $('#supplierEmail').value = s ? s.email : '';
    $('#supplierNote').value = s ? s.note : '';
    $('#supplierError').textContent = '';
    $('#supplierDialog').showModal();
  }

  function saveSupplier(event) {
    event.preventDefault();
    const lead = $('#supplierLead').value;
    const result = Store.saveSupplier({
      id: $('#supplierId').value || undefined,
      name: $('#supplierName').value,
      doc: $('#supplierDoc').value,
      leadTimeDays: lead === '' ? null : Number(lead),
      contact: $('#supplierContact').value,
      phone: $('#supplierPhone').value,
      email: $('#supplierEmail').value,
      note: $('#supplierNote').value
    });
    if (!result.ok) {
      $('#supplierError').textContent = result.error || Object.values(result.errors || {})[0];
      return;
    }
    $('#supplierDialog').close();
    window.ERP.Toast.success('Fornecedor salvo', result.supplier.name);
    changed();
  }

  async function cancelPurchase(purchase) {
    const answer = await Dialog.confirm({
      title: 'Cancelar este pedido de compra?',
      message: `${purchase.number}${purchase.supplierName ? ` · ${purchase.supplierName}` : ''}. O estoque não muda.`,
      confirmLabel: 'Cancelar pedido',
      tone: 'danger'
    });
    if (!answer) return;
    Store.setPurchaseStatus(purchase.id, 'cancelado');
    changed();
  }

  async function removeSupplier(supplier) {
    const answer = await Dialog.confirm({
      title: 'Excluir este fornecedor?',
      message: `${supplier.name}. Os pedidos antigos continuam com o nome.`,
      confirmLabel: 'Excluir',
      tone: 'danger'
    });
    if (!answer) return;
    Store.deleteSupplier(supplier.id);
    changed();
  }

  /* ------------------------------ eventos ------------------------------ */

  function bind() {
    document.body.insertAdjacentHTML('beforeend', dialogsHtml());
    ['#purchaseDialog', '#receiveDialog', '#supplierDialog'].forEach((id) => Dialog.closeOutside($(id)));
    $('#purchaseForm').addEventListener('submit', (e) => { e.preventDefault(); savePurchase(false); });
    $('#purchaseSaveReceive').addEventListener('click', () => savePurchase(true));
    $('#purchaseAddBtn').addEventListener('click', addProductLine);
    $('#purchaseProductSearch').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addProductLine(); } });
    $('#purchaseProductSearch').addEventListener('change', addProductLine);
    $('#purchaseFreight').addEventListener('input', renderPurchaseSummary);
    $('#purchaseLines').addEventListener('input', (e) => {
      const t = e.target;
      if (t.dataset.plineQty != null) draft.items[t.dataset.plineQty].qty = Math.max(1, Math.floor(Number(t.value) || 1));
      if (t.dataset.plineCost != null) {
        const v = utils.parseMoney(t.value || '0');
        draft.items[t.dataset.plineCost].unitCost = Number.isFinite(v) && v >= 0 ? v : 0;
      }
      renderPurchaseSummary();
    });
    $('#purchaseLines').addEventListener('change', (e) => {
      const t = e.target;
      if (t.dataset.plineLink == null) return;
      const item = draft.items[t.dataset.plineLink];
      const product = findByLabel(t.value);
      if (t.value.trim() && !product) {
        $('#purchaseError').textContent = 'Escolha um produto da lista ou deixe em branco para cadastrar.';
        return;
      }
      $('#purchaseError').textContent = '';
      item.productId = product ? product.id : null;
      item.sku = product ? product.sku : '';
      renderPurchaseLines();
    });
    $('#purchaseLines').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-pline-remove]');
      if (!btn) return;
      draft.items.splice(Number(btn.dataset.plineRemove), 1);
      renderPurchaseLines();
    });
    $('#receiveForm').addEventListener('submit', confirmReceive);
    $('#receiveCash').addEventListener('change', (e) => { $('#receiveCashFields').hidden = !e.target.checked; });
    $('#supplierForm').addEventListener('submit', saveSupplier);
    $('#nfeFileInput').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (file) importNfe(file);
    });

    document.addEventListener('click', (e) => {
      const t = e.target.closest ? e.target : null;
      if (!t) return;
      if (t.closest('[data-goto-restock]')) { ui.tab = 'restock'; render(); return; }
      if (t.closest('[data-new-purchase]')) { openPurchase(null); return; }
      if (t.closest('[data-import-nfe]')) { $('#nfeFileInput').click(); return; }
      const tab = t.closest('[data-purchase-tab]');
      if (tab) { ui.tab = tab.dataset.purchaseTab; render(); return; }
      const rec = t.closest('[data-purchase-receive]');
      if (rec) { openReceive(rec.dataset.purchaseReceive); return; }
      const edit = t.closest('[data-purchase-edit]');
      if (edit) { openPurchase(Store.state.purchases.find((p) => p.id === edit.dataset.purchaseEdit)); return; }
      const print = t.closest('[data-purchase-print]');
      if (print) { printPurchase(print.dataset.purchasePrint); return; }
      const send = t.closest('[data-purchase-send]');
      if (send) {
        const r = Store.setPurchaseStatus(send.dataset.purchaseSend, 'enviado');
        if (r.ok) { window.ERP.Toast.info('Pedido enviado', `${r.purchase.number} marcado como enviado ao fornecedor.`); changed(); }
        return;
      }
      const cancel = t.closest('[data-purchase-cancel]');
      if (cancel) {
        const p = Store.state.purchases.find((x) => x.id === cancel.dataset.purchaseCancel);
        if (p) cancelPurchase(p);
        return;
      }
      if (t.closest('[data-supplier-new]')) { openSupplier(null); return; }
      const sEdit = t.closest('[data-supplier-edit]');
      if (sEdit) { openSupplier(sEdit.dataset.supplierEdit); return; }
      const sDel = t.closest('[data-supplier-delete]');
      if (sDel) {
        const s = Store.state.suppliers.find((x) => x.id === sDel.dataset.supplierDelete);
        if (s) removeSupplier(s);
        return;
      }
      if (t.closest('[data-restock-all]')) {
        document.querySelectorAll('[data-restock-pick]').forEach((box) => {
          const qtyInput = document.querySelector(`[data-restock-qty="${box.dataset.restockPick}"]`);
          restockPicks.set(box.dataset.restockPick, Math.max(1, Number(qtyInput && qtyInput.value) || Number(box.dataset.qty)));
        });
        render();
        return;
      }
      if (t.closest('[data-restock-create]')) {
        const supplierId = $('#restockSupplier') ? $('#restockSupplier').value : '';
        const result = Store.purchaseFromSuggestions([...restockPicks].map(([productId, qty]) => ({ productId, qty })), supplierId || null);
        if (!result.ok) { window.ERP.Toast.warning('Pedido não gerado', result.error); return; }
        restockPicks.clear();
        ui.tab = 'orders';
        ui.status = 'open';
        changed();
        window.ERP.Toast.success('Pedido de compra gerado', `${result.purchase.number} · ${money(result.purchase.total)} (rascunho)`);
      }
    });

    document.addEventListener('change', (e) => {
      const t = e.target;
      if (!t.dataset) return;
      if (t.dataset.purchaseFilter === 'status') { ui.status = t.value; render(); return; }
      if (t.dataset.restockPick) {
        const qtyInput = document.querySelector(`[data-restock-qty="${t.dataset.restockPick}"]`);
        if (t.checked) restockPicks.set(t.dataset.restockPick, Math.max(1, Number(qtyInput && qtyInput.value) || Number(t.dataset.qty)));
        else restockPicks.delete(t.dataset.restockPick);
        render();
        return;
      }
      if (t.dataset.restockQty) {
        const qty = Math.max(1, Math.floor(Number(t.value) || 1));
        restockPicks.set(t.dataset.restockQty, qty);
        render();
      }
    });
    document.addEventListener('input', (e) => {
      const t = e.target;
      if (!t.dataset || t.dataset.purchaseFilter !== 'query') return;
      ui.query = t.value;
      const pos = t.selectionStart;
      render();
      const input = document.querySelector('[data-purchase-filter="query"]');
      if (input) { input.focus(); input.setSelectionRange(pos, pos); }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();

  function showTab(tab) {
    ui.tab = tab;
    if (tab === 'orders') ui.status = 'open';
    render();
  }

  window.ERP.Purchases = { render, importNfe, openPurchase, showTab };
})();
