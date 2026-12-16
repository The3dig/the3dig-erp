/* =========================================================
   The3dig ERP — importação de planilhas
   Aceita CSV, TSV (colar do Google Sheets) e arquivos .txt
   ========================================================= */
(function () {
  'use strict';

  const { utils, MARKETPLACES, DEFAULT_CHANNEL } = window.ERP;

  const HEADER_SYNONYMS = {
    name: ['nome', 'produto', 'nome do produto', 'descricao', 'descricao do produto', 'titulo', 'item'],
    sku: ['sku', 'codigo', 'cod', 'referencia', 'ref', 'id'],
    cost: ['custo', 'preco de custo', 'valor de custo', 'custo unitario', 'cost'],
    minStock: ['estoque minimo', 'minimo', 'min', 'min stock', 'qtd minima', 'quantidade minima'],
    stock: ['estoque', 'quantidade', 'qtd', 'quantidade em estoque', 'qtd estoque', 'saldo', 'stock', 'unidades'],
    price: ['preco', 'preco de venda', 'valor', 'valor de venda', 'preco venda', 'sale price'],
    competitionPrice: ['concorrencia', 'preco concorrencia', 'preco do concorrente', 'competitor', 'preco competitor'],
    competitionUrl: ['link concorrencia', 'url concorrencia', 'link do anuncio', 'url do anuncio', 'anuncio', 'url', 'link'],
    channel: ['canal', 'marketplace', 'canal de venda']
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

  function makeSku(index, seen) {
    let number = index;
    let sku = `IMP-${String(number).padStart(4, '0')}`;
    while (seen.has(sku)) {
      number += 1;
      sku = `IMP-${String(number).padStart(4, '0')}`;
    }
    return sku;
  }

  function parse(text) {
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
        sku = makeSku(products.length + 1, seen);
        warnings.push(`Linha ${line}: SKU vazio, gerado automaticamente como ${sku}.`);
      }

      if (seen.has(sku)) {
        skipped.push({ line, reason: `SKU duplicado na planilha (${sku}).` });
        return;
      }
      seen.add(sku);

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

      products.push({
        line,
        name,
        sku,
        cost,
        stock,
        minStock,
        price,
        competitionPrice,
        competitionUrl: String(get('competitionUrl') == null ? '' : get('competitionUrl')).trim().slice(0, 500),
        channel: channelFrom(get('channel'))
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

  window.ERP.Importer = {
    parse,
    parseDelimited,
    detectDelimiter,
    parseMoney,
    parseQuantity,
    channelFrom
  };
})();
