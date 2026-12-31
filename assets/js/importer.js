/* =========================================================
   The3dig ERP — importação de planilhas
   Aceita CSV, TSV (colar do Google Sheets) e arquivos .txt
   ========================================================= */
(function () {
  'use strict';

  const { utils, MARKETPLACES, SALES_CHANNELS, DEFAULT_CHANNEL } = window.ERP;

  const HEADER_SYNONYMS = {
    name: ['nome', 'produto', 'nome do produto', 'descricao', 'descricao do produto', 'titulo', 'item'],
    ean: ['ean', 'gtin', 'codigo de barras', 'cod de barras', 'codigo barras', 'cod barras'],
    sku: ['sku', 'codigo', 'cod', 'referencia', 'ref', 'id'],
    cost: ['custo', 'preco de custo', 'valor de custo', 'custo unitario', 'cost'],
    minStock: ['estoque minimo', 'minimo', 'min', 'min stock', 'qtd minima', 'quantidade minima'],
    stock: ['estoque', 'quantidade', 'qtd', 'quantidade em estoque', 'qtd estoque', 'saldo', 'stock', 'unidades'],
    price: ['preco', 'preco de venda', 'valor', 'valor de venda', 'preco venda', 'sale price'],
    competitionPrice: ['concorrencia', 'preco concorrencia', 'preco do concorrente', 'competitor', 'preco competitor'],
    competitionUrl: ['link concorrencia', 'url concorrencia', 'link do anuncio', 'url do anuncio', 'anuncio', 'url', 'link'],
    channel: ['canal', 'marketplace', 'canal de venda'],
    weight: ['peso', 'peso g', 'peso em gramas', 'peso bruto'],
    dimensions: ['medidas', 'dimensoes', 'medidas da embalagem']
  };

  const POSITIONAL = {
    name: 0,
    sku: 1,
    cost: 2,
    stock: 3,
    price: 4
  };

  function normalizeHeader(value) {
    return String(value == null ? '' : value)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  function detectDelimiter(text) {
    const sample = String(text || '')
      .split(/\r?\n/)
      .filter((line) => line.trim())
      .slice(0, 5)
      .join('\n');
    const candidates = ['\t', ';', ','];
    let best = '\t';
    let bestCount = -1;

    candidates.forEach((delimiter) => {
      let count = 0;
      let inQuotes = false;
      for (let i = 0; i < sample.length; i += 1) {
        const char = sample[i];
        if (char === '"') {
          inQuotes = !inQuotes;
        } else if (!inQuotes && char === delimiter) {
          count += 1;
        }
      }
      if (count > bestCount) {
        best = delimiter;
        bestCount = count;
      }
    });

    return bestCount > 0 ? best : '\t';
  }

  function parseDelimited(text, delimiter) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i += 1) {
      const char = text[i];

      if (inQuotes) {
        if (char === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i += 1;
          } else {
            inQuotes = false;
          }
        } else {
          field += char;
        }
      } else if (char === '"') {
        inQuotes = true;
      } else if (char === delimiter) {
        row.push(field);
        field = '';
      } else if (char === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else if (char !== '\r') {
        field += char;
      }
    }

    row.push(field);
    rows.push(row);

    return rows.filter((cells) => cells.some((cell) => String(cell).trim() !== ''));
  }

  function detectHeaderRow(row) {
    const normalized = row.map(normalizeHeader);
    const map = {};
    const used = new Set();

    Object.keys(HEADER_SYNONYMS).forEach((key) => {
      const synonyms = HEADER_SYNONYMS[key];
      let index = normalized.findIndex((cell, cellIndex) => (
        !used.has(cellIndex) && synonyms.includes(cell)
      ));

      if (index < 0) {
        index = normalized.findIndex((cell, cellIndex) => {
          if (used.has(cellIndex) || !cell) return false;
          return synonyms.some((synonym) => (
            synonym.length >= 4 && cell.includes(synonym)
          ));
        });
      }

      if (index >= 0) {
        map[key] = index;
        used.add(index);
      }
    });

    const detected = map.name != null || map.sku != null;
    return { detected, map, normalized };
  }

  function parseMoney(value) {
    if (typeof value === 'number') return utils.round2(value);
    let text = String(value == null ? '' : value)
      .trim()
      .replace(/R\$/gi, '')
      .replace(/\s/g, '');
    if (!text) return NaN;
    if (text.includes(',')) {
      text = text.replace(/\./g, '').replace(',', '.');
    } else if (/^\d{1,3}(\.\d{3})+$/.test(text)) {
      text = text.replace(/\./g, '');
    }
    const number = Number(text);
    return Number.isFinite(number) ? utils.round2(number) : NaN;
  }

  function parseQuantity(value) {
    if (typeof value === 'number') return Math.floor(value);
    let text = String(value == null ? '' : value)
      .trim()
      .toLowerCase()
      .replace(/unidades?|un\.?|pcs?|peças?/g, '')
      .replace(/\s/g, '');
    if (!text) return NaN;
    if (text.includes(',')) {
      text = text.replace(/\./g, '').replace(',', '.');
    } else if (/^\d{1,3}(\.\d{3})+$/.test(text)) {
      text = text.replace(/\./g, '');
    }
    const number = Number(text);
    return Number.isFinite(number) ? Math.floor(number) : NaN;
  }

  function channelFrom(value) {
    const normalized = normalizeHeader(value);
    if (!normalized) return DEFAULT_CHANNEL;
    const market = MARKETPLACES.find((item) => (
      normalizeHeader(item.id) === normalized ||
      normalizeHeader(item.name) === normalized ||
      normalizeHeader(item.short) === normalized
    ));
    return market ? market.id : DEFAULT_CHANNEL;
  }

  /**
   * Texto da planilha → produtos. Célula vazia fica de fora do resultado, para não apagar o que o
   * catálogo já tem. newSku(nome): código para a linha que veio sem.
   */
  function parse(text, options) {
    const newSku = (options && options.newSku) || (() => '');
    const clean = String(text == null ? '' : text).replace(/^\uFEFF/, '').trim();
    if (!clean) {
      throw new Error('Cole os dados da planilha ou escolha um arquivo CSV.');
    }

    const delimiter = detectDelimiter(clean);
    const matrix = parseDelimited(clean, delimiter);
    if (!matrix.length) {
      throw new Error('Nenhuma linha foi encontrada nos dados colados.');
    }

    const headerInfo = detectHeaderRow(matrix[0]);
    if (headerInfo.detected && (headerInfo.map.name == null || headerInfo.map.sku == null)) {
      throw new Error('A primeira linha deve ter as colunas Nome (ou Produto) e SKU. Ajuste o cabeçalho e tente novamente.');
    }

    const start = headerInfo.detected ? 1 : 0;
    const products = [];
    const warnings = [];
    const skipped = [];
    const seen = new Set();

    matrix.slice(start).forEach((row, rowIndex) => {
      if (!row.some((cell) => String(cell).trim() !== '')) return;

      const line = rowIndex + start + 1;
      const get = (key) => {
        const index = headerInfo.detected ? headerInfo.map[key] : POSITIONAL[key];
        return index == null ? '' : row[index];
      };

      const name = String(get('name') == null ? '' : get('name')).trim().slice(0, 90);
      let sku = String(get('sku') == null ? '' : get('sku')).trim().slice(0, 40).toUpperCase();

      if (!name) {
        skipped.push({ line, reason: 'Linha sem nome de produto.' });
        return;
      }

      if (!sku) {
        sku = newSku(name);
        if (!sku) {
          skipped.push({ line, reason: 'Linha sem código (SKU).' });
          return;
        }
        warnings.push(`Linha ${line}: sem código na planilha, usei ${sku}.`);
      }

      if (seen.has(sku)) {
        skipped.push({ line, reason: `SKU duplicado na planilha (${sku}).` });
        return;
      }
      seen.add(sku);

      const cell = (key) => String(get(key) == null ? '' : get(key)).trim();

      const costRaw = get('cost');
      const costParsed = parseMoney(costRaw);
      const cost = Number.isFinite(costParsed) && costParsed >= 0 ? costParsed : 0;
      if (String(costRaw).trim() && !Number.isFinite(costParsed)) {
        warnings.push(`Linha ${line}: custo inválido, usando R$ 0,00.`);
      }

      const stockRaw = get('stock');
      const stockParsed = parseQuantity(stockRaw);
      const stock = Number.isFinite(stockParsed) && stockParsed >= 0 ? stockParsed : 0;
      if (String(stockRaw).trim() && !Number.isFinite(stockParsed)) {
        warnings.push(`Linha ${line}: estoque inválido, usando 0.`);
      }

      const minRaw = get('minStock');
      const minParsed = parseQuantity(minRaw);
      const minStock = Number.isFinite(minParsed) && minParsed >= 0 ? minParsed : 0;

      const priceRaw = get('price');
      const priceParsed = parseMoney(priceRaw);
      const price = Number.isFinite(priceParsed) && priceParsed >= 0 ? priceParsed : null;

      const competitionRaw = get('competitionPrice');
      const competitionParsed = parseMoney(competitionRaw);
      const competitionPrice = Number.isFinite(competitionParsed) && competitionParsed > 0
        ? competitionParsed
        : null;

      const packaging = {};
      const ean = cell('ean').replace(/\D/g, '');
      if (ean) packaging.ean = ean;
      if (cell('weight')) packaging.weight_g = cell('weight').replace(/\s*(g|gramas?)$/i, '');
      if (cell('dimensions')) packaging.dimensions = cell('dimensions').slice(0, 300);

      products.push({
        line,
        name,
        sku,
        cost: cell('cost') ? cost : undefined,
        stock: cell('stock') ? stock : undefined,
        minStock: cell('minStock') ? minStock : undefined,
        price,
        competitionPrice,
        competitionUrl: cell('competitionUrl').slice(0, 500),
        channel: cell('channel') ? channelFrom(get('channel')) : undefined,
        packaging
      });
    });

    return {
      products,
      warnings,
      skipped,
      headerDetected: headerInfo.detected,
      headers: headerInfo.map,
      delimiter: delimiter === '\t' ? 'Tabulação' : delimiter === ';' ? 'Ponto e vírgula' : 'Vírgula'
    };
  }


  const CHANNEL_HINTS = [
    { id: 'whatsapp', re: /whats\s*app|instagram/i },
    { id: 'mercadolivre', re: /mercado\s*livre|\bml\b/i },
    { id: 'shopee', re: /shopee/i },
    { id: 'tiktok', re: /tiktok/i },
    { id: 'amazon', re: /amazon/i },
    { id: 'magalu', re: /magalu|magazine\s*luiza/i },
    { id: 'olx', re: /\bolx\b/i },
    { id: 'facebook', re: /facebook/i }
  ];

  function detectSheetChannel(rows) {
    const prefix = rows.slice(0, 20).map((row) => row.join(' ')).join('\n');
    let best = null;
    CHANNEL_HINTS.forEach((hint) => {
      const match = prefix.match(hint.re);
      if (!match) return;
      const index = match.index == null ? 0 : match.index;
      if (!best || index < best.index) best = { id: hint.id, index };
    });
    return best ? best.id : null;
  }

  function parseLooseNumber(value) {
    const text = String(value == null ? '' : value).trim();
    if (!text || /^[-–—]+$/.test(text)) return 0;
    const parsed = parseMoney(text);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  }

  function findChannelHeader(rows) {
    const limit = Math.min(rows.length, 25);
    for (let index = 0; index < limit; index += 1) {
      const normalized = rows[index].map(normalizeHeader);
      const skuIndex = normalized.findIndex((cell) => cell === 'sku' || cell === 'codigo' || cell === 'cod');
      const hasName = normalized.some((cell) => cell === 'produto' || cell === 'nome' || cell.includes('produto'));
      if (skuIndex >= 0 && hasName) {
        return { index, normalized, skuIndex };
      }
    }
    return null;
  }

  function parseChannelPrices(text, selectedChannel) {
    const clean = String(text == null ? '' : text).replace(/^\uFEFF/, '').trim();
    if (!clean) {
      throw new Error('Cole os dados da planilha ou escolha um arquivo CSV.');
    }

    const delimiter = detectDelimiter(clean);
    const matrix = parseDelimited(clean, delimiter);
    if (!matrix.length) {
      throw new Error('Nenhuma linha foi encontrada nos dados colados.');
    }

    const header = findChannelHeader(matrix);
    if (!header) {
      throw new Error('Não encontrei a linha de cabeçalho com SKU e Produto. Use uma aba de preços por canal da planilha.');
    }

    const validSelection = SALES_CHANNELS.some((channel) => channel.id === selectedChannel);
    const channelId = validSelection ? selectedChannel : detectSheetChannel(matrix.slice(0, header.index + 1));
    if (!channelId) {
      throw new Error('Não consegui identificar o canal desta planilha. Selecione o canal correspondente acima e analise novamente.');
    }
    const channel = SALES_CHANNELS.find((item) => item.id === channelId);

    const headers = header.normalized;
    const findCol = (predicate) => headers.findIndex((cell) => cell && predicate(cell));
    const nameIdx = findCol((cell) => cell === 'produto' || cell === 'nome' || cell === 'nome do produto');
    const costIdx = findCol((cell) => cell.includes('custo'));
    let priceIdx = findCol((cell) => cell.includes('venda') && !cell.includes('sugerido') && !cell.includes('queima'));
    if (priceIdx < 0 && channelId === 'whatsapp') {
      priceIdx = findCol((cell) => cell.includes('whatsapp'));
    }
    if (priceIdx < 0) {
      priceIdx = findCol((cell) => cell.includes('preco') && !cell.includes('sugerido') && !cell.includes('queima'));
    }
    const totalFeesIdx = findCol((cell) => cell.includes('total') && cell.includes('taxa'));
    const commissionIdx = findCol((cell) => cell.includes('comiss'));
    const tariffIdx = findCol((cell) => cell.includes('tarifa'));
    const singleFeeIdx = findCol((cell) => (
      cell.includes('taxa') &&
      !cell.includes('total') &&
      !cell.includes('tarifa') &&
      !cell.includes('comiss') &&
      !cell.includes('sugerido')
    ));

    if (priceIdx < 0) {
      throw new Error('Não encontrei a coluna de preço de venda do canal nesta planilha.');
    }

    const items = [];
    const skipped = [];
    const warnings = [];
    const seen = new Set();

    matrix.slice(header.index + 1).forEach((row, rowOffset) => {
      const line = header.index + rowOffset + 2;
      if (!row.some((cell) => String(cell).trim() !== '')) return;
      const get = (index) => (index == null || index < 0 ? '' : row[index]);
      const sku = String(get(header.skuIndex) == null ? '' : get(header.skuIndex)).trim().slice(0, 40).toUpperCase();
      if (!sku) {
        skipped.push({ line, reason: 'Linha sem SKU.' });
        return;
      }
      if (seen.has(sku)) {
        skipped.push({ line, reason: `SKU duplicado na planilha (${sku}).` });
        return;
      }
      seen.add(sku);

      const price = parseMoney(get(priceIdx));
      if (!Number.isFinite(price) || price < 0) {
        skipped.push({ line, reason: `SKU ${sku}: preço de venda inválido.` });
        return;
      }

      let fees = null;
      const totalRaw = get(totalFeesIdx);
      if (totalFeesIdx >= 0 && String(totalRaw).trim() !== '') {
        fees = parseLooseNumber(totalRaw);
      }
      if (fees == null) {
        const hasBreakdown = commissionIdx >= 0 || tariffIdx >= 0;
        if (hasBreakdown) {
          fees = (parseLooseNumber(get(commissionIdx)) || 0) + (parseLooseNumber(get(tariffIdx)) || 0);
        } else if (singleFeeIdx >= 0) {
          fees = parseLooseNumber(get(singleFeeIdx));
        } else {
          fees = 0;
        }
      }
      if (fees == null) {
        warnings.push(`Linha ${line} (${sku}): taxas inválidas, usando R$ 0,00.`);
        fees = 0;
      }

      const costRaw = get(costIdx);
      const costParsed = parseMoney(costRaw);
      const cost = String(costRaw).trim() && Number.isFinite(costParsed) && costParsed >= 0
        ? costParsed
        : null;

      const name = String(get(nameIdx) == null ? '' : get(nameIdx)).trim().slice(0, 90);
      items.push({
        line,
        sku,
        name,
        cost,
        price: utils.round2(price),
        fees: utils.round2(fees),
        channelPrices: {
          [channelId]: { price: utils.round2(price), fees: utils.round2(fees) }
        }
      });
    });

    return {
      items,
      channel: channelId,
      channelName: channel ? channel.name : channelId,
      channelDetected: !validSelection,
      skipped,
      warnings,
      delimiter: delimiter === '\t' ? 'Tabulação' : delimiter === ';' ? 'Ponto e vírgula' : 'Vírgula'
    };
  }

  window.ERP.Importer = {
    parse,
    parseChannelPrices,
    parseDelimited,
    detectDelimiter,
    parseMoney,
    parseQuantity,
    channelFrom
  };
})();
