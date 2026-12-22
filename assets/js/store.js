/* =========================================================
   The3dig ERP — camada de dados
   LocalStorage + regras de negócio (sem dependências)
   ========================================================= */
(function () {
  'use strict';

  const STORAGE_KEY = 'the3dig.erp.v1';
  const SCHEMA_VERSION = 3;
  const BACKUP_APP = 'The3dig ERP';
  const DEFAULT_CHANNEL = 'mercadolivre';

  const MARKETPLACES = [
    {
      id: 'mercadolivre',
      name: 'Mercado Livre',
      short: 'ML',
      bg: '#FFE600',
      fg: '#2D3277',
      logo: 'assets/icons/markets/mercadolivre.png',
      description: 'Maior marketplace da América Latina'
    },
    {
      id: 'shopee',
      name: 'Shopee',
      short: 'S',
      bg: '#EE4D2D',
      fg: '#FFFFFF',
      logo: 'assets/icons/markets/shopee.png',
      description: 'Vendas rápidas e cupons'
    },
    {
      id: 'amazon',
      name: 'Amazon',
      short: 'a',
      bg: '#232F3E',
      fg: '#FF9900',
      logo: 'assets/icons/markets/amazon.png',
      description: 'Alcance nacional e global'
    },
    {
      id: 'magalu',
      name: 'Magalu',
      short: 'M',
      bg: '#0086FF',
      fg: '#FFFFFF',
      logo: 'assets/icons/markets/magalu.png',
      description: 'Varejo brasileiro'
    },
    {
      id: 'shein',
      name: 'Shein',
      short: 'SH',
      bg: '#111111',
      fg: '#FFFFFF',
      logo: 'assets/icons/markets/shein.png',
      description: 'Moda e lifestyle'
    },
    {
      id: 'tiktok',
      name: 'TikTok Shop',
      short: 'TT',
      bg: 'linear-gradient(135deg, #25F4EE 0%, #0b1220 42%, #0b1220 58%, #FE2C55 100%)',
      fg: '#FFFFFF',
      logo: 'assets/icons/markets/tiktok.png',
      description: 'Social commerce'
    }
  ];

  // Canais que recebem preço por SKU (abas da planilha / banco de dados).
  // MARKETPLACES continua controlando apenas as integrações oficiais via API.
  const SALES_CHANNELS = [
    {
      id: 'whatsapp',
      name: 'WhatsApp',
      short: 'WA',
      bg: '#25D366',
      fg: '#FFFFFF',
      logo: 'assets/icons/markets/whatsapp.svg'
    },
    {
      id: 'mercadolivre',
      name: 'Mercado Livre',
      short: 'ML',
      bg: '#FFE600',
      fg: '#2D3277',
      logo: 'assets/icons/markets/mercadolivre.png'
    },
    {
      id: 'shopee',
      name: 'Shopee',
      short: 'S',
      bg: '#EE4D2D',
      fg: '#FFFFFF',
      logo: 'assets/icons/markets/shopee.png'
    },
    {
      id: 'tiktok',
      name: 'TikTok Shop',
      short: 'TT',
      bg: '#0b1220',
      fg: '#FFFFFF',
      logo: 'assets/icons/markets/tiktok.png'
    },
    {
      id: 'amazon',
      name: 'Amazon',
      short: 'A',
      bg: '#232F3E',
      fg: '#FF9900',
      logo: 'assets/icons/markets/amazon.png'
    },
    {
      id: 'magalu',
      name: 'Magalu',
      short: 'M',
      bg: '#0086FF',
      fg: '#FFFFFF',
      logo: 'assets/icons/markets/magalu.png'
    },
    {
      id: 'olx',
      name: 'OLX',
      short: 'OLX',
      bg: '#6E0AD6',
      fg: '#FFFFFF',
      logo: 'assets/icons/markets/olx.svg'
    },
    {
      id: 'facebook',
      name: 'Facebook Marketplace',
      short: 'FB',
      bg: '#0866FF',
      fg: '#FFFFFF',
      logo: 'assets/icons/markets/facebook.svg'
    }
  ];

  // Valores iniciais de referência. O lojista deve ajustar para o contrato real
  // de cada canal na aba Marketplaces.
  const DEFAULT_FEES = {
    mercadolivre: { commissionPct: 14, fixedFee: 6.5 },
    shopee: { commissionPct: 14, fixedFee: 4 },
    amazon: { commissionPct: 15, fixedFee: 0 },
    magalu: { commissionPct: 16, fixedFee: 0 },
    shein: { commissionPct: 16, fixedFee: 0 },
    tiktok: { commissionPct: 10, fixedFee: 0 }
  };

  // Faixas em que o canal cobra diferente conforme o preço. Abaixo da primeira faixa
  // valem a comissão e a tarifa configuradas na aba Marketplaces.
  const FEE_TIERS = {
    shopee: [
      { from: 80, commissionPct: 14, fixedFee: 16 },
      { from: 100, commissionPct: 14, fixedFee: 20 },
      { from: 200, commissionPct: 14, fixedFee: 26 }
    ],
    tiktok: [{ from: 50, commissionPct: 12, fixedFee: 6 }]
  };
  // No Mercado Livre, a partir daqui o frete grátis passa a ser pago pelo vendedor (varia por peso).
  const ML_FREE_SHIPPING_FROM = 79;
  const QUOTE_CHANNELS = ['mercadolivre', 'shopee', 'tiktok', 'whatsapp'];
  const QUOTE_MIN_COST_PCT = 20;
  const QUOTE_MIN_PROFIT = 3;

  const SEED_SKUS = ['FON-001', 'CAP-015', 'SMA-002', 'CAR-030', 'CXS-010', 'PEL-003', 'TEC-100'];

  const DEFAULT_SETTINGS = {
    sound: true,
    sheetSyncUrl: ''
  };

  /* ---------------------------------------------------------
     Utilidades
     --------------------------------------------------------- */

  const utils = {
    uid(prefix) {
      const rand = Math.random().toString(36).slice(2, 8);
      return `${prefix || 'id'}_${Date.now().toString(36)}${rand}`;
    },

    round2(value) {
      const n = Number(value);
      if (!Number.isFinite(n)) return 0;
      return Math.round((n + Number.EPSILON) * 100) / 100;
    },

    dateKey(value) {
      const d = value instanceof Date ? value : new Date(value == null ? Date.now() : value);
      if (Number.isNaN(d.getTime())) return '';
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    },

    dateStamp() {
      return utils.dateKey(new Date());
    },

    formatMoney(value) {
      return (Number(value) || 0).toLocaleString('pt-BR', {
        style: 'currency',
        currency: 'BRL'
      });
    },

    formatNumber(value) {
      return (Number(value) || 0).toLocaleString('pt-BR');
    },

    formatTime(value) {
      const d = new Date(value);
      if (Number.isNaN(d.getTime())) return '--:--';
      return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    },

    formatDateTime(value) {
      const d = new Date(value);
      if (Number.isNaN(d.getTime())) return '';
      return d.toLocaleString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
      });
    },

    parseMoney(value) {
      if (typeof value === 'number') return utils.round2(value);
      let text = String(value == null ? '' : value)
        .trim()
        .replace(/R\$/gi, '')
        .replace(/\s/g, '');
      if (!text) return NaN;
      if (text.includes(',')) {
        text = text.replace(/\./g, '').replace(',', '.');
      } else if ((text.match(/\./g) || []).length > 1) {
        text = text.replace(/\./g, '');
      }
      const n = Number(text);
      return Number.isFinite(n) ? utils.round2(n) : NaN;
    },

    hasDigits(value) {
      return /^\d+$/.test(String(value == null ? '' : value).trim());
    },

    escapeHtml(value) {
      return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      }[ch]));
    },

    initials(name) {
      const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
      if (!parts.length) return '?';
      return parts.slice(0, 2).map((part) => part.charAt(0)).join('').toUpperCase();
    },

    hue(value) {
      const text = String(value || '');
      let hash = 0;
      for (let i = 0; i < text.length; i += 1) {
        hash = (hash * 31 + text.charCodeAt(i)) % 360;
      }
      return hash;
    }
  };

  function validIso(value) {
    if (!value) return null;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }

  function normalizeCredentials(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const text = (v) => (typeof v === 'string' ? v.trim() : '').slice(0, 500);
    // Segredos (Client Secret / tokens) ficam só no servidor (Edge Functions).
    return {
      account: text(src.account).slice(0, 60),
      clientId: '',
      clientSecret: '',
      accessToken: '',
      environment: src.environment === 'sandbox' ? 'sandbox' : 'production'
    };
  }

  function hasFullCredentials(credentials) {
    if (!credentials) return false;
    return Boolean(
      (credentials.clientId && credentials.clientSecret) || credentials.accessToken
    );
  }

  function hasAnyCredentials(credentials) {
    if (!credentials) return false;
    return Boolean(credentials.clientId || credentials.clientSecret || credentials.accessToken);
  }

  function normalizeFees(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const commission = Number(src.commissionPct);
    const fixed = Number(src.fixedFee);
    return {
      commissionPct: Number.isFinite(commission) && commission >= 0
        ? Math.min(99.99, utils.round2(commission))
        : 0,
      fixedFee: Number.isFinite(fixed) && fixed >= 0 ? utils.round2(fixed) : 0
    };
  }

  function defaultFees(id) {
    return normalizeFees(DEFAULT_FEES[id] || null);
  }

  function defaultMarketplaces() {
    const out = {};
    MARKETPLACES.forEach((market) => {
      out[market.id] = {
        enabled: false,
        apiConnected: false,
        credentials: normalizeCredentials(null),
        fees: defaultFees(market.id),
        updatedAt: null,
        lastSync: null
      };
    });
    return out;
  }

  function mergeMarketplaces(raw) {
    const base = defaultMarketplaces();
    if (!raw || typeof raw !== 'object') return base;
    MARKETPLACES.forEach((market) => {
      const src = raw[market.id];
      if (!src || typeof src !== 'object') return;
      const credentials = normalizeCredentials(src.credentials);
      const apiConnected = src.apiConnected === true;
      base[market.id] = {
        enabled: apiConnected && src.enabled !== false,
        apiConnected,
        credentials,
        fees: src.fees ? normalizeFees(src.fees) : defaultFees(market.id),
        updatedAt: validIso(src.updatedAt),
        lastSync: validIso(src.lastSync),
        lastError: typeof src.lastError === 'string' ? src.lastError.slice(0, 300) : ''
      };
    });
    return base;
  }

  function normalizeSettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      sound: typeof src.sound === 'boolean' ? src.sound : DEFAULT_SETTINGS.sound,
      sheetSyncUrl: typeof src.sheetSyncUrl === 'string' ? src.sheetSyncUrl.trim().slice(0, 1000) : ''
    };
  }

  function normalizeProduct(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const sku = String(raw.sku == null ? '' : raw.sku).trim().slice(0, 40);
    const name = String(raw.name == null ? '' : raw.name).trim().slice(0, 90);
    if (!sku || !name) return null;
    const price = Number(raw.price);
    if (!Number.isFinite(price) || price < 0) return null;
    const stockNumber = Number(raw.stock);
    if (!Number.isFinite(stockNumber) || stockNumber < 0) return null;
    const minNumber = Number(raw.minStock);
    const minStock = Number.isFinite(minNumber) && minNumber >= 0 ? Math.floor(minNumber) : 0;
    const costNumber = Number(raw.cost);
    const cost = Number.isFinite(costNumber) && costNumber >= 0 ? utils.round2(costNumber) : 0;
    const extraCostNumber = Number(raw.extraCost);
    const extraCost = Number.isFinite(extraCostNumber) && extraCostNumber >= 0 ? utils.round2(extraCostNumber) : 0;
    const competitionNumber = Number(raw.competitionPrice);
    const competitionPrice = Number.isFinite(competitionNumber) && competitionNumber > 0
      ? utils.round2(competitionNumber)
      : null;
    const competitionUrl = typeof raw.competitionUrl === 'string'
      ? raw.competitionUrl.trim().slice(0, 500)
      : '';
    const channel = MARKETPLACES.some((market) => market.id === raw.channel)
      ? raw.channel
      : DEFAULT_CHANNEL;
    const rawId = typeof raw.id === 'string' ? raw.id.trim() : '';
    return {
      id: /^[A-Za-z0-9_-]{1,80}$/.test(rawId) ? rawId : utils.uid('p'),
      sku,
      name,
      price: utils.round2(price),
      cost,
      extraCost,
      stock: Math.floor(stockNumber),
      minStock,
      competitionPrice,
      competitionUrl,
      channel,
      channelPrices: normalizeChannelPrices(raw.channelPrices),
      demo: raw.demo === true,
      createdAt: validIso(raw.createdAt) || new Date().toISOString(),
      updatedAt: validIso(raw.updatedAt) || new Date().toISOString()
    };
  }

  function normalizeSale(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) return null;
    const items = raw.items.map((item) => {
      if (!item || typeof item !== 'object') return null;
      const qty = Number(item.qty);
      const unitPrice = Number(item.unitPrice != null ? item.unitPrice : item.price);
      const name = String(item.name || '').trim();
      if (!name || !Number.isInteger(qty) || qty <= 0) return null;
      if (!Number.isFinite(unitPrice) || unitPrice < 0) return null;
      const costNumber = Number(item.cost);
      const feesNumber = Number(item.fees);
      const profitNumber = Number(item.profit);
      return {
        productId: typeof item.productId === 'string' ? item.productId : null,
        sku: String(item.sku || ''),
        name,
        qty,
        unitPrice: utils.round2(unitPrice),
        cost: Number.isFinite(costNumber) && costNumber >= 0 ? utils.round2(costNumber) : 0,
        fees: Number.isFinite(feesNumber) && feesNumber >= 0 ? utils.round2(feesNumber) : 0,
        profit: Number.isFinite(profitNumber) ? utils.round2(profitNumber) : null
      };
    }).filter(Boolean);
    if (!items.length) return null;
    // Total informado vale quando difere só por arredondamento de centavos (ex.: desconto rateado).
    const computedTotal = utils.round2(items.reduce((sum, item) => sum + item.qty * item.unitPrice, 0));
    const givenTotal = Number(raw.total);
    const total = Number.isFinite(givenTotal) && Math.abs(givenTotal - computedTotal) <= 0.01 * items.length + 1e-9
      ? utils.round2(givenTotal)
      : computedTotal;
    const profitNumber = Number(raw.profit);
    const profit = Number.isFinite(profitNumber)
      ? utils.round2(profitNumber)
      : items.every((item) => item.profit != null)
        ? utils.round2(items.reduce((sum, item) => sum + item.profit, 0))
        : null;
    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : utils.uid('s'),
      at: validIso(raw.at) || new Date().toISOString(),
      channel: String(raw.channel || 'Loja física').slice(0, 40),
      channelId: MARKETPLACES.some((market) => market.id === raw.channelId) ? raw.channelId : null,
      items,
      total,
      profit,
      marginPct: profit != null && total > 0 ? utils.round2((profit / total) * 100) : null,
      status: raw.status === 'cancelled' ? 'cancelled' : 'paid',
      externalId: raw.externalId ? String(raw.externalId).slice(0, 80) : null,
      note: raw.note ? String(raw.note).trim().slice(0, 200) : '',
      // Vendas antigas (antes da expedição existir) contam como entregues, para não lotar "A enviar".
      fulfillment: ['novo', 'separado', 'enviado', 'entregue'].includes(raw.fulfillment)
        ? raw.fulfillment
        : (validIso(raw.at) && Date.now() - new Date(raw.at).getTime() > 3 * 86400000 ? 'entregue' : 'novo'),
      fulfillmentAt: validIso(raw.fulfillmentAt),
      tracking: raw.tracking ? String(raw.tracking).trim().slice(0, 60) : '',
      customerId: typeof raw.customerId === 'string' && raw.customerId ? raw.customerId : null,
      customerName: raw.customerName ? String(raw.customerName).trim().slice(0, 90) : '',
      demo: raw.demo === true
    };
  }

  function normalizeChannelPrices(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const out = {};
    SALES_CHANNELS.forEach((channel) => {
      const entry = src[channel.id];
      if (!entry || typeof entry !== 'object') return;
      const price = Number(entry.price);
      if (!Number.isFinite(price) || price < 0) return;
      const feesNumber = Number(entry.fees);
      const fees = Number.isFinite(feesNumber) && feesNumber >= 0 ? utils.round2(feesNumber) : 0;
      out[channel.id] = { price: utils.round2(price), fees };
    });
    return out;
  }

  function totalCostOf(product) {
    const src = product || {};
    return utils.round2(
      Math.max(0, Number(src.cost) || 0) + Math.max(0, Number(src.extraCost) || 0)
    );
  }

  function channelEntriesFor(channelPrices, cost) {
    const prices = normalizeChannelPrices(channelPrices);
    const baseCost = Math.max(0, Number(cost) || 0);
    return SALES_CHANNELS
      .filter((channel) => prices[channel.id] && prices[channel.id].price > 0)
      .map((channel) => {
        const entry = prices[channel.id];
        const profit = utils.round2(entry.price - baseCost - entry.fees);
        const marginPct = baseCost > 0 ? utils.round2((profit / baseCost) * 100) : 0;
        return {
          id: channel.id,
          name: channel.name,
          short: channel.short,
          bg: channel.bg,
          fg: channel.fg,
          logo: channel.logo,
          price: entry.price,
          fees: entry.fees,
          cost: baseCost,
          profit,
          marginPct,
          ok: profit >= 0
        };
      });
  }

  function normalizeCashEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const direction = raw.direction === 'out' ? 'out' : 'in';
    const status = raw.status === 'previsto' ? 'previsto' : 'realizado';
    const amountNumber = Number(raw.amount);
    const amount = Number.isFinite(amountNumber) && amountNumber > 0 ? utils.round2(amountNumber) : 0;
    if (!(amount > 0)) return null;
    const dateText = typeof raw.entryDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(raw.entryDate)
      ? raw.entryDate.slice(0, 10)
      : utils.dateKey(new Date());
    const rawId = typeof raw.id === 'string' ? raw.id.trim() : '';
    return {
      id: /^[A-Za-z0-9_-]{1,80}$/.test(rawId) ? rawId : utils.uid('c'),
      direction,
      status,
      amount,
      description: String(raw.description == null ? '' : raw.description).trim().slice(0, 140)
        || (direction === 'in' ? 'Receita' : 'Despesa'),
      channel: raw.channel ? String(raw.channel).trim().slice(0, 40) : null,
      category: String(raw.category == null ? '' : raw.category).trim().slice(0, 40) || 'Outros',
      entryDate: dateText,
      note: String(raw.note == null ? '' : raw.note).trim().slice(0, 300),
      receiptUrl: typeof raw.receiptUrl === 'string' ? raw.receiptUrl.trim().slice(0, 1000) : '',
      receiptName: typeof raw.receiptName === 'string' ? raw.receiptName.trim().slice(0, 300) : '',
      createdAt: validIso(raw.createdAt) || new Date().toISOString(),
      updatedAt: validIso(raw.updatedAt) || new Date().toISOString()
    };
  }

  function sortCashEntries(list) {
    return (Array.isArray(list) ? list : []).sort((a, b) => (
      String(b.entryDate).localeCompare(String(a.entryDate)) ||
      (new Date(b.createdAt) - new Date(a.createdAt))
    ));
  }

  function normalizeState(raw) {
    const products = [];
    const seenSkus = new Set();
    const seenIds = new Set();
    (Array.isArray(raw.products) ? raw.products : []).forEach((item) => {
      const product = normalizeProduct(item);
      if (!product) return;
      const key = product.sku.toUpperCase();
      if (seenSkus.has(key)) {
        product.id = utils.uid('p');
      }
      seenSkus.add(key);
      if (seenIds.has(product.id)) product.id = utils.uid('p');
      seenIds.add(product.id);
      products.push(product);
    });

    const sales = (Array.isArray(raw.sales) ? raw.sales : [])
      .map(normalizeSale)
      .filter(Boolean)
      .sort((a, b) => new Date(b.at) - new Date(a.at));

    return normalizeCollections({
      schemaVersion: SCHEMA_VERSION,
      createdAt: validIso(raw.createdAt) || new Date().toISOString(),
      products,
      sales,
      cashEntries: sortCashEntries(
        (Array.isArray(raw.cashEntries) ? raw.cashEntries : []).map(normalizeCashEntry).filter(Boolean)
      ),
      marketplaces: mergeMarketplaces(raw.marketplaces),
      settings: normalizeSettings(raw.settings)
    }, raw);
  }

  /* ---------------------------------------------------------
     Precificação por canal (preços e taxas vindos da planilha)
     --------------------------------------------------------- */

  function feeConfig(channelId) {
    const id = MARKETPLACES.some((market) => market.id === channelId) ? channelId : DEFAULT_CHANNEL;
    const config = state && state.marketplaces ? state.marketplaces[id] : null;
    return {
      id,
      ...normalizeFees(config ? config.fees : DEFAULT_FEES[id])
    };
  }

  function priceMargin(price, cost, channelId) {
    const fees = feeConfig(channelId);
    const sale = Math.max(0, Number(price) || 0);
    const base = Math.max(0, Number(cost) || 0);
    const commission = utils.round2(sale * (fees.commissionPct / 100));
    const totalFees = utils.round2(commission + fees.fixedFee);
    const profit = utils.round2(sale - base - totalFees);
    return {
      ...fees,
      price: sale,
      cost: base,
      commission,
      totalFees,
      profit,
      net: profit,
      marginPct: sale > 0 ? utils.round2((profit / sale) * 100) : 0
    };
  }

  /**
   * "Vale a pena comprar?": quanto sobra em um canal para um custo por peça e um preço de venda.
   * input: { cost, price, qty (peças por anúncio), extra (embalagem) }
   * A porcentagem é sobre o custo pago, não sobre o preço de venda.
   */
  function purchaseQuote(input, channelId) {
    const src = input || {};
    const unitCost = Math.max(0, Number(src.cost) || 0);
    const price = Math.max(0, Number(src.price) || 0);
    const qty = Math.max(1, Math.floor(Number(src.qty) || 1));
    const extra = Math.max(0, Number(src.extra) || 0);
    let fees = { commissionPct: 0, fixedFee: 0 };
    let note = '';
    if (channelId !== 'whatsapp') {
      const base = feeConfig(channelId);
      fees = { commissionPct: base.commissionPct, fixedFee: base.fixedFee };
      (FEE_TIERS[channelId] || []).forEach((tier) => {
        if (price >= tier.from) fees = { commissionPct: tier.commissionPct, fixedFee: tier.fixedFee };
      });
      if (channelId === 'mercadolivre' && price >= ML_FREE_SHIPPING_FROM) {
        note = 'Frete pago por você nesse preço: confira no app';
      }
    }
    const totalFees = utils.round2(price * (fees.commissionPct / 100) + fees.fixedFee);
    const cost = utils.round2(unitCost * qty + extra);
    const profit = utils.round2(price - cost - totalFees);
    const costPct = cost > 0 ? utils.round2((profit / cost) * 100) : null;
    const maxTotal = (price - totalFees) / (1 + QUOTE_MIN_COST_PCT / 100);
    const maxUnitCost = Math.max(0, Math.floor(((maxTotal - extra) / qty) * 100 + 1e-6) / 100);
    let verdict = 'good';
    if (profit <= 0) verdict = 'loss';
    else if ((costPct != null && costPct < QUOTE_MIN_COST_PCT) || profit < QUOTE_MIN_PROFIT) verdict = 'low';
    return { channelId, price, qty, cost, ...fees, totalFees, profit, costPct, maxUnitCost, verdict, note };
  }

  function compareChannels(input) {
    return QUOTE_CHANNELS.map((channelId) => {
      const channel = SALES_CHANNELS.find((item) => item.id === channelId);
      return { ...purchaseQuote(input, channelId), name: channel.name, channel };
    });
  }

  function productChannelEntries(product) {
    const src = product || {};
    return channelEntriesFor(src.channelPrices, totalCostOf(src));
  }

  /* ---------------------------------------------------------
     Dados de demonstração
     --------------------------------------------------------- */

  function buildSeedSales(products, now) {
    const bySku = new Map(products.map((product) => [product.sku, product]));
    const definitions = [
      { minsAgo: 25, channel: 'WhatsApp', items: [['PEL-003', 2], ['CAR-030', 1]] },
      { minsAgo: 95, channel: 'Loja física', items: [['CAP-015', 1]] },
      { minsAgo: 190, channel: 'Instagram', items: [['SMA-002', 1]] }
    ];

    return definitions.map((definition, index) => {
      let at = new Date(now.getTime() - definition.minsAgo * 60000);
      if (utils.dateKey(at) !== utils.dateKey(now)) {
        at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 5 + index * 7);
      }
      const items = definition.items.map(([sku, qty]) => {
        const product = bySku.get(sku);
        const unitPrice = product ? product.price : 0;
        const cost = product ? utils.round2((product.cost || 0) * qty) : 0;
        const lineTotal = utils.round2(unitPrice * qty);
        return {
          productId: product ? product.id : null,
          sku,
          name: product ? product.name : sku,
          qty,
          unitPrice,
          cost,
          fees: 0,
          profit: product ? utils.round2(lineTotal - cost) : null
        };
      });
      const total = utils.round2(items.reduce((sum, item) => sum + item.qty * item.unitPrice, 0));
      const profit = items.every((item) => item.profit != null)
        ? utils.round2(items.reduce((sum, item) => sum + item.profit, 0))
        : null;
      return {
        id: utils.uid('s'),
        at: at.toISOString(),
        channel: definition.channel,
        channelId: null,
        items,
        total,
        profit,
        marginPct: profit != null && total > 0 ? utils.round2((profit / total) * 100) : null,
        demo: true
      };
    }).sort((a, b) => new Date(b.at) - new Date(a.at));
  }

  function createSeedState() {
    const now = new Date();
    const products = [
      { sku: 'FON-001', name: 'Fone Bluetooth Pulse', price: 189.9, cost: 85, stock: 3, minStock: 0, competitionPrice: 209.9 },
      { sku: 'CAP-015', name: 'Capa Silicone iPhone 15', price: 39.9, cost: 12, stock: 42, minStock: 10, competitionPrice: 44.9 },
      { sku: 'SMA-002', name: 'Smartwatch Fit Pro', price: 249, cost: 120, stock: 8, minStock: 6, competitionPrice: 279.9 },
      { sku: 'CAR-030', name: 'Carregador Turbo 30W', price: 79.9, cost: 35, stock: 65, minStock: 15, competitionPrice: 89.9 },
      { sku: 'CXS-010', name: 'Caixa de Som Mini', price: 149.9, cost: 70, stock: 2, minStock: 6, competitionPrice: 169.9 },
      { sku: 'PEL-003', name: 'Película 3D Universal', price: 19.9, cost: 4, stock: 120, minStock: 30, competitionPrice: 24.9 },
      { sku: 'TEC-100', name: 'Teclado Mecânico RGB', price: 329, cost: 180, stock: 14, minStock: 0, competitionPrice: 359.9 }
    ].map((product) => ({
      ...product,
      id: utils.uid('p'),
      price: utils.round2(product.price),
      cost: utils.round2(product.cost),
      channel: DEFAULT_CHANNEL,
      demo: true,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString()
    }));

    return {
      schemaVersion: SCHEMA_VERSION,
      createdAt: now.toISOString(),
      products,
      sales: buildSeedSales(products, now),
      cashEntries: [],
      marketplaces: defaultMarketplaces(),
      settings: { ...DEFAULT_SETTINGS },
      movements: [],
      customers: [],
      suppliers: [],
      purchases: []
    };
  }

  /* ---------------------------------------------------------
     Estado em memória
     --------------------------------------------------------- */

  let state = null;
  let storageAvailable = true;

  function detectStorage() {
    try {
      const probe = '__the3dig_probe__';
      localStorage.setItem(probe, '1');
      localStorage.removeItem(probe);
      return true;
    } catch (error) {
      return false;
    }
  }

  function persist() {
    if (!storageAvailable) return false;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      return true;
    } catch (error) {
      return false;
    }
  }

  function load() {
    storageAvailable = detectStorage();

    let parsed = null;
    if (storageAvailable) {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) parsed = JSON.parse(raw);
      } catch (error) {
        parsed = null;
      }
    }

    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.products)) {
      try {
        state = normalizeState(parsed);
      } catch (error) {
        state = createSeedState();
      }
    } else {
      state = createSeedState();
    }

    persist();
    return state;
  }

  function marketplaceStatus(id) {
    const config = state && state.marketplaces ? state.marketplaces[id] : null;
    if (!config) {
      return { key: 'disconnected', label: 'Não conectado', tone: 'gray' };
    }

    const apiConnected = config.apiConnected === true;
    if (apiConnected) {
      return config.enabled
        ? { key: 'connected', label: 'API conectada', tone: 'green' }
        : { key: 'paused', label: 'API pausada', tone: 'amber' };
    }

    if (hasAnyCredentials(config.credentials)) {
      return { key: 'pending', label: 'Integração pendente', tone: 'amber' };
    }

    return { key: 'disconnected', label: 'Não conectado', tone: 'gray' };
  }

  function lowStock() {
    if (!state) return [];
    return state.products
      .filter((product) => Number(product.minStock) > 0 && product.stock <= product.minStock)
      .sort((a, b) => {
        const ratioA = a.stock / Math.max(a.minStock, 1);
        const ratioB = b.stock / Math.max(b.minStock, 1);
        if (ratioA !== ratioB) return ratioA - ratioB;
        return a.stock - b.stock;
      });
  }

  function todaySales() {
    if (!state) return [];
    const key = utils.dateKey(new Date());
    return state.sales.filter((sale) => sale.status !== 'cancelled' && utils.dateKey(sale.at) === key);
  }

  function todayTotals() {
    const sales = todaySales();
    const revenue = utils.round2(sales.reduce((sum, sale) => sum + sale.total, 0));
    const profit = utils.round2(sales.reduce((sum, sale) => sum + (Number(sale.profit) || 0), 0));
    const items = sales.reduce((sum, sale) => (
      sum + sale.items.reduce((itemSum, item) => itemSum + item.qty, 0)
    ), 0);
    return {
      revenue,
      profit,
      marginPct: revenue > 0 ? utils.round2((profit / revenue) * 100) : 0,
      orders: sales.length,
      items,
      average: sales.length ? utils.round2(revenue / sales.length) : 0
    };
  }

  function inventorySummary() {
    const products = state ? state.products : [];
    const units = products.reduce((sum, product) => sum + product.stock, 0);
    const value = utils.round2(products.reduce((sum, product) => sum + product.stock * product.price, 0));
    const costValue = utils.round2(products.reduce((sum, product) => sum + product.stock * totalCostOf(product), 0));
    return {
      products: products.length,
      units,
      value,
      costValue,
      potentialProfit: utils.round2(value - costValue),
      low: products.filter((product) => Number(product.minStock) > 0 && product.stock <= product.minStock).length
    };
  }

  function catalogIssues() {
    if (!state) return { missingCost: [], zeroStock: [], total: 0 };
    const missingCost = state.products.filter((product) => !(totalCostOf(product) > 0));
    const zeroStock = state.products.filter((product) => Number(product.stock) === 0);
    return {
      missingCost,
      zeroStock,
      total: missingCost.length
    };
  }

  function channelDashboard(channelId) {
    if (!state) {
      return { revenue: 0, profit: 0, marginPct: 0, orders: 0, items: 0, products: 0, units: 0, low: 0, missingCost: 0, attention: 0, status: marketplaceStatus(channelId) };
    }

    const sales = todaySales().filter((sale) => {
      if (sale.channelId) return sale.channelId === channelId;
      const market = MARKETPLACES.find((item) => item.id === channelId);
      return market ? String(sale.channel).toLowerCase() === market.name.toLowerCase() : false;
    });
    const revenue = utils.round2(sales.reduce((sum, sale) => sum + sale.total, 0));
    const profit = utils.round2(sales.reduce((sum, sale) => sum + (Number(sale.profit) || 0), 0));
    const items = sales.reduce((sum, sale) => (
      sum + sale.items.reduce((itemSum, item) => itemSum + item.qty, 0)
    ), 0);
    const products = state.products.filter((product) => (
      (product.channel || DEFAULT_CHANNEL) === channelId
    ));
    const low = products.filter((product) => (
      Number(product.minStock) > 0 && product.stock <= product.minStock
    ));
    const missingCost = products.filter((product) => !(totalCostOf(product) > 0));
    const units = products.reduce((sum, product) => sum + Number(product.stock || 0), 0);
    const status = marketplaceStatus(channelId);
    const attention = low.length + missingCost.length
      + (status.key !== 'connected' && products.length ? 1 : 0);

    return {
      revenue,
      profit,
      marginPct: revenue > 0 ? utils.round2((profit / revenue) * 100) : 0,
      orders: sales.length,
      items,
      products: products.length,
      units,
      low: low.length,
      missingCost: missingCost.length,
      attention,
      status
    };
  }

  function connectedCount() {
    if (!state) return 0;
    return MARKETPLACES.filter((market) => marketplaceStatus(market.id).key === 'connected').length;
  }

  function simulateSale() {
    if (!state) return { ok: false, error: 'Os dados ainda não foram carregados.' };
    const available = state.products.filter((product) => product.stock > 0);
    if (!available.length) {
      return {
        ok: false,
        error: 'Todos os produtos estão sem estoque. Cadastre um produto ou reponha o estoque.'
      };
    }

    // Prioriza produtos em nível crítico para demonstrar o alerta na hora.
    const critical = available.filter((product) => product.stock <= product.minStock);
    const pool = critical.length ? critical : available;
    const product = pool[Math.floor(Math.random() * pool.length)];
    const channelId = MARKETPLACES.some((market) => market.id === product.channel)
      ? product.channel
      : DEFAULT_CHANNEL;
    const channel = MARKETPLACES.find((market) => market.id === channelId);
    const margin = priceMargin(product.price, totalCostOf(product), channelId);

    const qty = product.stock >= 12 && Math.random() < 0.3 ? 2 : 1;
    const stockBefore = product.stock;
    product.stock = Math.max(0, product.stock - qty);
    product.updatedAt = new Date().toISOString();

    const total = utils.round2(product.price * qty);
    const itemCost = utils.round2(totalCostOf(product) * qty);
    const itemFees = utils.round2((margin.commission + margin.fixedFee) * qty);
    const itemProfit = utils.round2(total - itemCost - itemFees);
    const sale = {
      id: utils.uid('s'),
      at: new Date().toISOString(),
      channel: channel.name,
      channelId,
      items: [{
        productId: product.id,
        sku: product.sku,
        name: product.name,
        qty,
        unitPrice: product.price,
        cost: itemCost,
        fees: itemFees,
        profit: itemProfit
      }],
      total,
      profit: itemProfit,
      marginPct: total > 0 ? utils.round2((itemProfit / total) * 100) : 0
    };

    recordMovement(product, stockBefore, product.stock, 'venda', sale.id, 'Venda simulada');
    state.sales.unshift(normalizeSale(sale));
    persist();

    return {
      ok: true,
      sale,
      product: { ...product },
      pricing: margin,
      becameLow: product.stock <= product.minStock,
      lowStock: lowStock()
    };
  }

  /* ---------------------------------------------------------
     API pública da Store
     --------------------------------------------------------- */

  const Store = {
    get state() {
      return state;
    },

    get storageAvailable() {
      return storageAvailable;
    },

    load,

    persist,

    marketplaceStatus,

    lowStock,

    todaySales,

    todayTotals,

    inventorySummary,

    catalogIssues,

    channelDashboard,

    connectedCount,

    simulateSale,

    saveProduct(input) {
      const data = input && typeof input === 'object' ? input : {};
      const errors = {};
      const sku = String(data.sku == null ? '' : data.sku).trim();
      const name = String(data.name == null ? '' : data.name).trim();
      const price = Number(data.price);
      const stock = Number(data.stock);
      const minStock = data.minStock === '' || data.minStock == null ? 0 : Number(data.minStock);
      const cost = data.cost === '' || data.cost == null ? 0 : Number(data.cost);
      const extraCost = data.extraCost === '' || data.extraCost == null ? 0 : Number(data.extraCost);
      const competitionRaw = data.competitionPrice;
      const competitionBlank = competitionRaw === '' || competitionRaw == null;
      const competitionPrice = competitionBlank ? null : Number(competitionRaw);
      const competitionUrl = String(data.competitionUrl == null ? '' : data.competitionUrl).trim().slice(0, 500);
      const channel = MARKETPLACES.some((market) => market.id === data.channel) ? data.channel : DEFAULT_CHANNEL;

      if (!sku) {
        errors.sku = 'Informe o SKU do produto.';
      } else if (sku.length > 40) {
        errors.sku = 'O SKU pode ter no máximo 40 caracteres.';
      }

      if (!name) {
        errors.name = 'Informe o nome do produto.';
      } else if (name.length > 90) {
        errors.name = 'O nome pode ter no máximo 90 caracteres.';
      }

      if (!Number.isFinite(price) || price < 0) {
        errors.price = 'Informe um preço válido (ex: 89,90).';
      }

      if (!Number.isFinite(cost) || cost < 0) {
        errors.cost = 'Informe o custo do produto (ex: 39,90).';
      }

      if (!Number.isFinite(extraCost) || extraCost < 0) {
        errors.extraCost = 'Informe os custos adicionais (ex: 1,00 de embalagem) ou deixe zerado.';
      }

      if (!competitionBlank && (!Number.isFinite(competitionPrice) || competitionPrice <= 0)) {
        errors.competitionPrice = 'Informe o preço da concorrência ou deixe em branco.';
      }

      if (!Number.isInteger(stock) || stock < 0) {
        errors.stock = 'A quantidade em estoque deve ser um número inteiro maior ou igual a zero.';
      }

      if (!Number.isInteger(minStock) || minStock < 0) {
        errors.minStock = 'O estoque mínimo deve ser um número inteiro maior ou igual a zero.';
      }

      const id = typeof data.id === 'string' ? data.id : '';
      const existing = id ? state.products.find((product) => product.id === id) : null;

      if (id && !existing) {
        errors.form = 'Produto não encontrado. Ele pode ter sido excluído.';
      }

      if (!errors.sku) {
        const duplicate = state.products.find((product) => (
          product.sku.toUpperCase() === sku.toUpperCase() && (!existing || product.id !== existing.id)
        ));
        if (duplicate) {
          errors.sku = `Já existe um produto com o SKU ${duplicate.sku}.`;
        }
      }

      if (Object.keys(errors).length) {
        return { ok: false, errors };
      }

      const now = new Date().toISOString();
      const resolvedChannel = data.channel == null && existing ? existing.channel : channel;
      const resolvedCompetitionPrice = data.competitionPrice === undefined && existing
        ? existing.competitionPrice
        : (competitionPrice == null ? null : utils.round2(competitionPrice));
      const resolvedCompetitionUrl = data.competitionUrl === undefined && existing
        ? existing.competitionUrl
        : competitionUrl;
      const resolvedExtraCost = data.extraCost === undefined && existing
        ? (Number(existing.extraCost) || 0)
        : utils.round2(extraCost);

      if (existing) {
        const stockBefore = existing.stock;
        Object.assign(existing, {
          sku,
          name,
          price: utils.round2(price),
          cost: utils.round2(cost),
          extraCost: resolvedExtraCost,
          stock: Math.floor(stock),
          minStock: Math.floor(minStock),
          competitionPrice: resolvedCompetitionPrice,
          competitionUrl: resolvedCompetitionUrl,
          channel: resolvedChannel,
          channelPrices: data.channelPrices !== undefined
            ? normalizeChannelPrices(data.channelPrices)
            : (existing.channelPrices || {}),
          demo: false,
          updatedAt: now
        });
        recordMovement(existing, stockBefore, existing.stock, 'ajuste', null, 'Edição do produto');
        persist();
        return {
          ok: true,
          product: existing,
          created: false
        };
      }

      const product = {
        id: utils.uid('p'),
        sku,
        name,
        price: utils.round2(price),
        cost: utils.round2(cost),
        extraCost: utils.round2(extraCost),
        stock: Math.floor(stock),
        minStock: Math.floor(minStock),
        competitionPrice: competitionPrice == null ? null : utils.round2(competitionPrice),
        competitionUrl,
        channel,
        channelPrices: data.channelPrices ? normalizeChannelPrices(data.channelPrices) : {},
        demo: false,
        createdAt: now,
        updatedAt: now
      };

      state.products.unshift(product);
      recordMovement(product, 0, product.stock, 'inicial', null, 'Cadastro do produto');
      persist();
      return {
        ok: true,
        product,
        created: true
      };
    },

    deleteProduct(id) {
      const index = state.products.findIndex((product) => product.id === id);
      if (index < 0) return false;
      state.products.splice(index, 1);
      persist();
      return true;
    },

    updateStock(id, value, reason, note) {
      const product = state.products.find((item) => item.id === id);
      if (!product) return { ok: false, error: 'Produto não encontrado.' };
      const stock = Number(value);
      if (!Number.isInteger(stock) || stock < 0) {
        return { ok: false, error: 'Informe uma quantidade inteira maior ou igual a zero.' };
      }
      const before = product.stock;
      product.stock = stock;
      product.updatedAt = new Date().toISOString();
      recordMovement(product, before, stock, reason || 'ajuste', null, note || '');
      persist();
      return { ok: true, product, before };
    },

    importProducts(items, options) {
      if (!state) return { ok: false, error: 'Os dados ainda não foram carregados.' };
      const mode = options && options.mode === 'replace' ? 'replace' : 'merge';
      const list = Array.isArray(items) ? items : [];
      const errors = [];
      let normalized = [];
      const seen = new Set();

      list.forEach((item, index) => {
        const src = item && typeof item === 'object' ? item : {};
        const sku = String(src.sku == null ? '' : src.sku).trim().slice(0, 40);
        const name = String(src.name == null ? '' : src.name).trim().slice(0, 90);
        if (!sku || !name) {
          errors.push({ line: src.line || index + 2, reason: 'Nome e SKU são obrigatórios.' });
          return;
        }
        const key = sku.toUpperCase();
        if (seen.has(key)) {
          errors.push({ line: src.line || index + 2, reason: `SKU duplicado na planilha (${sku}).` });
          return;
        }
        seen.add(key);

        const costNumber = Number(src.cost);
        const cost = Number.isFinite(costNumber) && costNumber >= 0 ? utils.round2(costNumber) : 0;
        const stockNumber = Number(src.stock);
        const stock = Number.isFinite(stockNumber) && stockNumber >= 0 ? Math.floor(stockNumber) : 0;
        const minNumber = Number(src.minStock);
        const minStock = Number.isFinite(minNumber) && minNumber >= 0 ? Math.floor(minNumber) : 0;
        const rawPrice = src.price;
        let price = (rawPrice === null || rawPrice === undefined || rawPrice === '') ? NaN : Number(rawPrice);
        if (!Number.isFinite(price) || price <= 0) {
          const importedPrices = normalizeChannelPrices(src.channelPrices);
          const firstChannelId = Object.keys(importedPrices)[0];
          price = firstChannelId ? importedPrices[firstChannelId].price : 0;
        }

        const product = normalizeProduct({
          sku,
          name,
          price,
          cost,
          stock,
          minStock,
          competitionPrice: src.competitionPrice,
          competitionUrl: src.competitionUrl,
          channel: src.channel,
          channelPrices: src.channelPrices,
          extraCost: src.extraCost,
          demo: false
        });

        if (!product) {
          errors.push({ line: src.line || index + 2, reason: 'Preço, custo ou estoque inválidos.' });
          return;
        }
        normalized.push({ product, hasExtraCost: src.extraCost !== undefined && src.extraCost !== null && src.extraCost !== '' });
      });

      if (!normalized.length) {
        return {
          ok: false,
          error: 'Nenhum produto válido foi encontrado na planilha.',
          errors
        };
      }

      if (mode === 'replace') {
        const ids = new Set();
        normalized = normalized.map((entry) => entry.product);
        normalized.forEach((product) => {
          if (ids.has(product.id)) product.id = utils.uid('p');
          ids.add(product.id);
        });
        const previous = new Map(state.products.map((p) => [p.sku.toUpperCase(), p.stock]));
        state.products = normalized;
        normalized.forEach((product) => {
          recordMovement(product, previous.get(product.sku.toUpperCase()) || 0, product.stock, 'importacao', null, 'Planilha (substituir)');
        });
        persist();
        return {
          ok: true,
          mode,
          added: normalized.length,
          updated: 0,
          errors
        };
      }

      let added = 0;
      let updated = 0;
      normalized.forEach(({ product, hasExtraCost }) => {
        const existing = state.products.find((item) => item.sku.toUpperCase() === product.sku.toUpperCase());
        if (existing) {
          const stockBefore = existing.stock;
          Object.assign(existing, {
            name: product.name,
            price: product.price,
            cost: product.cost,
            extraCost: hasExtraCost ? product.extraCost : (Number(existing.extraCost) || 0),
            stock: product.stock,
            minStock: product.minStock,
            competitionPrice: product.competitionPrice,
            competitionUrl: product.competitionUrl,
            channel: product.channel,
            channelPrices: normalizeChannelPrices({
              ...(existing.channelPrices || {}),
              ...(product.channelPrices || {})
            }),
            demo: false,
            updatedAt: new Date().toISOString()
          });
          recordMovement(existing, stockBefore, existing.stock, 'importacao', null, 'Planilha');
          updated += 1;
        } else {
          if (state.products.some((item) => item.id === product.id)) product.id = utils.uid('p');
          state.products.push(product);
          recordMovement(product, 0, product.stock, 'importacao', null, 'Planilha');
          added += 1;
        }
      });

      persist();
      return { ok: true, mode, added, updated, errors };
    },

    importChannelPrices(items, options) {
      if (!state) return { ok: false, error: 'Os dados ainda não foram carregados.' };
      const channelId = options && SALES_CHANNELS.some((channel) => channel.id === options.channel)
        ? options.channel
        : null;
      if (!channelId) {
        return { ok: false, error: 'Selecione o canal correspondente à planilha.' };
      }
      const channel = SALES_CHANNELS.find((item) => item.id === channelId);
      const list = Array.isArray(items) ? items : [];
      const errors = [];
      let updated = 0;
      let added = 0;
      const now = new Date().toISOString();

      list.forEach((item, index) => {
        const src = item && typeof item === 'object' ? item : {};
        const sku = String(src.sku == null ? '' : src.sku).trim().slice(0, 40);
        if (!sku) {
          errors.push({ line: src.line || index + 2, reason: 'SKU vazio.' });
          return;
        }
        const rawPrices = src.channelPrices && typeof src.channelPrices === 'object'
          ? src.channelPrices
          : { [channelId]: { price: src.price, fees: src.fees } };
        const priceMap = normalizeChannelPrices(rawPrices);
        const entry = priceMap[channelId];
        if (!entry) {
          errors.push({ line: src.line || index + 2, reason: `SKU ${sku}: preço do canal inválido.` });
          return;
        }
        const costNumber = Number(src.cost);
        const cost = Number.isFinite(costNumber) && costNumber >= 0 ? utils.round2(costNumber) : null;
        const existing = state.products.find((product) => product.sku.toUpperCase() === sku.toUpperCase());

        if (existing) {
          existing.channelPrices = normalizeChannelPrices({
            ...(existing.channelPrices || {}),
            [channelId]: entry
          });
          if (cost != null) existing.cost = cost;
          if (src.name && !existing.name) existing.name = String(src.name).trim().slice(0, 90);
          if (!(Number(existing.price) > 0)) existing.price = entry.price;
          existing.updatedAt = now;
          updated += 1;
          return;
        }

        const name = String(src.name == null ? '' : src.name).trim().slice(0, 90);
        if (!name) {
          errors.push({ line: src.line || index + 2, reason: `SKU ${sku} não existe no catálogo e veio sem nome.` });
          return;
        }
        const product = normalizeProduct({
          sku,
          name,
          price: entry.price,
          cost: cost == null ? 0 : cost,
          stock: 0,
          minStock: 0,
          channel: MARKETPLACES.some((market) => market.id === channelId) ? channelId : DEFAULT_CHANNEL,
          channelPrices: { [channelId]: entry },
          demo: false
        });
        if (!product) {
          errors.push({ line: src.line || index + 2, reason: `SKU ${sku}: dados inválidos.` });
          return;
        }
        state.products.push(product);
        added += 1;
      });

      if (updated || added) persist();
      return {
        ok: updated + added > 0,
        mode: 'channel',
        channel: channelId,
        channelName: channel ? channel.name : channelId,
        updated,
        added,
        errors,
        error: updated + added > 0 ? '' : 'Nenhum preço de canal válido foi encontrado na planilha.'
      };
    },

    cashSummary() {
      const list = state && Array.isArray(state.cashEntries) ? state.cashEntries : [];
      let balance = 0;
      let receivable = 0;
      let payable = 0;
      let inDone = 0;
      let outDone = 0;
      let pendingIn = 0;
      let pendingOut = 0;
      list.forEach((entry) => {
        if (entry.status === 'realizado') {
          if (entry.direction === 'in') { balance += entry.amount; inDone += entry.amount; }
          else { balance -= entry.amount; outDone += entry.amount; }
        } else if (entry.direction === 'in') {
          receivable += entry.amount;
          pendingIn += 1;
        } else {
          payable += entry.amount;
          pendingOut += 1;
        }
      });
      return {
        balance: utils.round2(balance),
        receivable: utils.round2(receivable),
        payable: utils.round2(payable),
        inDone: utils.round2(inDone),
        outDone: utils.round2(outDone),
        pendingIn,
        pendingOut,
        count: list.length
      };
    },

    saveCashEntry(input) {
      if (!state) return { ok: false, error: 'Os dados ainda não foram carregados.' };
      const data = input && typeof input === 'object' ? input : {};
      const direction = data.direction === 'out' ? 'out' : 'in';
      const status = data.status === 'previsto' ? 'previsto' : 'realizado';
      const amount = Number(data.amount);
      const description = String(data.description == null ? '' : data.description).trim().slice(0, 140);
      const channel = data.channel ? String(data.channel).trim().slice(0, 40) : null;
      const category = String(data.category == null ? '' : data.category).trim().slice(0, 40) || 'Outros';
      const entryDate = typeof data.entryDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.entryDate)
        ? data.entryDate
        : utils.dateKey(new Date());
      const note = String(data.note == null ? '' : data.note).trim().slice(0, 300);
      const receiptUrl = data.receiptUrl === undefined ? null : String(data.receiptUrl || '').trim().slice(0, 1000);
      const receiptName = data.receiptName === undefined ? null : String(data.receiptName || '').trim().slice(0, 300);

      if (!Number.isFinite(amount) || amount <= 0) {
        return { ok: false, error: 'Informe um valor maior que zero.' };
      }

      const now = new Date().toISOString();
      const id = typeof data.id === 'string' ? data.id : '';
      const existing = id ? state.cashEntries.find((entry) => entry.id === id) : null;

      if (existing) {
        Object.assign(existing, {
          direction,
          status,
          amount: utils.round2(amount),
          description: description || (direction === 'in' ? 'Receita' : 'Despesa'),
          channel,
          category,
          entryDate,
          note,
          receiptUrl: receiptUrl == null ? (existing.receiptUrl || '') : receiptUrl,
          receiptName: receiptName == null ? (existing.receiptName || '') : receiptName,
          updatedAt: now
        });
        sortCashEntries(state.cashEntries);
        persist();
        return { ok: true, entry: existing, created: false };
      }

      const entry = {
        id: utils.uid('c'),
        direction,
        status,
        amount: utils.round2(amount),
        description: description || (direction === 'in' ? 'Receita' : 'Despesa'),
        channel,
        category,
        entryDate,
        note,
        receiptUrl: receiptUrl || '',
        receiptName: receiptName || '',
        createdAt: now,
        updatedAt: now
      };
      state.cashEntries.unshift(entry);
      sortCashEntries(state.cashEntries);
      persist();
      return { ok: true, entry, created: true };
    },

    deleteCashEntry(id) {
      if (!state) return false;
      const index = state.cashEntries.findIndex((entry) => entry.id === id);
      if (index < 0) return false;
      state.cashEntries.splice(index, 1);
      persist();
      return true;
    },

    realizeCashEntry(id) {
      if (!state) return null;
      const entry = state.cashEntries.find((item) => item.id === id);
      if (!entry) return null;
      entry.status = 'realizado';
      entry.entryDate = utils.dateKey(new Date());
      entry.updatedAt = new Date().toISOString();
      sortCashEntries(state.cashEntries);
      persist();
      return entry;
    },

    replaceCashEntries(items) {
      if (!state) return { ok: false, count: 0 };
      const seen = new Set();
      const list = (Array.isArray(items) ? items : [])
        .map(normalizeCashEntry)
        .filter(Boolean)
        .filter((entry) => {
          if (seen.has(entry.id)) return false;
          seen.add(entry.id);
          return true;
        });
      state.cashEntries = sortCashEntries(list);
      persist();
      return { ok: true, count: state.cashEntries.length };
    },

    hasDemoData() {
      if (!state) return 0;
      const seed = new Set(SEED_SKUS);
      return state.products.filter((product) => product.demo === true || seed.has(product.sku.toUpperCase())).length;
    },

    clearDemoData() {
      if (!state) return { products: 0, sales: 0 };
      const seed = new Set(SEED_SKUS);
      const demoProducts = state.products.filter((product) => (
        product.demo === true || seed.has(product.sku.toUpperCase())
      ));
      if (!demoProducts.length) return { products: 0, sales: 0 };

      const demoIds = new Set(demoProducts.map((product) => product.id));
      const demoSkus = new Set(demoProducts.map((product) => product.sku.toUpperCase()));
      const beforeSales = state.sales.length;

      state.products = state.products.filter((product) => !demoIds.has(product.id));
      state.sales = state.sales.filter((sale) => !sale.items.some((item) => (
        (item.productId && demoIds.has(item.productId)) ||
        demoSkus.has(String(item.sku || '').toUpperCase())
      )));

      persist();
      return { products: demoProducts.length, sales: beforeSales - state.sales.length };
    },

    productChannelEntries,

    totalCostOf,

    channelPricesFor(product) {
      return normalizeChannelPrices(product && product.channelPrices);
    },

    channelEntriesFor,

    priceMargin,

    purchaseQuote,

    compareChannels,

    setSound(enabled) {
      state.settings.sound = Boolean(enabled);
      persist();
    },

    setSheetSyncUrl(url) {
      state.settings.sheetSyncUrl = typeof url === 'string' ? url.trim().slice(0, 1000) : '';
      persist();
    },

    /**
     * Registra uma venda real (balcão, WhatsApp, Instagram, marketplace sem API...).
     * input: { channelId, channelName, items: [{ productId, qty, unitPrice }], discount, at, note, allowNegative }
     * Baixa o estoque e calcula custo, taxas do canal e lucro por item.
     */
    registerSale(input) {
      if (!state) return { ok: false, error: 'Os dados ainda não foram carregados.' };
      const data = input && typeof input === 'object' ? input : {};
      const rawItems = Array.isArray(data.items) ? data.items : [];
      if (!rawItems.length) return { ok: false, error: 'Adicione pelo menos um produto.' };

      const channelId = String(data.channelId || '').slice(0, 40) || null;
      const known = SALES_CHANNELS.find((c) => c.id === channelId);
      const channelName = String(data.channelName || (known ? known.name : 'Loja física')).trim().slice(0, 40) || 'Loja física';
      const isMarket = MARKETPLACES.some((m) => m.id === channelId);

      const lines = [];
      const shortages = [];
      for (const raw of rawItems) {
        const product = state.products.find((p) => p.id === raw.productId);
        const qty = Math.floor(Number(raw.qty));
        const unitPrice = utils.round2(Number(raw.unitPrice));
        if (!product) return { ok: false, error: 'Produto não encontrado no catálogo.' };
        if (!Number.isInteger(qty) || qty <= 0) return { ok: false, error: `Quantidade inválida para ${product.name}.` };
        if (!Number.isFinite(unitPrice) || unitPrice < 0) return { ok: false, error: `Preço inválido para ${product.name}.` };
        const already = lines.filter((l) => l.product.id === product.id).reduce((s, l) => s + l.qty, 0);
        if (product.stock < already + qty) shortages.push(`${product.sku} (tem ${product.stock}, pediu ${already + qty})`);
        lines.push({ product, qty, unitPrice });
      }
      if (shortages.length && data.allowNegative !== true) {
        return { ok: false, needsConfirm: true, error: `Estoque insuficiente: ${shortages.join(', ')}.` };
      }

      const gross = utils.round2(lines.reduce((s, l) => s + l.qty * l.unitPrice, 0));
      const discount = Math.min(gross, Math.max(0, utils.round2(Number(data.discount) || 0)));
      const factor = gross > 0 ? (gross - discount) / gross : 1;

      const items = lines.map((l) => {
        const unit = utils.round2(l.unitPrice * factor);
        const cost = utils.round2(totalCostOf(l.product) * l.qty);
        let fees = 0;
        if (isMarket) {
          const m = priceMargin(unit, totalCostOf(l.product), channelId);
          fees = utils.round2(m.totalFees * l.qty);
        }
        return {
          productId: l.product.id,
          sku: l.product.sku,
          name: l.product.name,
          qty: l.qty,
          unitPrice: unit,
          cost,
          fees,
          profit: utils.round2(unit * l.qty - cost - fees)
        };
      });

      const now = new Date().toISOString();
      const saleId = utils.uid('s');
      lines.forEach((l) => {
        const before = l.product.stock;
        l.product.stock = Math.max(0, l.product.stock - l.qty);
        l.product.updatedAt = now;
        recordMovement(l.product, before, l.product.stock, 'venda', saleId, channelName);
      });
      const customer = data.customerId
        ? state.customers.find((c) => c.id === data.customerId)
        : (data.customerName ? StoreExtensions.ensureCustomer(data.customerName) : null);

      const total = utils.round2(gross - discount);
      // Diferença de arredondamento do rateio vai para o lucro do último item.
      const drift = utils.round2(total - items.reduce((s, i) => s + i.unitPrice * i.qty, 0));
      if (drift) items[items.length - 1].profit = utils.round2(items[items.length - 1].profit + drift);
      const profit = utils.round2(items.reduce((s, i) => s + i.profit, 0));
      const sale = normalizeSale({
        id: saleId,
        customerId: customer ? customer.id : null,
        customerName: customer ? customer.name : '',
        at: validIso(data.at) || now,
        channel: channelName,
        channelId: isMarket ? channelId : null,
        items,
        total,
        profit,
        status: 'paid',
        note: data.note
      });
      state.sales.unshift(sale);
      state.sales.sort((a, b) => new Date(b.at) - new Date(a.at));
      persist();
      return { ok: true, sale, lowStock: lowStock(), shortages };
    },

    /** Cancela uma venda lançada no ERP e devolve os itens ao estoque. */
    cancelSale(id) {
      if (!state) return { ok: false, error: 'Os dados ainda não foram carregados.' };
      const sale = state.sales.find((s) => s.id === id);
      if (!sale) return { ok: false, error: 'Venda não encontrada.' };
      if (sale.status === 'cancelled') return { ok: false, error: 'Esta venda já está cancelada.' };
      if (String(sale.id).startsWith('ml_')) {
        return { ok: false, error: 'Vendas do Mercado Livre são canceladas automaticamente quando o pedido é cancelado lá.' };
      }
      const now = new Date().toISOString();
      sale.items.forEach((item) => {
        const product = state.products.find((p) => p.id === item.productId)
          || state.products.find((p) => p.sku.toUpperCase() === String(item.sku || '').toUpperCase());
        if (product) {
          const before = product.stock;
          product.stock += item.qty;
          product.updatedAt = now;
          recordMovement(product, before, product.stock, 'cancelamento', sale.id, '');
        }
      });
      sale.status = 'cancelled';
      persist();
      return { ok: true, sale };
    },

    // Substitui o catálogo pelo que veio do banco, preservando id, custo extra e datas.
    replaceProducts(items) {
      if (!state) return { ok: false, count: 0 };
      const seenIds = new Set();
      const seenSkus = new Set();
      const list = [];
      (Array.isArray(items) ? items : []).forEach((raw) => {
        const product = normalizeProduct(raw);
        if (!product) return;
        const key = product.sku.toUpperCase();
        if (seenSkus.has(key) || seenIds.has(product.id)) return;
        seenSkus.add(key);
        seenIds.add(product.id);
        list.push(product);
      });
      state.products = list;
      persist();
      return { ok: true, count: list.length };
    },

    replaceSales(items) {
      if (!state) return { ok: false, count: 0 };
      const seen = new Set();
      state.sales = (Array.isArray(items) ? items : [])
        .map(normalizeSale)
        .filter(Boolean)
        .filter((sale) => {
          if (seen.has(sale.id)) return false;
          seen.add(sale.id);
          return true;
        })
        .sort((a, b) => new Date(b.at) - new Date(a.at));
      persist();
      return { ok: true, count: state.sales.length };
    },

    applyRemoteMarketplaces(rows) {
      if (!state || !Array.isArray(rows)) return 0;
      let changed = 0;
      rows.forEach((row) => {
        const config = row && state.marketplaces[row.id];
        if (!config) return;
        config.apiConnected = row.api_connected === true;
        config.enabled = config.apiConnected && row.enabled === true;
        config.fees = normalizeFees({ commissionPct: row.commission_pct, fixedFee: row.fixed_fee });
        config.credentials = normalizeCredentials({ ...config.credentials, account: row.account || '' });
        config.lastSync = validIso(row.last_sync);
        config.lastError = row.last_error ? String(row.last_error).slice(0, 300) : '';
        config.updatedAt = validIso(row.updated_at) || config.updatedAt;
        changed += 1;
      });
      persist();
      return changed;
    },

    saveMarketplace(id, payload) {
      const config = state.marketplaces[id];
      if (!config) return { ok: false, error: 'Canal não encontrado.' };
      const input = payload && typeof payload === 'object' ? payload : {};
      const credentialsInput = input.credentials && typeof input.credentials === 'object'
        ? input.credentials
        : input;

      const merged = normalizeCredentials({ ...config.credentials, ...credentialsInput });
      const fees = normalizeFees(input.fees || config.fees);
      const hadCredentials = hasAnyCredentials(config.credentials);

      config.credentials = merged;
      config.fees = fees;

      config.updatedAt = new Date().toISOString();
      persist();

      return {
        ok: true,
        enabled: config.enabled,
        full: hasFullCredentials(merged),
        hadCredentials,
        hasAny: hasAnyCredentials(merged),
        fees
      };
    },

    setMarketplaceEnabled(id, enabled) {
      const config = state.marketplaces[id];
      if (!config) return { ok: false, reason: 'not-found' };
      if (enabled && marketplaceStatus(id).key !== 'connected') {
        return { ok: false, reason: 'not-connected' };
      }

      config.enabled = Boolean(enabled);
      config.updatedAt = new Date().toISOString();
      persist();
      return { ok: true };
    },

    clearMarketplaceCredentials(id) {
      const config = state.marketplaces[id];
      if (!config) return false;
      config.credentials = normalizeCredentials(null);
      config.enabled = false;
      config.lastSync = null;
      config.updatedAt = new Date().toISOString();
      persist();
      return true;
    },

    syncMarketplace(id) {
      const config = state.marketplaces[id];
      if (!config) return { ok: false, reason: 'not-found' };
      if (marketplaceStatus(id).key !== 'connected') {
        return { ok: false, reason: 'not-connected' };
      }
      config.lastSync = new Date().toISOString();
      persist();
      return { ok: true, lastSync: config.lastSync };
    },

    buildBackup() {
      return {
        app: BACKUP_APP,
        schemaVersion: SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        data: {
          products: state.products,
          sales: state.sales,
          cashEntries: state.cashEntries || [],
          marketplaces: state.marketplaces,
          settings: state.settings,
          movements: state.movements || [],
          customers: state.customers || [],
          suppliers: state.suppliers || [],
          purchases: state.purchases || []
        }
      };
    },

    importBackup(text) {
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch (error) {
        throw new Error('O arquivo selecionado não é um JSON válido.');
      }

      const data = parsed && parsed.data && typeof parsed.data === 'object'
        ? parsed.data
        : parsed;

      if (!data || typeof data !== 'object' || !Array.isArray(data.products)) {
        throw new Error('Backup inválido: a lista de produtos não foi encontrada.');
      }

      const products = [];
      const seenSkus = new Set();
      const seenIds = new Set();

      data.products.forEach((raw, index) => {
        const product = normalizeProduct(raw);
        if (!product) {
          throw new Error(`Produto inválido no backup (item ${index + 1}). Verifique SKU, nome, preço e estoque.`);
        }
        const key = product.sku.toUpperCase();
        if (seenSkus.has(key)) {
          throw new Error(`O backup tem SKUs duplicados (${product.sku}).`);
        }
        seenSkus.add(key);
        if (seenIds.has(product.id)) product.id = utils.uid('p');
        seenIds.add(product.id);
        products.push(product);
      });

      const sales = (Array.isArray(data.sales) ? data.sales : [])
        .map(normalizeSale)
        .filter(Boolean)
        .sort((a, b) => new Date(b.at) - new Date(a.at));

      state = normalizeCollections({
        schemaVersion: SCHEMA_VERSION,
        createdAt: validIso(data.createdAt) || new Date().toISOString(),
        products,
        sales,
        cashEntries: sortCashEntries(
          (Array.isArray(data.cashEntries) ? data.cashEntries : []).map(normalizeCashEntry).filter(Boolean)
        ),
        marketplaces: mergeMarketplaces(data.marketplaces),
        settings: normalizeSettings(data.settings)
      }, data);

      persist();

      return {
        products: products.length,
        sales: sales.length,
        marketplaces: MARKETPLACES.length
      };
    }
  };

  /* ---------------------------------------------------------
     Kardex, clientes, fornecedores e compras
     --------------------------------------------------------- */

  const MAX_MOVEMENTS = 5000;
  const MOVEMENT_REASONS = {
    venda: 'Venda',
    cancelamento: 'Cancelamento de venda',
    ajuste: 'Ajuste manual',
    inventario: 'Inventário',
    compra: 'Recebimento de compra',
    importacao: 'Importação de planilha',
    inicial: 'Estoque inicial',
    perda: 'Perda / avaria',
    devolucao: 'Devolução de cliente',
    mercadolivre: 'Mercado Livre'
  };
  const FULFILLMENT = [
    { id: 'novo', label: 'Novo' },
    { id: 'separado', label: 'Separado' },
    { id: 'enviado', label: 'Enviado' },
    { id: 'entregue', label: 'Entregue' }
  ];
  const PURCHASE_STATUS = {
    rascunho: 'Rascunho',
    enviado: 'Enviado ao fornecedor',
    recebido: 'Recebido',
    cancelado: 'Cancelado'
  };

  function text(value, max) {
    return String(value == null ? '' : value).trim().slice(0, max);
  }

  function safeId(value, prefix) {
    return typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value) ? value : utils.uid(prefix);
  }

  function normalizeMovement(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const delta = Number(raw.delta);
    if (!Number.isInteger(delta) || delta === 0) return null;
    const before = Number(raw.before);
    const after = Number(raw.after);
    return {
      id: safeId(raw.id, 'm'),
      at: validIso(raw.at) || new Date().toISOString(),
      productId: typeof raw.productId === 'string' ? raw.productId : null,
      sku: text(raw.sku, 40),
      name: text(raw.name, 90),
      delta,
      before: Number.isFinite(before) ? before : null,
      after: Number.isFinite(after) ? after : null,
      reason: MOVEMENT_REASONS[raw.reason] ? raw.reason : 'ajuste',
      ref: raw.ref ? text(raw.ref, 80) : null,
      note: text(raw.note, 200)
    };
  }

  function normalizeCustomer(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name = text(raw.name, 90);
    if (!name) return null;
    const now = new Date().toISOString();
    return {
      id: safeId(raw.id, 'cl'),
      name,
      doc: text(raw.doc, 20),
      phone: text(raw.phone, 30),
      email: text(raw.email, 120),
      city: text(raw.city, 60),
      note: text(raw.note, 300),
      createdAt: validIso(raw.createdAt) || now,
      updatedAt: validIso(raw.updatedAt) || now
    };
  }

  function normalizeSupplier(raw) {
    const base = normalizeCustomer(raw);
    if (!base) return null;
    base.id = safeId(raw.id, 'f');
    base.contact = text(raw.contact, 60);
    base.leadTimeDays = Number.isInteger(Number(raw.leadTimeDays)) && Number(raw.leadTimeDays) >= 0
      ? Number(raw.leadTimeDays) : null;
    delete base.city;
    return base;
  }

  function normalizePurchase(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) return null;
    const items = raw.items.map((item) => {
      if (!item || typeof item !== 'object') return null;
      const qty = Number(item.qty);
      const unitCost = Number(item.unitCost);
      const name = text(item.name, 120);
      if (!name || !Number.isInteger(qty) || qty <= 0) return null;
      if (!Number.isFinite(unitCost) || unitCost < 0) return null;
      return {
        productId: typeof item.productId === 'string' ? item.productId : null,
        sku: text(item.sku, 40),
        supplierCode: text(item.supplierCode, 60),
        name,
        qty,
        unitCost: utils.round2(unitCost)
      };
    }).filter(Boolean);
    if (!items.length) return null;
    const freightNumber = Number(raw.freight);
    const freight = Number.isFinite(freightNumber) && freightNumber > 0 ? utils.round2(freightNumber) : 0;
    const subtotal = utils.round2(items.reduce((s, i) => s + i.qty * i.unitCost, 0));
    const now = new Date().toISOString();
    return {
      id: safeId(raw.id, 'pc'),
      number: text(raw.number, 30),
      supplierId: typeof raw.supplierId === 'string' ? raw.supplierId : null,
      supplierName: text(raw.supplierName, 90),
      status: PURCHASE_STATUS[raw.status] ? raw.status : 'rascunho',
      items,
      freight,
      subtotal,
      total: utils.round2(subtotal + freight),
      expectedAt: validIso(raw.expectedAt),
      receivedAt: validIso(raw.receivedAt),
      nfeKey: text(raw.nfeKey, 44).replace(/\D/g, ''),
      note: text(raw.note, 300),
      createdAt: validIso(raw.createdAt) || now,
      updatedAt: validIso(raw.updatedAt) || now
    };
  }

  function dedupeById(list) {
    const seen = new Set();
    return list.filter((item) => {
      if (!item || seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
  }

  function normalizeCollections(target, raw) {
    target.movements = dedupeById((Array.isArray(raw.movements) ? raw.movements : []).map(normalizeMovement))
      .sort((a, b) => new Date(b.at) - new Date(a.at))
      .slice(0, MAX_MOVEMENTS);
    target.customers = dedupeById((Array.isArray(raw.customers) ? raw.customers : []).map(normalizeCustomer))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    target.suppliers = dedupeById((Array.isArray(raw.suppliers) ? raw.suppliers : []).map(normalizeSupplier))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    target.purchases = dedupeById((Array.isArray(raw.purchases) ? raw.purchases : []).map(normalizePurchase))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    return target;
  }

  /** Registra uma movimentação de estoque (kardex). Não persiste: quem chama persiste. */
  function recordMovement(product, before, after, reason, ref, note) {
    if (!state || !product) return null;
    const delta = Number(after) - Number(before);
    if (!Number.isInteger(delta) || delta === 0) return null;
    if (!Array.isArray(state.movements)) state.movements = [];
    const movement = normalizeMovement({
      at: new Date().toISOString(),
      productId: product.id,
      sku: product.sku,
      name: product.name,
      delta,
      before,
      after,
      reason,
      ref,
      note
    });
    state.movements.unshift(movement);
    if (state.movements.length > MAX_MOVEMENTS) state.movements.length = MAX_MOVEMENTS;
    return movement;
  }

  function findProductFor(item) {
    if (!item) return null;
    return (item.productId && state.products.find((p) => p.id === item.productId))
      || (item.sku && state.products.find((p) => p.sku.toUpperCase() === String(item.sku).toUpperCase()))
      || null;
  }

  function nextPurchaseNumber() {
    const max = state.purchases.reduce((m, p) => {
      const match = /^PC-(\d+)$/.exec(String(p.number));
      const n = match ? Number(match[1]) : 0;
      return Number.isFinite(n) && n > m ? n : m;
    }, 0);
    return `PC-${String(max + 1).padStart(4, '0')}`;
  }

  function replaceList(key, items, normalizer, sorter) {
    if (!state) return { ok: false, count: 0 };
    let list = dedupeById((Array.isArray(items) ? items : []).map(normalizer));
    if (sorter) list = list.sort(sorter);
    state[key] = list;
    persist();
    return { ok: true, count: list.length };
  }

  const StoreExtensions = {
    MOVEMENT_REASONS,
    FULFILLMENT,
    PURCHASE_STATUS,

    /* ---------- kardex ---------- */

    movementsFor(productId, limit) {
      if (!state) return [];
      const list = state.movements.filter((m) => m.productId === productId);
      return limit ? list.slice(0, limit) : list;
    },

    /** Ajuste com motivo (inventário, perda, devolução...). */
    adjustStock(id, newStock, reason, note) {
      const product = state && state.products.find((p) => p.id === id);
      if (!product) return { ok: false, error: 'Produto não encontrado.' };
      const stock = Number(newStock);
      if (!Number.isInteger(stock) || stock < 0) {
        return { ok: false, error: 'Informe uma quantidade inteira maior ou igual a zero.' };
      }
      const before = product.stock;
      if (stock === before) return { ok: true, product, before, unchanged: true };
      product.stock = stock;
      product.updatedAt = new Date().toISOString();
      recordMovement(product, before, stock, MOVEMENT_REASONS[reason] ? reason : 'ajuste', null, note);
      persist();
      return { ok: true, product, before };
    },

    replaceMovements(items) {
      // O banco guarda tudo; o aparelho mantém só as mais recentes.
      const result = replaceList('movements', items, normalizeMovement, (a, b) => new Date(b.at) - new Date(a.at));
      if (state.movements.length > MAX_MOVEMENTS) {
        state.movements.length = MAX_MOVEMENTS;
        persist();
      }
      return result;
    },

    /* ---------- expedição ---------- */

    setFulfillment(ids, status) {
      if (!state || !FULFILLMENT.some((f) => f.id === status)) return { ok: false, count: 0 };
      const set = new Set(Array.isArray(ids) ? ids : [ids]);
      const now = new Date().toISOString();
      let count = 0;
      state.sales.forEach((sale) => {
        if (!set.has(sale.id) || sale.status === 'cancelled' || sale.fulfillment === status) return;
        sale.fulfillment = status;
        sale.fulfillmentAt = now;
        count += 1;
      });
      if (count) persist();
      return { ok: true, count };
    },

    setSaleTracking(id, code) {
      const sale = state && state.sales.find((s) => s.id === id);
      if (!sale) return { ok: false };
      sale.tracking = text(code, 60);
      persist();
      return { ok: true, sale };
    },

    /** Itens a separar (somados por SKU) dos pedidos informados. */
    pickingList(ids) {
      const set = new Set(ids);
      const map = new Map();
      state.sales.filter((s) => set.has(s.id) && s.status !== 'cancelled').forEach((sale) => {
        sale.items.forEach((item) => {
          const key = (item.sku || item.name).toUpperCase();
          const row = map.get(key) || { sku: item.sku, name: item.name, qty: 0, orders: [] };
          row.qty += item.qty;
          row.orders.push(sale.externalId || sale.id);
          map.set(key, row);
        });
      });
      return [...map.values()].sort((a, b) => String(a.sku).localeCompare(String(b.sku)));
    },

    /* ---------- clientes ---------- */

    saveCustomer(input) {
      if (!state) return { ok: false, error: 'Os dados ainda não foram carregados.' };
      const data = input && typeof input === 'object' ? input : {};
      if (!text(data.name, 90)) return { ok: false, errors: { name: 'Informe o nome do cliente.' } };
      const email = text(data.email, 120);
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return { ok: false, errors: { email: 'E-mail inválido.' } };
      }
      const existing = data.id ? state.customers.find((c) => c.id === data.id) : null;
      const now = new Date().toISOString();
      const customer = normalizeCustomer({ ...(existing || {}), ...data, id: existing ? existing.id : undefined, updatedAt: now });
      if (existing) Object.assign(existing, customer);
      else state.customers.push(customer);
      state.customers.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
      persist();
      return { ok: true, customer: existing || customer, created: !existing };
    },

    /** Acha pelo nome exato (sem diferenciar maiúsculas) ou cria. */
    ensureCustomer(name) {
      const clean = text(name, 90);
      if (!clean || !state) return null;
      const found = state.customers.find((c) => c.name.toLowerCase() === clean.toLowerCase());
      if (found) return found;
      return StoreExtensions.saveCustomer({ name: clean }).customer;
    },

    deleteCustomer(id) {
      const index = state.customers.findIndex((c) => c.id === id);
      if (index < 0) return false;
      state.customers.splice(index, 1);
      persist();
      return true;
    },

    customerStats() {
      const stats = new Map();
      state.sales.forEach((sale) => {
        if (sale.status === 'cancelled' || !sale.customerId) return;
        const row = stats.get(sale.customerId) || { orders: 0, total: 0, profit: 0, lastAt: null };
        row.orders += 1;
        row.total = utils.round2(row.total + sale.total);
        row.profit = utils.round2(row.profit + (Number(sale.profit) || 0));
        if (!row.lastAt || new Date(sale.at) > new Date(row.lastAt)) row.lastAt = sale.at;
        stats.set(sale.customerId, row);
      });
      return state.customers.map((c) => ({
        ...c,
        ...(stats.get(c.id) || { orders: 0, total: 0, profit: 0, lastAt: null }),
        ticket: stats.get(c.id) ? utils.round2(stats.get(c.id).total / stats.get(c.id).orders) : 0
      }));
    },

    replaceCustomers(items) {
      return replaceList('customers', items, normalizeCustomer, (a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    },

    /* ---------- fornecedores ---------- */

    saveSupplier(input) {
      if (!state) return { ok: false, error: 'Os dados ainda não foram carregados.' };
      const data = input && typeof input === 'object' ? input : {};
      if (!text(data.name, 90)) return { ok: false, errors: { name: 'Informe o nome do fornecedor.' } };
      const existing = data.id ? state.suppliers.find((s) => s.id === data.id) : null;
      const supplier = normalizeSupplier({ ...(existing || {}), ...data, id: existing ? existing.id : undefined, updatedAt: new Date().toISOString() });
      if (existing) Object.assign(existing, supplier);
      else state.suppliers.push(supplier);
      state.suppliers.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
      persist();
      return { ok: true, supplier: existing || supplier, created: !existing };
    },

    ensureSupplier(name, doc) {
      const clean = text(name, 90);
      if (!clean || !state) return null;
      const digits = String(doc || '').replace(/\D/g, '');
      const found = state.suppliers.find((s) => (digits && s.doc.replace(/\D/g, '') === digits)
        || s.name.toLowerCase() === clean.toLowerCase());
      if (found) return found;
      return StoreExtensions.saveSupplier({ name: clean, doc: digits }).supplier;
    },

    deleteSupplier(id) {
      const index = state.suppliers.findIndex((s) => s.id === id);
      if (index < 0) return false;
      state.suppliers.splice(index, 1);
      persist();
      return true;
    },

    replaceSuppliers(items) {
      return replaceList('suppliers', items, normalizeSupplier, (a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    },

    /* ---------- compras ---------- */

    savePurchase(input) {
      if (!state) return { ok: false, error: 'Os dados ainda não foram carregados.' };
      const data = input && typeof input === 'object' ? input : {};
      const existing = data.id ? state.purchases.find((p) => p.id === data.id) : null;
      if (existing && (existing.status === 'recebido' || existing.status === 'cancelado')) {
        return { ok: false, error: 'Pedidos recebidos ou cancelados não podem ser editados.' };
      }
      const supplier = data.supplierId ? state.suppliers.find((s) => s.id === data.supplierId) : null;
      const purchase = normalizePurchase({
        ...(existing || {}),
        ...data,
        id: existing ? existing.id : undefined,
        number: existing ? existing.number : (data.number || nextPurchaseNumber()),
        supplierName: supplier ? supplier.name : (data.supplierName || (existing && existing.supplierName) || ''),
        status: existing ? (data.status || existing.status) : (data.status || 'rascunho'),
        receivedAt: null,
        updatedAt: new Date().toISOString()
      });
      if (!purchase) return { ok: false, error: 'Adicione ao menos um item com quantidade e custo.' };
      if (purchase.status === 'recebido') purchase.status = 'enviado';
      if (existing) Object.assign(existing, purchase);
      else state.purchases.unshift(purchase);
      persist();
      return { ok: true, purchase: existing || purchase, created: !existing };
    },

    /** Monta um rascunho com as sugestões de reposição ([{productId, qty}]). */
    purchaseFromSuggestions(lines, supplierId) {
      const items = (Array.isArray(lines) ? lines : []).map((line) => {
        const product = state.products.find((p) => p.id === line.productId);
        if (!product || !(line.qty > 0)) return null;
        return { productId: product.id, sku: product.sku, name: product.name, qty: Math.ceil(line.qty), unitCost: product.cost };
      }).filter(Boolean);
      if (!items.length) return { ok: false, error: 'Nenhum item para comprar.' };
      return StoreExtensions.savePurchase({ supplierId: supplierId || null, items, note: 'Gerado pela sugestão de reposição.' });
    },

    /**
     * Recebe a compra: soma ao estoque, recalcula o custo médio ponderado
     * (frete rateado pelo valor) e grava o kardex. Itens sem produto no
     * catálogo podem ser criados (createMissing).
     */
    receivePurchase(id, options) {
      const opts = options || {};
      const purchase = state && state.purchases.find((p) => p.id === id);
      if (!purchase) return { ok: false, error: 'Pedido de compra não encontrado.' };
      if (purchase.status === 'recebido') return { ok: false, error: 'Este pedido já foi recebido.' };
      if (purchase.status === 'cancelado') return { ok: false, error: 'Este pedido está cancelado.' };

      const missing = purchase.items.filter((item) => !findProductFor(item));
      if (missing.length && !opts.createMissing) {
        return {
          ok: false,
          needsProducts: true,
          missing,
          error: `${missing.length} item(ns) não existem no catálogo: ${missing.map((i) => i.sku || i.name).join(', ')}.`
        };
      }

      const now = new Date().toISOString();
      const created = [];
      const updated = [];
      purchase.items.forEach((item) => {
        const share = purchase.subtotal > 0 ? (item.qty * item.unitCost) / purchase.subtotal : 0;
        const landedUnit = utils.round2(item.unitCost + (purchase.freight * share) / item.qty);
        let product = findProductFor(item);
        if (!product) {
          let sku = item.sku || item.supplierCode || utils.uid('SKU').slice(0, 12).toUpperCase();
          while (state.products.some((p) => p.sku.toUpperCase() === sku.toUpperCase())) sku = `${sku}-N`;
          product = normalizeProduct({ sku, name: item.name.slice(0, 90), price: 0, cost: landedUnit, stock: 0, minStock: 0, demo: false });
          state.products.push(product);
          created.push(product);
        }
        const before = product.stock;
        const oldCost = Number(product.cost) || 0;
        const newStock = before + item.qty;
        product.cost = before > 0 && oldCost > 0
          ? utils.round2((before * oldCost + item.qty * landedUnit) / newStock)
          : landedUnit;
        product.stock = newStock;
        product.updatedAt = now;
        item.productId = product.id;
        item.sku = product.sku;
        recordMovement(product, before, newStock, 'compra', purchase.number || purchase.id,
          purchase.supplierName ? `Fornecedor: ${purchase.supplierName}` : '');
        updated.push({ sku: product.sku, qty: item.qty, cost: product.cost, oldCost });
      });

      purchase.status = 'recebido';
      purchase.receivedAt = validIso(opts.receivedAt) || now;
      purchase.updatedAt = now;

      let cashEntry = null;
      if (opts.launchCash && Store.saveCashEntry) {
        const result = Store.saveCashEntry({
          direction: 'out',
          status: opts.cashStatus === 'realizado' ? 'realizado' : 'previsto',
          amount: purchase.total,
          description: `Compra ${purchase.number}${purchase.supplierName ? ` · ${purchase.supplierName}` : ''}`,
          category: 'Compra de estoque',
          entryDate: (opts.dueDate || now).slice(0, 10)
        });
        cashEntry = result && result.entry ? result.entry : null;
      }
      persist();
      return { ok: true, purchase, created, updated, cashEntry };
    },

    setPurchaseStatus(id, status) {
      const purchase = state && state.purchases.find((p) => p.id === id);
      if (!purchase) return { ok: false, error: 'Pedido não encontrado.' };
      if (purchase.status === 'recebido') return { ok: false, error: 'Pedido já recebido; o estoque já foi lançado.' };
      if (!['rascunho', 'enviado', 'cancelado'].includes(status)) return { ok: false, error: 'Status inválido.' };
      purchase.status = status;
      purchase.updatedAt = new Date().toISOString();
      persist();
      return { ok: true, purchase };
    },

    deletePurchase(id) {
      const index = state.purchases.findIndex((p) => p.id === id);
      if (index < 0) return { ok: false };
      if (state.purchases[index].status === 'recebido') {
        return { ok: false, error: 'Pedidos recebidos ficam no histórico. Cancele em vez de excluir.' };
      }
      state.purchases.splice(index, 1);
      persist();
      return { ok: true };
    },

    replacePurchases(items) {
      return replaceList('purchases', items, normalizePurchase, (a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    },

    _normalize: { normalizeMovement, normalizeCustomer, normalizeSupplier, normalizePurchase }
  };

  Object.assign(Store, StoreExtensions);

  window.ERP = {
    Store,
    MARKETPLACES,
    SALES_CHANNELS,
    utils,
    STORAGE_KEY,
    DEFAULT_CHANNEL,
    DEFAULT_FEES
  };
})();
