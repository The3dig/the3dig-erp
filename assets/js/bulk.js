/* The3dig ERP — subir em lote: a pasta de produtos do Drive (ou o ZIP dela) com a planilha junto.
 *
 * Vale o padrão do Drive: 02_Produtos / <código> - <nome> / 01_Originais, 02_Novas / Selecionadas, 03_Videos,
 * 04_Referencias (fotos do fornecedor e de concorrentes: servem de consulta e nunca sobem).
 * O que vem de 02_Novas vale para o anúncio; se o produto já tem foto pronta, fica para conferir.
 * Também aceita foto solta com o código no começo do nome. O que já subiu não sobe de novo,
 * então dá para soltar a mesma pasta quantas vezes quiser. */
(function () {
  'use strict';

  const { utils } = window.ERP;
  const Store = () => window.ERP.Store;
  const esc = (v) => utils.escapeHtml(v);
  const plural = (n, one, many) => `${utils.formatNumber(n)} ${n === 1 ? one : many}`;
  const norm = (text) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  const PER_PRODUCT = 9; // a loja mais apertada aceita 9 fotos por anúncio
  const AT_ONCE = 3;     // produtos subindo ao mesmo tempo

  const IMAGE = /\.(jpe?g|png|webp|heic|heif|avif|gif)$/i;
  const VIDEO = /\.(mp4|mov|m4v|webm)$/i;
  const SHEET = /\.(csv|tsv|xlsx)$/i;
  const JUNK = /(^|\/)(__MACOSX|\._|\.DS_Store|Thumbs\.db)/;

  /* ==================== reconhecer (sem tela: dá para testar) ==================== */

  const KINDS = [
    [/^(\d+[\s_-]*)?(fotos?[\s_-]*)?selecionad/, 'selecionadas'],
    [/^(\d+[\s_-]*)?videos?$/, 'videos'],
    [/^(\d+[\s_-]*)?(fotos?[\s_-]*)?originai?s?$/, 'originais'],
    [/^(\d+[\s_-]*)?(fotos?[\s_-]*)?(novas|anuncios?|editadas|geradas)$/, 'novas']
  ];
  const isReference = (name) => /^(\d+[\s_-]*)?(fotos?[\s_-]*)?(d[aeo]s?[\s_-]*)?(referencia|fornecedor|concorren)/.test(norm(name).trim());
  const kindOf = (folder) => {
    const hit = KINDS.find(([test]) => test.test(norm(folder).trim()));
    return hit ? hit[1] : null;
  };

  /** Código no começo do nome: "FUT-APT-001_02_detalhe.jpg" → FUT-APT-001. */
  function codeIn(name, known) {
    const head = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*/.exec(String(name).trim());
    if (!head) return null;
    const parts = head[0].toUpperCase().split('-');
    for (let size = parts.length; size > 0; size -= 1) {
      const code = parts.slice(0, size).join('-');
      if (code.length > 2 && known.has(code)) return code;
    }
    const shape = /^[A-Z]{2,5}-[A-Z0-9]{2,6}-\d{2,5}(-K\d+)?/.exec(head[0].toUpperCase());
    return shape ? shape[0] : null;
  }

  // Pastas que só guardam outras pastas: 02_Produtos, 00 - Fotos Originais, _Revisar…
  const isShelf = (folder) => /^(\d{2}[\s_-]|_)/.test(folder) || /^(the3dig|produtos?|fotos?)$/i.test(folder.trim());

  const cleanName = (text) => String(text)
    .replace(/^\s*novo\s*-\s*/i, '')
    .replace(/\(\s*aguardando[^)]*\)/i, '')
    .replace(/^[\s_–-]+|[\s_–-]+$/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, 90);

  const natural = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });
  const byCover = (a, b) => (
    Number(/capa|principal/i.test(b.name)) - Number(/capa|principal/i.test(a.name)) || natural.compare(a.path, b.path)
  );

  /** As melhores fotos do produto: escolhidas, depois as novas; as originais só quando não há outra. */
  function choosePhotos(group) {
    const good = ['selecionadas', 'novas', 'soltas'].flatMap((kind) => group.photos.filter((photo) => photo.kind === kind).sort(byCover));
    const list = good.length ? good : group.photos.filter((photo) => photo.kind === 'originais').sort(byCover);
    const names = new Set();
    return list.filter((photo) => {
      const key = `${photo.name}|${photo.size}`; // a mesma foto em duas pastas conta uma vez
      return names.has(key) ? false : names.add(key);
    }).slice(0, PER_PRODUCT);
  }

  /** Arquivos → grupos por produto. known: códigos do catálogo (e da planilha), em maiúsculas. */
  function groupFiles(entries, known) {
    const groups = new Map();
    const sheets = [];
    let videos = 0;
    let ignored = 0;
    let references = 0;
    entries.forEach((entry) => {
      const parts = entry.path.split('/').filter(Boolean);
      const name = parts.pop() || '';
      if (JUNK.test(entry.path) || parts.some((folder) => /^n[aã]o usar/i.test(folder))) return;
      if (SHEET.test(name)) { sheets.push({ ...entry, name }); return; }
      const video = VIDEO.test(name);
      if (!video && !IMAGE.test(name)) { ignored += 1; return; }
      if (isReference(name) || parts.some(isReference)) { references += 1; return; }

      let kind = 'soltas';
      let sku = null;
      let title = '';
      for (let i = parts.length - 1; i >= 0 && !sku; i -= 1) {
        const folderKind = kindOf(parts[i]);
        if (folderKind) {
          if (kind === 'soltas') kind = folderKind;
          continue;
        }
        sku = codeIn(parts[i], known);
        if (sku) title = cleanName(parts[i].slice(sku.length));
        else if (!title && !isShelf(parts[i])) title = cleanName(parts[i]);
      }
      if (!sku) sku = codeIn(name, known);
      // Vídeo sozinho não cria produto: só sobe quando o código já existe e o tamanho cabe.
      if (video && !(known.has(sku) && entry.size <= window.ERP.Photos.VIDEO_MAX)) { videos += 1; return; }
      const key = sku || (title ? `pasta:${norm(title)}` : 'soltas');
      if (!groups.has(key)) groups.set(key, { key, sku, name: title, photos: [], clips: [] });
      const group = groups.get(key);
      if (!group.name && title) group.name = title;
      (video ? group.clips : group.photos).push({ path: entry.path, name, size: entry.size, kind: video ? 'videos' : kind, open: entry.open });
    });
    return { groups: Array.from(groups.values()), sheets, videos, ignored, references };
  }

  /* ------------------------- código para produto novo ------------------------- */

  // O começo do código diz o tipo do produto. Sem pista no nome, entra como casa.
  const CATEGORIES = [
    ['PET', /\b(pet|pets|cachorro|gato|caes|racao|coleira)\b/],
    ['BEL', /\b(cabelo|maquiagem|unhas?|pele|creme|pomada|barba|esmalte|massageador|comprimidos?|cilios|depil\w*)\b/],
    ['BRI', /\b(brinquedos?|boneca|pelucia|blocos?|bolhas?|jogo|infantil|carrinho|slime|quebra-cabeca)\b/],
    ['JAR', /\b(jardim|jardinagem|mangueira|plantas?|vaso|beija)\b/],
    ['FUT', /\b(futebol|bola|joelheira|tornozeleira|punho|apito|esporte|sport|treino|academia|caneleira)\b/],
    ['PAP', /\b(canetas?|lapis|caderno|papel|marcador|estojo|tesoura|cola|escolar)\b/],
    ['ELE', /\b(baterias?|pilhas?|fone|carregador|bluetooth|lampada|celular|controle|usb)\b/],
    ['FER', /\b(chaves?|parafusos?|ferramentas?|macarico|suporte|trena|furadeira|remendo|cantoneira|cadeado|antifurto)\b/]
  ];
  const FILLER = new Set(['kit', 'mini', 'conjunto', 'jogo', 'par', 'novo', 'nova', 'super', 'com', 'para', 'de', 'do', 'da', 'maquina']);

  /** "Elástico de Cabelo" → BEL-ELA-003 (o próximo número livre). */
  function suggestSku(name, taken) {
    const text = norm(name);
    const category = (CATEGORIES.find(([, test]) => test.test(text)) || ['CAS'])[0];
    const words = text.split(/[^a-z]+/).filter((word) => word.length > 2);
    const word = words.find((item) => !FILLER.has(item)) || words[0] || 'ger';
    const start = `${category}-${word.slice(0, 3).toUpperCase()}-`;
    let number = 1;
    while (taken.has(`${start}${String(number).padStart(3, '0')}`)) number += 1;
    return `${start}${String(number).padStart(3, '0')}`;
  }

  /** Próximo código livre, já reservado. */
  function takeSku(name, used) {
    const sku = suggestSku(name, used);
    used.add(sku);
    return sku;
  }

  const sameName = (name) => Store().state.products.find((product) => norm(product.name) === norm(name)) || null;
  const usedSkus = () => new Set(Store().state.products.map((product) => product.sku.toUpperCase()));

  /**
   * Código das linhas de planilha que vieram sem código. Se o catálogo já tem um produto com esse
   * nome, é ele: subir a mesma planilha duas vezes não cadastra de novo.
   */
  function rowSku(used) {
    return (name) => {
      const known = sameName(name);
      return known ? known.sku : takeSku(name, used);
    };
  }

  /** Produto do catálogo com o nome mais parecido (para não cadastrar duas vezes). */
  function similar(name, products) {
    const words = (text) => new Set(norm(text).split(/[^a-z0-9]+/).filter((word) => word.length > 2));
    const mine = words(name);
    if (!mine.size) return null;
    let best = null;
    products.forEach((product) => {
      const theirs = words(product.name);
      const both = Array.from(mine).filter((word) => theirs.has(word)).length;
      const score = both / Math.min(mine.size, theirs.size || 1);
      if (both >= 2 && score >= 0.6 && (!best || score > best.score)) best = { product, score };
    });
    return best && best.product;
  }

  /* ============================== ler os arquivos ============================== */

  const fromFile = (file, path) => ({ path: path || file.webkitRelativePath || file.name, name: file.name, size: file.size, open: async () => file });

  /** Pastas soltas em cima da tela. */
  async function fromDrop(items) {
    const out = [];
    const walk = async (node, base) => {
      const path = `${base}${node.name}`;
      if (node.isFile) {
        const file = await new Promise((resolve, reject) => { node.file(resolve, reject); });
        out.push(fromFile(file, path));
        return;
      }
      const reader = node.createReader();
      for (;;) { // o navegador entrega a pasta em pedaços de até 100
        const batch = await new Promise((resolve, reject) => { reader.readEntries(resolve, reject); });
        if (!batch.length) break;
        for (const child of batch) await walk(child, `${path}/`);
      }
    };
    // As entradas somem depois do primeiro await: pega todas antes.
    const nodes = Array.from(items, (item) => item.webkitGetAsEntry && item.webkitGetAsEntry()).filter(Boolean);
    for (const node of nodes) await walk(node, '');
    return out;
  }

  /** ZIP vira a lista do que tem dentro. */
  async function openZips(entries) {
    const out = [];
    for (const entry of entries) {
      if (/\.zip$/i.test(entry.path)) out.push(...await window.ERP.Zip.list(await entry.open()));
      else out.push(entry);
    }
    return out;
  }

  async function readSheet(entry) {
    const blob = await entry.open();
    const { Importer, Zip } = window.ERP;
    const options = { newSku: rowSku(taken) };
    if (!/\.xlsx$/i.test(entry.name)) return Importer.parse(await blob.text(), options);
    for (const sheet of await Zip.readXlsx(blob)) {
      try {
        const parsed = Importer.parse(Zip.toText(sheet.rows), options);
        if (parsed.headerDetected && parsed.products.length) return parsed;
      } catch (error) { /* aba sem as colunas: tenta a próxima */ }
    }
    throw new Error(`${entry.name}: não achei as colunas Nome e SKU.`);
  }

  async function allMedia() {
    const out = new Map();
    for (let from = 0; ; from += 1000) {
      const rows = await window.ERP.SupabaseSync.request('products?select=sku,media&order=sku.asc', {
        method: 'GET', headers: { Range: `${from}-${from + 999}`, 'Range-Unit': 'items' }
      });
      rows.forEach((row) => out.set(row.sku.toUpperCase(), Array.isArray(row.media) ? row.media : []));
      if (rows.length < 1000) return out;
    }
  }

  /* ================================= plano ================================= */

  let phase = 'idle'; // idle | reading | ready | running | done
  let plan = null;
  let progress = null;
  let space = null;
  let taken = new Set(); // códigos usados: catálogo, planilha e sugestões desta carga

  const isNew = (photo, media) => !media.some((item) => item.filename === photo.name && (item.source || item.size) === photo.size);

  async function read(entries) {
    if (!entries.length || phase === 'reading' || phase === 'running') return;
    phase = 'reading';
    render();
    try {
      taken = usedSkus();
      const files = await openZips(entries);
      const rows = [];
      const warnings = [];
      const seenRows = new Set();
      for (const sheet of groupFiles(files, new Set()).sheets) {
        try {
          const parsed = await readSheet(sheet);
          parsed.products.forEach((row) => {
            if (seenRows.has(row.sku)) return;
            seenRows.add(row.sku);
            taken.add(row.sku);
            rows.push(row);
          });
          parsed.skipped.forEach((item) => warnings.push(`${sheet.name}, linha ${item.line}: ${item.reason}`));
        } catch (error) {
          warnings.push(error.message);
        }
      }
      const { groups, videos, ignored, references } = groupFiles(files, new Set(taken));
      const media = groups.length ? await allMedia() : new Map();
      const rowBySku = new Map(rows.map((row) => [row.sku, row]));

      groups.forEach((group) => {
        const product = group.sku && Store().findBySku(group.sku);
        const alike = !product && !rowBySku.has(group.sku) && group.name ? sameName(group.name) || similar(group.name, Store().state.products) : null;
        if (product) group.target = { type: 'product', sku: product.sku };
        else if (rowBySku.has(group.sku)) group.target = { type: 'sheet', sku: group.sku };
        else if (alike) { group.target = { type: 'product', sku: alike.sku }; group.guess = true; }
        else if (group.name) group.target = { type: 'new', sku: group.sku || takeSku(group.name, taken), name: group.name };
        else group.target = { type: 'skip' };
      });
      plan = { groups, rows, warnings, videos, ignored, references, media };
      groups.forEach(refreshGroup);
      phase = 'ready';
    } catch (error) {
      window.ERP.Toast.danger('Não consegui ler', error.message, 12000);
      phase = 'idle';
    }
    render();
  }

  /** Papel de cada arquivo no produto. Quem já tem foto pronta não ganha outra sem alguém olhar. */
  const roleFor = (file, done) => ({
    videos: 'videos', originais: 'originais', soltas: 'anuncios'
  }[file.kind] || (done ? 'anuncios' : 'selecionadas'));

  function refreshGroup(group) {
    const media = plan.media.get(String(group.target.sku || '').toUpperCase()) || [];
    const chosen = choosePhotos(group).concat(group.clips);
    group.done = media.some((item) => window.ERP.Photos.roleOf(item) === 'ready');
    group.upload = group.target.type === 'skip' ? [] : chosen.filter((photo) => isNew(photo, media));
    group.already = group.target.type === 'skip' ? 0 : chosen.length - group.upload.length;
  }

  const newProducts = () => plan.groups.filter((group) => group.target.type === 'new').map((group) => group.target);

  /* ================================= subir ================================= */

  async function run() {
    const { Photos, SupabaseSync, Toast, App } = window.ERP;
    const queue = plan.groups.filter((group) => group.upload.length);
    progress = { done: 0, total: queue.reduce((sum, group) => sum + group.upload.length, 0), started: Date.now(), failed: [], created: 0, updated: 0 };
    phase = 'running';
    render();
    let lock = null;
    try { lock = await navigator.wakeLock.request('screen'); } catch (error) { /* aparelho sem esse recurso */ }
    try {
      const items = plan.rows.concat(newProducts().filter((item) => !plan.rows.some((row) => row.sku === item.sku)));
      if (items.length) {
        const result = Store().importProducts(items, { mode: 'merge' });
        if (!result.ok) throw new Error(result.error);
        progress.created = result.added;
        progress.updated = result.updated;
        App.renderAll();
        // O produto precisa existir no banco antes da foto dele.
        const sent = await SupabaseSync.flush();
        if (!sent.ok) throw new Error(sent.reason === 'offline' ? 'Sem internet.' : (sent.error || 'O banco não aceitou os produtos.'));
        await window.ERP.ProductDetails.sendSheets(plan.rows);
      }

      const worker = async () => {
        for (let group = queue.shift(); group; group = queue.shift()) {
          const ready = [];
          for (const photo of group.upload) {
            try {
              ready.push(await Photos.upload(group.target.sku, await photo.open(), photo.name, { kind: roleFor(photo, group.done), drivePath: photo.path }));
            } catch (error) {
              progress.failed.push(`${photo.path}: ${error.message}`);
            }
            progress.done += 1;
            paintProgress();
          }
          if (ready.length) {
            try {
              await Photos.attach(group.target.sku, ready);
            } catch (error) {
              progress.failed.push(`${group.target.sku}: ${error.message}`);
            }
          }
        }
      };
      await Promise.all(Array.from({ length: AT_ONCE }, worker));
      Toast.success('Lote no ar', `${plural(progress.done - progress.failed.length, 'arquivo', 'arquivos')} e ${plural(progress.created, 'produto novo', 'produtos novos')}.`, 9000);
    } catch (error) {
      progress.failed.push(error.message);
      Toast.danger('A carga parou no meio', `${error.message} Solte a mesma pasta de novo: ela continua de onde parou.`, 15000);
    }
    if (lock) lock.release().catch(() => {});
    phase = 'done';
    space = null;
    render();
    App.renderAll();
  }

  /* ============================ deixar leve o que é antigo ============================ */

  async function lightenAll() {
    const { Photos, Dialog, Toast, App } = window.ERP;
    const answer = await Dialog.confirm({
      title: 'Trocar as fotos pesadas por cópias leves?',
      message: `${plural(space.heavy, 'foto grande ocupa', 'fotos grandes ocupam')} ${megabytes(space.heavy_bytes)}. O ERP faz uma cópia leve de cada uma e apaga a pesada do banco.\nA foto que você tirou de um produto que ainda não tem foto pronta fica como está. As que estão no seu Drive não são tocadas.`,
      confirmLabel: 'Trocar'
    });
    if (!answer) return;
    phase = 'running';
    progress = { done: 0, total: space.heavy, started: Date.now(), failed: [], freed: 0, light: true };
    render();
    for (const product of Store().state.products.slice()) {
      try {
        progress.freed += await Photos.lighten(product, () => { progress.done += 1; paintProgress(); });
      } catch (error) {
        progress.failed.push(`${product.sku}: ${error.message}`);
      }
    }
    const kept = progress.total - progress.done;
    if (kept && !progress.failed.length) progress.failed.push(`${plural(kept, 'foto ficou como estava', 'fotos ficaram como estavam')}: ainda vão ser usadas para fazer as do anúncio, ou não abriram.`);
    phase = 'done';
    space = null;
    render();
    App.renderAll();
    if (progress.done) Toast.success('Fotos leves', `Liberou ${megabytes(progress.freed)} no banco.`, 9000);
    else Toast.danger('Nenhuma foto foi trocada', 'As fotos continuam como estavam. Confira a internet e tente de novo.', 9000);
  }

  /* ================================= tela ================================= */

  const megabytes = (bytes) => (bytes >= 1024 ** 3
    ? `${utils.formatNumber(Math.round(bytes / 1024 ** 3 * 100) / 100)} GB`
    : `${utils.formatNumber(Math.round(bytes / 1024 ** 2))} MB`);

  async function loadSpace() {
    space = {}; // já pedi
    try {
      space = await window.ERP.Photos.space();
      render();
    } catch (error) { /* banco na versão antiga ou sem internet: a barra não aparece */ }
  }

  function spaceHtml() {
    if (!space || !space.limit) return '';
    const used = Math.min(100, space.bytes / space.limit * 100);
    const room = Math.max(0, Math.floor((space.limit - space.bytes) / (6 * 160 * 1024)));
    return `
      <section class="card bulk-space">
        <div class="space-line"><strong>Espaço das fotos</strong><span>${megabytes(space.bytes)} de ${megabytes(space.limit)}, grátis</span></div>
        <div class="space-bar"><span style="width:${used.toFixed(1)}%"></span></div>
        <p class="form-hint">Cabem mais uns ${utils.formatNumber(room)} produtos com 6 fotos leves cada.</p>
        ${space.heavy ? `<button type="button" class="btn btn-soft btn-sm" data-bulk-lighten>Deixar leves ${plural(space.heavy, 'foto grande', 'fotos grandes')} (${megabytes(space.heavy_bytes)})</button>` : ''}
      </section>`;
  }

  function idleHtml() {
    return `
      <div class="drop-zone" id="bulkDrop">
        <svg class="icon"><use href="#i-upload"/></svg>
        <strong>${phase === 'reading' ? 'Lendo os arquivos…' : 'Solte aqui a pasta de produtos'}</strong>
        <p>A pasta <b>02_Produtos</b>, o ZIP que o Drive baixa, ou fotos soltas com o código no nome. A planilha pode ir junto.</p>
        ${phase === 'reading' ? '' : `
        <div class="drop-actions">
          <label class="btn btn-primary"><svg class="icon"><use href="#i-box"/></svg>Escolher pasta<input type="file" webkitdirectory multiple hidden data-bulk-files></label>
          <label class="btn btn-ghost"><svg class="icon"><use href="#i-file"/></svg>Escolher arquivos<input type="file" multiple hidden accept=".zip,.xlsx,.csv,.tsv,image/*,video/*" data-bulk-files></label>
        </div>`}
      </div>
      ${spaceHtml()}
      <section class="card bulk-help">
        <h2>Como deixar pronto para mil produtos</h2>
        <ol class="guide-steps">
          <li>No Drive, cada produto tem uma pasta com o código na frente: <code>FUT-APT-001 - Apito de Metal</code>. Dentro dela, <code>01_Originais</code> são as suas fotos, <code>02_Novas</code> as do anúncio e <code>03_Videos</code> os vídeos.</li>
          <li>Foto do fornecedor ou de concorrente vai em <code>04_Referencias</code>: serve de consulta e nunca sobe.</li>
          <li>Produto novo sem código? Pode deixar só o nome na pasta: o ERP cria o próximo código livre.</li>
          <li>Preencha a planilha com nome, custo e estoque, coloque junto da pasta e solte tudo aqui de uma vez.</li>
        </ol>
        <button type="button" class="btn btn-ghost btn-sm" data-bulk-model><svg class="icon"><use href="#i-download"/></svg>Baixar planilha modelo</button>
      </section>`;
  }

  function targetHtml(group, index) {
    const target = group.target;
    if (target.type === 'new') {
      return `
        <span class="bulk-new">
          <input type="text" value="${esc(target.sku)}" maxlength="40" data-bulk-sku="${index}" aria-label="Código">
          <input type="text" value="${esc(target.name)}" maxlength="90" data-bulk-name="${index}" aria-label="Nome">
        </span>`;
    }
    if (target.type === 'skip') return '<strong>Sem produto</strong>';
    const product = Store().findBySku(target.sku);
    return `<strong>${esc((product || plan.rows.find((row) => row.sku === target.sku) || {}).name || target.sku)}</strong>`;
  }

  /** A planilha vai trocar o nome de um produto que já existe? Avisa antes. */
  function renameText(sku) {
    const product = Store().findBySku(sku);
    const row = product && plan.rows.find((item) => item.sku === product.sku);
    return row && row.name && row.name !== product.name ? `o nome vai virar "${row.name}"` : '';
  }

  const photosIn = (files) => files.filter((file) => file.kind !== 'videos').length;
  const countText = (files) => {
    const photos = photosIn(files);
    const videos = files.length - photos;
    return [photos ? plural(photos, 'foto nova', 'fotos novas') : '', videos ? plural(videos, 'vídeo novo', 'vídeos novos') : ''].filter(Boolean).join(' · ');
  };

  function groupHtml(group) {
    const index = plan.groups.indexOf(group);
    const label = { product: group.guess ? 'Parece este' : 'No catálogo', sheet: 'Da planilha', new: 'Produto novo', skip: 'Não vai subir' }[group.target.type];
    const tone = { product: group.guess ? 'amber' : 'green', sheet: 'blue', new: 'blue', skip: 'gray' }[group.target.type];
    return `
      <li class="bulk-row">
        <span class="status-pill tone-${tone}">${label}</span>
        <div class="listing-info">
          ${targetHtml(group, index)}
          <span>${esc([group.target.type === 'new' ? '' : group.target.sku, group.guess || group.target.type === 'skip' ? `pasta "${group.name || 'fotos soltas'}"` : '', renameText(group.target.sku), group.done && photosIn(group.upload) ? 'já tem foto pronta: as novas ficam para conferir' : ''].filter(Boolean).join(' · '))}</span>
        </div>
        <span class="bulk-count">${group.upload.length ? countText(group.upload) : (group.already ? 'já subiu' : plural(group.photos.length, 'foto', 'fotos'))}</span>
        <div class="listing-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-bulk-pick="${index}">${group.target.type === 'skip' ? 'Escolher produto' : 'Trocar'}</button>
          ${group.target.type !== 'new' && group.target.type !== 'sheet' && (group.guess || group.target.type === 'skip') ? `<button type="button" class="btn btn-ghost btn-sm" data-bulk-create="${index}">É novo</button>` : ''}
          ${group.target.type === 'skip' ? '' : `<button type="button" class="icon-btn" data-bulk-skip="${index}" title="Não subir" aria-label="Não subir"><svg class="icon"><use href="#i-x"/></svg></button>`}
        </div>
      </li>`;
  }

  /** Linha da planilha que não tem pasta de fotos. */
  function rowHtml(row) {
    const known = Store().findBySku(row.sku);
    return `
      <li class="bulk-row">
        <span class="status-pill tone-${known ? 'green' : 'blue'}">${known ? 'No catálogo' : 'Da planilha'}</span>
        <div class="listing-info"><strong>${esc((known || row).name || row.sku)}</strong><span>${esc([row.sku, renameText(row.sku)].filter(Boolean).join(' · '))}</span></div>
        <span class="bulk-count">sem foto</span>
      </li>`;
  }

  function readyHtml() {
    const files = plan.groups.flatMap((group) => group.upload);
    const fresh = newProducts().length + plan.rows.filter((row) => !Store().findBySku(row.sku)).length;
    const facts = [
      countText(files) || 'nenhuma foto nova',
      plural(fresh, 'produto novo', 'produtos novos'),
      plan.rows.length ? plural(plan.rows.length, 'linha da planilha', 'linhas da planilha') : '',
      plan.videos ? `${plural(plan.videos, 'vídeo fica', 'vídeos ficam')} só no Drive (sem código conhecido, ou maior que 20 MB)` : '',
      plan.references ? `${plural(plan.references, 'foto de referência não sobe', 'fotos de referência não sobem')}` : ''
    ].filter(Boolean);
    // Primeiro o que precisa de decisão.
    const order = { skip: 0, new: 2, sheet: 3, product: 4 };
    const weight = (group) => (group.guess ? 1 : order[group.target.type]) + (group.upload.length || group.target.type === 'skip' ? 0 : 5);
    const withFolder = new Set(plan.groups.map((group) => group.target.sku));
    const loose = plan.rows.filter((row) => !withFolder.has(row.sku));
    const shown = plan.groups.slice().sort((a, b) => weight(a) - weight(b) || natural.compare(a.target.sku || '', b.target.sku || ''));
    return `
      <section class="card bulk-ready">
        <div class="bulk-top">
          <div><h2>Confira antes de subir</h2><p class="page-sub">${facts.join(' · ')}</p></div>
          <div class="head-actions">
            <button type="button" class="btn btn-ghost" data-bulk-cancel>Cancelar</button>
            <button type="button" class="btn btn-primary" data-bulk-run ${files.length || fresh || plan.rows.length ? '' : 'disabled'}><svg class="icon"><use href="#i-upload"/></svg>Subir tudo</button>
          </div>
        </div>
        ${plan.warnings.length ? `<details class="bulk-warn"><summary>${plural(plan.warnings.length, 'aviso da planilha', 'avisos da planilha')}</summary><ul>${plan.warnings.slice(0, 50).map((text) => `<li>${esc(text)}</li>`).join('')}</ul></details>` : ''}
        <ul class="listing-list">${shown.slice(0, 200).map(groupHtml).join('')}${loose.slice(0, 200).map(rowHtml).join('')}</ul>
        ${shown.length > 200 || loose.length > 200 ? `<p class="form-hint">São ${utils.formatNumber(shown.length + loose.length)} no total: mostro só as primeiras, mas todas vão subir.</p>` : ''}
      </section>`;
  }

  function progressText() {
    const { done, total, started } = progress;
    const left = done > 4 && done < total ? (Date.now() - started) / done * (total - done) / 60000 : null;
    const time = left === null ? '' : (left < 1 ? ' · falta menos de 1 minuto' : ` · faltam uns ${Math.ceil(left)} min`);
    return `${utils.formatNumber(done)} de ${utils.formatNumber(total)}${time}`;
  }

  function paintProgress() {
    const bar = document.querySelector('#bulkBody .space-bar span');
    if (!bar) return;
    bar.style.width = `${progress.total ? progress.done / progress.total * 100 : 100}%`;
    document.getElementById('bulkProgress').textContent = progressText();
  }

  let drawn = '';
  function render() {
    const body = document.getElementById('bulkBody');
    if (!body) return;
    if (!space && window.ERP.SupabaseSync.hasEngine()) loadSpace();
    const inner = {
      idle: idleHtml,
      reading: idleHtml,
      ready: readyHtml,
      running: () => `
        <section class="card bulk-space">
          <div class="space-line"><strong>${progress.light ? 'Deixando as fotos leves' : 'Subindo'}</strong><span id="bulkProgress">${progressText()}</span></div>
          <div class="space-bar"><span style="width:${progress.total ? progress.done / progress.total * 100 : 0}%"></span></div>
          <p class="form-hint">Deixe esta tela aberta até terminar. Se cair a internet, é só soltar a mesma pasta de novo.</p>
        </section>`,
      done: () => `
        <section class="card bulk-space">
          <div class="space-line"><strong>${progress.failed.length ? 'Terminou, com avisos' : (progress.light ? 'Fotos leves' : 'Tudo no ar')}</strong><span>${progressText()}</span></div>
          ${progress.created || progress.updated ? `<p class="form-hint">${plural(progress.created, 'produto criado', 'produtos criados')} · ${plural(progress.updated, 'atualizado', 'atualizados')}</p>` : ''}
          ${progress.failed.length ? `<ul class="ask-list">${progress.failed.slice(0, 30).map((text) => `<li>${esc(text)}</li>`).join('')}</ul>` : ''}
          <div class="drop-actions"><button type="button" class="btn btn-primary" data-bulk-cancel>Subir mais</button><button type="button" class="btn btn-ghost" data-nav="products">Ver produtos</button></div>
        </section>`
    }[phase]();
    const html = `
      <div class="page-head">
        <div><p class="kicker">Catálogo</p><h1>Subir em lote</h1><p class="page-sub">Produtos e fotos de uma vez só. A original fica no Drive e o ERP guarda uma cópia leve.</p></div>
        <div class="head-actions"><button type="button" class="btn btn-ghost" data-nav="products">Voltar aos produtos</button></div>
      </div>
      ${inner}`;
    // Sem novidade, não redesenha: trocar o botão com a janela de arquivos aberta perderia a escolha.
    if (html === drawn && body.firstChild) return;
    drawn = html;
    body.innerHTML = html;
  }

  function downloadModel() {
    const csv = '\uFEFFnome;sku;custo;estoque;estoque minimo;preco;codigo de barras;peso;medidas\r\n';
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    link.download = 'the3dig-produtos.csv';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 2000);
  }

  async function pick(group) {
    const product = await window.ERP.Dialog.pickProduct({ title: 'De qual produto são estas fotos?', message: group.name || 'Fotos soltas', like: group.name });
    if (!product) return;
    group.target = { type: 'product', sku: product.sku };
    group.guess = false;
    refreshGroup(group);
    render();
  }

  function bind() {
    const body = document.getElementById('bulkBody');
    body.addEventListener('click', (event) => {
      const at = (name) => {
        const node = event.target.closest(`[data-bulk-${name}]`);
        return node ? node.getAttribute(`data-bulk-${name}`) : null;
      };
      const group = (value) => plan.groups[Number(value)];
      if (at('run') !== null) run();
      else if (at('cancel') !== null) { phase = 'idle'; plan = null; render(); }
      else if (at('model') !== null) downloadModel();
      else if (at('lighten') !== null) lightenAll();
      else if (at('pick') !== null) pick(group(at('pick')));
      else if (at('create') !== null) {
        const target = group(at('create'));
        const name = target.name || 'Produto novo';
        target.target = { type: 'new', sku: takeSku(name, taken), name };
        target.guess = false;
        refreshGroup(target);
        render();
      } else if (at('skip') !== null) {
        const target = group(at('skip'));
        target.target = { type: 'skip' };
        refreshGroup(target);
        render();
      }
    });
    body.addEventListener('change', (event) => {
      const input = event.target;
      if (input.dataset.bulkFiles !== undefined) read(Array.from(input.files, (file) => fromFile(file)));
      else if (input.dataset.bulkSku !== undefined) {
        const target = plan.groups[Number(input.dataset.bulkSku)].target;
        const sku = input.value.trim().toUpperCase();
        if (!sku || (sku !== target.sku && taken.has(sku))) {
          window.ERP.Toast.warning('Código já usado', `${sku || 'Vazio'}: escolha outro.`);
          input.value = target.sku;
          return;
        }
        taken.delete(target.sku);
        taken.add(sku);
        target.sku = sku;
      } else if (input.dataset.bulkName !== undefined) {
        plan.groups[Number(input.dataset.bulkName)].target.name = input.value.trim() || 'Produto novo';
      }
    });
    body.addEventListener('dragover', (event) => {
      event.preventDefault();
      const zone = document.getElementById('bulkDrop');
      if (zone) zone.classList.add('is-over');
    });
    body.addEventListener('dragleave', () => {
      const zone = document.getElementById('bulkDrop');
      if (zone) zone.classList.remove('is-over');
    });
    body.addEventListener('drop', async (event) => {
      event.preventDefault();
      if (phase === 'idle' || phase === 'done') read(await fromDrop(event.dataTransfer.items));
    });
    window.addEventListener('beforeunload', (event) => { if (phase === 'running') event.preventDefault(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();

  window.ERP.Bulk = { render, read, groupFiles, choosePhotos, suggestSku, rowSku, usedSkus, similar };
})();
