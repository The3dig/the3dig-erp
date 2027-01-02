/* The3dig ERP — vigia: percebe sozinho o que precisa da pessoa e avisa uma vez só.
 *
 * A cada volta compara o que está errado agora com o que já foi avisado (tabela store_warnings):
 *   apareceu   guarda, mostra no Painel e toca o celular
 *   continua   atualiza o texto e o prazo
 *   sumiu      dá por resolvido, mas só no assunto que foi lido até o fim
 * Roda depois que os pedidos entraram, ao lado do envio do estoque, e os tropeços dele ficam aqui: venda nunca
 * espera pelo vigia. Ele só lê a loja; quem muda anúncio é o núcleo.
 *
 * Cada assunto (kind) é uma função que devolve { found, problem }: o que achou e, se não deu para ler
 * tudo, o porquê. Três valem para qualquer loja (envio, leitura, anuncio); os outros são da loja (watch). */
import { brasilia, chunk, DAY, dayOf, inList, iso, MINUTE, textOf } from './base.js';

const HOUR = 60 * MINUTE;
const KEEP = 30 * DAY;          // o resolvido some do banco depois disso
const MANY = 3;                 // mais novidades que isto de uma vez viram um aviso só
const BRASILIA = 3 * HOUR;      // atraso para a hora mundial; o Brasil não tem mais horário de verão
const MORNING = 7;              // ninguém é acordado para saber que tem pacote para hoje

// Por que o anúncio parou, quando a loja não diz mais que isto.
const STOPPED = {
  under_review: 'a loja está analisando ou tirou do ar',
  inactive: 'a loja deixou inativo',
  paused: 'a loja pausou'
};

/** Sem quebra de linha nem caractere de controle, e sem partir emoji no meio. */
const cut = (text, size) => [...String(text || '').replace(/[\u0000-\u001f\s]+/g, ' ').trim()].slice(0, size).join('');

/** Pausado sem motivo foi a pessoa; pausado por falta de estoque o ERP corrige sozinho. */
const isStopped = ({ status, motive }) => (status === 'paused' ? Boolean(motive) && !motive.includes('out_of_stock') : status in STOPPED);

/** O achado de um assunto, do jeito que o banco guarda. */
function warning(store, kind, { key, title, body, until, link, item_id: itemId, sku, quiet, later }) {
  const time = until ? Date.parse(until) : NaN;
  return {
    quiet, // o celular já tocou por isto: só mostra
    later, // é noite: o que for novidade espera a manhã
    row: {
      id: `${store.id}:${key}`,
      channel: store.id,
      kind,
      title: cut(title, 200),
      body: cut(body, 500),
      until: time ? iso(time) : null,
      link: /^https:\/\//.test(link || '') ? link : null,
      item_id: itemId || null,
      sku: sku || null
    }
  };
}

export function createVigia({ db, log, tell, now }) {
  /* -------------------------- assuntos de toda loja -------------------------- */

  /** Pedido que precisa sair até o fim do dia e ainda está aqui. */
  async function shipping(store) {
    const midnight = (Math.floor((now() - BRASILIA) / DAY) + 1) * DAY + BRASILIA;
    const sales = await db.select('sales', [
      `channel_id=eq.${store.id}`, 'status=eq.paid', 'demo=is.false', `fulfillment=${inList(['novo', 'separado'])}`, `ship_by=lte.${iso(midnight)}`,
      `created_at=lt.${iso(now() - HOUR)}`, // o aviso da venda acabou de dizer o prazo
      'select=external_id,ship_by,items', 'order=id'
    ].join('&'));
    const later = new Date(now() - BRASILIA).getUTCHours() < MORNING;
    return {
      found: sales.map((sale) => {
        const hour = brasilia(sale.ship_by, { hour: '2-digit', minute: '2-digit' });
        const isLate = Date.parse(sale.ship_by) < now();
        const limit = ['00:00', '23:59'].includes(hour) ? 'até o fim do dia' : `até ${hour}`;
        return {
          key: `envio:${sale.external_id}`,
          title: isLate ? 'Envio atrasado' : 'Enviar hoje',
          body: `${sale.items.map((item) => `${item.qty}× ${item.name}`).join(', ')}. Pedido ${sale.external_id}. ${isLate ? `O prazo era ${dayOf(sale.ship_by)}` : `Envie ${limit}`}.`,
          until: sale.ship_by,
          link: store.pages.order(sale.external_id),
          later
        };
      })
    };
  }

  /** Loja ligada que o ERP não consegue ler há mais de uma hora. Pedido com defeito não conta: o resto foi lido. */
  async function reading(store, shop, trouble) {
    if (!trouble || trouble.order) return { found: [] };
    const [market] = await db.select('marketplaces', `id=eq.${store.id}&select=last_poll,last_sync`);
    const readAt = (time) => Date.parse(time) || (shop ? shop.connectedAt : now()); // ligada agora: ainda não leu
    // Os anúncios são lidos de hora em hora: ganham uma hora a mais.
    if (Math.min(readAt(market.last_poll), readAt(market.last_sync) + HOUR) > now() - HOUR) return { found: [] };
    return {
      found: [{
        key: 'leitura',
        title: 'O ERP não consegue ler a loja',
        body: trouble.revoked ? textOf(trouble) : `Faz mais de uma hora. ${textOf(trouble)}`,
        quiet: trouble.revoked
      }]
    };
  }

  /** Anúncio fora do ar com mercadoria na prateleira. */
  async function stopped(store, listings) {
    return {
      found: (await listings()).filter((item) => item.wanted > 0 && isStopped(item)).map((item) => {
        const reason = item.motive.split(', ').map((code) => (store.reasons || {})[code]).find(Boolean);
        return {
          key: `anuncio:${item.item_id}`,
          title: 'Anúncio parado',
          body: `${item.title}: ${reason || STOPPED[item.status]}. Você tem estoque e ele não está vendendo.`,
          link: store.pages.listing(item.item_id),
          item_id: item.item_id,
          sku: item.sku
        };
      })
    };
  }

  /** Os anúncios como estão guardados, um por número: a loja para o anúncio inteiro, não a variação. */
  async function listingsOf(store) {
    const rows = await db.select('marketplace_listings', `channel=eq.${store.id}&source=eq.api&select=item_id,sku,title,status,permalink,wanted,extra&order=id`);
    const items = new Map();
    rows.forEach((row) => items.set(row.item_id, [...(items.get(row.item_id) || []), row]));
    return [...items.values()].map((group) => ({
      ...group[0],
      title: group.length > 1 ? group[0].title.replace(/ — [^—]*$/, '') : group[0].title,
      wanted: group.reduce((sum, row) => sum + Number(row.wanted), 0),
      motive: (group[0].extra || {}).motivo || ''
    }));
  }

  /* ------------------------------ guardar e avisar ------------------------------ */

  async function ring(store, news) {
    const loud = news.filter((item) => !item.quiet).map((item) => item.row);
    const say = (title, body, tag) => tell({ title: `${store.name}: ${title}`, body, tag, hash: '#painel' });
    if (loud.length <= MANY) {
      for (const row of loud) await say(row.title[0].toLowerCase() + row.title.slice(1), row.body, row.id);
      return;
    }
    const groups = new Map();
    loud.forEach(({ title }) => groups.set(title, (groups.get(title) || 0) + 1));
    await say(`${loud.length} avisos novos`, [...groups].map(([title, count]) => (count > 1 ? `${title} (${count})` : title)).join('\n'), `vigia-${store.id}`);
  }

  /** Compara o que achou com o que estava aberto. `checked`: assuntos lidos até o fim; só neles o que sumiu acabou. */
  async function save(store, items, checked) {
    const stamp = iso(now());
    const current = new Map(items.map((item) => [item.row.id, item]));
    const open = await db.select('store_warnings', `channel=eq.${store.id}&resolved_at=is.null&select=id,kind,title,body,until,link,last_seen,seen_at&order=id`);
    const change = async (rows, values) => {
      for (const part of chunk(rows, 100)) await db.update('store_warnings', `id=${inList(part.map((row) => row.id))}`, values);
    };

    // Duas voltas do relógio podem se cruzar: só toca o celular quem conseguiu gravar.
    const isOpen = new Set(open.map((row) => row.id));
    const unknown = [...current.values()].filter((item) => !isOpen.has(item.row.id) && !item.later);
    const born = ({ row }) => ({ ...row, first_seen: stamp, last_seen: stamp });
    const added = new Set((unknown.length ? await db.insertNew('store_warnings', unknown.map(born), 'id') : []).map((row) => row.id));
    // Não entrou porque já existe: se estava resolvido, o problema voltou e é novidade de novo.
    const isBack = async (item) => (await db.update('store_warnings', `id=eq.${encodeURIComponent(item.row.id)}&resolved_at=not.is.null`,
      { ...born(item), resolved_at: null, seen_at: null })).length > 0;
    const news = [];
    for (const item of unknown) if (added.has(item.row.id) || await isBack(item)) news.push(item);
    await ring(store, news);

    // Ainda está lá: atualiza só o que mudou, para não acordar as telas abertas a cada volta.
    const still = open.filter((row) => current.has(row.id)).map((row) => ({ row, next: current.get(row.id).row }));
    const time = (value) => (value ? Date.parse(value) : 0);
    const isOther = ({ row, next }) => row.title !== next.title || time(row.until) !== time(next.until);
    const touched = still.filter((pair) => isOther(pair) || pair.row.body !== pair.next.body || pair.row.link !== pair.next.link || time(pair.row.last_seen) < now() - HOUR);
    if (touched.length) await db.upsert('store_warnings', touched.map(({ next }) => ({ ...next, last_seen: stamp })), 'id');
    // Mudou o que aconteceu ou o prazo: quem já tinha visto precisa ver de novo.
    await change(still.filter((pair) => pair.row.seen_at && isOther(pair)).map(({ row }) => row), { seen_at: null });

    await change(open.filter((row) => checked.includes(row.kind) && !current.has(row.id)), { resolved_at: stamp });
  }

  /** Problema do próprio vigia: uma linha por dia no registro. A loja não fica com erro por causa disso. */
  async function complain(store, message) {
    const said = await db.select('integration_log', `channel=eq.${store.id}&kind=eq.vigia&created_at=gte.${iso(now() - DAY)}&select=message&order=id`);
    if (!said.some((row) => row.message === message)) await log(store.id, 'vigia', message);
  }

  /**
   * Uma volta em uma loja. `shop` só vem se ela abriu; `trouble` é o que deu errado na leitura dos pedidos ou
   * dos anúncios; `full` quer dizer que os anúncios acabaram de ser lidos (uma vez por hora). Nunca dá erro.
   */
  async function look({ store, shop, trouble, full }, deadline) {
    try {
      let rows = null;
      const listings = () => { rows = rows || listingsOf(store); return rows; };
      const subjects = {
        envio: () => shipping(store),
        leitura: () => reading(store, shop, trouble),
        ...(full ? { anuncio: () => stopped(store, listings) } : {}),
        ...(shop && store.watch ? store.watch(shop, { listings, full }) : {})
      };
      const items = [];
      const checked = [];
      const denied = [];
      for (const [kind, read] of Object.entries(subjects)) {
        if (now() > deadline) break; // o que não deu tempo de olhar fica como estava
        const { found = [], problem } = await read().catch((error) => ({ problem: error }));
        found.forEach((item) => items.push(warning(store, kind, item)));
        if (!problem) checked.push(kind);
        else if (problem.denied) denied.push(kind);
        else await complain(store, `Não deu para olhar (${kind}): ${textOf(problem)}`);
      }
      // A volta completa passa por todos os assuntos: dela sai uma linha só, com a lista inteira.
      if (full && denied.length) await complain(store, `Falta permissão no aplicativo da loja para ver: ${denied.join(', ')}.`);
      await save(store, items, checked);
      if (full) await db.remove('store_warnings', `resolved_at=lt.${iso(now() - KEEP)}`);
    } catch (error) {
      await complain(store, textOf(error)).catch((failure) => console.error(failure.message));
    }
  }

  /** A loja foi desligada: ninguém mais confere os avisos dela. */
  const forget = (store) => db.update('store_warnings', `channel=eq.${store.id}&resolved_at=is.null`, { resolved_at: iso(now()) })
    .catch((error) => console.error(error.message));

  return { look, forget };
}
