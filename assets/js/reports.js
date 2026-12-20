/* The3dig ERP — Relatórios: lucro por canal/período, curva ABC, ruptura e estoque parado. */
(function () {
  'use strict';

  const { Store, utils } = window.ERP;
  const $ = (sel, root) => (root || document).querySelector(sel);
  const esc = (v) => utils.escapeHtml(v);
  const money = (v) => utils.formatMoney(v);
  const DAY = 86400000;

  const state = { period: '30', leadTime: 15 };

  function range() {
    const now = new Date();
    const end = new Date(now.getTime() + 1);
    if (state.period === 'month') {
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      return { start, end, prevStart: new Date(now.getFullYear(), now.getMonth() - 1, 1), prevEnd: start, label: 'este mês' };
    }
    if (state.period === 'lastmonth') {
      const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const stop = new Date(now.getFullYear(), now.getMonth(), 1);
      return { start, end: stop, prevStart: new Date(now.getFullYear(), now.getMonth() - 2, 1), prevEnd: start, label: 'mês passado' };
    }
    const days = Number(state.period);
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    start.setTime(start.getTime() - (days - 1) * DAY);
    return { start, end, prevStart: new Date(start.getTime() - days * DAY), prevEnd: start, label: `últimos ${days} dias` };
  }

  function delta(value) {
    if (value == null) return '<span class="muted small">sem base anterior</span>';
    const up = value >= 0;
    return `<span class="delta ${up ? 'up' : 'down'}">${up ? '▲' : '▼'} ${utils.formatNumber(Math.abs(value))}%</span> <span class="muted small">vs. período anterior</span>`;
  }

  function chartHtml(series) {
    const max = Math.max(...series.map((d) => d.revenue), 0);
    if (!max) return '<div class="table-empty"><strong>Sem vendas no período</strong></div>';
    const w = 100 / series.length;
    const bars = series.map((d, i) => {
      const h = (d.revenue / max) * 100;
      const [y, m, dd] = d.day.split('-');
      const tip = `${dd}/${m}/${y} · ${money(d.revenue)} · lucro ${money(d.profit)} · ${d.orders} pedido(s)`;
      return `<div class="rbar-slot" style="width:${w}%" data-tip="${esc(tip)}" tabindex="0" aria-label="${esc(tip)}">
        <div class="rbar" style="height:${Math.max(h, d.revenue > 0 ? 1.5 : 0)}%"></div>
      </div>`;
    }).join('');
    const first = series[0].day.split('-').reverse().slice(0, 2).join('/');
    const last = series[series.length - 1].day.split('-').reverse().slice(0, 2).join('/');
    return `
      <div class="rchart" role="img" aria-label="Faturamento por dia">
        <div class="rchart-max muted small">${money(max)}</div>
        <div class="rchart-plot">${bars}</div>
        <div class="rchart-axis muted small"><span>${first}</span><span>${last}</span></div>
        <div class="rchart-tip" hidden></div>
      </div>`;
  }

  function table(headers, rows, empty) {
    if (!rows.length) return `<p class="form-hint">${empty}</p>`;
    return `<div class="table-wrap"><table class="report-table">
      <thead><tr>${headers.map((h) => `<th class="${h.num ? 'num' : ''}">${h.label}</th>`).join('')}</tr></thead>
      <tbody>${rows.join('')}</tbody></table></div>`;
  }

  const riskLabel = {
    ruptura: '<span class="status-pill tone-red"><span class="dot"></span>Esgotado</span>',
    critico: '<span class="status-pill tone-red"><span class="dot"></span>Crítico</span>',
    atencao: '<span class="status-pill tone-amber"><span class="dot"></span>Atenção</span>',
    ok: '<span class="status-pill tone-green"><span class="dot"></span>OK</span>'
  };

  function render() {
    const body = $('#reportsBody');
    const A = window.ERP.Analytics;
    if (!body || !A || !Store.state) return;
    const r = range();
    const sales = Store.state.sales;
    const current = A.inRange(sales, r.start, r.end);
    const previous = A.inRange(sales, r.prevStart, r.prevEnd);
    const sum = A.summary(current);
    const cmp = A.compare(sum, A.summary(previous));
    const series = A.byDay(sales, r.start, r.end);
    const channels = A.byChannel(current);
    const abc = A.abcCurve(current);
    const coverage = A.stockCoverage(Store.state.products, sales, { windowDays: 30, leadTimeDays: state.leadTime, coverDays: 30 });
    const dead = A.deadStock(Store.state.products, sales, { days: 60 });
    const toBuy = coverage.filter((c) => c.suggestion > 0);
    const buyCost = toBuy.reduce((s, c) => s + c.suggestionCost, 0);
    const deadCapital = dead.reduce((s, d) => s + d.capital, 0);
    const dre = A.dre(sales, Store.state.cashEntries || [], r.start, r.end);
    const pct = (v) => (dre.revenue > 0 ? `${utils.formatNumber(utils.round2((v / dre.revenue) * 100))}%` : '—');
    const dreRow = (label, v, cls) => `<tr class="${cls || ''}"><td>${label}</td><td class="num">${money(v)}</td><td class="num muted">${pct(Math.abs(v))}</td></tr>`;

    body.innerHTML = `
      <div class="sales-filters">
        <select data-report="period" aria-label="Período">
          ${[['7', 'Últimos 7 dias'], ['30', 'Últimos 30 dias'], ['90', 'Últimos 90 dias'], ['month', 'Este mês'], ['lastmonth', 'Mês passado']]
            .map(([v, l]) => `<option value="${v}" ${state.period === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
      </div>

      <div class="kpi-grid report-kpis">
        <article class="kpi"><div class="kpi-top"><span class="kpi-label">Faturamento</span></div>
          <div class="kpi-value">${money(sum.revenue)}</div><div class="kpi-sub">${delta(cmp.revenue)}</div></article>
        <article class="kpi"><div class="kpi-top"><span class="kpi-label">Lucro líquido</span></div>
          <div class="kpi-value">${money(sum.profit)}</div><div class="kpi-sub">${delta(cmp.profit)}</div></article>
        <article class="kpi"><div class="kpi-top"><span class="kpi-label">Margem</span></div>
          <div class="kpi-value">${utils.formatNumber(sum.marginPct)}%</div><div class="kpi-sub">taxas pagas: ${money(sum.fees)}</div></article>
        <article class="kpi"><div class="kpi-top"><span class="kpi-label">Pedidos</span></div>
          <div class="kpi-value">${utils.formatNumber(sum.orders)}</div><div class="kpi-sub">ticket médio ${money(sum.averageTicket)}</div></article>
      </div>

      <section class="card report-card">
        <div class="card-head"><div><h2>DRE gerencial</h2>
          <p class="muted small">${esc(r.label)} · resultado = vendas − taxas − custo dos produtos − despesas do Caixa</p></div></div>
        <div class="table-wrap"><table class="report-table dre-table">
          <thead><tr><th></th><th class="num">Valor</th><th class="num">% receita</th></tr></thead>
          <tbody>
            ${dreRow('Receita bruta de vendas', dre.revenue, 'dre-strong')}
            ${dreRow('(−) Taxas e comissões dos canais', -dre.fees)}
            ${dreRow('(−) Custo dos produtos vendidos (CMV)', -dre.cost)}
            ${dreRow('= Lucro bruto', dre.grossProfit, 'dre-total')}
            ${dre.expenses.map((e) => dreRow(`(−) ${esc(e.category)}`, -e.amount, 'dre-sub')).join('') || '<tr class="dre-sub"><td class="muted">(−) Despesas operacionais</td><td class="num muted">nenhuma lançada</td><td></td></tr>'}
            ${dreRow('= Resultado do período', dre.result, `dre-total ${dre.result < 0 ? 'is-neg' : 'is-pos'}`)}
          </tbody>
        </table></div>
        <p class="form-hint">Despesas vêm dos lançamentos <strong>realizados</strong> de saída no Caixa. "Compra de estoque" não entra (vira CMV quando o produto é vendido) nem "Taxa de marketplace" (já descontada em cada venda).</p>
      </section>

      <section class="card report-card">
        <div class="card-head"><div><h2>Faturamento por dia</h2><p class="muted small">${esc(r.label)} · passe o mouse nas barras</p></div></div>
        ${chartHtml(series)}
      </section>

      <div class="report-grid">
        <section class="card report-card">
          <div class="card-head"><div><h2>Lucro por canal</h2><p class="muted small">onde você realmente ganha dinheiro</p></div></div>
          ${table(
            [{ label: 'Canal' }, { label: 'Pedidos', num: true }, { label: 'Faturamento', num: true }, { label: 'Lucro', num: true }, { label: 'Margem', num: true }],
            channels.map((c) => `<tr><td>${esc(c.channel)}</td><td class="num">${c.orders}</td><td class="num">${money(c.revenue)}</td>
              <td class="num ${c.profit < 0 ? 'cash-neg' : ''}">${money(c.profit)}</td><td class="num">${utils.formatNumber(c.marginPct)}%</td></tr>`),
            'Sem vendas no período.'
          )}
        </section>

        <section class="card report-card">
          <div class="card-head"><div><h2>Curva ABC</h2><p class="muted small">A = produtos que fazem 80% do faturamento</p></div></div>
          ${table(
            [{ label: 'Classe' }, { label: 'Produto' }, { label: 'Un.', num: true }, { label: 'Faturamento', num: true }, { label: '% acum.', num: true }],
            abc.slice(0, 25).map((p) => `<tr><td><span class="abc abc-${p.class}">${p.class}</span></td>
              <td>${esc(p.name)}<div class="muted small">${esc(p.sku)}</div></td><td class="num">${p.units}</td>
              <td class="num">${money(p.revenue)}</td><td class="num">${utils.formatNumber(p.cumulativePct)}%</td></tr>`),
            'Sem vendas no período.'
          )}
        </section>
      </div>

      <section class="card report-card">
        <div class="card-head">
          <div><h2>Previsão de ruptura e sugestão de compra</h2>
            <p class="muted small"><a href="#compras" data-goto-restock>Gerar pedido de compra →</a></p>
            <p class="muted small">baseado nas vendas dos últimos 30 dias · cobre o prazo do fornecedor + 30 dias
              ${toBuy.length ? ` · comprar tudo custa <strong>${money(buyCost)}</strong>` : ''}</p></div>
          <label class="inline-field">Prazo do fornecedor
            <input type="number" min="0" max="120" value="${state.leadTime}" data-report="leadTime" aria-label="Prazo do fornecedor em dias"> dias
          </label>
        </div>
        ${table(
          [{ label: 'Situação' }, { label: 'Produto' }, { label: 'Estoque', num: true }, { label: 'Vende/dia', num: true }, { label: 'Dura', num: true }, { label: 'Comprar', num: true }, { label: 'Custo', num: true }],
          coverage.slice(0, 40).map((c) => `<tr><td>${riskLabel[c.risk]}</td><td>${esc(c.name)}<div class="muted small">${esc(c.sku)}</div></td>
            <td class="num">${c.stock}</td><td class="num">${utils.formatNumber(c.perDay)}</td>
            <td class="num">${c.daysLeft == null ? '—' : `${c.daysLeft} d`}</td><td class="num"><strong>${c.suggestion || '—'}</strong></td>
            <td class="num">${c.suggestion ? money(c.suggestionCost) : '—'}</td></tr>`),
          'Nenhum produto vendido nos últimos 30 dias.'
        )}
      </section>

      <section class="card report-card">
        <div class="card-head"><div><h2>Estoque parado</h2>
          <p class="muted small">com estoque e sem venda há 60 dias${dead.length ? ` · <strong>${money(deadCapital)}</strong> parados (a custo)` : ''}</p></div></div>
        ${table(
          [{ label: 'Produto' }, { label: 'Estoque', num: true }, { label: 'Capital parado', num: true }],
          dead.slice(0, 30).map((d) => `<tr><td>${esc(d.name)}<div class="muted small">${esc(d.sku)}</div></td><td class="num">${d.stock}</td><td class="num">${money(d.capital)}</td></tr>`),
          'Nenhum produto parado. Ótimo giro!'
        )}
      </section>
    `;
  }

  function bind() {
    document.addEventListener('change', (e) => {
      const key = e.target.dataset && e.target.dataset.report;
      if (!key) return;
      if (key === 'leadTime') state.leadTime = Math.max(0, Math.min(120, Math.floor(Number(e.target.value) || 0)));
      else state[key] = e.target.value;
      render();
    });
    const showTip = (slot) => {
      const chart = slot.closest('.rchart');
      const tip = chart && chart.querySelector('.rchart-tip');
      if (!tip) return;
      tip.textContent = slot.dataset.tip;
      tip.hidden = false;
      const box = chart.getBoundingClientRect();
      const s = slot.getBoundingClientRect();
      const left = Math.min(Math.max(s.left - box.left + s.width / 2, 90), box.width - 90);
      tip.style.left = `${left}px`;
    };
    document.addEventListener('mouseover', (e) => {
      const slot = e.target.closest && e.target.closest('.rbar-slot');
      if (slot) showTip(slot);
    });
    document.addEventListener('focusin', (e) => {
      const slot = e.target.closest && e.target.closest('.rbar-slot');
      if (slot) showTip(slot);
    });
    document.addEventListener('mouseout', (e) => {
      const chart = e.target.closest && e.target.closest('.rchart');
      if (chart && !chart.contains(e.relatedTarget)) chart.querySelector('.rchart-tip').hidden = true;
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();

  window.ERP.Reports = { render };
})();
