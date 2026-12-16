/* =========================================================
   The3dig ERP — camada de dados
   LocalStorage + regras de negócio (sem dependências)
   ========================================================= */
(function () {
  'use strict';

  const STORAGE_KEY = 'the3dig.erp.v1';
  const SCHEMA_VERSION = 2;
  const BACKUP_APP = 'The3dig ERP';
  const MIN_MARGIN_PCT = 20;
  const COMPETITION_UNDERCUT = 0.1;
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

  const SEED_SKUS = ['FON-001', 'CAP-015', 'SMA-002', 'CAR-030', 'CXS-010', 'PEL-003', 'TEC-100'];

  const DEFAULT_SETTINGS = {
    sound: true,
    sheetSyncUrl: '',
    supabaseUrl: 'https://rwjheemokriawyxzkinj.supabase.co',
    supabaseAnonKey: 'sb_publishable_Cgr9KqaM9VaRBYnzRc42qw_JNY4vXVj'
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
    return {
      account: text(src.account).slice(0, 60),
      clientId: text(src.clientId).slice(0, 120),
      clientSecret: text(src.clientSecret).slice(0, 200),
      accessToken: text(src.accessToken),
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
        enabled: true,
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
      base[market.id] = {
        enabled: typeof src.enabled === 'boolean' ? src.enabled : true,
        credentials,
        fees: src.fees ? normalizeFees(src.fees) : defaultFees(market.id),
        updatedAt: validIso(src.updatedAt),
        lastSync: validIso(src.lastSync)
      };
    });
    return base;
  }

  function normalizeSettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      sound: typeof src.sound === 'boolean' ? src.sound : DEFAULT_SETTINGS.sound,
      sheetSyncUrl: typeof src.sheetSyncUrl === 'string' ? src.sheetSyncUrl.trim().slice(0, 1000) : '',
      supabaseUrl: typeof src.supabaseUrl === 'string' && src.supabaseUrl.trim()
        ? src.supabaseUrl.trim().replace(/\/$/, '').slice(0, 500)
        : DEFAULT_SETTINGS.supabaseUrl,
      supabaseAnonKey: typeof src.supabaseAnonKey === 'string' && src.supabaseAnonKey.trim()
        ? src.supabaseAnonKey.trim().slice(0, 2000)
        : DEFAULT_SETTINGS.supabaseAnonKey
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
      stock: Math.floor(stockNumber),
      minStock,
      competitionPrice,
      competitionUrl,
      channel,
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
    const total = utils.round2(items.reduce((sum, item) => sum + item.qty * item.unitPrice, 0));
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
      demo: raw.demo === true
    };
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

    return {
      schemaVersion: SCHEMA_VERSION,
      createdAt: validIso(raw.createdAt) || new Date().toISOString(),
      products,
      sales,
      marketplaces: mergeMarketplaces(raw.marketplaces),
      settings: normalizeSettings(raw.settings)
    };
  }

  /* ---------------------------------------------------------
     Motor de precificação
     Piso = (custo + tarifa fixa) / (1 - comissão - margem mínima)
     --------------------------------------------------------- */

  function feeConfig(channelId) {
    const id = MARKETPLACES.some((market) => market.id === channelId) ? channelId : DEFAULT_CHANNEL;
    const config = state && state.marketplaces ? state.marketplaces[id] : null;
    return {
      id,
      ...normalizeFees(config ? config.fees : DEFAULT_FEES[id])
    };
  }

  function floorPriceFor(cost, channelId) {
    const fees = feeConfig(channelId);
    const base = Math.max(0, Number(cost) || 0);
    const denominator = 1 - (fees.commissionPct / 100) - (MIN_MARGIN_PCT / 100);
    if (denominator <= 0.000001) {
      return { ...fees, possible: false, floor: null };
    }
    const raw = (base + fees.fixedFee) / denominator;
    // Arredonda para cima para nunca cair abaixo da margem mínima.
    const floor = Math.ceil((raw * 100) - 1e-7) / 100;
    return { ...fees, possible: true, floor: utils.round2(floor) };
  }

  function priceMargin(price, cost, channelId) {
    const fees = feeConfig(channelId);
    const sale = Math.max(0, Number(price) || 0);
    const base = Math.max(0, Number(cost) || 0);
    const commission = utils.round2(sale * (fees.commissionPct / 100));
    const net = utils.round2(sale - base - commission - fees.fixedFee);
    const marginPct = sale > 0 ? utils.round2((net / sale) * 100) : 0;
    return {
      ...fees,
      price: sale,
      cost: base,
      commission,
      totalFees: utils.round2(commission + fees.fixedFee),
      net,
      marginPct,
      marginOk: marginPct >= (MIN_MARGIN_PCT - 0.01)
    };
  }

  function buildAnchor(por) {
    const price = utils.round2(por);
    if (!(price > 0)) return null;
    const target = price / (1 - (MIN_MARGIN_PCT / 100));
    // Menor preço "cheio" terminado em ,90 que ainda garanta 20% de desconto.
    let fullPrice = Math.ceil((target - 0.9) - 1e-7) + 0.9;
    fullPrice = utils.round2(fullPrice);
    if (fullPrice <= price) fullPrice = utils.round2(price + 0.1);
    const discount = utils.round2(fullPrice - price);
    return {
      por: price,
      fullPrice,
      discount,
      discountPct: fullPrice > 0 ? utils.round2((discount / fullPrice) * 100) : 0
    };
  }

  function competitiveSuggestion(product, channelId) {
    const src = product || {};
    const floorInfo = floorPriceFor(src.cost, channelId);
    const competition = Number(src.competitionPrice);
    if (!(competition > 0)) {
      return { available: false, price: null, reason: 'no-competition', floorInfo };
    }
    if (!floorInfo.possible) {
      return { available: false, price: null, reason: 'impossible-fees', floorInfo, competition };
    }

    let price = utils.round2(competition - COMPETITION_UNDERCUT);
    if (price <= 0) price = 0.01;
    let reason = 'competition';

    if (price < floorInfo.floor) {
      price = floorInfo.floor;
      reason = competition <= floorInfo.floor ? 'competition-below-floor' : 'floor';
    }

    return {
      available: true,
      price,
      reason,
      competition: utils.round2(competition),
      belowFloor: competition + 0.005 < floorInfo.floor,
      floorInfo
    };
  }

  function pricingForProduct(product, channelId) {
    const src = product || {};
    const channel = MARKETPLACES.some((market) => market.id === channelId)
      ? channelId
      : (MARKETPLACES.some((market) => market.id === src.channel) ? src.channel : DEFAULT_CHANNEL);
    const floorInfo = floorPriceFor(src.cost, channel);
    const current = priceMargin(src.price, src.cost, channel);
    const suggestion = competitiveSuggestion(src, channel);
    const suggestedMargin = suggestion.available ? priceMargin(suggestion.price, src.cost, channel) : null;
    const anchor = suggestion.available ? buildAnchor(suggestion.price) : null;

    const channels = MARKETPLACES.map((market) => {
      const info = floorPriceFor(src.cost, market.id);
      return {
        id: market.id,
        name: market.name,
        short: market.short,
        floor: info.floor,
        possible: info.possible,
        commissionPct: info.commissionPct,
        fixedFee: info.fixedFee,
        below: info.possible && Number(src.price) > 0 && Number(src.price) + 0.005 < info.floor
      };
    });

    const worst = channels.reduce((acc, item) => {
      if (!item.possible) return acc;
      if (!acc || item.floor > acc.floor) return item;
      return acc;
    }, null);

    return {
      channel,
      channelName: (MARKETPLACES.find((market) => market.id === channel) || {}).name || 'Canal',
      floorInfo,
      floor: floorInfo.floor,
      floorPossible: floorInfo.possible,
      current,
      suggestion,
      suggestedMargin,
      anchor,
      channels,
      worstFloor: worst ? worst.floor : null,
      belowFloor: floorInfo.possible && Number(src.price) > 0 && Number(src.price) + 0.005 < floorInfo.floor
    };
  }

  function recommendedPriceFor(product, channelId) {
    const suggestion = competitiveSuggestion(product, channelId);
    if (suggestion.available && suggestion.price != null) return suggestion.price;
    const floorInfo = floorPriceFor(product.cost, channelId);
    if (floorInfo.possible) return floorInfo.floor;
    return Math.max(0, Number(product.price) || 0);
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
      marketplaces: defaultMarketplaces(),
      settings: { ...DEFAULT_SETTINGS }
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
      return { key: 'disconnected', label: 'Sem integração', tone: 'gray' };
    }

    const credentials = config.credentials;
    if (hasFullCredentials(credentials)) {
      return config.enabled
        ? { key: 'connected', label: 'API conectada', tone: 'green' }
        : { key: 'paused', label: 'API configurada', tone: 'amber' };
    }

    if (config.enabled) {
      return { key: 'operating', label: 'Ativo no ERP', tone: 'green' };
    }

    if (hasAnyCredentials(credentials)) {
      return { key: 'incomplete', label: 'Credenciais incompletas', tone: 'blue' };
    }

    return { key: 'disconnected', label: 'Sem integração', tone: 'gray' };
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
    return state.sales.filter((sale) => utils.dateKey(sale.at) === key);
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
    const costValue = utils.round2(products.reduce((sum, product) => sum + product.stock * (product.cost || 0), 0));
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
    if (!state) return { missingCost: [], belowFloor: [], zeroStock: [], total: 0 };
    const missingCost = state.products.filter((product) => !(Number(product.cost) > 0));
    const belowFloor = state.products.filter((product) => pricingForProduct(product).belowFloor);
    const zeroStock = state.products.filter((product) => Number(product.stock) === 0);
    return {
      missingCost,
      belowFloor,
      zeroStock,
      total: new Set([
        ...missingCost.map((product) => product.id),
        ...belowFloor.map((product) => product.id),
        ...zeroStock.map((product) => product.id)
      ]).size
    };
  }

  function channelDashboard(channelId) {
    if (!state) {
      return { revenue: 0, profit: 0, marginPct: 0, orders: 0, items: 0, products: 0, units: 0, low: 0, missingCost: 0, belowFloor: 0, attention: 0, status: marketplaceStatus(channelId) };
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
    const missingCost = products.filter((product) => !(Number(product.cost) > 0));
    const belowFloor = products.filter((product) => pricingForProduct(product).belowFloor);
    const units = products.reduce((sum, product) => sum + Number(product.stock || 0), 0);
    const status = marketplaceStatus(channelId);
    const attention = low.length + missingCost.length + belowFloor.length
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
      belowFloor: belowFloor.length,
      attention,
      status
    };
  }

  function connectedCount() {
    if (!state) return 0;
    return MARKETPLACES.filter((market) => {
      const config = state.marketplaces[market.id];
      const status = marketplaceStatus(market.id);
      return Boolean(config && (config.enabled || status.key === 'connected'));
    }).length;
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
    const floorInfo = floorPriceFor(product.cost, channelId);
    const margin = priceMargin(product.price, product.cost, channelId);

    // Regra de ouro: nenhuma venda abaixo do piso de 20% de margem líquida.
    if (!floorInfo.possible || margin.net < (product.price * MIN_MARGIN_PCT / 100) - 0.005) {
      return {
        ok: false,
        blocked: true,
        error: `${product.name} está com preço abaixo do piso de 20% no ${channel.name}.`,
        product: { ...product },
        channelId,
        channelName: channel.name,
        floor: floorInfo.floor,
        price: product.price,
        margin
      };
    }

    const qty = product.stock >= 12 && Math.random() < 0.3 ? 2 : 1;
    product.stock = Math.max(0, product.stock - qty);
    product.updatedAt = new Date().toISOString();

    const total = utils.round2(product.price * qty);
    const itemCost = utils.round2((product.cost || 0) * qty);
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

    state.sales.unshift(sale);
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

      if (existing) {
        Object.assign(existing, {
          sku,
          name,
          price: utils.round2(price),
          cost: utils.round2(cost),
          stock: Math.floor(stock),
          minStock: Math.floor(minStock),
          competitionPrice: competitionPrice == null ? null : utils.round2(competitionPrice),
          competitionUrl,
          channel,
          demo: false,
          updatedAt: now
        });
        persist();
        const pricing = pricingForProduct(existing);
        return {
          ok: true,
          product: existing,
          created: false,
          pricing,
          warning: pricing.belowFloor
            ? {
                code: 'below-floor',
                floor: pricing.floor,
                channel: pricing.channelName,
                marginPct: pricing.current.marginPct
              }
            : null
        };
      }

      const product = {
        id: utils.uid('p'),
        sku,
        name,
        price: utils.round2(price),
        cost: utils.round2(cost),
        stock: Math.floor(stock),
        minStock: Math.floor(minStock),
        competitionPrice: competitionPrice == null ? null : utils.round2(competitionPrice),
        competitionUrl,
        channel,
        demo: false,
        createdAt: now,
        updatedAt: now
      };

      state.products.unshift(product);
      persist();
      const pricing = pricingForProduct(product);
      return {
        ok: true,
        product,
        created: true,
        pricing,
        warning: pricing.belowFloor
          ? {
              code: 'below-floor',
              floor: pricing.floor,
              channel: pricing.channelName,
              marginPct: pricing.current.marginPct
            }
          : null
      };
    },

    deleteProduct(id) {
      const index = state.products.findIndex((product) => product.id === id);
      if (index < 0) return false;
      state.products.splice(index, 1);
      persist();
      return true;
    },

    updateStock(id, value) {
      const product = state.products.find((item) => item.id === id);
      if (!product) return { ok: false, error: 'Produto não encontrado.' };
      const stock = Number(value);
      if (!Number.isInteger(stock) || stock < 0) {
        return { ok: false, error: 'Informe uma quantidade inteira maior ou igual a zero.' };
      }
      const before = product.stock;
      product.stock = stock;
      product.updatedAt = new Date().toISOString();
      persist();
      return { ok: true, product, before };
    },

    importProducts(items, options) {
      if (!state) return { ok: false, error: 'Os dados ainda não foram carregados.' };
      const mode = options && options.mode === 'replace' ? 'replace' : 'merge';
      const list = Array.isArray(items) ? items : [];
      const errors = [];
      const normalized = [];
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
          price = recommendedPriceFor(
            { cost, competitionPrice: src.competitionPrice, channel: src.channel },
            src.channel
          );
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
          demo: false
        });

        if (!product) {
          errors.push({ line: src.line || index + 2, reason: 'Preço, custo ou estoque inválidos.' });
          return;
        }
        normalized.push(product);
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
        normalized.forEach((product) => {
          if (ids.has(product.id)) product.id = utils.uid('p');
          ids.add(product.id);
        });
        state.products = normalized;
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
      normalized.forEach((product) => {
        const existing = state.products.find((item) => item.sku.toUpperCase() === product.sku.toUpperCase());
        if (existing) {
          Object.assign(existing, {
            name: product.name,
            price: product.price,
            cost: product.cost,
            stock: product.stock,
            minStock: product.minStock,
            competitionPrice: product.competitionPrice,
            competitionUrl: product.competitionUrl,
            channel: product.channel,
            demo: false,
            updatedAt: new Date().toISOString()
          });
          updated += 1;
        } else {
          if (state.products.some((item) => item.id === product.id)) product.id = utils.uid('p');
          state.products.push(product);
          added += 1;
        }
      });

      persist();
      return { ok: true, mode, added, updated, errors };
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

    pricingForProduct,

    floorPriceFor,

    priceMargin,

    buildAnchor,

    recommendedPriceFor,

    setSound(enabled) {
      state.settings.sound = Boolean(enabled);
      persist();
    },

    setSheetSyncUrl(url) {
      state.settings.sheetSyncUrl = typeof url === 'string' ? url.trim().slice(0, 1000) : '';
      persist();
    },

    setSupabaseConfig(url, anonKey) {
      state.settings.supabaseUrl = typeof url === 'string' ? url.trim().replace(/\/$/, '').slice(0, 500) : '';
      state.settings.supabaseAnonKey = typeof anonKey === 'string' ? anonKey.trim().slice(0, 2000) : '';
      persist();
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
      const status = marketplaceStatus(id);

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
          marketplaces: state.marketplaces,
          settings: state.settings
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

      state = {
        schemaVersion: SCHEMA_VERSION,
        createdAt: validIso(data.createdAt) || new Date().toISOString(),
        products,
        sales,
        marketplaces: mergeMarketplaces(data.marketplaces),
        settings: normalizeSettings(data.settings)
      };

      persist();

      return {
        products: products.length,
        sales: sales.length,
        marketplaces: MARKETPLACES.length
      };
    }
  };

  window.ERP = {
    Store,
    MARKETPLACES,
    utils,
    STORAGE_KEY,
    MIN_MARGIN_PCT,
    COMPETITION_UNDERCUT,
    DEFAULT_CHANNEL,
    DEFAULT_FEES
  };
})();
