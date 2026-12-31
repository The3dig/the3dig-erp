/* The3dig ERP — Kardex: histórico de movimentações e ajuste de estoque com motivo. */
(function () {
  'use strict';

  const { Store, utils } = window.ERP;
  const $ = (sel, root) => (root || document).querySelector(sel);
  const esc = (v) => utils.escapeHtml(v);
  let currentId = null;

  const ADJUST_REASONS = ['inventario', 'ajuste', 'perda', 'devolucao'];
  const changed = () => window.ERP.App.renderAll();
  const plural = (n, one, many) => `${utils.formatNumber(n)} ${n === 1 ? one : many}`;
  const product = () => Store.state.products.find((p) => p.id === currentId);
  const waiting = () => Store.reservations().get(product().sku.toUpperCase()) || 0;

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
          <div class="kardex-adjust" id="kardexAdjust">
            <label class="field"><span>Quantas tem na prateleira</span><input type="number" min="0" step="1" id="kardexQty" inputmode="numeric"></label>
            <label class="field"><span>Motivo</span>
              <select id="kardexReason">${ADJUST_REASONS.map((r) => `<option value="${r}">${esc(Store.MOVEMENT_REASONS[r])}</option>`).join('')}</select>
            </label>
            <label class="field kardex-note"><span>Observação</span><input type="text" id="kardexNote" maxlength="200" placeholder="Ex: contagem de dezembro" autocomplete="off"></label>
            <button type="submit" class="btn btn-primary">Salvar contagem</button>
          </div>
          <p class="form-hint" id="kardexHint"></p>
          <p class="form-error" id="kardexError" role="alert"></p>
          <div id="kardexList"></div>
        </div>
      </form>
    </dialog>`;
  }

  function renderList() {
    if (!product()) return;
    const { name, sku, stock } = product();
    const moves = Store.movementsFor(currentId, 200);
    $('#kardexTitle').textContent = name;
    $('#kardexSub').textContent = `${sku} · ${utils.formatNumber(stock)} à venda`;
    $('#kardexList').innerHTML = moves.length ? `
      <div class="table-wrap"><table class="report-table kardex-table">
        <thead><tr><th>Data</th><th>Motivo</th><th class="num">Mudou</th><th class="num">Ficou</th><th>Pedido</th></tr></thead>
        <tbody>${moves.map((m) => `
          <tr>
            <td class="nowrap">${esc(utils.formatDateTime(m.at))}</td>
            <td>${esc(Store.MOVEMENT_REASONS[m.reason] || m.reason)}${m.note ? `<div class="muted small">${esc(m.note)}</div>` : ''}</td>
            <td class="num"><strong class="${m.delta > 0 ? 'mov-in' : (m.delta < 0 ? 'mov-out' : '')}">${m.delta > 0 ? '+' : ''}${m.delta}</strong></td>
            <td class="num"><strong>${m.after == null ? '—' : m.after}</strong></td>
            <td class="muted small">${esc(orderOf(m.ref))}</td>
          </tr>`).join('')}</tbody>
      </table></div>` : `
      <div class="table-empty"><strong>Nada registrado ainda</strong>
        <span class="muted small">Toda venda, compra, cancelamento e contagem aparece aqui.</span></div>`;
  }

  /** O histórico guarda o código interno da venda; na tela vai o número que a pessoa reconhece. */
  function orderOf(ref) {
    const sale = ref && Store.state.sales.find((s) => s.id === ref);
    if (sale) return sale.externalId || sale.customerName || sale.channel;
    const purchase = ref && (Store.state.purchases || []).find((p) => p.id === ref);
    return purchase ? purchase.number : '';
  }

  /** A conta que evita erro: o que já foi vendido e não saiu está na prateleira, mas não está à venda. */
  function renderHint() {
    const held = waiting();
    const counted = Number($('#kardexQty').value);
    $('#kardexHint').textContent = held
      ? `${plural(held, 'já foi vendido e ainda não saiu', 'já foram vendidos e ainda não saíram')}. Conte junto: ${counted - held >= 0
        ? `ficam ${utils.formatNumber(counted - held)} à venda.`
        : `vão faltar ${held - counted} para entregar.`}`
      : '';
  }

  function open(productId) {
    currentId = productId;
    if (!product()) return;
    const kit = Store.isKit(product());
    $('#kardexAdjust').hidden = kit;
    $('#kardexQty').value = Math.max(0, product().stock + waiting());
    $('#kardexReason').value = 'inventario';
    $('#kardexNote').value = '';
    $('#kardexError').textContent = '';
    renderHint();
    if (kit) $('#kardexHint').textContent = 'O estoque do kit é calculado pelas peças dele. Conte as peças.';
    renderList();
    $('#kardexDialog').showModal();
    if (!kit) $('#kardexQty').select();
  }

  function submit(event) {
    event.preventDefault();
    if (Store.isKit(product())) return;
    const text = $('#kardexQty').value.trim();
    const result = Store.countShelf(currentId, text ? Number(text) : NaN, $('#kardexReason').value, $('#kardexNote').value.trim());
    $('#kardexError').textContent = result.ok ? '' : result.error;
    if (!result.ok) return;
    $('#kardexNote').value = '';
    window.ERP.Toast.success(result.unchanged ? 'Contagem conferida' : 'Estoque corrigido',
      result.unchanged ? `${result.product.name}: estava certo.` : `${result.product.name}: ${result.before} → ${result.product.stock} à venda.`);
    changed();
    renderHint();
    renderList();
  }

  function bind() {
    document.body.insertAdjacentHTML('beforeend', dialogHtml());
    const dialog = $('#kardexDialog');
    window.ERP.Dialog.closeOutside(dialog);
    $('#kardexForm').addEventListener('submit', submit);
    $('#kardexQty').addEventListener('input', renderHint);
    document.addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('[data-stock-history]');
      if (btn) open(btn.dataset.stockHistory);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();

  window.ERP.Inventory = { open };
})();
