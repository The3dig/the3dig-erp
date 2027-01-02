/* The3dig ERP — bloco "Equipe" da tela Controle: quem da equipe está fazendo o quê, de relance.
 * Não lê nada sozinho: usa as tarefas que a tela Controle já carregou. O cargo sai do assunto da tarefa. */
(function () {
  'use strict';

  const { utils, Dialog, Control } = window.ERP;
  const esc = (v) => utils.escapeHtml(v);
  const CLOSED_KEY = 'the3dig.team.closed';
  const NEWEST = 5; // entregas que a janela do cargo mostra

  /* ==================== regras (sem tela: dá para testar) ==================== */

  // also: outros assuntos de tarefa que são deste cargo, além do próprio nome.
  const ROLES = [
    { id: 'trafego', name: 'Tráfego', does: 'O principal: descobre por que não veem, não clicam ou não compram' },
    { id: 'programador', name: 'Programador do ERP', also: ['ERP'], does: 'Cuida das telas, do banco e da ligação com as lojas' },
    { id: 'vigia', name: 'Vigia das lojas', does: 'Olha venda, pergunta, prazo e anúncio caído' },
    { id: 'mercadolivre', name: 'Mercado Livre', also: ['Maçarico'], does: 'Cuida dos anúncios de lá, menos a pomada' },
    { id: 'shopee', name: 'Shopee', does: 'Cuida dos anúncios, dos vídeos e dos detalhes de cada produto' },
    { id: 'magalu', name: 'Magalu', does: 'Cuida dos anúncios e das fichas dos produtos' },
    { id: 'tiktok', name: 'TikTok Shop', also: ['TikTok'], does: 'Cuida dos produtos que estão à venda lá' },
    { id: 'amazon', name: 'Amazon', does: 'Cuida do custo, das regras e dos anúncios de lá' },
    { id: 'fotos', name: 'Fotos', also: ['Fotógrafo', 'Drive'], does: 'Faz as fotos do anúncio a partir da foto que você tirou' },
    { id: 'videos', name: 'Vídeos', does: 'Cria os vídeos a partir das fotos' },
    { id: 'textos', name: 'Textos', does: 'Escreve o título e a descrição dos anúncios' },
    { id: 'precos', name: 'Preços e lucro', also: ['Preço', 'Preços'], does: 'Cuida do preço, da taxa de cada loja e do lucro' },
    { id: 'comprador', name: 'Comprador', also: ['Compras'], does: 'Vê o que a Nipo Center vende, compara e monta o carrinho' },
    { id: 'espioes', name: 'Espiões', also: ['Espião', 'Concorrência'], does: 'Olham o preço dos outros e acham produto que vende' },
    { id: 'postagem', name: 'Postagem', also: ['TikTok afiliado'], does: 'Posta no TikTok e no Instagram depois do seu ok e cuida do afiliado' },
    { id: 'atendimento', name: 'Atendimento', does: 'Escreve as respostas aos clientes' },
    { id: 'conferente', name: 'Conferente', does: 'Confere o trabalho dos outros' }
  ];

  const norm = (text) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
  const ROLE_OF = new Map(ROLES.flatMap((role) => [role.name, ...(role.also || [])].map((area) => [norm(area), role.id])));

  /** De que cargo é este assunto. undefined: não é de ninguém ("Lojas", "Equipe"), e a tarefa fica só na lista. */
  const roleOf = (area) => ROLE_OF.get(norm(area));

  // Na ordem em que valem: quem tem tarefa em andamento está trabalhando, mesmo com outra parada. Cada id é um momento de Control.groupTasks.
  const STATES = [
    { id: 'agora', label: 'Trabalhando', tone: 'green' },
    { id: 'voce', label: 'Esperando você', tone: 'amber' },
    { id: 'proximo', label: 'Na fila', tone: 'blue' },
    { id: 'feito', label: 'Livre', tone: 'gray' }
  ];

  const shortDate = (value) => (value ? new Date(value).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : '');

  /** O que o cartão diz: o estado, uma linha de texto e, ao lado, quantas mais em andamento ou o dia da entrega. */
  function situation(role, groups) {
    const state = STATES.find((item) => groups[item.id].length);
    if (!state) return { state: STATES[3], text: role.does, extra: '' };
    const [first, ...others] = groups[state.id];
    if (state.id === 'feito') return { state, text: `Entregou: ${first.title}`, extra: shortDate(first.done_at) };
    return { state, text: first.title, extra: state.id === 'agora' && others.length ? `+${others.length}` : '' };
  }

  /** Os cargos, sempre na mesma ordem, com as tarefas de cada um separadas por momento. */
  function board(tasks) {
    const mine = new Map(ROLES.map((role) => [role.id, []]));
    tasks.forEach((task) => {
      const list = mine.get(roleOf(task.area));
      if (list) list.push(task);
    });
    return ROLES.map((role) => {
      const groups = Control.groupTasks(mine.get(role.id));
      return { ...role, groups, ...situation(role, groups) };
    });
  }

  /** "3 trabalhando · 2 esperando você": conta cargos, não tarefas. */
  function headline(team) {
    const count = (id) => team.filter((member) => member.state.id === id).length;
    return [
      count('agora') ? `${count('agora')} trabalhando` : 'Ninguém trabalhando agora',
      count('voce') ? `${count('voce')} esperando você` : ''
    ].filter(Boolean).join(' · ');
  }

  /* ============================== desenho ============================== */

  let shown = []; // o que está na tela: a janela mostra o mesmo que o cartão
  let closed = false;
  try { closed = window.localStorage.getItem(CLOSED_KEY) === '1'; } catch (error) { /* aparelho não guarda: começa aberto */ }

  const cardHtml = ({ id, name, state, text, extra }) => `
    <button type="button" class="store-progress team-card" data-team="${id}" aria-haspopup="dialog">
      <strong>${name}</strong>
      <span class="status-pill tone-${state.tone}">${state.label}</span>${extra ? `<em>${extra}</em>` : ''}
      <small>${esc(text)}</small>
    </button>`;

  /** O bloco inteiro, para a tela Controle pôr em cima da lista de tarefas. */
  function html(tasks) {
    shown = board(tasks);
    return `
      <details class="card control-team" ${closed ? '' : 'open'}>
        <summary><div class="team-head"><h2>Equipe</h2><p class="page-sub">${headline(shown)}</p><svg class="icon"><use href="#i-chevron"/></svg></div></summary>
        <div class="store-progress-grid team-grid">${shown.map(cardHtml).join('')}</div>
      </details>`;
  }

  const SECTIONS = { agora: 'Agora', voce: 'Esperando você', proximo: 'Na fila', feito: 'Entregues' };
  const taskHtml = (task) => `<li class="task-text"><strong>${esc(task.title)}</strong>${task.detail ? `<span>${esc(task.detail)}</span>` : ''}</li>`;

  function sectionHtml(id, tasks) {
    const items = id === 'feito' ? tasks.slice(0, NEWEST) : tasks;
    return items.length ? `
      <section class="team-part">
        <h3 class="task-group is-${id}">${SECTIONS[id]} <span class="seg-count">${tasks.length}</span></h3>
        <ul>${items.map(taskHtml).join('')}</ul>
        ${items.length < tasks.length ? `<p class="form-hint">As ${NEWEST} mais novas. As outras estão em “Feito”, na lista de tarefas.</p>` : ''}
      </section>` : '';
  }

  /** O que o cargo faz e as tarefas dele, da que está em andamento às entregues. */
  function open(id) {
    const member = shown.find((item) => item.id === id);
    return Dialog.form({
      title: member.name,
      message: member.does,
      confirmLabel: false,
      cancelLabel: 'Fechar',
      body: Object.keys(SECTIONS).map((key) => sectionHtml(key, member.groups[key])).join('') || '<p class="form-hint">Nenhuma tarefa com este cargo.</p>'
    });
  }

  document.addEventListener('click', (event) => {
    const card = event.target.closest('[data-team]');
    if (card) open(card.dataset.team);
  });
  document.addEventListener('toggle', (event) => {
    const box = event.target;
    if (!box.classList || !box.classList.contains('control-team') || closed === !box.open) return;
    closed = !box.open;
    try { window.localStorage.setItem(CLOSED_KEY, closed ? '1' : '0'); } catch (error) { /* vale até sair da página */ }
  }, true);

  window.ERP.Team = { ROLES, roleOf, board, headline, html };
})();
