/* The3dig ERP — controle de mídia do produto (fotos, vídeo, pasta no Google Drive). */
(function () {
  'use strict';

  const { Store, utils } = window.ERP;
  const $ = (id) => document.getElementById(id);
  const esc = (v) => utils.escapeHtml(v);

  function currentDraft() {
    return {
      sku: ($('productSku').value || '').trim() || 'SKU',
      name: ($('productName').value || '').trim() || 'Nome do produto'
    };
  }

  function read() {
    return Store.normalizeMedia({
      status: $('mediaStatus').value,
      photos: Number($('mediaPhotos').value || 0),
      video: $('mediaVideo').checked,
      coverWhite: $('mediaCoverWhite').checked,
      lifestyle: $('mediaLifestyle').checked,
      infographic: $('mediaInfographic').checked,
      driveUrl: $('mediaDriveUrl').value,
      note: $('mediaNote').value
    });
  }

  function refresh() {
    const media = read();
    $('mediaFolderName').textContent = Store.mediaFolderName(currentDraft());
    const open = $('mediaDriveOpen');
    open.hidden = !media.driveUrl;
    if (media.driveUrl) open.href = media.driveUrl;
    const gaps = Store.mediaGaps({ media });
    $('mediaGaps').textContent = gaps.length ? `Falta para um anúncio completo: ${gaps.join(', ')}.` : 'Mídia completa para anunciar.';
  }

  function fill(product) {
    const m = Store.normalizeMedia(product && product.media);
    $('mediaStatus').value = m.status;
    $('mediaPhotos').value = m.photos || '';
    $('mediaVideo').checked = m.video;
    $('mediaCoverWhite').checked = m.coverWhite;
    $('mediaLifestyle').checked = m.lifestyle;
    $('mediaInfographic').checked = m.infographic;
    $('mediaDriveUrl').value = m.driveUrl;
    $('mediaNote').value = m.note;
    refresh();
  }

  function badge(product) {
    const m = Store.normalizeMedia(product.media);
    const tone = m.status === 'pronto' ? 'tone-green' : m.status === 'produzindo' ? 'tone-amber' : 'tone-gray';
    const parts = [`${m.photos} foto${m.photos === 1 ? '' : 's'}`];
    if (m.video) parts.push('vídeo');
    const link = m.driveUrl
      ? ` <a class="media-drive" href="${esc(m.driveUrl)}" target="_blank" rel="noopener" title="Abrir pasta no Drive">Drive ↗</a>`
      : '';
    return `<span class="media-badge"><span class="status-pill ${tone}" title="${esc(Store.MEDIA_STATUS[m.status])}"><span class="dot"></span>Mídia: ${esc(parts.join(' · '))}</span>${link}</span>`;
  }

  function bind() {
    const panel = document.querySelector('[data-product-panel="media"]');
    if (!panel) return;
    panel.addEventListener('input', refresh);
    panel.addEventListener('change', refresh);
    ['productSku', 'productName'].forEach((id) => $(id).addEventListener('input', refresh));
    $('mediaFolderCopy').addEventListener('click', async () => {
      const text = $('mediaFolderName').textContent;
      try {
        await navigator.clipboard.writeText(text);
        window.ERP.Toast.info('Nome copiado', text);
      } catch (error) {
        window.prompt('Copie o nome da pasta:', text);
      }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();

  window.ERP.Media = { read, fill, badge };
})();
