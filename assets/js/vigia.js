/* The3dig ERP — "Atenção", no alto do Painel: o que as lojas estão pedindo e tem hora para resolver.
 * Quem descobre, e quem diz que acabou, é o servidor das lojas (supabase/functions/lojas/vigia.js).
 * Aqui a pessoa lê, abre a loja e diz "já vi". */
(function () {
  'use strict';

  const { Store, utils, Toast, SupabaseSync, MARKETPLACES } = window.ERP;
  const esc = (v) => utils.escapeHtml(v);
  const FIRST = 5; // quantos aparecem sem pedir

  let warnings = [];
  let reads = 0;             // qual leitura é a mais nova
  let showAll = false;
  const leaving = new Set(); // "já vi" a caminho do banco

  /** Loja desligada fica de fora: ninguém está conferindo se o aviso dela ainda vale. */
  const shown = () => warnings.filter(({ id, channel }) => {
    const market = Store.state.marketplaces[channel] || {};
    return market.apiConnected && market.enabled && !leaving.has(id);
  });
  const count = () => shown().length;

  /* =============================== banco =============================== */

  async function load() {
    reads += 1;
    const mine = reads;
    try {
      const rows = await SupabaseSync.request('store_warnings?select=id,channel,title,body,until,link&resolved_at=is.null&seen_at=is.null&order=until.asc.nullslast,first_seen.desc&limit=200');
      if (mine === reads) warnings = rows;
    } catch (error) {
      // Sem internet (ou banco na versão antiga): fica com o que já tinha.
    }
    paint();
  }

  // O banco avisa uma vez por linha: junta a rajada em uma leitura só.
  let timer = null;
  function changed() {
    window.clearTimeout(timer);
    timer = window.setTimeout(load, 500);
  }

  /** "Já vi": some daqui e dos outros aparelhos. Se a loja mudar o prazo, o servidor mostra de novo. */
  async function dismiss(id) {
    leaving.add(id);
    paint();
    try {
      await SupabaseSync.request(`store_warnings?id=eq.${encodeURIComponent(id)}`, {
        method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ seen_at: new Date().toISOString() })
      });
      reads += 1; // a leitura que começou antes disto traria o aviso de volta
      warnings = warnings.filter((row) => row.id !== id);
    } catch (error) {
      Toast.danger('Não deu para guardar o "já vi"', 'Confira a internet e tente de novo.', 9000);
    }
    leaving.delete(id);
    paint();
  }

  /* ============================== desenho ============================== */

  /** Quanto falta, em dias do calendário. Prazo à meia-noite é o fim do dia que está acabando. */
  function deadline(until) {
    if (!until) return '';
    const time = Date.parse(until);
    const dayOf = (at) => Date.parse(utils.dateKey(new Date(at)));
    const days = (dayOf(time - 1) - dayOf(Date.now())) / 86400000;
    const text = time < Date.now() ? 'Prazo passou' : ['Hoje', 'Amanhã'][days] || `Em ${days} dias`;
    return `<span class="status-pill tone-${days > 1 ? 'amber' : 'red'}">${text}</span>`;
  }

  function rowHtml(row) {
    const market = MARKETPLACES.find((item) => item.id === row.channel);
    return `
      <li class="listing-row warning-row">
        <div class="listing-info">
          <strong>${esc(row.title)}</strong>
          <span><span class="store-chip">${market.logo ? `<img src="${market.logo}" alt="">` : ''}${esc(market.name)}</span>${esc(row.body)}</span>
        </div>
        ${deadline(row.until)}
        <div class="listing-actions">
          ${/^https:\/\//.test(row.link || '') ? `<a class="btn btn-ghost btn-sm" href="${esc(row.link)}" target="_blank" rel="noopener">Abrir na loja</a>` : ''}
          <button type="button" class="btn btn-ghost btn-sm" data-warning-seen="${esc(row.id)}">Já vi</button>
        </div>
      </li>`;
  }

  function render() {
    const rows = shown();
    const badge = document.getElementById('navWarningsCount');
    badge.hidden = !rows.length;
    badge.textContent = String(rows.length);
    const card = document.getElementById('warningsCard');
    card.hidden = !rows.length;
    card.innerHTML = `
      <header class="card-head">
        <div class="card-title">
          <span class="card-icon red"><svg class="icon"><use href="#i-alert"/></svg></span>
          <div><h2>Atenção</h2><p>O que as lojas estão pedindo para você</p></div>
        </div>
        <span class="count-pill">${rows.length}</span>
      </header>
      <ul class="listing-list">${rows.slice(0, showAll ? rows.length : FIRST).map(rowHtml).join('')}</ul>
      ${rows.length > FIRST && !showAll ? `<div class="more-row"><button type="button" class="btn btn-ghost" data-warnings-all>Mostrar todos (${rows.length})</button></div>` : ''}`;
  }

  function paint() {
    render();
    window.ERP.Command.renderPending(); // "tudo em dia" depende disto
  }

  document.addEventListener('click', (event) => {
    const seen = event.target.closest('[data-warning-seen]');
    if (seen) {
      dismiss(seen.dataset.warningSeen);
    } else if (event.target.closest('[data-warnings-all]')) {
      showAll = true;
      render();
    }
  });

  window.ERP.Vigia = { load, changed, render, count };
})();
