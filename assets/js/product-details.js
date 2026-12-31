/* The3dig ERP — janela do produto: situação, kit, fotos e ficha técnica. */
(function () {
  'use strict';

  const { Store, utils, Toast, Dialog, Photos, Thumb, SupabaseSync } = window.ERP;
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

  /* ------------------------------- fotos ------------------------------- */

  function photoTile(item) {
    const cover = item.url === loaded.photoUrl;
    const address = esc(item.url);
    return `
      <figure class="photo-tile ${cover ? 'is-cover' : ''}">
        <a href="${address}" target="_blank" rel="noopener" title="Ver grande"><img src="${esc(Photos.small(item.url))}" alt="" loading="lazy" crossorigin="anonymous"></a>
        ${cover ? '<span class="photo-flag">Capa</span>' : ''}
        <figcaption>
          ${cover ? '' : `<button type="button" class="icon-btn" data-photo-cover="${address}" title="Usar como capa" aria-label="Usar como capa"><svg class="icon"><use href="#i-star"/></svg></button>`}
          <button type="button" class="icon-btn danger" data-photo-remove="${address}" title="Tirar a foto" aria-label="Tirar a foto"><svg class="icon"><use href="#i-trash"/></svg></button>
        </figcaption>
      </figure>`;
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
    const listing = loaded.media.filter((item) => Photos.isImage(item) && item.kind !== 'originais');
    const originals = loaded.media.filter((item) => Photos.isImage(item) && item.kind === 'originais');
    const videos = loaded.media.filter(Photos.isVideo);
    box.innerHTML = `
      <div class="photo-head">
        <p class="form-hint">${listing.length ? 'A capa é a foto que aparece primeiro nas lojas.' : 'Nenhuma foto de anúncio ainda.'}</p>
        <label class="btn btn-primary btn-sm">
          <svg class="icon"><use href="#i-plus"/></svg><span data-photo-label>Colocar fotos</span>
          <input type="file" accept="image/*" multiple hidden data-photo-files>
        </label>
      </div>
      <div class="photo-grid">${listing.map(photoTile).join('')}</div>
      ${originals.length ? `<p class="modal-section-label">Fotos originais</p><div class="photo-grid">${originals.map(photoTile).join('')}</div>` : ''}
      ${videos.length ? `<p class="modal-section-label">Vídeos</p><ul class="video-list">${videos.map((item) => (
        `<li><a href="${esc(item.url)}" target="_blank" rel="noopener">${esc(item.filename || 'Vídeo')}</a></li>`)).join('')}</ul>` : ''}`;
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

  async function addPhotos(files) {
    const list = Array.from(files).filter((file) => /^image\//.test(file.type) || /\.(jpe?g|png|webp|heic)$/i.test(file.name));
    if (!list.length) return;
    const target = product;
    const label = $('photoBox').querySelector('[data-photo-label]');
    try {
      const result = await Photos.add(target, list, (done, total) => {
        if (label.isConnected) label.textContent = `Subindo ${done} de ${total}…`;
      });
      if (result.failed.length) Toast.warning('Nem todas subiram', result.failed.slice(0, 3).join(' · '), 10000);
      else Toast.success('Fotos no ar', `${result.added} em ${target.name}.`);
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
      title: 'Tirar esta foto?',
      message: 'Ela sai do ERP. Se a original está no Drive, continua lá.',
      confirmLabel: 'Tirar',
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
      } else if (input.dataset.photoFiles !== undefined) addPhotos(input.files);
    });
    // Soltar fotos em cima da aba também vale.
    const drop = $('photoBox');
    drop.addEventListener('dragover', (event) => event.preventDefault());
    drop.addEventListener('drop', (event) => {
      event.preventDefault();
      if (product && loaded) addPhotos(event.dataTransfer.files);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();

  window.ERP.ProductDetails = { fill, show, read, saveSheet, sendSheets, validEan };
})();
