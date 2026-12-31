/* The3dig ERP — fotos dos produtos.
 * A foto original mora no Drive. No ERP entra uma cópia leve (serve para todas as lojas) e uma
 * miniatura (listas e celular): assim cabem mais de mil produtos no espaço grátis do banco. */
(function () {
  'use strict';

  const BUCKET = 'product-media';
  const BIG = 1200;   // lado maior da cópia leve, em pixels
  const SMALL = 320;  // lado maior da miniatura
  const HEAVY = 400 * 1024;
  const SPACE = 1024 * 1024 * 1024; // grátis no Supabase

  const Store = () => window.ERP.Store;
  const Sync = () => window.ERP.SupabaseSync;

  /* As duas cópias só diferem no final do nome: …-g.jpg (grande) e …-p.jpg (pequena). */
  const small = (address) => String(address || '').replace(/-g\.jpg(?=$|\?)/, '-p.jpg');

  const isImage = (item) => /^image\//.test(item.mime || '') || /\.(jpe?g|png|webp|gif)(\?|$)/i.test(item.url || '');
  const isVideo = (item) => item.kind === 'videos' || /^video\//.test(item.mime || '');
  /** Foto antiga, que subiu do tamanho original. */
  const isHeavy = (item) => isImage(item) && !/-g\.jpg$/.test(item.storagePath || '') && (item.size == null || item.size > HEAVY);

  /* ------------------------- preparar a foto ------------------------- */

  async function decode(blob) {
    const address = URL.createObjectURL(blob);
    const image = new Image();
    image.src = address;
    try {
      await image.decode();
      return image;
    } catch (error) {
      throw new Error('Este arquivo não abre como foto aqui. Use JPG, PNG ou WebP.');
    } finally {
      URL.revokeObjectURL(address);
    }
  }

  function draw(source, width, height, limit) {
    const scale = Math.min(1, limit / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; // PNG transparente ficaria preto em JPG
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  const toJpeg = (canvas, quality) => new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('O navegador não conseguiu gravar a foto.'))), 'image/jpeg', quality);
  });

  async function fingerprint(blob) {
    const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return Array.from(new Uint8Array(digest).slice(0, 8), (byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  /** Foto de qualquer tamanho → cópia leve + miniatura. */
  async function prepare(blob) {
    const image = await decode(blob);
    const big = draw(image, image.naturalWidth, image.naturalHeight, BIG);
    const mini = draw(big, big.width, big.height, SMALL);
    let bigBlob = await toJpeg(big, 0.84);
    if (bigBlob.size > 260 * 1024) bigBlob = await toJpeg(big, 0.74);
    return { hash: await fingerprint(blob), big: bigBlob, mini: await toJpeg(mini, 0.72), width: big.width, height: big.height };
  }

  /* --------------------------- guardar --------------------------- */

  const folder = (sku) => `produtos/${String(sku).trim().replace(/[^A-Za-z0-9._-]+/g, '_')}`;

  /** Sobe as duas cópias e devolve o registro da foto (ainda não ligado ao produto). */
  async function upload(sku, blob, name, extra) {
    const ready = await prepare(blob);
    const path = `${folder(sku)}/${ready.hash}-g.jpg`;
    const [address] = await Promise.all([
      Sync().uploadFile(BUCKET, path, ready.big),
      Sync().uploadFile(BUCKET, small(path), ready.mini)
    ]);
    return {
      url: address,
      kind: 'anuncios',
      mime: 'image/jpeg',
      size: ready.big.size + ready.mini.size,
      filename: String(name || 'foto.jpg').slice(0, 120),
      source: blob.size, // tamanho do arquivo original: junto com o nome, evita subir a mesma foto duas vezes
      storagePath: path,
      width: ready.width,
      height: ready.height,
      ...(extra || {})
    };
  }

  /** Liga as fotos ao produto. O banco junta com o que já existe, então dois aparelhos não se atropelam. */
  async function attach(sku, items) {
    const result = await Sync().request('rpc/add_product_media', {
      method: 'POST', body: JSON.stringify({ p_sku: sku, p_items: items })
    });
    const product = Store().findBySku(sku);
    if (product && result && result.photo_url && product.photoUrl !== result.photo_url) {
      Store().setProductSheet(product.id, { photoUrl: result.photo_url });
    }
    return result;
  }

  /** Produto + arquivos escolhidos → fotos no ERP. onStep(prontas, total). */
  async function add(product, files, onStep) {
    const items = [];
    const failed = [];
    for (const file of files) {
      try {
        items.push(await upload(product.sku, file, file.name));
      } catch (error) {
        failed.push(`${file.name}: ${error.message}`);
      }
      if (onStep) onStep(items.length + failed.length, files.length);
    }
    if (items.length) await attach(product.sku, items);
    return { added: items.length, failed };
  }

  async function load(productId) {
    const rows = await Sync().request(`products?select=media,packaging,photo_url&id=eq.${encodeURIComponent(productId)}`, { method: 'GET' });
    const row = (rows && rows[0]) || {};
    return {
      media: Array.isArray(row.media) ? row.media.filter((item) => item && item.url) : [],
      packaging: row.packaging && typeof row.packaging === 'object' ? row.packaging : {},
      photoUrl: row.photo_url || ''
    };
  }

  async function saveMedia(product, media, cover) {
    await Sync().request(`products?id=eq.${encodeURIComponent(product.id)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ media, photo_url: cover || null })
    });
    Store().setProductSheet(product.id, { photoUrl: cover || '' });
  }

  async function setCover(product, item) {
    const { media } = await load(product.id);
    const rest = media.filter((other) => other.url !== item.url);
    await saveMedia(product, [item, ...rest], item.url);
  }

  /** Tira a foto do produto e apaga as cópias do banco (a original continua no Drive). */
  async function remove(product, item) {
    const { media, photoUrl } = await load(product.id);
    const rest = media.filter((other) => other.url !== item.url);
    const next = rest.find((other) => isImage(other) && other.kind !== 'originais') || rest.find(isImage);
    await saveMedia(product, rest, photoUrl === item.url ? (next && next.url) : photoUrl);
    if (item.storagePath) await erase([item.storagePath]);
  }

  async function erase(paths) {
    const all = paths.concat(paths.filter((path) => small(path) !== path).map(small));
    const { url, key } = Sync().config();
    const token = await window.ERP.Auth.getAccessToken();
    const response = await fetch(`${url}/storage/v1/object/${BUCKET}`, {
      method: 'DELETE',
      headers: { apikey: key, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefixes: all })
    });
    if (!response.ok) throw new Error('A foto saiu do produto, mas o arquivo continuou ocupando espaço no banco.');
  }

  /* --------------------------- espaço --------------------------- */

  /** Quanto as fotos ocupam: { bytes, files, heavy, heavyBytes, limit }. */
  async function space() {
    const result = await Sync().request('rpc/photo_space', { method: 'POST', body: '{}' });
    return { ...result, limit: SPACE };
  }

  /** Troca as fotos pesadas do produto por cópias leves, na mesma ordem. Devolve os bytes liberados. */
  async function lighten(product, onStep) {
    const before = await load(product.id);
    const swapped = new Map();
    for (const item of before.media.filter(isHeavy)) {
      const response = await fetch(item.url);
      if (!response.ok) continue;
      const light = await upload(product.sku, await response.blob(), item.filename, { kind: item.kind });
      if (item.drivePath) light.drivePath = item.drivePath;
      swapped.set(item.url, { old: item, light });
      if (onStep) onStep();
    }
    if (!swapped.size) return 0;
    // Lê de novo: outra pessoa pode ter mexido enquanto as fotos subiam.
    const now = await load(product.id);
    const media = now.media.map((item) => (swapped.has(item.url) ? swapped.get(item.url).light : item));
    const cover = swapped.has(now.photoUrl) ? swapped.get(now.photoUrl).light.url : now.photoUrl;
    await saveMedia(product, media, cover);
    const old = Array.from(swapped.values());
    await erase(old.map((pair) => pair.old.storagePath).filter(Boolean));
    return old.reduce((sum, pair) => sum + (pair.old.size || 0) - pair.light.size, 0);
  }

  window.ERP = window.ERP || {};
  window.ERP.Photos = {
    small, isImage, isVideo, isHeavy, prepare, upload, attach, add, load, setCover, remove, space, lighten
  };
})();
