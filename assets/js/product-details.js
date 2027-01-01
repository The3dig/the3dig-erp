/* The3dig ERP — janela do produto: situação, kit, lojas, fotos, vídeo e ficha técnica. */
(function () {
  'use strict';

  const { Store, utils, Toast, Dialog, Photos, Marks, Thumb, SupabaseSync } = window.ERP;
  const esc = (v) => utils.escapeHtml(v);
  const $ = (id) => document.getElementById(id);

  let product = null;  // produto aberto (null = novo)
  let kit = null;      // null = não é kit
  let loaded = null;   // fotos e ficha, lidas do banco quando a aba abre
  let opening = 0;     // troca de produto no meio da leitura descarta a resposta antiga

  /* --------------------------- situação e kit --------------------------- */

  function renderSituation() {
    const select = $('productSituation');
    const current = product ? product.situation : 'ativo';
    select.innerHTML = Store.SITUATIONS.map((item) => (
      `<option value="${item.id}" ${item.id === current ? 'selected' : ''}>${esc(item.label)}</option>`
    )).join('');
    hintSituation();
  }

  function hintSituation() {
    const chosen = Store.SITUATIONS.find((item) => item.id === $('productSituation').value);
    $('productSituationHint').textContent = chosen.id === 'ativo'
      ? chosen.hint
      : `${chosen.hint}. As lojas ligadas passam a mostrar 0.`;
  }

  function renderKit() {
    $('productStockRow').hidden = Boolean(kit);
    const parts = (kit || []).map((part, index) => {
      const item = Store.findBySku(part.sku);
      return `
        <div class="kit-part">
          ${item ? Thumb(item) : ''}
          <span class="pick-name"><strong>${esc(item ? item.name : 'Produto não encontrado')}</strong><span>${esc(part.sku)}</span></span>
          <input type="number" min="1" step="1" value="${part.qty}" data-kit-qty="${index}" aria-label="Quantidade de ${esc(part.sku)} no kit">
          <button type="button" class="icon-btn danger" data-kit-remove="${index}" aria-label="Tirar ${esc(part.sku)} do kit"><svg class="icon"><use href="#i-trash"/></svg></button>
        </div>`;
    }).join('');
    $('kitBox').innerHTML = `
      <label class="check-line"><input type="checkbox" id="kitToggle" ${kit ? 'checked' : ''}><span>É um kit, montado com outros produtos</span></label>
      ${kit ? `
        <div class="kit-parts">${parts || '<p class="form-hint">Escolha os produtos que vão dentro.</p>'}</div>
        <button type="button" class="btn btn-soft btn-sm" data-kit-add><svg class="icon"><use href="#i-plus"/></svg>Colocar produto no kit</button>
        <p class="form-hint">O kit não tem estoque próprio: vendeu o kit, baixa o que vai dentro.</p>` : ''}`;
  }

  async function addKitPart() {
    const picked = await Dialog.pickProduct({
      title: 'O que vai dentro do kit?',
      filter: (item) => !Store.isKit(item) && (!product || item.id !== product.id) && !kit.some((part) => part.sku === item.sku)
    });
    if (!picked) return;
    kit.push({ sku: picked.sku, qty: 1 });
    renderKit();
  }

  /* ------------------------------- lojas ------------------------------- */

  function renderStores() {
    $('storesBox').innerHTML = product
      ? Marks.rows(product)
      : '<p class="form-hint">Salve o produto primeiro. Depois é só abrir de novo e ver como está em cada loja.</p>';
  }

  /* ------------------------------- fotos ------------------------------- */

  const photoButton = (action, address, icon, label, tone) => (
    `<button type="button" class="icon-btn ${tone || ''}" data-photo-${action}="${address}" title="${label}" aria-label="${label}"><svg class="icon"><use href="#${icon}"/></svg></button>`
  );

  /** Foto que vale sai do anúncio sem ser apagada. Apagar de vez, só a que já está guardada ou a que a pessoa tirou. */
  function photoTile(item) {
    const role = Photos.roleOf(item);
    const cover = item.url === loaded.photoUrl;
    const address = esc(item.url);
    const actions = {
      ready: [cover ? '' : photoButton('cover', address, 'i-star', 'Usar como capa'), photoButton('keep', address, 'i-x', 'Não usar no anúncio')],
      waiting: [photoButton('use', address, 'i-check', 'Vale para o anúncio'), photoButton('keep', address, 'i-x', 'Não usar no anúncio')],
      originals: [photoButton('remove', address, 'i-trash', 'Apagar', 'danger')],
      kept: [photoButton('use', address, 'i-check', 'Voltar a usar no anúncio'), photoButton('remove', address, 'i-trash', 'Apagar', 'danger')]
    }[role];
    return `
      <figure class="photo-tile ${cover ? 'is-cover' : ''}">
        <a href="${address}" target="_blank" rel="noopener" title="Ver grande"><img src="${esc(Photos.small(item.url))}" alt="" loading="lazy" crossorigin="anonymous"></a>
        ${cover ? '<span class="photo-flag">Capa</span>' : ''}
        <figcaption>${actions.join('')}</figcaption>
      </figure>`;
  }

  function videoRow(item) {
    const address = esc(item.url);
    const name = item.filename || 'Vídeo';
    return `
      <li>
        <a href="${address}" target="_blank" rel="noopener">${esc(name)}</a>
        <a class="btn btn-soft btn-sm" href="${address}?download=${esc(encodeURIComponent(name))}"><svg class="icon"><use href="#i-download"/></svg>Baixar</a>
        ${item.kind === 'guardadas'
          ? photoButton('use', address, 'i-check', 'Voltar a usar') + photoButton('remove', address, 'i-trash', 'Apagar', 'danger')
          : photoButton('keep', address, 'i-x', 'Não usar este vídeo')}
      </li>`;
  }

  const sendButton = (kind, label, accept, tone) => `
    <label class="btn ${tone} btn-sm">
      <svg class="icon"><use href="#i-plus"/></svg><span data-photo-label="${kind}">${label}</span>
      <input type="file" accept="${accept}" multiple hidden data-photo-files="${kind}">
    </label>`;

  function photoStatus(has) {
    if (has.ready.length) {
      return ['is-ok', 'i-check', `Fotos prontas: ${has.ready.length === 1 ? '1 vale' : `${has.ready.length} valem`} para todas as lojas. Não precisa refazer.`];
    }
    if (has.waiting.length) return ['is-wait', 'i-clock', 'Falta conferir: marque as que valem para o anúncio.'];
    if (has.originals.length) return ['is-wait', 'i-clock', 'As suas fotos já chegaram. Falta fazer as do anúncio.'];
    return ['is-no', 'i-image', 'Nenhuma foto ainda. Mande as que você tirou: frente, verso com o código de barras e o produto fora da embalagem.'];
  }

  function renderPhotos() {
    const box = $('photoBox');
    if (!product) {
      box.innerHTML = '<p class="form-hint">Salve o produto primeiro. Depois é só abrir de novo e colocar as fotos.</p>';
      return;
    }
    if (!loaded) {
      box.innerHTML = '<p class="form-hint">Buscando as fotos…</p>';
      return;
    }
    if (loaded.error) {
      box.innerHTML = `<p class="form-error">${esc(loaded.error)}</p>`;
      return;
    }
    const has = { ready: [], waiting: [], originals: [], kept: [], video: [] };
    loaded.media.forEach((item) => {
      if (Photos.isVideo(item) || Photos.isImage(item)) has[Photos.roleOf(item)].push(item);
    });
    const keptPhotos = has.kept.filter((item) => !Photos.isVideo(item));
    const keptVideos = has.kept.filter(Photos.isVideo);
    const [tone, icon, text] = photoStatus(has);
    const grid = (title, items) => (items.length ? `<p class="modal-section-label">${title}</p><div class="photo-grid">${items.map(photoTile).join('')}</div>` : '');
    const fresh = !has.ready.length && !has.waiting.length && !has.originals.length;
    box.innerHTML = `
      <p class="photo-status ${tone}"><svg class="icon"><use href="#${icon}"/></svg><span>${esc(text)}</span></p>
      <div class="photo-send">
        ${sendButton('originais', 'Mandar fotos que eu tirei', 'image/*', fresh ? 'btn-primary' : 'btn-soft')}
        ${sendButton('selecionadas', 'Colocar foto ou vídeo pronto', 'image/*,video/*', 'btn-ghost')}
      </div>
      ${has.ready.length ? `<div class="photo-grid">${has.ready.map(photoTile).join('')}</div>` : ''}
      ${grid('Para conferir', has.waiting)}
      ${has.video.length ? `<p class="modal-section-label">Vídeo</p><ul class="video-list">${has.video.map(videoRow).join('')}</ul>` : ''}
      ${grid('Fotos que você tirou', has.originals)}
      ${has.kept.length ? `<details class="photo-kept"><summary>Guardadas, não usar (${has.kept.length})</summary>
        ${keptPhotos.length ? `<div class="photo-grid">${keptPhotos.map(photoTile).join('')}</div>` : ''}
        ${keptVideos.length ? `<ul class="video-list">${keptVideos.map(videoRow).join('')}</ul>` : ''}</details>` : ''}`;
  }

  async function reload() {
    const mine = opening;
    let next;
    try {
      next = await Photos.load(product.id);
    } catch (error) {
      next = { error: 'Não deu para buscar as fotos agora. Confira a internet e abra de novo.' };
    }
    if (mine !== opening) return;
    loaded = next;
    renderPhotos();
    renderSheet();
  }

  async function addPhotos(files, kind) {
    const list = Array.from(files).filter((file) => /^(image|video)\//.test(file.type) || /\.(jpe?g|png|webp|heic|mp4|m4v|mov|webm)$/i.test(file.name));
    if (!list.length) return;
    const target = product;
    const label = $('photoBox').querySelector(`[data-photo-label="${kind}"]`);
    try {
      const result = await Photos.add(target, list, kind, (done, total) => {
        if (label && label.isConnected) label.textContent = `Subindo ${done} de ${total}…`;
      });
      if (result.failed.length) Toast.warning('Nem todas subiram', result.failed.slice(0, 3).join(' · '), 10000);
      else Toast.success(kind === 'originais' ? 'Fotos recebidas' : 'No ar', `${result.added} em ${target.name}.`);
      window.ERP.App.renderAll();
    } catch (error) {
      Toast.danger('As fotos não subiram', error.message, 9000);
    }
    if (product === target) await reload();
  }

  async function changePhoto(task) {
    const target = product;
    try {
      await task(target);
      window.ERP.App.renderAll();
    } catch (error) {
      Toast.danger('Não deu para mudar a foto', error.message, 9000);
    }
    if (product === target) await reload();
  }

  async function removePhoto(item) {
    const answer = await Dialog.confirm({
      title: Photos.isVideo(item) ? 'Apagar este vídeo?' : 'Apagar esta foto?',
      message: 'Sai do ERP e não dá para desfazer. A cópia que você tiver no Drive ou no celular continua lá.',
      confirmLabel: 'Apagar',
      tone: 'danger'
    });
    if (answer) await changePhoto((target) => Photos.remove(target, item));
  }

  /* ---------------------------- ficha técnica ---------------------------- */

  const SHEET = [
    ['ean', 'Código de barras (EAN)', 'numeric'],
    ['weight_g', 'Peso com a embalagem (g)', 'numeric'],
    ['dimensions', 'Medidas da embalagem (cm)', 'text'],
    ['ncm', 'NCM (nota fiscal)', 'numeric']
  ];
  const HIDDEN = ['source']; // de onde veio a ficha: guardado, mas não é para editar

  const labelOf = (key) => {
    const text = key.replace(/_/g, ' ');
    return text.charAt(0).toUpperCase() + text.slice(1);
  };

  function renderSheet() {
    const box = $('sheetBox');
    if (product && !loaded) {
      box.innerHTML = '<p class="form-hint">Buscando a ficha…</p>';
      return;
    }
    if (loaded && loaded.error) {
      box.innerHTML = `<p class="form-error">${esc(loaded.error)}</p>`;
      return;
    }
    const sheet = loaded ? loaded.packaging : {};
    const known = SHEET.map(([key]) => key).concat('notes', HIDDEN);
    const others = Object.keys(sheet).filter((key) => !known.includes(key) && ['string', 'number'].includes(typeof sheet[key]));
    const field = ([key, label, mode]) => `
      <label class="field"><span>${esc(label)}</span>
        <input type="text" inputmode="${mode}" maxlength="300" data-sheet="${esc(key)}" value="${esc(sheet[key] == null ? '' : sheet[key])}" autocomplete="off">
      </label>`;
    box.innerHTML = `
      <div class="field-row">${field(SHEET[0])}${field(SHEET[3])}</div>
      <div class="field-row">${field(SHEET[1])}${field(SHEET[2])}</div>
      ${others.length ? `<div class="field-row">${others.map((key) => field([key, labelOf(key), 'text'])).join('')}</div>` : ''}
      <label class="field"><span>Observações</span>
        <textarea rows="4" maxlength="2000" data-sheet="notes" placeholder="Voltagem, garantia, o que não pode dizer no anúncio…">${esc(sheet.notes || '')}</textarea>
      </label>`;
  }

  /** Código de barras de verdade: o último número confere os outros. */
  function validEan(text) {
    if (!/^(\d{8}|\d{12,14})$/.test(text)) return false;
    const digits = text.split('').map(Number);
    const check = digits.pop();
    const sum = digits.reverse().reduce((total, digit, index) => total + digit * (index % 2 ? 1 : 3), 0);
    return (10 - (sum % 10)) % 10 === check;
  }

  function readSheet() {
    if (product && (!loaded || loaded.error)) return null; // não chegou a ler: não mexe
    const before = loaded ? loaded.packaging : {};
    const next = { ...before };
    let changed = false;
    $('sheetBox').querySelectorAll('[data-sheet]').forEach((input) => {
      const key = input.dataset.sheet;
      const value = input.value.trim();
      if (value === String(before[key] == null ? '' : before[key]).trim()) return;
      changed = true;
      if (value) next[key] = value;
      else delete next[key];
    });
    return changed ? next : null;
  }

  /* ------------------------------- janela ------------------------------- */

  function fill(next) {
    opening += 1;
    product = next || null;
    kit = product && Store.isKit(product) ? product.kit.map((part) => ({ ...part })) : null;
    loaded = null;
    renderSituation();
    renderKit();
    renderStores();
    renderPhotos();
    renderSheet();
  }

  function show(tab) {
    if (product && !loaded && (tab === 'photos' || tab === 'sheet')) reload();
  }

  function read() {
    return {
      situation: $('productSituation').value,
      kit: kit || [],
      emptyKit: Boolean(kit && !kit.length),
      packaging: readSheet()
    };
  }

  /* A ficha não vai junto com o cadastro: é gravada na hora, só no produto que mudou. */

  async function saveSheet(target, packaging) {
    const ean = String(packaging.ean || '');
    if (ean && !validEan(ean)) {
      Toast.warning('Confira o código de barras', `${ean} não é um código válido: pode ter um número trocado.`, 9000);
    }
    Store.setProductSheet(target.id, { packaging });
    try {
      await SupabaseSync.flush(); // produto novo precisa existir no banco antes
      await SupabaseSync.request(`products?id=eq.${encodeURIComponent(target.id)}`, {
        method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ packaging })
      });
    } catch (error) {
      Toast.danger('A ficha não foi salva', `${target.name}: abra o produto e salve de novo quando a internet voltar.`, 10000);
    }
  }

  /** Fichas que vieram na planilha: [{ sku, packaging }]. */
  async function sendSheets(items) {
    const list = items.filter((item) => item.packaging && Object.keys(item.packaging).length)
      .map((item) => ({ sku: item.sku, packaging: item.packaging }));
    if (!list.length) return;
    try {
      await SupabaseSync.flush();
      for (let from = 0; from < list.length; from += 500) {
        await SupabaseSync.request('rpc/merge_product_sheets', {
          method: 'POST', body: JSON.stringify({ p_items: list.slice(from, from + 500) })
        });
      }
    } catch (error) {
      Toast.danger('Código de barras e medidas não subiram', 'Os produtos entraram. Importe a planilha de novo para mandar o resto.', 10000);
    }
  }

  function bind() {
    const form = $('productForm');
    form.addEventListener('click', (event) => {
      const at = (selector) => event.target.closest(selector);
      const find = (address) => loaded.media.find((item) => item.url === address);
      if (at('[data-kit-add]')) addKitPart();
      else if (at('[data-kit-remove]')) {
        kit.splice(Number(at('[data-kit-remove]').dataset.kitRemove), 1);
        renderKit();
      } else if (at('[data-photo-cover]')) {
        const item = find(at('[data-photo-cover]').dataset.photoCover);
        changePhoto((target) => Photos.setCover(target, item));
      } else if (at('[data-photo-use]')) {
        const item = find(at('[data-photo-use]').dataset.photoUse);
        changePhoto((target) => Photos.setKind(target, item, Photos.isVideo(item) ? 'videos' : 'selecionadas'));
      } else if (at('[data-photo-keep]')) {
        const item = find(at('[data-photo-keep]').dataset.photoKeep);
        changePhoto((target) => Photos.setKind(target, item, 'guardadas'));
      } else if (at('[data-photo-remove]')) removePhoto(find(at('[data-photo-remove]').dataset.photoRemove));
    });
    form.addEventListener('change', (event) => {
      const input = event.target;
      if (input.id === 'productSituation') hintSituation();
      else if (input.id === 'kitToggle') {
        kit = input.checked ? [] : null;
        renderKit();
      } else if (input.dataset.kitQty !== undefined) {
        kit[Number(input.dataset.kitQty)].qty = Math.max(1, Math.floor(Number(input.value)) || 1);
      } else if (input.dataset.photoFiles !== undefined) addPhotos(input.files, input.dataset.photoFiles);
    });
    // Soltar fotos em cima da aba também vale.
    const drop = $('photoBox');
    drop.addEventListener('dragover', (event) => event.preventDefault());
    drop.addEventListener('drop', (event) => {
      event.preventDefault();
      if (product && loaded) addPhotos(event.dataTransfer.files, 'originais');
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();

  window.ERP.ProductDetails = { fill, show, read, renderStores, saveSheet, sendSheets, validEan };
})();
