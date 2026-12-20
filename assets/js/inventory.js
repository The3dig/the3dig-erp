/* The3dig ERP — Kardex: histórico de movimentações e ajuste de estoque com motivo. */
(function () {
  'use strict';

  const { Store, utils } = window.ERP;
  const $ = (sel, root) => (root || document).querySelector(sel);
  const esc = (v) => utils.escapeHtml(v);
  let currentId = null;

  const ADJUST_REASONS = ['inventario', 'ajuste', 'perda', 'devolucao'];

  function changed() {
    const app = window.ERP.App || {};
    if (app.renderAll) app.renderAll();
    if (app.queueAutoSync) app.queueAutoSync();
  }

  function dialogHtml() {
    return `
    <dialog class="modal modal-wide" id="kardexDialog" aria-labelledby="kardexTitle">
      <form id="kardexForm" novalidate>
        <header class="modal-head">
          <div>
            <p class="modal-kicker">Estoque</p>
            <h2 id="kardexTitle">Histórico do produto</h2>
            <p class="modal-sub" id="kardexSub"></p>
          </div>
          <button type="button" class="icon-btn" data-close-dialog="kardexDialog" aria-label="Fechar"><svg class="icon"><use href="#i-x"/></svg></button>
        </header>
        <div class="modal-body">
          <div class="kardex-adjust">
            <label class="field"><span>Novo estoque</span><input type="number" min="0" step="1" id="kardexQty" inputmode="numeric"></label>
            <label class="field"><span>Motivo</span>
              <select id="kardexReason">${ADJUST_REASONS.map((r) => `<option value="${r}">${esc(Store.MOVEMENT_REASONS[r])}</option>`).join('')}</select>
            </label>
            <label class="field kardex-note"><span>Observação</span><input type="text" id="kardexNote" maxlength="200" placeholder="Ex: contagem de dezembro" autocomplete="off"></label>
            <button type="submit" class="btn btn-primary">Ajustar</button>
          </div>
          <p class="form-error" id="kardexError" role="alert"></p>
          <div id="kardexList"></div>
        </div>
      </form>
    </dialog>`;
  }

  function renderList() {
    const product = Store.state.products.find((p) => p.id === currentId);
    if (!product) return;
    const moves = Store.movementsFor(currentId, 200);
    const inQty = moves.filter((m) => m.delta > 0).reduce((s, m) => s + m.delta, 0);
    const outQty = moves.filter((m) => m.delta < 0).reduce((s, m) => s - m.delta, 0);
    $('#kardexTitle').textContent = product.name;
    $('#kardexSub').textContent = `SKU ${product.sku} · estoque atual ${product.stock} · ${moves.length} movimentação(ões) · entradas ${inQty} · saídas ${outQty}`;
    $('#kardexList').innerHTML = moves.length ? `
      <div class="table-wrap"><table class="report-table kardex-table">
        <thead><tr><th>Data</th><th>Motivo</th><th class="num">Mov.</th><th class="num">Saldo</th><th>Referência</th></tr></thead>
        <tbody>${moves.map((m) => `
          <tr>
            <td class="nowrap">${esc(utils.formatDateTime(m.at))}</td>
            <td>${esc(Store.MOVEMENT_REASONS[m.reason] || m.reason)}${m.note ? `<div class="muted small">${esc(m.note)}</div>` : ''}</td>
            <td class="num"><strong class="${m.delta > 0 ? 'mov-in' : 'mov-out'}">${m.delta > 0 ? '+' : ''}${m.delta}</strong></td>
            <td class="num">${m.before == null ? '' : `${m.before} → `}<strong>${m.after == null ? '—' : m.after}</strong></td>
            <td class="muted small">${esc(m.ref || '')}</td>
          </tr>`).join('')}</tbody>
      </table></div>` : `
      <div class="table-empty"><strong>Sem movimentações registradas</strong>
        <span class="muted small">A partir de agora, toda venda, compra, cancelamento e ajuste aparece aqui.</span></div>`;
  }

  function open(productId) {
    const product = Store.state.products.find((p) => p.id === productId);
    if (!product) return;
    currentId = productId;
    $('#kardexQty').value = product.stock;
    $('#kardexReason').value = 'inventario';
    $('#kardexNote').value = '';
    $('#kardexError').textContent = '';
    renderList();
    $('#kardexDialog').showModal();
    setTimeout(() => $('#kardexQty').select(), 40);
  }

  function submit(event) {
    event.preventDefault();
    const result = Store.adjustStock(currentId, Number($('#kardexQty').value), $('#kardexReason').value, $('#kardexNote').value.trim());
    if (!result.ok) {
      $('#kardexError').textContent = result.error;
      return;
    }
    $('#kardexError').textContent = '';
    if (result.unchanged) return;
    $('#kardexNote').value = '';
    window.ERP.Toast.success('Estoque ajustado', `${result.product.name}: ${result.before} → ${result.product.stock}.`);
    changed();
    renderList();
  }

  function bind() {
    document.body.insertAdjacentHTML('beforeend', dialogHtml());
    const dialog = $('#kardexDialog');
    dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
    $('#kardexForm').addEventListener('submit', submit);
    document.addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('[data-stock-history]');
      if (btn) open(btn.dataset.stockHistory);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();

  window.ERP.Inventory = { open };
})();
