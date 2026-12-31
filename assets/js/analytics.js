/* The3dig ERP — cálculos de relatórios (funções puras, testadas em tests/analytics.test.mjs).
 * Inspirados nos relatórios mais usados de ERPs de e-commerce: lucro por canal/período,
 * curva ABC, previsão de ruptura com sugestão de compra e estoque parado. */
(function () {
  'use strict';

  const DAY = 86400000;
  const round2 = (n) => Math.sign(n) * Math.round(Number((Math.abs(Number(n) || 0) * 100).toPrecision(13))) / 100 || 0;
  const upper = (s) => String(s || '').trim().toUpperCase();
  const costOf = (p) => round2(Math.max(0, Number(p.cost) || 0) + Math.max(0, Number(p.extraCost) || 0));

  function activeSales(sales) {
    return (Array.isArray(sales) ? sales : []).filter((s) => s && s.status !== 'cancelled');
  }

  function inRange(sales, from, to) {
    const a = from ? new Date(from).getTime() : -Infinity;
    const b = to ? new Date(to).getTime() : Infinity;
    return activeSales(sales).filter((s) => {
      const t = new Date(s.at).getTime();
      return t >= a && t < b;
    });
  }

  function summary(sales) {
    const list = activeSales(sales);
    const revenue = round2(list.reduce((s, x) => s + (Number(x.total) || 0), 0));
    const profit = round2(list.reduce((s, x) => s + (Number(x.profit) || 0), 0));
    const units = list.reduce((s, x) => s + (x.items || []).reduce((a, i) => a + (Number(i.qty) || 0), 0), 0);
    const fees = round2(list.reduce((s, x) => s + (x.items || []).reduce((a, i) => a + (Number(i.fees) || 0), 0), 0));
    const cost = round2(list.reduce((s, x) => s + (x.items || []).reduce((a, i) => a + (Number(i.cost) || 0), 0), 0));
    return {
      revenue,
      profit,
      fees,
      cost,
      orders: list.length,
      units,
      averageTicket: list.length ? round2(revenue / list.length) : 0,
      marginPct: revenue > 0 ? round2((profit / revenue) * 100) : 0
    };
  }

  function byChannel(sales) {
    const map = new Map();
    activeSales(sales).forEach((s) => {
      const key = s.channel || 'Sem canal';
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(s);
    });
    return [...map.entries()]
      .map(([channel, list]) => ({ channel, ...summary(list) }))
      .sort((a, b) => b.revenue - a.revenue);
  }

  /** Série diária [from, to) com faturamento e lucro (dias sem venda aparecem zerados). */
  function byDay(sales, from, to) {
    const start = new Date(from);
    start.setHours(0, 0, 0, 0);
    const end = new Date(to);
    const buckets = [];
    const index = new Map();
    for (let t = start.getTime(); t < end.getTime(); t += DAY) {
      const d = new Date(t);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      index.set(key, buckets.length);
      buckets.push({ day: key, revenue: 0, profit: 0, orders: 0 });
    }
    inRange(sales, start, end).forEach((s) => {
      const d = new Date(s.at);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const i = index.get(key);
      if (i == null) return;
      buckets[i].revenue = round2(buckets[i].revenue + (Number(s.total) || 0));
      buckets[i].profit = round2(buckets[i].profit + (Number(s.profit) || 0));
      buckets[i].orders += 1;
    });
    return buckets;
  }

  /** Por produto (SKU): unidades, faturamento e lucro no conjunto de vendas. */
  function byProduct(sales) {
    const map = new Map();
    activeSales(sales).forEach((s) => (s.items || []).forEach((i) => {
      const key = upper(i.sku) || upper(i.name);
      if (!key) return;
      const row = map.get(key) || { sku: i.sku || '', name: i.name || '', units: 0, revenue: 0, profit: 0, unknownProfit: false };
      row.units += Number(i.qty) || 0;
      row.revenue = round2(row.revenue + (Number(i.unitPrice) || 0) * (Number(i.qty) || 0));
      if (i.profit == null) row.unknownProfit = true;
      else row.profit = round2(row.profit + Number(i.profit));
      map.set(key, row);
    }));
    return [...map.values()].sort((a, b) => b.revenue - a.revenue);
  }

  /** Curva ABC por faturamento: A = até 80% acumulado, B = até 95%, C = resto. */
  function abcCurve(sales) {
    const rows = byProduct(sales);
    const total = rows.reduce((s, r) => s + r.revenue, 0);
    let acc = 0;
    return rows.map((r) => {
      const share = total > 0 ? (r.revenue / total) * 100 : 0;
      const before = acc;
      acc += share;
      // A classe é decidida pelo acumulado ANTES do item: o item que cruza 80% ainda é A.
      const klass = before < 80 ? 'A' : before < 95 ? 'B' : 'C';
      return { ...r, sharePct: round2(share), cumulativePct: round2(acc), class: klass };
    });
  }

  const isKit = (p) => Array.isArray(p.kit) && p.kit.length > 0;
  /** Produto que se compra e se vende: kit não tem estoque próprio, e o que está fora de linha não se repõe. */
  const isStocked = (p) => !isKit(p) && (!p.situation || p.situation === 'ativo');

  /** Unidades que saíram da prateleira, por SKU. Kit vendido conta como as peças que estavam dentro. */
  function piecesSold(products, sales) {
    const kits = new Map((Array.isArray(products) ? products : []).filter(isKit).map((p) => [upper(p.sku), p.kit]));
    const sold = new Map();
    const add = (sku, qty) => sold.set(sku, (sold.get(sku) || 0) + qty);
    sales.forEach((s) => (s.items || []).forEach((i) => {
      const key = upper(i.sku);
      const qty = Number(i.qty) || 0;
      if (kits.has(key)) kits.get(key).forEach((part) => add(upper(part.sku), qty * (Number(part.qty) || 0)));
      else if (key) add(key, qty);
    }));
    return sold;
  }

  /**
   * Previsão de ruptura e sugestão de compra.
   * velocidade = unidades vendidas nos últimos `windowDays` / windowDays
   * cobertura = estoque / velocidade (dias)
   * sugestão = o que falta para cobrir `leadTimeDays + coverDays` de vendas.
   */
  function stockCoverage(products, sales, options) {
    const opts = options || {};
    const windowDays = opts.windowDays || 30;
    const leadTimeDays = opts.leadTimeDays == null ? 15 : opts.leadTimeDays;
    const coverDays = opts.coverDays == null ? 30 : opts.coverDays;
    const now = opts.now ? new Date(opts.now) : new Date();
    const sold = piecesSold(products, inRange(sales, new Date(now.getTime() - windowDays * DAY), now));
    return (Array.isArray(products) ? products : [])
      .filter(isStocked)
      .map((p) => {
        const units = sold.get(upper(p.sku)) || 0;
        const velocity = units / windowDays;
        const stock = Number(p.stock) || 0; // negativo = já vendido sem ter: entra na compra
        const daysLeft = velocity > 0 ? Math.max(0, Math.floor(stock / velocity)) : null;
        const target = Math.ceil(velocity * (leadTimeDays + coverDays));
        const suggestion = velocity > 0 ? Math.max(0, target - stock) : 0;
        let risk = 'ok';
        if (velocity > 0 && stock <= 0) risk = 'ruptura';
        else if (daysLeft != null && daysLeft <= leadTimeDays) risk = 'critico';
        else if (daysLeft != null && daysLeft <= leadTimeDays + 7) risk = 'atencao';
        return {
          id: p.id,
          sku: p.sku,
          name: p.name,
          stock,
          unitsSold: units,
          perDay: round2(velocity),
          daysLeft,
          suggestion,
          suggestionCost: round2(suggestion * costOf(p)),
          risk
        };
      })
      .filter((r) => r.unitsSold > 0)
      .sort((a, b) => (a.daysLeft == null ? Infinity : a.daysLeft) - (b.daysLeft == null ? Infinity : b.daysLeft));
  }

  /** Produtos com estoque e sem venda em `days` dias: dinheiro parado no estoque. */
  function deadStock(products, sales, options) {
    const opts = options || {};
    const days = opts.days || 60;
    const now = opts.now ? new Date(opts.now) : new Date();
    const sold = piecesSold(products, inRange(sales, new Date(now.getTime() - days * DAY), now));
    return (Array.isArray(products) ? products : [])
      .filter((p) => isStocked(p) && Number(p.stock) > 0 && !sold.has(upper(p.sku)))
      .map((p) => ({ id: p.id, sku: p.sku, name: p.name, stock: Number(p.stock), capital: round2(Number(p.stock) * costOf(p)) }))
      .sort((a, b) => b.capital - a.capital);
  }

  /** Compara o período com o período anterior de mesmo tamanho. */
  function compare(current, previous) {
    const pct = (a, b) => (b > 0 ? round2(((a - b) / b) * 100) : null);
    return {
      revenue: pct(current.revenue, previous.revenue),
      profit: pct(current.profit, previous.profit),
      orders: pct(current.orders, previous.orders)
    };
  }

  // Categorias do caixa que NÃO entram como despesa na DRE: compra de estoque vira CMV
  // quando o produto é vendido, e a taxa do marketplace já é descontada em cada venda.
  const DRE_EXCLUDED = ['Compra de estoque', 'Taxa de marketplace', 'Venda', 'Saldo inicial', 'Aporte'];

  /** DRE gerencial do período [from, to): vendas válidas + despesas realizadas do caixa. */
  function dre(sales, cashEntries, from, to) {
    const s = summary(inRange(sales, from, to));
    const a = from ? new Date(from).getTime() : -Infinity;
    const b = to ? new Date(to).getTime() : Infinity;
    const byCategory = new Map();
    (Array.isArray(cashEntries) ? cashEntries : []).forEach((e) => {
      if (!e || e.direction !== 'out' || e.status !== 'realizado') return;
      if (DRE_EXCLUDED.includes(e.category)) return;
      const t = new Date(`${String(e.entryDate).slice(0, 10)}T00:00:00`).getTime();
      if (!(t >= a && t < b)) return;
      const key = e.category || 'Outros';
      byCategory.set(key, round2((byCategory.get(key) || 0) + (Number(e.amount) || 0)));
    });
    const expenses = [...byCategory.entries()].map(([category, amount]) => ({ category, amount }))
      .sort((x, y) => y.amount - x.amount);
    const totalExpenses = round2(expenses.reduce((sum, e) => sum + e.amount, 0));
    const grossProfit = round2(s.revenue - s.fees - s.cost);
    const result = round2(grossProfit - totalExpenses);
    const pct = (v) => (s.revenue > 0 ? round2((v / s.revenue) * 100) : 0);
    return {
      revenue: s.revenue,
      fees: s.fees,
      cost: s.cost,
      grossProfit,
      grossMarginPct: pct(grossProfit),
      expenses,
      totalExpenses,
      result,
      resultPct: pct(result),
      orders: s.orders
    };
  }

  const api = { inRange, summary, byChannel, byDay, byProduct, abcCurve, stockCoverage, deadStock, compare, dre, DRE_EXCLUDED };
  if (typeof window !== 'undefined') {
    window.ERP = window.ERP || {};
    window.ERP.Analytics = api;
  }
})();
