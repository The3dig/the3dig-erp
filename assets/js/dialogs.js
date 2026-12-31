/* The3dig ERP — janelas de confirmar, perguntar e escolher produto (no lugar das do navegador). */
(function () {
  'use strict';

  const { Store, utils } = window.ERP;
  const esc = (v) => utils.escapeHtml(v);
  const paragraphs = (text) => String(text || '').split('\n').filter((line) => line.trim())
    .map((line) => `<p>${esc(line)}</p>`).join('');

  /** Clicar fora fecha a janela, menos quando já tem algo digitado (toque errado não apaga o que foi feito). */
  function closeOutside(dialog) {
    let typed = false;
    dialog.addEventListener('input', () => { typed = true; });
    dialog.addEventListener('close', () => { typed = false; });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog && !typed) dialog.close();
    });
  }

  /**
   * Abre uma janela e devolve uma promessa: o que read() entregar ao confirmar, ou null se fechar.
   * read() devolve undefined quando falta preencher algo (a janela continua aberta).
   */
  function open(options) {
    const opts = options || {};
    return new Promise((resolve) => {
      const dialog = document.createElement('dialog');
      dialog.className = `modal modal-ask ${opts.className || ''}`;
      dialog.innerHTML = `
        <form novalidate>
          <header class="modal-head">
            <h2>${esc(opts.title || '')}</h2>
            <button type="button" class="icon-btn" data-ask-close aria-label="Fechar"><svg class="icon"><use href="#i-x"/></svg></button>
          </header>
          <div class="modal-body">
            ${opts.message ? `<div class="ask-text">${paragraphs(opts.message)}</div>` : ''}
            ${opts.body || ''}
            <p class="form-error" role="alert"></p>
          </div>
          <footer class="modal-foot">
            <button type="button" class="btn btn-ghost" data-ask-close>${esc(opts.cancelLabel || 'Voltar')}</button>
            ${opts.confirmLabel === false ? '' : `<button type="submit" class="btn ${opts.tone === 'danger' ? 'btn-danger' : 'btn-primary'}">${esc(opts.confirmLabel || 'Confirmar')}</button>`}
          </footer>
        </form>`;
      document.body.appendChild(dialog);

      let answer = null;
      const finish = (value) => {
        answer = value;
        dialog.close();
      };
      const showError = (text) => { dialog.querySelector('.form-error').textContent = text || ''; };

      dialog.querySelector('form').addEventListener('submit', (event) => {
        event.preventDefault();
        const value = opts.read ? opts.read(dialog, showError) : true;
        if (value !== undefined) finish(value);
      });
      closeOutside(dialog);
      dialog.addEventListener('click', (event) => {
        if (event.target.closest('[data-ask-close]')) dialog.close();
      });
      dialog.addEventListener('close', () => {
        dialog.remove();
        resolve(answer);
      });
      dialog.showModal();
      if (opts.onOpen) opts.onOpen(dialog, finish);
    });
  }

  /** Pergunta de sim ou não. Devolve null (não) ou { checked } (sim, e se a caixinha ficou marcada). */
  function confirm(options) {
    const opts = options || {};
    const lines = (opts.lines || []).map((line) => `<li>${esc(line)}</li>`).join('');
    return open({
      ...opts,
      body: `
        ${lines ? `<ul class="ask-list">${lines}</ul>` : ''}
        ${opts.checkbox ? `<label class="check-line"><input type="checkbox" ${opts.checkbox.checked === false ? '' : 'checked'}> ${esc(opts.checkbox.label)}</label>` : ''}`,
      read: (dialog) => {
        const box = dialog.querySelector('input[type="checkbox"]');
        return { checked: box ? box.checked : false };
      }
    });
  }

  /** Pergunta com um campo de texto. Devolve o texto, ou null se fechar. */
  function prompt(options) {
    const opts = options || {};
    return open({
      ...opts,
      body: `
        <label class="field"><span>${esc(opts.label || '')}</span>
          <input type="text" value="${esc(opts.value == null ? '' : opts.value)}" placeholder="${esc(opts.placeholder || '')}" maxlength="${opts.maxLength || 200}" ${opts.inputMode ? `inputmode="${opts.inputMode}"` : ''} autocomplete="off">
        </label>
        ${opts.hint ? `<p class="form-hint">${esc(opts.hint)}</p>` : ''}`,
      read: (dialog, showError) => {
        const text = dialog.querySelector('input').value.trim();
        const problem = opts.validate ? opts.validate(text) : '';
        if (problem) { showError(problem); return undefined; }
        return text;
      },
      onOpen: (dialog) => dialog.querySelector('input').select()
    });
  }

  const norm = (text) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  /** Acha produtos por nome, SKU ou código de barras (todas as palavras digitadas precisam aparecer). */
  function searchProducts(query, list) {
    const words = norm(query).split(/\s+/).filter(Boolean);
    return (list || Store.state.products).filter((product) => {
      const text = norm(`${product.sku} ${product.name} ${(product.packaging && product.packaging.ean) || ''}`);
      return words.every((word) => text.includes(word));
    });
  }

  /**
   * Escolher um produto do catálogo. Devolve o produto, ou null se fechar.
   * filter: função que diz quais produtos podem aparecer · like: nome do anúncio (os parecidos vêm primeiro).
   */
  function pickProduct(options) {
    const opts = options || {};
    const all = Store.state.products.filter((product) => !opts.filter || opts.filter(product));
    const words = (text) => norm(text).split(/[^a-z0-9]+/).filter((word) => word.length > 2);
    const clue = new Set(words(opts.like));
    const inCommon = (product) => words(product.name).filter((word) => clue.has(word)).length;
    const listHtml = (query) => {
      const found = searchProducts(query, all)
        .sort((a, b) => (inCommon(b) - inCommon(a)) || (Store.isActive(b) - Store.isActive(a)) || a.name.localeCompare(b.name, 'pt-BR'))
        .slice(0, 40);
      return found.length ? found.map((product) => `
        <button type="button" class="pick-item" data-pick="${esc(product.id)}">
          ${window.ERP.Thumb(product)}
          <span class="pick-name"><strong>${esc(product.name)}</strong><span>${esc(product.sku)} · ${utils.formatNumber(product.stock)} em estoque</span></span>
        </button>`).join('') : '<p class="cmd-empty">Nenhum produto com esse nome.</p>';
    };
    return open({
      ...opts,
      className: 'modal-pick',
      confirmLabel: false,
      body: `
        <label class="search"><svg class="icon"><use href="#i-search"/></svg>
          <input type="search" placeholder="Nome, SKU ou código de barras…" autocomplete="off" aria-label="Buscar produto">
        </label>
        <div class="pick-list">${listHtml('')}</div>`,
      read: () => undefined,
      onOpen: (dialog, finish) => {
        const input = dialog.querySelector('input');
        const list = dialog.querySelector('.pick-list');
        const choose = (id) => finish(Store.state.products.find((product) => product.id === id) || null);
        input.select();
        input.addEventListener('input', () => { list.innerHTML = listHtml(input.value); });
        input.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          const first = list.querySelector('[data-pick]');
          if (first) choose(first.dataset.pick);
        });
        list.addEventListener('click', (event) => {
          const item = event.target.closest('[data-pick]');
          if (item) choose(item.dataset.pick);
        });
      }
    });
  }

  window.ERP.Dialog = { confirm, prompt, pickProduct, searchProducts, form: open, closeOutside };
})();
