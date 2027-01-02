/* =========================================================
   The3dig ERP — interface e interações
   ========================================================= */
(function () {
  'use strict';

  const { Store, MARKETPLACES, SALES_CHANNELS, utils, Toast, Sound, Importer, Dialog, Thumb, SupabaseSync, Integrations, Alerts, Bulk } = window.ERP;

  const VIEWS = ['dashboard', 'control', 'sales', 'products', 'bulk', 'listings', 'purchases', 'customers', 'marketplaces', 'simulation', 'cash', 'reports'];
  const HASH_BY_VIEW = {
    dashboard: '#painel',
    control: '#controle',
    products: '#produtos',
    listings: '#anuncios',
    marketplaces: '#marketplaces',
    simulation: '#simulacao',
    bulk: '#lote',
    cash: '#caixa',
    sales: '#vendas',
    reports: '#relatorios',
    purchases: '#compras',
    customers: '#clientes'
  };
  const VIEW_BY_HASH = {
    painel: 'dashboard',
    dashboard: 'dashboard',
    controle: 'control',
    tarefas: 'control',
    produtos: 'products',
    products: 'products',
    estoque: 'products',
    anuncios: 'listings',
    lote: 'bulk',
    marketplaces: 'marketplaces',
    lojas: 'marketplaces',
    canais: 'marketplaces',
    simulacao: 'simulation',
    simulador: 'simulation',
    simulation: 'simulation',
    caixa: 'cash',
    cash: 'cash',
    vendas: 'sales',
    pedidos: 'sales',
    relatorios: 'reports',
    compras: 'purchases',
    fornecedores: 'purchases',
    clientes: 'customers'
  };

  const $ = (selector, root) => (root || document).querySelector(selector);
  const $$ = (selector, root) => Array.from((root || document).querySelectorAll(selector));

  let currentView = 'dashboard';
  let searchQuery = '';
  let pendingSheet = null;
  let pendingSheetMeta = null;
  let pendingSheetKind = 'catalog';
  let dialogChannelPrices = {};
  let dialogFocusChannel = null;
  let activeChannelFilter = null;
  let productFilter = 'ativos';
  let productSortKey = 'name';
  let productSortDir = 'asc';

  const PRODUCT_SORT_KEY = 'the3dig.products.sort';
  const PRODUCT_SORT_FIELDS = ['name', 'cost', 'stock'];

  // Período de vendas e lucro no cartão de cada loja do painel (fica guardado no aparelho).
  const CARD_DAYS_KEY = 'the3dig.dashboard.days';
  const CARD_DAYS = [[1, 'Hoje'], [7, '7 dias'], [15, '15 dias'], [30, '30 dias']];
  let cardDays = null;

  function cardDaysOf(channelId) {
    if (!cardDays) {
      try { cardDays = JSON.parse(window.localStorage.getItem(CARD_DAYS_KEY) || 'null'); } catch (error) { /* preferência indisponível */ }
      if (!cardDays || typeof cardDays !== 'object') cardDays = {};
    }
    return CARD_DAYS.some(([days]) => days === cardDays[channelId]) ? cardDays[channelId] : 1;
  }

  function setCardDays(channelId, days) {
    cardDaysOf(channelId);
    cardDays[channelId] = days;
    try { window.localStorage.setItem(CARD_DAYS_KEY, JSON.stringify(cardDays)); } catch (error) { /* armazenamento indisponível */ }
    renderChannelDashboard();
    const button = els.channelDashboardGrid.querySelector(`[data-card-days="${channelId}:${days}"]`);
    if (button) button.focus({ preventScroll: true });
  }

  function loadProductSort() {
    try {
      const raw = window.localStorage.getItem(PRODUCT_SORT_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && PRODUCT_SORT_FIELDS.includes(parsed.key) && (parsed.dir === 'asc' || parsed.dir === 'desc')) {
        productSortKey = parsed.key;
        productSortDir = parsed.dir;
      }
    } catch (error) { /* preferência indisponível */ }
  }

  function saveProductSort() {
    try {
      window.localStorage.setItem(PRODUCT_SORT_KEY, JSON.stringify({ key: productSortKey, dir: productSortDir }));
    } catch (error) { /* armazenamento indisponível */ }
  }

  function setProductSort(key) {
    if (!PRODUCT_SORT_FIELDS.includes(key)) return;
    if (key === productSortKey) {
      productSortDir = productSortDir === 'asc' ? 'desc' : 'asc';
    } else {
      productSortKey = key;
      productSortDir = 'asc';
    }
    saveProductSort();
    renderProducts();
  }

  function renderSortUI() {
    const arrow = productSortDir === 'asc' ? '↑' : '↓';
    $$('[data-sort-key]').forEach((button) => {
      const active = button.dataset.sortKey === productSortKey;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
      const label = button.dataset.sortLabel || '';
      button.innerHTML = `${utils.escapeHtml(label)}${active ? ` <span class="sort-arrow">${arrow}</span>` : ''}`;
    });
    $$('thead th[data-sort-th]').forEach((th) => {
      if (th.dataset.sortTh !== productSortKey) {
        th.setAttribute('aria-sort', 'none');
      } else {
        th.setAttribute('aria-sort', productSortDir === 'asc' ? 'ascending' : 'descending');
      }
    });
  }

  function compareProducts(a, b) {
    let result = 0;
    if (productSortKey === 'name') {
      result = String(a.name).localeCompare(String(b.name), 'pt-BR', { sensitivity: 'base' });
    } else if (productSortKey === 'cost') {
      result = (Number(a.cost) || 0) - (Number(b.cost) || 0);
    } else if (productSortKey === 'stock') {
      result = (Number(a.stock) || 0) - (Number(b.stock) || 0);
    }
    if (result === 0) {
      result = String(a.name).localeCompare(String(b.name), 'pt-BR', { sensitivity: 'base' });
    }
    return productSortDir === 'desc' ? -result : result;
  }

  const els = {};

  /* ---------------------------------------------------------
     Inicialização
     --------------------------------------------------------- */

  function cacheElements() {
    els.todayLabel = $('#todayLabel');
    els.updateAppBtn = $('#updateAppBtn');
    els.reviewBell = $('#reviewBell');
    els.reviewBellCount = $('#reviewBellCount');
    els.saveChip = $('#saveChip');
    els.saveChipLabel = $('#saveChipLabel');
    els.soundToggle = $('#soundToggle');
    els.soundIconUse = $('#soundIconUse');
    els.soundLabel = $('#soundLabel');

    els.lowStockBanner = $('#lowStockBanner');
    els.bannerTitle = $('#bannerTitle');
    els.bannerText = $('#bannerText');
    els.navStockCount = $('#navStockCount');
    els.navListingsCount = $('#navListingsCount');
    els.productMore = $('#productMore');
    els.lowStockCount = $('#lowStockCount');
    els.lowStockList = $('#lowStockList');
    els.lowStockCard = $('#lowStockCard');
    els.testAlertBtn = $('#testAlertBtn');

    els.kpiGrid = $('#kpiGrid');
    els.channelDashboardGrid = $('#channelDashboardGrid');
    els.salesCount = $('#salesCount');
    els.recentSales = $('#recentSales');
    els.salesFootNote = $('#salesFootNote');
    els.dashboardSubtitle = $('#dashboardSubtitle');

    els.inventorySummary = $('#inventorySummary');
    els.catalogReview = $('#catalogReview');
    els.catalogReviewText = $('#catalogReviewText');
    els.reviewCatalogBtn = $('#reviewCatalogBtn');
    els.productCount = $('#productCount');
    els.productFilters = $('#productFilters');
    els.productSearch = $('#productSearch');
    els.productsTbody = $('#productsTbody');
    els.newProductBtn = $('#newProductBtn');
    els.exportBtn = $('#exportBtn');
    els.syncSheetBtn = $('#syncSheetBtn');
    els.importBtn = $('#importBtn');
    els.clearDemoInlineBtn = $('#clearDemoInlineBtn');
    els.importFile = $('#importFile');

    els.cashBody = $('#cashBody');
    els.cashDialog = $('#cashDialog');
    els.cashForm = $('#cashForm');
    els.cashDialogTitle = $('#cashDialogTitle');
    els.cashId = $('#cashId');
    els.cashDirection = $('#cashDirection');
    els.cashStatus = $('#cashStatus');
    els.cashAmount = $('#cashAmount');
    els.cashDescription = $('#cashDescription');
    els.cashChannel = $('#cashChannel');
    els.cashCategory = $('#cashCategory');
    els.cashDirection.addEventListener('change', () => fillCashCategories(els.cashCategory.value));
    els.cashDate = $('#cashDate');
    els.cashNote = $('#cashNote');
    els.cashFormError = $('#cashFormError');
    els.cashBalanceHint = $('#cashBalanceHint');
    els.cashReceiptFile = $('#cashReceiptFile');
    els.cashReceiptCurrent = $('#cashReceiptCurrent');

    els.marketSummary = $('#marketSummary');
    els.marketGrid = $('#marketGrid');
    els.alertStrip = $('#alertStrip');

    els.productDialog = $('#productDialog');
    els.productForm = $('#productForm');
    els.productDialogTitle = $('#productDialogTitle');
    els.productId = $('#productId');
    els.productSku = $('#productSku');
    els.productName = $('#productName');
    els.productCost = $('#productCost');
    els.productExtraCost = $('#productExtraCost');
    els.productPrice = $('#productPrice');
    els.productStock = $('#productStock');
    els.productMinStock = $('#productMinStock');
    els.pricingPreview = $('#pricingPreview');
    els.productFormError = $('#productFormError');

    els.simChannelBar = $('#simChannelBar');
    els.simForm = $('#simForm');
    els.simFormHint = $('#simFormHint');
    els.simName = $('#simName');
    els.simCost = $('#simCost');
    els.simPrice = $('#simPrice');
    els.simExtra = $('#simExtra');
    els.simQty = $('#simQty');
    els.simQuick = $('#simQuick');
    els.simCompare = $('#simCompare');
    els.simClearBtn = $('#simClearBtn');
    els.simRivalsCard = $('#simRivalsCard');
    els.simCommission = $('#simCommission');
    els.simFixedFee = $('#simFixedFee');
    els.simCheapFee = $('#simCheapFee');
    els.simResultCard = $('#simResultCard');
    els.simSeal = $('#simSeal');
    els.simTotalFees = $('#simTotalFees');
    els.simFeesDetail = $('#simFeesDetail');
    els.simProfit = $('#simProfit');
    els.simMargin = $('#simMargin');
    els.simMarginDetail = $('#simMarginDetail');
    els.simBreakeven = $('#simBreakeven');
    els.simTarget20 = $('#simTarget20');
    els.simRivalsHint = $('#simRivalsHint');
    els.simRivalsBar = $('#simRivalsBar');
    els.simRivalsList = $('#simRivalsList');
    els.simRivalsExtra = $('#simRivalsExtra');

    els.marketDialog = $('#marketDialog');
    els.marketForm = $('#marketForm');
    els.marketDialogTitle = $('#marketDialogTitle');
    els.marketDialogSub = $('#marketDialogSub');
    els.marketId = $('#marketId');
    els.marketConnectBox = $('#marketConnectBox');
    els.marketCommission = $('#marketCommission');
    els.marketFixedFee = $('#marketFixedFee');
    els.marketCheapFee = $('#marketCheapFee');
    els.marketAutoStock = $('#marketAutoStock');
    els.marketReserve = $('#marketReserve');
    els.marketCap = $('#marketCap');
    els.marketHandsOff = $('#marketHandsOff');
    els.marketFormError = $('#marketFormError');
    els.clearMarketBtn = $('#clearMarketBtn');

    els.importDialog = $('#importDialog');
    els.sheetPaste = $('#sheetPaste');
    els.sheetFile = $('#sheetFile');
    els.sheetFileName = $('#sheetFileName');
    els.parseSheetBtn = $('#parseSheetBtn');
    els.sheetPreview = $('#sheetPreview');
    els.importSheetType = $('#importSheetType');
    els.importChannelField = $('#importChannelField');
    els.importChannelSelect = $('#importChannelSelect');
    els.importModeFieldset = $('#importModeFieldset');
    els.importSheetBtn = $('#importSheetBtn');
    els.importSheetBtnLabel = $('#importSheetBtnLabel');
    els.importSheetHint = $('#importSheetHint');
    els.importSheetError = $('#importSheetError');
    els.chooseBackupBtn = $('#chooseBackupBtn');
    els.sheetSyncUrl = $('#sheetSyncUrl');
    els.saveSheetSyncBtn = $('#saveSheetSyncBtn');
    els.clearDemoBtn = $('#clearDemoBtn');
    els.demoZoneText = $('#demoZoneText');
  }

  function handleAppUpdate() {
    if (!('serviceWorker' in navigator)) {
      location.reload();
      return;
    }

    navigator.serviceWorker.getRegistration().then((registration) => {
      if (registration && registration.waiting) {
        registration.waiting.postMessage({ type: 'SKIP_WAITING' });
      } else {
        location.reload();
      }
    });
  }

  function init() {
    Store.load();
    loadProductSort();
    cacheElements();
    populateImportChannelSelect();
    populateCashChannelSelect();
    syncImportTypeUI();
    Sound.setEnabled(Store.state.settings.sound !== false);
    bindEvents();
    initSimulation();
    syncSoundUI();
    setTodayLabel();
    navigate(viewFromHash(), { replaceHash: true });
    renderAll();

    // Sincronização só começa depois do login (o banco exige usuário autenticado).
    if (window.ERP.Auth) {
      window.ERP.Auth.ready.then(startCloudSync);
    }

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistration().then((registration) => {
        if (!registration) return;

        const showUpdate = () => {
          if (els.updateAppBtn) els.updateAppBtn.hidden = false;
        };

        if (registration.waiting) showUpdate();
        registration.addEventListener('updatefound', () => {
          const worker = registration.installing;
          if (!worker) return;
          worker.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) showUpdate();
          });
        });
      });

      // Só recarrega em ATUALIZAÇÃO. Na primeira instalação o recarregamento
      // apagava o que estava sendo digitado (ex.: tela de login).
      const hadController = Boolean(navigator.serviceWorker.controller);
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (els.updateAppBtn) els.updateAppBtn.hidden = true;
        if (hadController) window.location.reload();
      });
    }

    if (!Store.storageAvailable) {
      els.saveChip.classList.add('is-warning');
      els.saveChipLabel.textContent = 'Sessão temporária';
      Toast.warning(
        'Armazenamento local bloqueado',
        'O navegador não permitiu salvar os dados. Use Exportar para guardar um backup antes de fechar.'
      );
    }

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistration().then((registration) => {
        if (registration) registration.update().catch(() => {});
      });
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        navigator.serviceWorker.getRegistration().then((registration) => {
          if (registration) registration.update().catch(() => {});
        });
      });
    }

    window.setInterval(() => {
      setTodayLabel();
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.getRegistration().then((registration) => {
          if (registration) registration.update().catch(() => {});
        });
      }
      if (currentView === 'dashboard') {
        renderChrome();
        renderDashboard();
      }
    }, 60000);

    // Fechou a janela logo depois de tocar no + ou −: o ajuste não pode se perder.
    window.addEventListener('pagehide', () => [...steps.keys()].forEach(commitStep));
  }

  /* ---------------------------------------------------------
     Banco: salvar, receber e avisar
     --------------------------------------------------------- */

  let cloudStarted = false;

  function startCloudSync() {
    if (cloudStarted || !SupabaseSync.config()) return;
    cloudStarted = true;
    SupabaseSync.start({
      onResult: handleSyncResult,
      onSaving: () => setSyncChip('saving'),
      onListings: () => Integrations.listingsChanged(),
      onMarks: () => window.ERP.Marks.changed(),
      onTasks: () => window.ERP.Control.changed(),
      onWarnings: () => window.ERP.Vigia.changed(),
      onReload: renderAll
    });
    window.ERP.Control.refresh();
    Integrations.start(renderAll)
      .then(() => window.ERP.Marks.load())
      .then(() => Alerts.start())
      .then(renderAlertStrip, (error) => console.error('Avisos:', error));
  }

  const CHIP = {
    saving: 'Salvando…',
    saved: 'Salvo no banco',
    offline: 'Sem internet',
    server: 'Não salvou',
    'not-authenticated': 'Entre de novo'
  };

  function setSyncChip(state, detail) {
    if (!els.saveChip || !Store.storageAvailable) return;
    els.saveChip.classList.toggle('is-warning', !['saving', 'saved'].includes(state));
    els.saveChip.title = detail || (state === 'offline' ? 'O que você fizer fica guardado aqui e sobe quando a internet voltar.' : '');
    els.saveChipLabel.textContent = CHIP[state] || CHIP.server;
  }

  /** O banco respondeu (depois de um envio, de uma leitura ou de um aviso de outra pessoa ou loja). */
  function handleSyncResult(result) {
    if (result.ok) setSyncChip(SupabaseSync.hasPendingPush() ? 'saving' : 'saved');
    else setSyncChip(result.reason, result.error);
    if (result.changed) renderAll();
    announceRefused(result.rejected || []);
    announceSales(result.newSales || []);
    announceCancelled(result.cancelledSales || []);
  }

  const refusedBefore = new Set();
  function announceRefused(rows) {
    const news = rows.filter((row) => {
      const key = `${row.table}|${row.id}|${row.error}`;
      if (refusedBefore.has(key)) return false;
      refusedBefore.add(key);
      return true;
    });
    if (!news.length) return;
    const why = (row) => (/duplicate key|already exists/i.test(row.error) ? 'já existe outro igual' : row.error);
    Toast.warning(
      news.length === 1 ? 'Uma alteração não foi aceita' : `${news.length} alterações não foram aceitas`,
      `${news.slice(0, 3).map((row) => `${row.label}: ${why(row)}`).join(' · ')}. Ficou valendo o que está no banco.`,
      12000
    );
  }

  const saleText = (sale) => sale.items.map((item) => `${item.qty}× ${item.name}`).join(' + ');

  /** Entrou venda de uma loja ou de outro aparelho. */
  function announceSales(sales) {
    const real = sales.filter((sale) => !sale.demo);
    if (!real.length) return;
    Sound.sale();
    if (real.length > 3) {
      const total = real.reduce((sum, sale) => sum + sale.total, 0);
      Toast.success(`${real.length} vendas novas`, `${utils.formatMoney(total)} no total. Veja em Vendas.`, 10000);
    } else {
      real.forEach((sale) => Toast.success(
        `Vendeu! ${sale.channel}`,
        `${saleText(sale)} · ${utils.formatMoney(sale.total)}${sale.profit == null ? '' : ` · lucro ${utils.formatMoney(sale.profit)}`}`,
        10000
      ));
    }
    warnOversold(real);
  }

  function announceCancelled(sales) {
    const real = sales.filter((sale) => !sale.demo);
    if (!real.length) return;
    Toast.warning(
      real.length === 1 ? `Venda cancelada: ${real[0].channel}` : `${real.length} vendas canceladas`,
      real.slice(0, 3).map(saleText).join(' · '),
      10000
    );
  }

  /** Vendeu o que não tinha: avisa na hora, com som. */
  function warnOversold(sales) {
    const pieces = new Set();
    sales.forEach((sale) => sale.items.forEach((item) => {
      const product = Store.findBySku(item.sku);
      if (!product) return;
      (Store.isKit(product) ? product.kit.map((part) => Store.findBySku(part.sku)) : [product])
        .forEach((piece) => { if (piece && piece.stock < 0) pieces.add(piece); });
    }));
    if (!pieces.size) return;
    window.setTimeout(() => {
      Sound.alarm();
      Toast.danger(
        'Vendeu sem ter no estoque',
        `${[...pieces].map((product) => `${product.name}: faltam ${-product.stock}`).join(' · ')}. Compre para entregar ou cancele o pedido.`,
        20000
      );
      pulseCriticalUI();
    }, 700);
  }

  function viewFromHash() {
    const raw = String(location.hash || '').replace(/^#\/?/, '').split(/[?&]/)[0].trim().toLowerCase();
    return VIEW_BY_HASH[raw] || 'dashboard';
  }

  function setTodayLabel() {
    const now = new Date();
    const text = new Intl.DateTimeFormat('pt-BR', {
      weekday: 'long',
      day: '2-digit',
      month: 'long'
    }).format(now);
    els.todayLabel.textContent = text.charAt(0).toUpperCase() + text.slice(1);
  }

  function populateImportChannelSelect() {
    if (!els.importChannelSelect) return;
    els.importChannelSelect.innerHTML = '<option value="">Detectar automaticamente</option>' + SALES_CHANNELS.map((channel) => (
      `<option value="${channel.id}">${escapeText(channel.name)}</option>`
    )).join('');
  }

  /* ---------------------------------------------------------
     Navegação
     --------------------------------------------------------- */

  function navigate(view, options) {
    const opts = options || {};
    const next = VIEWS.includes(view) ? view : 'dashboard';
    currentView = next;

    $$('.view').forEach((section) => {
      section.classList.toggle('is-active', section.dataset.view === next);
    });

    $$('.nav-item').forEach((item) => {
      const active = item.dataset.nav === next;
      item.classList.toggle('is-active', active);
      if (active) {
        item.setAttribute('aria-current', 'page');
      } else {
        item.removeAttribute('aria-current');
      }
    });
    if (stale.has(next) || next === 'control') renderView(next); // o Controle confere o banco cada vez que aparece

    const hash = HASH_BY_VIEW[next];
    // Não apagar tokens de convite/recuperação antes do Supabase lê-los.
    const authHash = /access_token=|refresh_token=|error_description=|type=(recovery|invite|signup|magiclink)/.test(location.hash);
    if (location.hash !== hash && !authHash) {
      if (opts.replaceHash) {
        history.replaceState(null, '', hash);
      } else {
        location.hash = hash;
      }
    }

    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  /* ---------------------------------------------------------
     Eventos
     --------------------------------------------------------- */

  function bindEvents() {
    document.addEventListener('click', handleClick);
    document.addEventListener('change', handleChange);

    els.productForm.addEventListener('submit', handleProductSubmit);
    els.marketForm.addEventListener('submit', handleMarketSubmit);
    els.cashForm.addEventListener('submit', handleCashSubmit);

    els.productForm.addEventListener('input', (event) => {
      if (event.target.matches('input, select')) {
        event.target.classList.remove('is-invalid');
        event.target.removeAttribute('aria-invalid');
        els.productFormError.textContent = '';
      }
      const cpInput = event.target.closest ? event.target.closest('[data-cp-price], [data-cp-fees]') : null;
      if (cpInput) {
        const channel = cpInput.dataset.cpPrice;
        if (channel) {
          // Mudou o preço: a taxa da loja muda junto. Quem quiser, corrige a taxa à mão depois.
          els.pricingPreview.querySelector(`[data-cp-fees="${channel}"]`).value = Store.feeAmount(channel, utils.parseMoney(cpInput.value)).toFixed(2).replace('.', ',');
        }
        syncChannelInputs();
        updateChannelProfit(cpInput.dataset.cpPrice || cpInput.dataset.cpFees);
        return;
      }
      renderPricingPreview();
    });

    els.productForm.addEventListener('change', () => {
      renderPricingPreview();
    });

    els.marketForm.addEventListener('input', (event) => {
      els.marketFormError.textContent = '';
      if (event.target.dataset.marketKey) showKeyNote(event.target);
    });

    if (els.simForm) {
      [els.simForm, els.simQuick, els.simRivalsCard].forEach((box) => {
        if (!box) return;
        box.addEventListener('input', handleSimInput);
        box.addEventListener('keydown', handleSimKeydown);
        box.addEventListener('focusout', handleSimFocusout);
      });
      if (els.simClearBtn) els.simClearBtn.addEventListener('click', clearSimQuick);
      els.simChannelBar.addEventListener('click', handleSimChannelClick);
      els.simRivalsBar.addEventListener('click', handleSimRivalsBarClick);
      els.simRivalsList.addEventListener('click', handleSimRivalsListClick);
      if (els.simRivalsExtra) els.simRivalsExtra.addEventListener('change', handleSimRivalsExtraChange);
    }

    els.cashForm.addEventListener('input', () => {
      els.cashFormError.textContent = '';
    });

    els.productSearch.addEventListener('input', () => {
      searchQuery = els.productSearch.value;
      activeChannelFilter = null;
      renderProducts();
    });

    els.productsTbody.addEventListener('focusout', () => {
      window.setTimeout(() => { if (productsStale) renderProducts(); }, 0);
    });

    els.importFile.addEventListener('change', handleImportFile);
    els.sheetFile.addEventListener('change', handleSheetFile);

    els.sheetPaste.addEventListener('input', () => {
      resetSheetPreview();
      els.sheetFileName.textContent = '';
    });

    if (els.importSheetType) {
      els.importSheetType.addEventListener('change', syncImportTypeUI);
    }

    if (els.importChannelSelect) {
      els.importChannelSelect.addEventListener('change', () => {
        if (els.sheetPaste.value.trim() && els.importSheetType && els.importSheetType.value === 'channel') {
          handleParseSheet();
        }
      });
    }

    [els.productDialog, els.marketDialog, els.importDialog, els.cashDialog].forEach(Dialog.closeOutside);

    window.addEventListener('hashchange', () => {
      const next = viewFromHash();
      if (next === currentView) return;
      document.querySelectorAll('dialog[open]').forEach((dialog) => dialog.close()); // botão voltar do celular
      navigate(next, { replaceHash: true });
    });
  }

  function handleClick(event) {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;

    const nav = target.closest('[data-nav]');
    if (nav) {
      event.preventDefault();
      activeChannelFilter = nav.dataset.channelFilter || null;
      if (nav.dataset.productFilter) productFilter = nav.dataset.productFilter;
      stale.add(nav.dataset.nav);
      navigate(nav.dataset.nav);
      if (nav.dataset.purchaseTab && window.ERP.Purchases) window.ERP.Purchases.showTab(nav.dataset.purchaseTab);
      return;
    }

    const filterTab = target.closest('[data-product-filter]');
    if (filterTab) {
      productFilter = filterTab.dataset.productFilter;
      activeChannelFilter = null;
      renderProducts();
      return;
    }

    const receiptLink = target.closest('[data-receipt]');
    if (receiptLink) {
      event.preventDefault();
      openReceipt(receiptLink.dataset.receipt);
      return;
    }

    const marketConnect = target.closest('[data-market-connect]');
    if (marketConnect) {
      handleMarketConnect(marketConnect.dataset.marketConnect, marketConnect);
      return;
    }

    const marketKeys = target.closest('[data-market-keys]');
    if (marketKeys) {
      handleMarketKeys(marketKeys.dataset.marketKeys, marketKeys);
      return;
    }

    if (target.closest('[data-more-products]')) {
      productLimit += PRODUCT_PAGE;
      renderProducts();
      return;
    }

    const marketPrices = target.closest('[data-market-prices]');
    if (marketPrices) {
      handleMarketPrices(marketPrices.dataset.marketPrices, marketPrices);
      return;
    }

    const closeButton = target.closest('[data-close-dialog]');
    if (closeButton) {
      const dialog = document.getElementById(closeButton.dataset.closeDialog);
      if (dialog) dialog.close();
      return;
    }

    if (target.closest('#testAlertBtn')) {
      handleTestAlert();
      return;
    }

    if (target.closest('#updateAppBtn')) {
      handleAppUpdate();
      return;
    }

    if (target.closest('#reviewBell')) {
      handleReviewCatalog();
      return;
    }

    if (target.closest('#soundToggle')) {
      handleSoundToggle();
      return;
    }

    if (target.closest('#newProductBtn') || target.closest('[data-new-product]')) {
      openProductDialog();
      return;
    }

    if (target.closest('#clearDemoInlineBtn')) {
      handleClearDemo();
      return;
    }

    if (target.closest('#reviewCatalogBtn')) {
      handleReviewCatalog();
      return;
    }

    if (target.closest('#syncSheetBtn')) {
      handleSyncSheet();
      return;
    }

    if (target.closest('#exportBtn')) {
      handleExport();
      return;
    }

    if (target.closest('#importBtn')) {
      openImportDialog();
      return;
    }

    if (target.closest('#chooseBackupBtn')) {
      els.importFile.click();
      return;
    }

    if (target.closest('#saveSheetSyncBtn')) {
      handleSaveSheetSync();
      return;
    }

    const syncNow = target.closest('#syncNowBtn');
    if (syncNow) {
      handleSyncNow(syncNow);
      return;
    }

    if (target.closest('#parseSheetBtn')) {
      handleParseSheet();
      return;
    }

    if (target.closest('#importSheetBtn')) {
      handleImportSheet();
      return;
    }

    if (target.closest('#clearDemoBtn')) {
      handleClearDemo();
      return;
    }

    const productTab = target.closest('[data-product-tab]');
    if (productTab) {
      setProductTab(productTab.dataset.productTab);
      return;
    }

    const importTab = target.closest('[data-import-tab]');
    if (importTab) {
      setImportTab(importTab.dataset.importTab);
      return;
    }

    const priceButton = target.closest('[data-price-product]');
    if (priceButton) {
      openProductDialog(priceButton.dataset.priceProduct, { tab: 'pricing' });
      return;
    }

    const chip = target.closest('.cp-chip');
    if (chip && chip.dataset.channel) {
      const row = target.closest('tr[data-product-id]');
      if (row) {
        openProductDialog(row.dataset.productId, { tab: 'pricing', channel: chip.dataset.channel });
        return;
      }
    }

    const sortButton = target.closest('[data-sort-key]');
    if (sortButton) {
      setProductSort(sortButton.dataset.sortKey);
      return;
    }

    const stockStep = target.closest('[data-stock-step]');
    if (stockStep) {
      handleStockStep(stockStep.dataset.stockId, Number(stockStep.dataset.stockStep));
      return;
    }

    const editButton = target.closest('[data-edit-product]');
    if (editButton) {
      openProductDialog(editButton.dataset.editProduct, { tab: editButton.dataset.editTab });
      return;
    }

    const deleteButton = target.closest('[data-delete-product]');
    if (deleteButton) {
      handleDeleteProduct(deleteButton.dataset.deleteProduct);
      return;
    }

    const cardPeriod = target.closest('[data-card-days]');
    if (cardPeriod) {
      const [channelId, days] = cardPeriod.dataset.cardDays.split(':');
      setCardDays(channelId, Number(days));
      return;
    }

    const marketOpen = target.closest('[data-market-open]');
    if (marketOpen) {
      openMarketDialog(marketOpen.dataset.marketOpen);
      return;
    }

    const alerts = target.closest('[data-alerts]');
    if (alerts) {
      handleAlerts(alerts);
      return;
    }

    const marketSync = target.closest('[data-market-sync]');
    if (marketSync) {
      handleMarketSync(marketSync.dataset.marketSync, marketSync);
      return;
    }

    if (target.closest('#clearMarketBtn')) {
      handleClearMarket();
      return;
    }

    if (target.closest('[data-new-cash]')) {
      openCashDialog();
      return;
    }

    const cashRealize = target.closest('[data-cash-realize]');
    if (cashRealize) {
      handleCashRealize(cashRealize.dataset.cashRealize);
      return;
    }

    const cashEdit = target.closest('[data-cash-edit]');
    if (cashEdit) {
      openCashDialog(cashEdit.dataset.cashEdit);
      return;
    }

    const cashDelete = target.closest('[data-cash-delete]');
    if (cashDelete) {
      handleCashDelete(cashDelete.dataset.cashDelete);
    }
  }

  function handleChange(event) {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;

    const stockInput = target.closest('[data-stock-input]');
    if (stockInput) {
      applyStock(stockInput.dataset.stockInput, stockInput.value);
      return;
    }

    const toggle = target.closest('[data-market-toggle]');
    if (toggle) handleMarketToggle(toggle);
  }

  function stockInputFor(productId) {
    if (!els.productsTbody) return null;
    const safe = window.CSS && CSS.escape ? CSS.escape(productId) : String(productId).replace(/"/g, '\\"');
    return els.productsTbody.querySelector(`[data-stock-input="${safe}"]`);
  }

  // Cliques seguidos no + e no − viram um ajuste só (uma linha no histórico).
  // Vai para o banco a diferença, não o número: se entrar uma venda no meio, ela continua valendo.
  const steps = new Map(); // produto → { delta, timer }

  function handleStockStep(productId, step) {
    const product = Store.state.products.find((item) => item.id === productId);
    if (!product) return;
    const entry = steps.get(productId) || { delta: 0, timer: null };
    if (step < 0 && product.stock + entry.delta <= 0) return; // pelo botão não passa de zero
    entry.delta += step;
    window.clearTimeout(entry.timer);
    entry.timer = window.setTimeout(() => commitStep(productId), 650);
    steps.set(productId, entry);
    const input = stockInputFor(productId);
    if (input) input.value = input.defaultValue = String(product.stock + entry.delta);
  }

  function commitStep(productId) {
    const entry = steps.get(productId);
    if (!entry) return;
    window.clearTimeout(entry.timer);
    steps.delete(productId);
    if (entry.delta) stockSaved(Store.stepStock(productId, entry.delta));
  }

  /** Número digitado na lista: é a contagem do que está à venda. */
  function applyStock(productId, value) {
    const input = stockInputFor(productId);
    const product = Store.state.products.find((item) => item.id === productId);
    const pending = steps.get(productId);
    if (pending) {
      window.clearTimeout(pending.timer);
      steps.delete(productId);
    }
    const typed = String(value).trim() === '' ? null : Number(value); // apagou o número: não é zero, é nada
    const result = typed == null ? null : Store.updateStock(productId, typed);
    if (input && product) input.value = input.defaultValue = String(product.stock);
    if (result) stockSaved(result);
  }

  function stockSaved(result) {
    renderAll();
    if (!result.ok) {
      Toast.warning('Estoque não atualizado', result.error);
      return;
    }
    if (result.before !== result.product.stock) {
      Toast.info(
        'Estoque atualizado',
        `${result.product.name}: ${plural(result.product.stock, 'unidade', 'unidades')}.`
      );
    }
  }

  /* ---------------------------------------------------------
     Som
     --------------------------------------------------------- */

  function syncSoundUI() {
    const enabled = Sound.enabled;
    els.soundToggle.classList.toggle('is-muted', !enabled);
    els.soundToggle.setAttribute('aria-pressed', String(enabled));
    els.soundToggle.setAttribute('title', enabled ? 'Desativar os alertas sonoros' : 'Ativar os alertas sonoros');
    els.soundIconUse.setAttribute('href', enabled ? '#i-volume' : '#i-volume-off');
    els.soundLabel.textContent = enabled ? 'Som ligado' : 'Som desligado';
  }

  function handleSoundToggle() {
    const enabled = Sound.toggle();
    Store.setSound(enabled);
    syncSoundUI();
    Toast.info(
      enabled ? 'Som ativado' : 'Som desativado',
      enabled
        ? 'Você vai ouvir o aviso de venda e o alarme de estoque baixo.'
        : 'Os alertas continuam visíveis, mas sem som.'
    );
  }

  function handleTestAlert() {
    pulseCriticalUI();
    const low = Store.lowStock();
    const detail = low.length
      ? `${low.length} ${low.length === 1 ? 'produto está' : 'produtos estão'} no nível mínimo.`
      : 'Agora não há produtos no nível mínimo, mas este é o alerta que será exibido.';

    if (!Sound.enabled) {
      Toast.warning('Som desativado', 'Ative o som no topo da tela para ouvir o alerta sonoro.');
      return;
    }

    Sound.alarm();
    Toast.danger('Alerta de teste', `É assim que você será avisado. ${detail}`);
  }

  /* ---------------------------------------------------------
     Painel
     --------------------------------------------------------- */

  /** O banco pode avisar no meio da digitação: redesenha sem tirar o cursor de onde a pessoa está. */
  function keepingFocus(render) {
    const active = document.activeElement;
    const marks = active && active.closest && active.closest('.view') ? Object.entries(active.dataset) : [];
    const typed = marks.length && active.matches('input, textarea')
      ? { value: active.value, start: active.selectionStart, end: active.selectionEnd }
      : null;
    render();
    if (!marks.length || active.isConnected) return;
    const attrs = marks
      .map(([key, value]) => `[data-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}="${CSS.escape(value)}"]`)
      .join('');
    const next = document.querySelector(`.view.is-active ${active.tagName.toLowerCase()}${attrs}`);
    if (!next) return;
    next.focus({ preventScroll: true });
    if (typed && typed.start != null) {
      next.value = typed.value;
      next.setSelectionRange(typed.start, typed.end);
    }
  }

  // Cada tela é desenhada só quando aparece: com mil produtos, desenhar todas travaria o celular.
  const stale = new Set();
  function renderView(view) {
    stale.delete(view);
    const module = { control: 'Control', sales: 'Sales', listings: 'Listings', reports: 'Reports', purchases: 'Purchases', customers: 'Customers', bulk: 'Bulk' }[view];
    const own = {
      dashboard: renderDashboard, products: renderProducts, marketplaces: renderMarketplaces, simulation: refreshSimFees, cash: renderCash
    }[view];
    if (own) own();
    else if (window.ERP[module]) window.ERP[module].render();
  }

  function renderAll() {
    keepingFocus(() => {
      Sound.setEnabled(Store.state.settings.sound !== false);
      syncSoundUI();
      renderChrome();
      VIEWS.forEach((view) => stale.add(view));
      renderView(currentView);
      window.ERP.Vigia.render();
      if (window.ERP.Command) window.ERP.Command.renderPending();
    });
  }

  function renderChrome() {
    const alerts = Store.stockAlerts();
    const issues = Store.catalogIssues();

    if (els.reviewBell) {
      const pending = issues.missingCost.length;
      els.reviewBell.hidden = pending === 0;
      els.reviewBellCount.textContent = String(pending);
      els.reviewBell.title = pending
        ? `${plural(pending, 'produto sem custo', 'produtos sem custo')}`
        : 'Nenhuma pendência no catálogo';
    }

    // Acabou é normal (é só comprar). Vendido sem ter e abaixo do mínimo pedem ação.
    const urgent = alerts.filter((alert) => alert.level !== 'zerado');
    els.navStockCount.hidden = urgent.length === 0;
    els.navStockCount.textContent = String(urgent.length);

    const listings = window.ERP.Listings.counts();
    const toFix = listings.errado + listings.solto + listings.erro;
    els.navListingsCount.hidden = toFix === 0;
    els.navListingsCount.textContent = String(toFix);

    els.syncSheetBtn.hidden = !Store.state.settings.sheetSyncUrl;

    const oversold = alerts.filter((alert) => alert.level === 'negativo').map((alert) => alert.product);
    els.lowStockBanner.hidden = oversold.length === 0;
    if (oversold.length) {
      els.bannerTitle.textContent = oversold.length === 1 ? 'Vendeu um produto sem ter' : `Vendeu ${oversold.length} produtos sem ter`;
      els.bannerText.textContent = `${oversold.slice(0, 3).map((product) => `${product.name} (faltam ${-product.stock})`).join(', ')}${oversold.length > 3 ? ` e mais ${oversold.length - 3}` : ''}. Compre para entregar ou cancele o pedido.`;
    }
  }

  function plural(count, singular, pluralForm) {
    return `${utils.formatNumber(count)} ${count === 1 ? singular : pluralForm}`;
  }

  function populateCashChannelSelect() {
    if (!els.cashChannel) return;
    els.cashChannel.innerHTML = '<option value="">Sem canal</option>' + SALES_CHANNELS.map((channel) => (
      `<option value="${channel.id}">${escapeText(channel.name)}</option>`
    )).join('');
  }

  function fmtCashDate(isoDate) {
    const parts = String(isoDate || '').split('-');
    if (parts.length !== 3) return String(isoDate || '');
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }

  function cashChannelName(channelId) {
    if (!channelId) return '';
    const found = SALES_CHANNELS.find((channel) => channel.id === channelId);
    return found ? found.name : String(channelId);
  }

  function cashRowHtml(entry, pending) {
    const isIn = entry.direction === 'in';
    const sign = isIn ? '+' : '−';
    const metaParts = [
      escapeText(entry.category || 'Outros'),
      entry.channel ? escapeText(cashChannelName(entry.channel)) : '',
      `${fmtCashDate(entry.entryDate)}${pending ? ' · previsto' : ''}`,
      entry.note ? escapeText(entry.note) : ''
    ].filter(Boolean);
    return `
      <li class="cash-row">
        <div class="cash-row-main">
          <strong title="${utils.escapeHtml(entry.description)}">${utils.escapeHtml(entry.description)}</strong>
          <span>${metaParts.join(' · ')}</span>
        </div>
        <span class="cash-amount ${isIn ? 'in' : 'out'}">${sign} ${utils.formatMoney(entry.amount)}</span>
        <div class="cash-actions">
          ${pending ? `<button type="button" class="icon-btn" data-cash-realize="${utils.escapeHtml(entry.id)}" title="${isIn ? 'Marcar como recebido' : 'Marcar como pago'}" aria-label="${isIn ? 'Marcar como recebido' : 'Marcar como pago'}"><svg class="icon"><use href="#i-check"/></svg></button>` : ''}
          ${entry.receiptUrl ? `<a class="icon-btn" href="#" data-receipt="${utils.escapeHtml(entry.receiptUrl)}" title="Abrir anexo${entry.receiptName ? `: ${utils.escapeHtml(entry.receiptName)}` : ''}" aria-label="Abrir anexo de ${utils.escapeHtml(entry.description)}"><svg class="icon"><use href="#i-link"/></svg></a>` : ''}
          <button type="button" class="icon-btn" data-cash-edit="${utils.escapeHtml(entry.id)}" title="Editar lançamento" aria-label="Editar ${utils.escapeHtml(entry.description)}"><svg class="icon"><use href="#i-pencil"/></svg></button>
          <button type="button" class="icon-btn danger" data-cash-delete="${utils.escapeHtml(entry.id)}" title="Excluir lançamento" aria-label="Excluir ${utils.escapeHtml(entry.description)}"><svg class="icon"><use href="#i-trash"/></svg></button>
        </div>
      </li>
    `;
  }

  function renderCash() {
    if (!els.cashBody) return;
    const summary = Store.cashSummary();
    const list = Array.isArray(Store.state.cashEntries) ? Store.state.cashEntries : [];
    const pending = list
      .filter((entry) => entry.status === 'previsto')
      .sort((a, b) => String(a.entryDate).localeCompare(String(b.entryDate)));
    const done = list.filter((entry) => entry.status === 'realizado').slice(0, 6);

    els.cashBody.innerHTML = `
      <div class="cash-stats">
        <div class="cash-stat">
          <span>Saldo em conta (MEI)</span>
          <strong class="${summary.balance < 0 ? 'cash-neg' : ''}">${utils.formatMoney(summary.balance)}</strong>
        </div>
        <div class="cash-stat tone-green">
          <span>A receber (${plural(summary.pendingIn, 'item', 'itens')})</span>
          <strong>${utils.formatMoney(summary.receivable)}</strong>
        </div>
        <div class="cash-stat tone-amber">
          <span>A pagar (${plural(summary.pendingOut, 'item', 'itens')})</span>
          <strong>${utils.formatMoney(summary.payable)}</strong>
        </div>
      </div>
      ${pending.length ? `
        <div>
          <p class="cash-sec">A receber / a pagar</p>
          <ul class="cash-list">${pending.map((entry) => cashRowHtml(entry, true)).join('')}</ul>
        </div>
      ` : ''}
      <div>
        <p class="cash-sec">Movimentos recentes</p>
        ${done.length
          ? `<ul class="cash-list">${done.map((entry) => cashRowHtml(entry, false)).join('')}</ul>`
          : '<p class="cash-empty">Nenhum movimento ainda. Cadastre o saldo inicial pelo botão Novo lançamento.</p>'}
      </div>
    `;
  }

  function renderDashboard() {
    const totals = Store.todayTotals();
    const inventory = Store.inventorySummary();
    const connected = Store.connectedCount();
    const toShip = Store.salesToShip();
    const late = toShip.filter((sale) => sale.shipBy && new Date(sale.shipBy) < new Date()).length;

    els.kpiGrid.innerHTML = [
      kpiCard({
        label: 'Vendas hoje',
        value: utils.formatMoney(totals.revenue),
        sub: `${plural(totals.orders, 'pedido', 'pedidos')} · ${plural(totals.items, 'item', 'itens')}`,
        icon: 'i-trend',
        tone: 'green'
      }),
      kpiCard({
        label: 'Lucro do dia',
        value: utils.formatMoney(totals.profit),
        sub: `margem líquida de ${utils.formatNumber(totals.marginPct)}%`,
        icon: 'i-percent',
        tone: 'indigo'
      }),
      kpiCard({
        label: 'Para enviar',
        value: utils.formatNumber(toShip.length),
        sub: late
          ? plural(late, 'pedido atrasado', 'pedidos atrasados')
          : (!toShip.length ? 'nenhum pedido esperando'
            : (toShip.every((sale) => sale.shipBy) ? 'dentro do prazo' : 'veja o prazo no app da loja')),
        icon: 'i-truck',
        tone: 'blue'
      }),
      kpiCard({
        label: 'Lojas ligadas',
        value: `${connected}/${MARKETPLACES.length}`,
        sub: connected ? 'as vendas entram sozinhas' : 'nenhuma loja ligada ainda',
        icon: 'i-store',
        tone: 'amber'
      })
    ].join('');

    renderChannelDashboard();
    renderCash();
    renderStockAlerts();
    renderRecentSales();

    els.salesFootNote.textContent = totals.orders
      ? `Total do dia: ${utils.formatMoney(totals.revenue)} · lucro ${utils.formatMoney(totals.profit)} (${utils.formatNumber(totals.marginPct)}%) · ${plural(inventory.active, 'produto à venda', 'produtos à venda')}`
      : (connected ? 'As vendas das lojas ligadas aparecem aqui na hora.' : 'Ligue as lojas em Marketplaces para as vendas entrarem sozinhas.');
  }

  function renderStockAlerts() {
    const alerts = Store.stockAlerts();
    els.lowStockCount.textContent = String(alerts.length);

    if (!alerts.length) {
      els.lowStockList.innerHTML = `
        <li class="stock-empty">
          <span class="stock-empty-icon"><svg class="icon"><use href="#i-check"/></svg></span>
          <div>
            <strong>Estoque em dia</strong>
            <p>Nenhum produto à venda acabou ou passou do mínimo.</p>
          </div>
        </li>
      `;
      return;
    }

    const text = {
      negativo: (product) => [`Faltam ${-product.stock}`, 'vendido sem ter'],
      zerado: () => ['Acabou', 'sem estoque'],
      baixo: (product) => [`${product.stock} un.`, `mínimo ${product.minStock}`]
    };
    els.lowStockList.innerHTML = alerts.slice(0, 6).map(({ product, level }) => {
      const [main, detail] = text[level](product);
      return `
        <li class="stock-row">
          ${Thumb(product)}
          <div class="stock-meta">
            <div class="stock-name" title="${escapeText(product.name)}">${escapeText(product.name)}</div>
            <div class="stock-sku">${escapeText(product.sku)}</div>
          </div>
          <div class="stock-qty is-${level}">
            <strong>${main}</strong>
            <span>${detail}</span>
          </div>
        </li>
      `;
    }).join('');
  }

  function renderRecentSales() {
    const today = Store.todaySales().length;
    const recent = Store.state.sales.filter((sale) => sale.status !== 'cancelled').slice(0, 6);
    els.salesCount.textContent = `${today} hoje`;

    if (!recent.length) {
      els.recentSales.innerHTML = `
        <li class="sales-empty">
          <span class="sales-empty-icon"><svg class="icon"><use href="#i-bag"/></svg></span>
          <strong>Nenhuma venda ainda</strong>
          <p>Com a loja ligada, a venda aparece aqui na hora. Vendeu por fora? Use Registrar venda.</p>
        </li>
      `;
      return;
    }

    const todayKey = utils.dateKey(new Date());
    els.recentSales.innerHTML = recent.map((sale) => {
      const when = utils.dateKey(sale.at) === todayKey ? utils.formatTime(sale.at) : utils.formatDateTime(sale.at);
      return `
        <li class="sale-row">
          ${Thumb(Store.state.products.find((product) => product.id === (sale.items[0] || {}).productId) || { name: saleText(sale) })}
          <div class="sale-info">
            <strong title="${escapeText(saleText(sale))}">${escapeText(saleText(sale))}</strong>
            <span>${when} · ${escapeText(sale.channel)}${sale.profit == null ? '' : ` · lucro ${utils.formatMoney(sale.profit)}`}</span>
          </div>
          <span class="sale-total">${utils.formatMoney(sale.total)}</span>
        </li>
      `;
    }).join('');
  }

  function renderChannelDashboard() {
    if (!els.channelDashboardGrid) return;

    els.channelDashboardGrid.innerHTML = MARKETPLACES.map((market) => {
      const days = cardDaysOf(market.id);
      const when = days === 1 ? 'hoje' : `em ${days} dias`;
      const metrics = Store.channelDashboard(market.id, days);
      const hasAttention = metrics.attention > 0;
      const hasProducts = metrics.products > 0;
      const status = metrics.status;
      const connected = status.key === 'connected';
      const pending = status.key === 'pending' || status.key === 'paused';
      const tone = hasAttention ? 'red' : (connected ? 'green' : (pending ? 'amber' : 'gray'));
      const statusLabel = connected ? 'Ligada' : (pending ? 'Pausada' : 'Não ligada');
      const wrong = Integrations.listingStats(market.id).wrong;

      const issues = [];
      if (metrics.toShip) issues.push(`${metrics.toShip} para enviar`);
      if (wrong) issues.push(`${plural(wrong, 'anúncio', 'anúncios')} com quantidade errada`);
      if (metrics.missingCost) issues.push(`${metrics.missingCost} sem custo`);
      if (metrics.low) issues.push(`${metrics.low} com estoque baixo`);
      if (!connected) issues.push('vendas registradas à mão');

      const issueText = issues.length
        ? issues.join(' · ')
        : (hasProducts ? 'Sem pendências principais' : 'Nenhum produto vinculado');

      return `
        <article class="channel-dashboard-card ${hasAttention ? 'needs-attention' : ''}" data-market-channel="${market.id}">
          <header class="channel-dashboard-card-head">
            <div class="channel-dashboard-id">
              ${marketplaceLogo(market, 'lg')}
              <div>
                <strong>${escapeText(market.name)}</strong>
                <span>${hasProducts ? `${plural(metrics.products, 'produto', 'produtos')} · ${plural(metrics.units, 'unidade', 'unidades')}` : 'Sem produtos no canal'}</span>
              </div>
            </div>
            <span class="status-pill tone-${tone}"><span class="dot"></span>${escapeText(statusLabel)}</span>
          </header>

          <div class="channel-days" role="group" aria-label="Período das vendas: ${escapeText(market.name)}">
            ${CARD_DAYS.map(([value, label]) => `<button type="button" class="seg-tab ${value === days ? 'is-active' : ''}" data-card-days="${market.id}:${value}" aria-pressed="${value === days}">${label}</button>`).join('')}
          </div>

          <div class="channel-dashboard-metrics">
            <div>
              <span>Vendas ${when}</span>
              <strong>${utils.formatMoney(metrics.revenue)}</strong>
              <em>${plural(metrics.orders, 'pedido', 'pedidos')} · ${plural(metrics.items, 'item', 'itens')}</em>
            </div>
            <div>
              <span>Lucro ${when}</span>
              <strong>${utils.formatMoney(metrics.profit)}</strong>
              <em>${metrics.noProfit ? `falta o custo de ${plural(metrics.noProfit, 'venda', 'vendas')}` : `${utils.formatNumber(metrics.marginPct)}% líquido`}</em>
            </div>
          </div>
          ${metrics.orders ? `<dl class="channel-bill">
            <div><dt>Produtos (o que você pagou)</dt><dd>− ${utils.formatMoney(metrics.cost)}</dd></div>
            <div><dt>Loja (comissão e frete)</dt><dd>− ${utils.formatMoney(metrics.fees)}</dd></div>
          </dl>` : ''}

          <div class="channel-dashboard-issue ${hasAttention ? 'is-critical' : ''}">
            <span>${issues.length ? 'O que precisa de atenção' : 'Situação do canal'}</span>
            <p>${escapeText(issueText)}</p>
          </div>

          <footer class="channel-dashboard-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-market-open="${market.id}">
              Configurar
            </button>
            <button type="button" class="btn btn-soft btn-sm" data-nav="products" data-channel-filter="${market.id}">
              Ver produtos
            </button>
          </footer>
        </article>
      `;
    }).join('');
  }

  function kpiCard(config) {
    return `
      <article class="kpi">
        <div class="kpi-top">
          <span class="kpi-label">${utils.escapeHtml(config.label)}</span>
          <span class="kpi-icon ${config.tone}"><svg class="icon"><use href="#${config.icon}"/></svg></span>
        </div>
        <div class="kpi-value">${config.value}</div>
        <div class="kpi-sub">${utils.escapeHtml(config.sub)}</div>
      </article>
    `;
  }

  function pulseCriticalUI() {
    const targets = [els.lowStockCard, els.lowStockBanner].filter(Boolean);
    targets.forEach((element) => {
      element.classList.remove('is-pulsing');
      void element.offsetWidth;
      element.classList.add('is-pulsing');
      window.setTimeout(() => element.classList.remove('is-pulsing'), 2600);
    });
  }

  /* ---------------------------------------------------------
     Produtos
     --------------------------------------------------------- */

  function handleReviewCatalog() {
    navigate('products');
    const issues = Store.catalogIssues();
    const missing = issues.missingCost;

    if (!missing.length) {
      Toast.success('Catálogo conferido', 'Não há custo ausente no catálogo.');
      return;
    }

    searchQuery = '';
    els.productSearch.value = '';
    renderProducts();

    const product = missing[0];
    openProductDialog(product.id, { tab: 'basic' });
    els.productCost.focus();
    Toast.warning(
      'Custo ausente',
      `${product.sku} · ${product.name}. Informe o custo real para calcular o lucro por canal.`,
      7000
    );
  }

  function formatPct(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n.toFixed(1).replace('.', ',') : '0,0';
  }

  const plainMoney = (value) => Number(value || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function channelChipHtml(entry, product) {
    const logoClass = entry.logo && /\.svg(\?|$)/i.test(entry.logo) ? ' is-svg' : '';
    const perfect = window.ERP.Marks.check(product, entry.id).state === 'perfeito';
    const title = `${entry.name}: vende por ${utils.formatMoney(entry.price)}, taxas ${utils.formatMoney(entry.fees)}, lucro ${utils.formatMoney(entry.profit)} (${formatPct(entry.marginPct)}% sobre o custo).${perfect ? ' O anúncio está perfeito.' : ''} Clique para mudar.`;
    return `
      <button type="button" class="cp-chip ${entry.profit >= 0 ? '' : 'bad'}" data-channel="${entry.id}" title="${utils.escapeHtml(title)}">
        <span class="cp-logo${logoClass}">${entry.logo ? `<img src="${entry.logo}" alt="${escapeText(entry.name)}">` : utils.escapeHtml(entry.short)}</span>
        <strong class="cp-price">${plainMoney(entry.price)}</strong>
        <span class="cp-profit">${entry.profit >= 0 ? '+' : '−'}${plainMoney(Math.abs(entry.profit))}</span>
        ${perfect ? '<svg class="icon cp-perfect" aria-label="Anúncio perfeito"><use href="#i-check"/></svg>' : ''}
      </button>`;
  }

  const PRODUCT_FILTERS = [
    { id: 'ativos', label: 'À venda', match: (product) => Store.isActive(product) },
    { id: 'repor', label: 'Repor', match: (product, alerts) => alerts.has(product.id) },
    { id: 'semfoto', label: 'Sem foto', match: (product) => Store.isActive(product) && !product.photoUrl },
    { id: 'parados', label: 'Parados', match: (product) => !Store.isActive(product) },
    { id: 'todos', label: 'Todos', match: () => true }
  ];

  const PRODUCT_PAGE = 60;
  let productLimit = PRODUCT_PAGE;
  let productList = ''; // o que a lista mostra; mudou o filtro, volta para o começo

  // Digitando uma quantidade: a lista espera a pessoa terminar (aviso do banco não apaga o número).
  let productsStale = false;
  function typingStock() {
    const active = document.activeElement;
    return Boolean(active && active.matches && active.matches('[data-stock-input]') && active.value !== active.defaultValue);
  }

  function renderProducts() {
    productsStale = typingStock();
    if (productsStale) return;

    const all = Store.state.products;
    const summary = Store.inventorySummary();
    renderSortUI();
    const query = searchQuery.trim();
    const demoCount = Store.hasDemoData();
    const issues = Store.catalogIssues();

    if (els.catalogReview) {
      els.catalogReview.hidden = issues.total === 0;
      if (issues.total > 0) {
        els.catalogReviewText.textContent = `${plural(issues.missingCost.length, 'produto sem custo', 'produtos sem custo')}. Corrija o cadastro para calcular o lucro real por canal.`;
      }
    }

    if (els.clearDemoInlineBtn) {
      els.clearDemoInlineBtn.hidden = demoCount === 0;
      els.clearDemoInlineBtn.title = demoCount
        ? `Remover ${plural(demoCount, 'produto fictício', 'produtos fictícios')} de demonstração`
        : '';
    }

    const alerts = new Set(Store.stockAlerts().map((alert) => alert.product.id));
    const channel = activeChannelFilter && SALES_CHANNELS.find((item) => item.id === activeChannelFilter);
    // Buscando ou vendo uma loja: procura no catálogo inteiro, não só na aba aberta.
    const current = query || channel ? 'todos' : productFilter;
    els.productFilters.innerHTML = (channel
      ? `<button type="button" class="seg-tab is-active" data-product-filter="${productFilter}" title="Tirar este filtro">Vendidos em ${escapeText(channel.name)} ✕</button>`
      : '') + PRODUCT_FILTERS.map((filter) => `
        <button type="button" class="seg-tab ${!channel && filter.id === current ? 'is-active' : ''}" data-product-filter="${filter.id}">
          ${filter.label} <span class="seg-count">${all.filter((product) => filter.match(product, alerts)).length}</span>
        </button>`).join('');

    let filtered = all;
    if (channel) {
      filtered = filtered.filter((product) => {
        const entry = product.channelPrices && product.channelPrices[channel.id];
        return Boolean(entry && Number(entry.price) > 0);
      });
    } else if (!query) {
      const filter = PRODUCT_FILTERS.find((item) => item.id === current);
      filtered = filtered.filter((product) => filter.match(product, alerts));
    }
    if (query) filtered = Dialog.searchProducts(query, filtered);
    filtered = filtered.slice().sort(compareProducts);

    els.inventorySummary.textContent = `${plural(summary.active, 'produto à venda', 'produtos à venda')} · ${plural(summary.units, 'unidade', 'unidades')} · custo ${utils.formatMoney(summary.costValue)} · venda ${utils.formatMoney(summary.value)}`;
    els.productCount.textContent = filtered.length === all.length
      ? plural(all.length, 'produto', 'produtos')
      : `${filtered.length} de ${plural(all.length, 'produto', 'produtos')}`;

    const showing = [query, current, activeChannelFilter, productSortKey, productSortDir].join('|');
    if (showing !== productList) productLimit = PRODUCT_PAGE;
    productList = showing;
    els.productMore.hidden = filtered.length <= productLimit;
    els.productMore.innerHTML = els.productMore.hidden ? '' : `
      <button type="button" class="btn btn-ghost" data-more-products>Mostrar mais (${productLimit} de ${utils.formatNumber(filtered.length)})</button>`;

    if (!filtered.length) {
      const empty = query
        ? ['i-search', 'Nenhum produto encontrado', 'Tente outro nome, SKU ou código de barras.']
        : (all.length
          ? ['i-check', 'Nada nesta lista', 'Nenhum produto se encaixa aqui agora.']
          : ['i-box', 'Seu catálogo está vazio', 'Importe sua planilha ou cadastre o primeiro produto.']);
      els.productsTbody.innerHTML = `
        <tr class="empty-row">
          <td colspan="5" class="table-empty">
            <span class="empty-icon"><svg class="icon"><use href="#${empty[0]}"/></svg></span>
            <strong>${empty[1]}</strong>
            <p>${empty[2]}</p>
            ${all.length ? '' : '<button type="button" class="btn btn-primary btn-sm" data-new-product><svg class="icon"><use href="#i-plus"/></svg>Novo produto</button>'}
          </td>
        </tr>
      `;
      return;
    }

    const reserved = Store.reservations();
    els.productsTbody.innerHTML = filtered.slice(0, productLimit).map((product) => productRowHtml(product, reserved.get(product.sku.toUpperCase()) || 0)).join('');
  }

  function productRowHtml(product, waiting) {
    const id = escapeText(product.id);
    const name = escapeText(product.name);
    const situation = Store.SITUATIONS.find((item) => item.id === product.situation);
    const totalCost = Store.totalCostOf(product);
    const extraCost = Number(product.extraCost) || 0;
    const entries = Store.channelEntriesFor(product.channelPrices, totalCost);
    const badges = [
      Store.isActive(product) ? '' : `<span class="issue-badge situ" title="${escapeText(situation.hint || '')}">${escapeText(situation.label)}</span>`,
      Store.isKit(product) ? '<span class="issue-badge kit">Kit</span>' : '',
      Number(product.cost) > 0 || Store.isKit(product) ? '' : '<span class="issue-badge cost">Custo pendente</span>'
    ].join('');
    const action = (attr, icon, label, tone) => `
      <button type="button" class="icon-btn ${tone || ''}" ${attr}="${id}" title="${label}" aria-label="${label}: ${name}">
        <svg class="icon"><use href="#${icon}"/></svg>
      </button>`;

    return `
      <tr data-product-id="${id}" class="${Store.isActive(product) ? '' : 'is-parked'}">
        <td class="col-product">
          <div class="prod-cell">
            <button type="button" class="thumb-btn" data-edit-product="${id}" data-edit-tab="photos" title="${product.photoUrl ? 'Ver fotos' : 'Colocar foto'}" aria-label="Fotos de ${name}">${Thumb(product, 'lg')}</button>
            <div class="prod-info">
              <strong title="${name}">${name}</strong>
              <span>${escapeText(product.sku)}</span>
              ${badges ? `<div class="badge-row">${badges}</div>` : ''}
            </div>
          </div>
        </td>
        <td class="col-stock" data-label="À venda">${stockCellHtml(product, waiting)}</td>
        <td class="col-cost" data-label="Custo">
          <strong>${utils.formatMoney(totalCost)}</strong>
          ${extraCost > 0 ? `<span class="cell-note">compra ${plainMoney(product.cost)} + ${plainMoney(extraCost)}</span>` : ''}
        </td>
        <td class="col-channels">${entries.length
          ? `<div class="cp-list">${entries.map((entry) => channelChipHtml(entry, product)).join('')}</div>`
          : `<button type="button" class="text-btn" data-price-product="${id}">Colocar preço</button>`}</td>
        <td class="col-actions">
          <div class="prod-actions">
            ${action('data-sell-product', 'i-bag', 'Vendi por fora (dar baixa)')}
            ${action('data-price-product', 'i-tag', 'Preços por canal')}
            ${action('data-stock-history', 'i-history', 'Histórico e ajuste de estoque')}
            ${action('data-edit-product', 'i-pencil', 'Editar produto')}
            ${action('data-delete-product', 'i-trash', 'Excluir produto', 'danger')}
          </div>
        </td>
      </tr>
    `;
  }

  /** waiting: já vendidos que ainda não saíram daqui (não estão à venda, mas estão na prateleira). */
  function stockCellHtml(product, waiting) {
    const id = escapeText(product.id);
    const name = escapeText(product.name);
    const pending = steps.get(product.id);
    const stock = product.stock + (pending ? pending.delta : 0);

    if (Store.isKit(product)) {
      return `
        <strong class="kit-stock">${plural(stock, 'kit', 'kits')}</strong>
        <span class="cell-note">dá para montar com ${product.kit.map((part) => `${part.qty}× ${escapeText(part.sku)}`).join(' + ')}</span>`;
    }

    // O número já está na caixa: o aviso só aparece quando pede alguma ação.
    let warning = '';
    if (stock < 0) warning = `<span class="stock-badge out">Vendeu ${-stock} sem ter</span>`;
    else if (stock === 0) warning = '<span class="stock-badge out">Sem estoque</span>';
    else if (product.minStock > 0 && stock <= product.minStock) warning = `<span class="stock-badge low">Mínimo ${product.minStock}</span>`;
    return `
      <div class="stock-editor">
        <button type="button" class="stock-step" data-stock-step="-1" data-stock-id="${id}" aria-label="Diminuir estoque de ${name}">−</button>
        <input class="stock-input ${stock < 0 ? 'is-neg' : ''}" type="number" min="0" step="1" inputmode="numeric" value="${stock}" data-stock-input="${id}" aria-label="Estoque de ${name}">
        <button type="button" class="stock-step" data-stock-step="1" data-stock-id="${id}" aria-label="Aumentar estoque de ${name}">+</button>
      </div>
      ${Store.isActive(product) ? warning : ''}
      ${product.reserved ? `<span class="cell-note" title="Pedido feito em uma loja e ainda não pago. Para não vender a mesma peça duas vezes, as lojas já mostram ${product.reserved} a menos.">${plural(product.reserved, 'reservada', 'reservadas')}, esperando pagamento</span>` : ''}
      ${waiting ? `<span class="cell-note" title="Já foram vendidos, mas ainda não saíram daqui. Por isso não entram no número à venda.">+ ${plural(waiting, 'vendido', 'vendidos')} para enviar</span>` : ''}`;
  }

  function clearProductErrors() {
    els.productFormError.textContent = '';
    [
      els.productSku,
      els.productName,
      els.productCost,
      els.productExtraCost,
      els.productPrice,
      els.productStock,
      els.productMinStock
    ].forEach((input) => {
      input.classList.remove('is-invalid');
      input.removeAttribute('aria-invalid');
    });
  }

  const PRODUCT_TABS = ['basic', 'pricing', 'stores', 'photos', 'sheet'];

  function setProductTab(tab) {
    const target = PRODUCT_TABS.includes(tab) ? tab : 'basic';
    $$('[data-product-tab]').forEach((button) => {
      const active = button.dataset.productTab === target;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', String(active));
    });
    $$('[data-product-panel]').forEach((panel) => {
      panel.hidden = panel.dataset.productPanel !== target;
    });
    window.ERP.ProductDetails.show(target);
  }

  function openProductDialog(productId, options) {
    const opts = options || {};
    els.productForm.reset();
    clearProductErrors();
    els.productId.value = '';
    dialogChannelPrices = {};
    dialogFocusChannel = SALES_CHANNELS.some((channel) => channel.id === opts.channel) ? opts.channel : null;

    let product = null;
    if (productId) {
      product = Store.state.products.find((item) => item.id === productId) || null;
      if (!product) {
        Toast.warning('Produto não encontrado', 'Ele pode ter sido excluído.');
        return;
      }
      els.productId.value = product.id;
      els.productSku.value = product.sku;
      els.productName.value = product.name;
      els.productCost.value = product.cost ? product.cost.toFixed(2).replace('.', ',') : '';
      els.productExtraCost.value = product.extraCost ? product.extraCost.toFixed(2).replace('.', ',') : '';
      els.productPrice.value = product.price.toFixed(2).replace('.', ',');
      els.productStock.value = String(product.stock);
      els.productStock.dataset.opened = els.productStock.value;
      els.productMinStock.value = String(product.minStock);
      dialogChannelPrices = Store.channelPricesFor(product);
    } else {
      els.productCost.value = '';
      els.productExtraCost.value = '';
      els.productStock.value = '0';
      els.productMinStock.value = '0';
    }

    window.ERP.ProductDetails.fill(product);
    setProductTab(opts.tab);
    renderPricingPreview();
    els.productDialogTitle.textContent = product ? product.name : 'Novo produto';
    els.productDialog.showModal();
    window.setTimeout(() => {
      if (opts.tab === 'pricing') {
        const selector = dialogFocusChannel ? `[data-cp-price="${dialogFocusChannel}"]` : '[data-cp-price]';
        const channelInput = els.pricingPreview ? els.pricingPreview.querySelector(selector) : null;
        if (channelInput) {
          channelInput.focus();
          channelInput.select();
        }
      } else if (!product) {
        els.productSku.focus();
      }
    }, 40);
  }

  function marketplaceLogo(market, size) {
    const badgeSize = size || '';
    const label = escapeText(market.name);
    if (market.logo) {
      return `
        <span class="marketplace-logo has-image ${badgeSize}" title="${label}" aria-label="${label}">
          <img src="${market.logo}" alt="${label}" loading="lazy" decoding="async" onerror="this.remove()">
        </span>
      `;
    }
    return `
      <span class="marketplace-logo ${badgeSize}" style="background:${market.bg};color:${market.fg}" title="${label}" aria-label="${label}">
        ${escapeText(market.short)}
      </span>
    `;
  }

  function dialogCostParts() {
    const existing = els.productId.value
      ? Store.state.products.find((item) => item.id === els.productId.value)
      : null;
    const costRaw = els.productCost ? utils.parseMoney(els.productCost.value) : NaN;
    const extraRaw = els.productExtraCost ? utils.parseMoney(els.productExtraCost.value) : NaN;
    const cost = Number.isFinite(costRaw) ? Math.max(0, costRaw) : (existing ? Number(existing.cost) || 0 : 0);
    const extra = Number.isFinite(extraRaw) ? Math.max(0, extraRaw) : (existing ? Number(existing.extraCost) || 0 : 0);
    return { cost, extra, total: utils.round2(cost + extra) };
  }

  function dialogCost() {
    return dialogCostParts().total;
  }

  function channelProfitInfo(price, fees, cost) {
    if (!(Number(price) > 0)) {
      return { zero: true, bad: false, text: 'Zerado — não vende aqui' };
    }
    const profit = utils.round2(Number(price) - Number(cost || 0) - Number(fees || 0));
    const pctText = Number(cost) > 0
      ? `${formatPct((profit / Number(cost)) * 100)}% s/ custo total`
      : 'sem custo';
    return {
      zero: false,
      bad: profit < 0,
      text: `Lucro ${utils.formatMoney(profit)} · ${pctText}`
    };
  }

  function updateChannelProfit(channelId) {
    if (!els.pricingPreview || !channelId) return;
    const card = els.pricingPreview.querySelector(`[data-cp-card="${channelId}"]`);
    if (!card) return;
    const entry = dialogChannelPrices[channelId] || { price: 0, fees: 0 };
    const info = channelProfitInfo(entry.price, entry.fees, dialogCost());
    const profitEl = card.querySelector('[data-cp-profit]');
    if (profitEl) {
      profitEl.textContent = info.text;
      profitEl.classList.toggle('is-muted', info.zero);
      profitEl.classList.toggle('bad', info.bad);
    }
    const stateEl = card.querySelector('[data-cp-state]');
    if (stateEl) stateEl.textContent = info.zero ? 'Zerado' : 'Ativo';
    card.classList.toggle('is-zero', info.zero);
  }

  function syncChannelInputs() {
    if (!els.pricingPreview) return;
    els.pricingPreview.querySelectorAll('[data-cp-card]').forEach((card) => {
      const id = card.dataset.cpCard;
      const priceInput = card.querySelector('[data-cp-price]');
      const feesInput = card.querySelector('[data-cp-fees]');
      const price = priceInput ? utils.parseMoney(priceInput.value) : NaN;
      const fees = feesInput ? utils.parseMoney(feesInput.value) : NaN;
      dialogChannelPrices[id] = {
        price: Number.isFinite(price) && price > 0 ? utils.round2(price) : 0,
        fees: Number.isFinite(fees) && fees >= 0 ? utils.round2(fees) : 0
      };
    });
  }

  function renderPricingPreview() {
    if (!els.pricingPreview) return;
    const costParts = dialogCostParts();
    const cost = costParts.total;
    const prices = dialogChannelPrices && typeof dialogChannelPrices === 'object' ? dialogChannelPrices : {};
    let activeCount = 0;

    const cards = SALES_CHANNELS.map((channel) => {
      const entry = prices[channel.id] || { price: 0, fees: 0 };
      const price = Number(entry.price) > 0 ? Number(entry.price) : 0;
      const fees = Number(entry.fees) >= 0 ? Number(entry.fees) : 0;
      if (price > 0) activeCount += 1;
      const info = channelProfitInfo(price, fees, cost);
      const priceValue = price > 0 ? price.toFixed(2).replace('.', ',') : '';
      const feesValue = fees.toFixed(2).replace('.', ',');
      const logoClass = channel.logo && /\.svg(\?|$)/i.test(channel.logo) ? ' is-svg' : '';
      const focus = dialogFocusChannel === channel.id;
      return `
        <div class="cp-edit ${info.zero ? 'is-zero' : ''} ${focus ? 'is-focus' : ''}" data-cp-card="${channel.id}">
          <div class="cp-edit-head">
            <span class="cp-logo${logoClass}" aria-hidden="true">${channel.logo ? `<img src="${channel.logo}" alt="">` : utils.escapeHtml(channel.short)}</span>
            <span class="cp-name">${utils.escapeHtml(channel.name)}</span>
            <span class="cp-state" data-cp-state>${info.zero ? 'Zerado' : 'Ativo'}</span>
          </div>
          <div class="cp-fields">
            <label class="cp-field">
              <span>Venda</span>
              <input type="text" inputmode="decimal" data-cp-price="${channel.id}" value="${priceValue}" placeholder="0,00" autocomplete="off" aria-label="Preço de venda no ${utils.escapeHtml(channel.name)}">
            </label>
            <label class="cp-field">
              <span>Taxas</span>
              <input type="text" inputmode="decimal" data-cp-fees="${channel.id}" value="${feesValue}" placeholder="0,00" autocomplete="off" aria-label="Taxas no ${utils.escapeHtml(channel.name)}">
            </label>
          </div>
          <span class="cp-profit${info.zero ? ' is-muted' : ''}${info.bad ? ' bad' : ''}" data-cp-profit="${channel.id}">${utils.escapeHtml(info.text)}</span>
        </div>
      `;
    }).join('');

    els.pricingPreview.innerHTML = `
      <div class="pricing-preview-head">
        <div>
          <p class="pricing-preview-title">Preços por canal</p>
          <p class="pricing-preview-sub">Custo total: ${utils.formatMoney(cost)}${costParts.extra > 0 ? ` (compra ${utils.formatMoney(costParts.cost)} + adicionais ${utils.formatMoney(costParts.extra)})` : ''} · edite venda e taxas — o % é sobre o custo total</p>
        </div>
        <span class="count-pill soft">${plural(activeCount, 'ativo', 'ativos')}</span>
      </div>
      <div class="cp-grid cp-edit-grid">${cards}</div>
    `;
  }

  function handleProductSubmit(event) {
    event.preventDefault();
    clearProductErrors();

    const stockText = els.productStock.value.trim();
    const minStockText = els.productMinStock.value.trim();
    const costText = els.productCost.value.trim();
    const extraCostText = els.productExtraCost.value.trim();

    syncChannelInputs();

    const details = window.ERP.ProductDetails.read();
    if (details.emptyKit) {
      setProductTab('basic');
      els.productFormError.textContent = 'Escolha o que vai dentro do kit, ou desmarque a caixinha.';
      return;
    }
    // Ninguém mexeu na quantidade: não manda. Pode ter entrado uma venda com a janela aberta.
    const keepStock = Boolean(els.productId.value) && stockText === els.productStock.dataset.opened;

    const result = Store.saveProduct({
      id: els.productId.value,
      sku: els.productSku.value,
      name: els.productName.value,
      cost: costText === '' ? 0 : utils.parseMoney(costText),
      extraCost: extraCostText === '' ? 0 : utils.parseMoney(extraCostText),
      price: utils.parseMoney(els.productPrice.value),
      stock: keepStock ? undefined : (utils.hasDigits(stockText) ? Number(stockText) : NaN),
      situation: details.situation,
      kit: details.kit,
      minStock: minStockText === '' ? 0 : (utils.hasDigits(minStockText) ? Number(minStockText) : NaN),
      channelPrices: dialogChannelPrices
    });

    if (!result.ok) {
      const fieldMap = {
        sku: els.productSku,
        name: els.productName,
        cost: els.productCost,
        extraCost: els.productExtraCost,
        price: els.productPrice,
        stock: els.productStock,
        minStock: els.productMinStock
      };

      let firstInvalid = null;
      Object.keys(fieldMap).forEach((key) => {
        const invalid = Boolean(result.errors[key]);
        fieldMap[key].classList.toggle('is-invalid', invalid);
        if (invalid) {
          fieldMap[key].setAttribute('aria-invalid', 'true');
          if (!firstInvalid) firstInvalid = fieldMap[key];
        }
      });

      els.productFormError.textContent = result.errors.form
        || Object.values(result.errors)[0]
        || 'Verifique os campos destacados.';

      if (firstInvalid || result.errors.kit) setProductTab('basic');
      if (firstInvalid) firstInvalid.focus();
      return;
    }

    if (details.packaging) window.ERP.ProductDetails.saveSheet(result.product, details.packaging);
    els.productDialog.close();

    Toast.success(
      result.created ? 'Produto cadastrado' : 'Produto atualizado',
      `${result.product.name} · preço base ${utils.formatMoney(result.product.price)} · custo ${utils.formatMoney(result.product.cost)}`
    );

    renderAll();
  }

  async function handleDeleteProduct(productId) {
    const product = Store.state.products.find((item) => item.id === productId);
    if (!product) return;

    const answer = await Dialog.confirm({
      title: `Excluir ${product.name}?`,
      message: 'O cadastro, a foto e o estoque saem de vez. As vendas antigas continuam no histórico.\nSe você só parou de vender, prefira editar e marcar como Descontinuado.',
      confirmLabel: 'Excluir',
      tone: 'danger'
    });
    if (!answer) return;

    Store.deleteProduct(productId);
    Toast.info('Produto excluído', `${product.name} saiu do catálogo.`);
    renderAll();
  }

  function csvCell(value) {
    const text = String(value == null ? '' : value).replace(/"/g, '""');
    return `"${text}"`;
  }

  function downloadSheetCsv() {
    const headers = ['Nome', 'SKU', 'Custo', 'Preço', 'Estoque', 'Estoque mínimo', 'Concorrência', 'Link concorrência', 'Canal'];
    const rows = Store.state.products.map((product) => [
      product.name,
      product.sku,
      product.cost || 0,
      product.price || 0,
      product.stock || 0,
      product.minStock || 0,
      product.competitionPrice || '',
      product.competitionUrl || '',
      product.channel || 'mercadolivre'
    ]);
    const csv = '\uFEFF' + [headers, ...rows].map((row) => row.map(csvCell).join(';')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `the3dig-planilha-mercadolivre-${utils.dateStamp()}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  async function handleSyncSheet() {
    const syncUrl = Store.state.settings.sheetSyncUrl;

    if (!syncUrl) {
      downloadSheetCsv();
      Toast.warning(
        'Arquivo para atualizar a planilha',
        'Baixei o CSV atual. Abra o Google Sheets, use Arquivo → Importar → Substituir dados. Depois configure a URL do Apps Script para sincronização automática.',
        9000
      );
      return;
    }

    try {
      await fetch(syncUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          app: 'The3dig ERP',
          sheet: 'Mercado Livre',
          exportedAt: new Date().toISOString(),
          products: Store.state.products
        })
      });
      Toast.success('Atualização enviada', 'O ERP enviou os dados para a planilha configurada. Confirme no Google Sheets se a aba Mercado Livre foi atualizada.', 7000);
    } catch (error) {
      downloadSheetCsv();
      Toast.danger(
        'Falha na sincronização automática',
        'Baixei o CSV atual como segurança. Verifique a URL do Apps Script e tente novamente.',
        9000
      );
    }
  }

  function handleExport() {
    const payload = Store.buildBackup();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');

    link.href = url;
    link.download = `the3dig-backup-${utils.dateStamp()}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();

    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    Toast.success('Backup exportado', 'O arquivo JSON foi salvo pelo navegador.');
  }

  async function handleImportFile(event) {
    const file = event.target.files && event.target.files[0];
    event.target.value = '';
    if (!file) return;

    const answer = await Dialog.confirm({
      title: 'Voltar para este backup?',
      message: `Arquivo: ${file.name}\nOs produtos, as vendas, o caixa e as quantidades de hoje serão trocados pelos do arquivo.`,
      confirmLabel: 'Trocar pelo backup',
      tone: 'danger'
    });
    if (!answer) return;

    try {
      const result = Store.importBackup(await file.text());
      searchQuery = '';
      els.productSearch.value = '';
      if (els.importDialog.open) els.importDialog.close();
      renderAll();
      Toast.success(
        'Backup importado',
        `${plural(result.products, 'produto', 'produtos')} e ${plural(result.sales, 'venda', 'vendas')} restaurados.`
      );
    } catch (error) {
      Toast.danger('Falha ao importar', error.message || 'Arquivo inválido.');
    }
  }

  /* ---------------------------------------------------------
     Importação de planilha / backup
     --------------------------------------------------------- */

  function setImportTab(tab) {
    const target = tab === 'backup' ? 'backup' : 'sheet';
    $$('[data-import-tab]').forEach((button) => {
      const active = button.dataset.importTab === target;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', String(active));
    });
    $$('[data-import-panel]').forEach((panel) => {
      panel.hidden = panel.dataset.importPanel !== target;
    });
  }

  function updateDemoZone() {
    const count = Store.hasDemoData();
    els.demoZoneText.textContent = count
      ? `${plural(count, 'produto fictício', 'produtos fictícios')} de demonstração no catálogo. Remova para começar com seus dados reais.`
      : 'Nenhum produto de exemplo encontrado. O catálogo atual é composto pelos seus dados.';
    els.clearDemoBtn.disabled = count === 0;
  }

  function openReceipt(value) {
    const popup = window.open('', '_blank');
    if (popup) popup.opener = null;
    SupabaseSync.receiptSignedUrl(value)
      .then((url) => {
        if (!url) throw new Error('Anexo não encontrado.');
        if (popup) popup.location.href = url;
        else window.location.href = url;
      })
      .catch((error) => {
        if (popup) popup.close();
        Toast.danger('Não foi possível abrir o anexo', error.message || 'Tente novamente.', 7000);
      });
  }

  async function handleSyncNow(button) {
    const result = await withBusy(button, 'Sincronizando…', () => SupabaseSync.refresh());
    if (result.ok) {
      renderAll();
      Toast.success('Tudo em dia', `${plural(Store.state.products.length, 'produto', 'produtos')} e ${plural(Store.state.sales.length, 'venda', 'vendas')} iguais aos do banco.`);
    } else {
      Toast.danger('Não deu para falar com o banco', result.reason === 'offline'
        ? 'Sem internet. O que você fez está guardado aqui e sobe sozinho quando ela voltar.'
        : (result.error || 'Tente de novo em um minuto.'), 9000);
    }
  }

  function handleSaveSheetSync() {
    const url = els.sheetSyncUrl.value.trim();
    if (url && !/^https:\/\/script\.google\.com\/.+\/exec$/i.test(url)) {
      Toast.warning('URL inválida', 'Use a URL de implantação do Apps Script terminada em /exec.');
      els.sheetSyncUrl.focus();
      return;
    }

    Store.setSheetSyncUrl(url);
    Toast.success(
      url ? 'Sincronização configurada' : 'Sincronização manual ativada',
      url
        ? 'O botão Atualizar planilha enviará os dados para o Apps Script.'
        : 'O ERP voltará a baixar um CSV atualizado.'
    );
  }

  function resetSheetPreview() {
    pendingSheet = null;
    pendingSheetMeta = null;
    if (els.importSheetBtn) els.importSheetBtn.disabled = true;
    if (els.sheetPreview) {
      els.sheetPreview.hidden = true;
      els.sheetPreview.innerHTML = '';
    }
    if (els.importSheetError) els.importSheetError.textContent = '';
  }

  function syncImportTypeUI() {
    const type = els.importSheetType && els.importSheetType.value === 'channel' ? 'channel' : 'catalog';
    const isChannel = type === 'channel';
    if (els.importChannelField) els.importChannelField.hidden = !isChannel;
    if (els.importModeFieldset) els.importModeFieldset.hidden = isChannel;
    if (els.importSheetBtnLabel) {
      els.importSheetBtnLabel.textContent = isChannel ? 'Importar preços do canal' : 'Importar planilha';
    }
    if (els.importSheetHint) {
      els.importSheetHint.textContent = isChannel
        ? 'Cole a aba de preços do canal (WhatsApp, Mercado Livre, Shopee, TikTok Shop, Amazon, Magalu, OLX ou Facebook). Pode colar com as linhas de título acima do cabeçalho; o canal é detectado pelo título ou você escolhe acima.'
        : 'Use cabeçalho com nome/produto, SKU, custo e estoque. Também aceita CSV separado por vírgula ou ponto e vírgula, e arquivos CSV/TSV exportados das abas.';
    }
    if (els.sheetPaste) {
      els.sheetPaste.placeholder = isChannel
        ? 'Cole aqui a aba de preços por canal (SKU, Produto, Custo, Preço, Taxas…)\nPode colar direto do Google Sheets.'
        : 'nome;sku;custo;estoque\nFone Bluetooth;FON-001;85,00;12\nCapa iPhone 15;CAP-015;12,00;40';
    }
    resetSheetPreview();
  }

  function openImportDialog() {
    pendingSheet = null;
    pendingSheetMeta = null;
    pendingSheetKind = 'catalog';
    if (els.sheetSyncUrl) {
      els.sheetSyncUrl.value = Store.state.settings.sheetSyncUrl || '';
    }
    els.sheetPaste.value = '';
    els.sheetFileName.textContent = '';
    els.sheetFile.value = '';
    if (els.importSheetType) els.importSheetType.value = 'catalog';
    if (els.importChannelSelect) els.importChannelSelect.value = '';
    syncImportTypeUI();
    setImportTab('sheet');
    updateDemoZone();
    els.importDialog.showModal();
    window.setTimeout(() => els.sheetPaste.focus(), 50);
  }

  async function handleSheetFile(event) {
    const file = event.target.files && event.target.files[0];
    event.target.value = '';
    if (!file) return;

    els.sheetFileName.textContent = file.name;
    try {
      els.sheetPaste.value = /\.xlsx$/i.test(file.name) ? await xlsxText(file) : decodeText(await file.arrayBuffer());
      handleParseSheet();
    } catch (error) {
      Toast.danger('Não abri o arquivo', error.message || 'Escolha uma planilha .xlsx ou .csv.');
    }
  }

  /** CSV salvo pelo Excel pode vir em outra codificação: sem isso, os acentos saem trocados. */
  function decodeText(buffer) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch (error) {
      return new TextDecoder('windows-1252').decode(buffer);
    }
  }

  /** Usa a primeira aba que o leitor entende. */
  async function xlsxText(file) {
    const sheets = await window.ERP.Zip.readXlsx(file);
    const texts = sheets.map((sheet) => window.ERP.Zip.toText(sheet.rows));
    const channel = els.importSheetType.value === 'channel';
    const good = texts.find((text) => {
      try {
        return channel ? Importer.parseChannelPrices(text).items.length > 0 : Importer.parse(text).headerDetected;
      } catch (error) {
        return false;
      }
    });
    return good || texts[0] || '';
  }

  function handleParseSheet() {
    els.importSheetError.textContent = '';
    els.sheetPreview.hidden = true;
    pendingSheet = null;
    pendingSheetMeta = null;
    els.importSheetBtn.disabled = true;

    const type = els.importSheetType && els.importSheetType.value === 'channel' ? 'channel' : 'catalog';
    pendingSheetKind = type;

    try {
      if (type === 'channel') {
        const selected = els.importChannelSelect ? els.importChannelSelect.value : '';
        const result = Importer.parseChannelPrices(els.sheetPaste.value, selected || null);
        pendingSheet = result.items;
        pendingSheetMeta = result;

        if (!result.items.length) {
          els.importSheetError.textContent = 'Nenhum SKU com preço válido foi encontrado. Confira se a aba é de preços por canal e se o canal está correto.';
          return;
        }

        renderSheetPreview(result, 'channel');
      } else {
        const result = Importer.parse(els.sheetPaste.value, { newSku: Bulk.rowSku(Bulk.usedSkus()) });
        pendingSheet = result.products;
        pendingSheetMeta = result;

        if (!result.products.length) {
          els.importSheetError.textContent = 'Nenhum produto válido foi encontrado. Confira o cabeçalho e as linhas da planilha.';
          return;
        }

        renderSheetPreview(result, 'catalog');
      }
      els.importSheetBtn.disabled = false;
    } catch (error) {
      els.importSheetError.textContent = error.message || 'Não foi possível analisar a planilha.';
    }
  }

  function renderSheetPreview(result, kind) {
    const isChannel = kind === 'channel';
    let previewRows = '';
    const headers = [];

    if (isChannel) {
      const items = result.items || [];
      previewRows = items.slice(0, 6).map((item) => {
        const cost = item.cost == null ? 0 : item.cost;
        const profit = utils.round2(item.price - cost - item.fees);
        const marginPct = item.price > 0 ? (profit / item.price) * 100 : 0;
        return `
          <tr>
            <td class="mono">${escapeText(item.sku)}</td>
            <td>${escapeText(item.name || '—')}</td>
            <td class="num">${item.cost == null ? '—' : utils.formatMoney(item.cost)}</td>
            <td class="num">${utils.formatMoney(item.price)}</td>
            <td class="num">${utils.formatMoney(item.fees)}</td>
            <td class="num ${profit >= 0 ? '' : 'preview-bad'}">${utils.formatMoney(profit)}</td>
            <td class="num ${profit >= 0 ? '' : 'preview-bad'}">${formatPct(marginPct)}%</td>
          </tr>
        `;
      }).join('');
      headers.push('SKU', 'Produto', 'Custo', 'Venda', 'Taxas', 'Lucro', 'Margem');
    } else {
      const products = result.products || [];
      previewRows = products.slice(0, 5).map((product) => `
        <tr>
          <td>${escapeText(product.name)}</td>
          <td class="mono">${escapeText(product.sku)}</td>
          <td class="num">${product.cost == null ? '—' : utils.formatMoney(product.cost)}</td>
          <td class="num">${product.stock == null ? '—' : utils.formatNumber(product.stock)}</td>
          <td class="num">${product.price != null ? utils.formatMoney(product.price) : '—'}</td>
        </tr>
      `).join('');
      headers.push('Produto', 'SKU', 'Custo', 'Estoque', 'Venda');
    }

    const lines = isChannel ? (result.items || []) : (result.products || []);
    const warnings = (result.warnings || []).slice(0, 4).map((warning) => `<li>${escapeText(warning)}</li>`).join('');
    const skipped = (result.skipped || []).slice(0, 4).map((item) => `<li>Linha ${item.line}: ${escapeText(item.reason)}</li>`).join('');
    const shown = isChannel ? 6 : 5;
    const extra = lines.length > shown
      ? `<p class="muted small">Mostrando ${shown} de ${lines.length} ${isChannel ? 'SKUs' : 'produtos'}.</p>`
      : '';
    const subtitle = isChannel
      ? `Separador: ${escapeText(result.delimiter)} · Canal: ${escapeText(result.channelName)}${result.channelDetected ? ' (detectado pelo título)' : ''} · Atualiza preço e taxas por SKU.`
      : `Separador detectado: ${escapeText(result.delimiter)}. Cabeçalho ${result.headerDetected ? 'reconhecido' : 'não encontrado (usei a ordem nome, SKU, custo, estoque).'}`;

    els.sheetPreview.innerHTML = `
      <div class="preview-head">
        <div>
          <strong>Prévia da importação</strong>
          <p>${subtitle}</p>
        </div>
        <span class="count-pill soft">${lines.length} ${isChannel ? 'SKUs' : 'válidos'}</span>
      </div>
      <div class="preview-table-wrap">
        <table class="preview-table">
          <thead>
            <tr>${headers.map((label, index) => `<th${index >= (isChannel ? 2 : 2) && label !== 'Produto' && label !== 'SKU' ? ' class="num"' : ''}>${label}</th>`).join('')}</tr>
          </thead>
          <tbody>${previewRows}</tbody>
        </table>
      </div>
      ${extra}
      ${warnings ? `<div class="preview-warnings"><strong>Avisos</strong><ul>${warnings}</ul></div>` : ''}
      ${skipped ? `<div class="preview-warnings danger"><strong>Linhas ignoradas</strong><ul>${skipped}</ul></div>` : ''}
    `;
    els.sheetPreview.hidden = false;
  }

  async function handleImportSheet() {
    if (!pendingSheet) {
      handleParseSheet();
      if (!pendingSheet) return;
    }

    if (pendingSheetKind === 'channel') {
      const meta = pendingSheetMeta || {};
      const result = Store.importChannelPrices(pendingSheet, { channel: meta.channel });
      if (!result.ok) {
        els.importSheetError.textContent = result.error || 'Não foi possível importar os preços do canal.';
        return;
      }

      els.importDialog.close();
      renderAll();

      const summary = `${result.channelName}: ${plural(result.updated, 'SKU atualizado', 'SKUs atualizados')}${result.added ? ` e ${plural(result.added, 'produto adicionado', 'produtos adicionados')}` : ''}.`;
      if (result.errors && result.errors.length) {
        Toast.warning(
          'Preços importados com avisos',
          `${summary} ${plural(result.errors.length, 'linha ignorada', 'linhas ignoradas')}.`,
          7000
        );
      } else {
        Toast.success('Preços do canal importados', summary);
      }
      return;
    }

    const modeInput = document.querySelector('input[name="importMode"]:checked');
    const mode = modeInput ? modeInput.value : 'merge';

    if (mode === 'replace') {
      const inSheet = new Set(pendingSheet.map((item) => String(item.sku).toUpperCase()));
      const leaving = Store.state.products.filter((product) => !inSheet.has(product.sku.toUpperCase()));
      const answer = await Dialog.confirm({
        title: 'Trocar o catálogo pela planilha?',
        message: leaving.length
          ? `${plural(leaving.length, 'produto que não está na planilha será excluído', 'produtos que não estão na planilha serão excluídos')}. As vendas antigas continuam no histórico.`
          : 'Todos os produtos de hoje estão na planilha: nenhum será excluído.',
        lines: leaving.slice(0, 8).map((product) => `${product.sku} · ${product.name}`).concat(leaving.length > 8 ? [`e mais ${leaving.length - 8}`] : []),
        confirmLabel: 'Trocar',
        tone: leaving.length ? 'danger' : ''
      });
      if (!answer) return;
    }

    const result = Store.importProducts(pendingSheet, { mode });
    if (!result.ok) {
      els.importSheetError.textContent = result.error || 'Não foi possível importar a planilha.';
      return;
    }

    window.ERP.ProductDetails.sendSheets(pendingSheet);
    searchQuery = '';
    els.productSearch.value = '';
    els.importDialog.close();
    renderAll();

    const summary = mode === 'replace'
      ? `${plural(result.added, 'produto importado', 'produtos importados')}.`
      : `${plural(result.added, 'produto adicionado', 'produtos adicionados')} e ${plural(result.updated, 'produto atualizado', 'produtos atualizados')}.`;

    if (result.errors.length) {
      Toast.warning(
        'Planilha importada com avisos',
        `${summary} ${plural(result.errors.length, 'linha ignorada', 'linhas ignoradas')}. Confira a prévia antes de repetir.`,
        7000
      );
    } else {
      Toast.success('Planilha importada', summary);
    }
  }

  async function handleClearDemo() {
    const count = Store.hasDemoData();
    if (!count) {
      Toast.info('Nada para limpar', 'Não há produtos de exemplo no catálogo.');
      return;
    }

    const answer = await Dialog.confirm({
      title: `Remover ${plural(count, 'produto de exemplo', 'produtos de exemplo')}?`,
      message: 'As vendas de exemplo ligadas a eles também saem. Seus produtos de verdade não são afetados.',
      confirmLabel: 'Remover',
      tone: 'danger'
    });
    if (!answer) return;

    const result = Store.clearDemoData();
    searchQuery = '';
    els.productSearch.value = '';
    renderAll();
    updateDemoZone();
    Toast.success(
      'Dados de teste removidos',
      `${plural(result.products, 'produto removido', 'produtos removidos')} e ${plural(result.sales, 'venda removida', 'vendas removidas')}. Agora importe sua planilha.`
    );

    if (els.importDialog.open) {
      setImportTab('sheet');
      els.sheetPaste.focus();
    }
  }

  /* ---------------------------------------------------------
     Marketplaces
     --------------------------------------------------------- */

  const CASH_CATEGORIES = {
    in: ['Venda', 'Aporte', 'Saldo inicial', 'Outros'],
    out: ['Compra de estoque', 'Embalagem', 'Taxa de marketplace', 'Imposto', 'Energia', 'Viagem', 'Outros']
  };

  /** Entrada e saída têm categorias próprias: compra lançada como venda estraga o resultado do mês. */
  function fillCashCategories(chosen) {
    const isOut = els.cashDirection.value === 'out';
    const names = CASH_CATEGORIES[isOut ? 'out' : 'in'];
    els.cashCategory.innerHTML = names.map((name) => `<option>${name}</option>`).join('');
    els.cashCategory.value = names.includes(chosen) ? chosen : names[0];
    els.cashDescription.placeholder = isOut ? 'Ex: compra de pomadas' : 'Ex: venda da pomada para um vizinho';
  }

  function openCashDialog(entryId) {
    els.cashForm.reset();
    els.cashFormError.textContent = '';
    els.cashId.value = '';
    if (els.cashReceiptFile) els.cashReceiptFile.value = '';
    if (els.cashReceiptCurrent) {
      els.cashReceiptCurrent.hidden = true;
      els.cashReceiptCurrent.textContent = '';
    }

    const entry = entryId
      ? Store.state.cashEntries.find((item) => item.id === entryId)
      : null;

    if (entry) {
      els.cashId.value = entry.id;
      els.cashDirection.value = entry.direction;
      els.cashStatus.value = entry.status;
      els.cashAmount.value = entry.amount.toFixed(2).replace('.', ',');
      els.cashDescription.value = entry.description;
      els.cashChannel.value = entry.channel || '';
      const known = CASH_CATEGORIES[entry.direction === 'out' ? 'out' : 'in'].includes(entry.category);
      fillCashCategories(known ? entry.category : 'Outros');
      els.cashDate.value = entry.entryDate;
      els.cashNote.value = entry.note || '';
      if (entry.receiptUrl && els.cashReceiptCurrent) {
        els.cashReceiptCurrent.hidden = false;
        els.cashReceiptCurrent.innerHTML = `Anexo atual: <a href="#" data-receipt="${utils.escapeHtml(entry.receiptUrl)}">${utils.escapeHtml(entry.receiptName || 'abrir anexo')}</a> — escolher um arquivo novo acima substitui.`;
      }
      els.cashDialogTitle.textContent = 'Editar lançamento';
    } else {
      els.cashDirection.value = 'in';
      els.cashStatus.value = 'realizado';
      fillCashCategories();
      els.cashDate.value = utils.dateKey(new Date());
      els.cashDialogTitle.textContent = 'Novo lançamento';
    }

    if (els.cashBalanceHint) {
      els.cashBalanceHint.textContent = `Saldo em conta (MEI) agora: ${utils.formatMoney(Store.cashSummary().balance)}. Lançamento “previsto” fica em A receber/A pagar; a baixa entra no saldo.`;
    }

    els.cashDialog.showModal();
    window.setTimeout(() => els.cashAmount.focus(), 40);
  }

  async function handleCashSubmit(event) {
    event.preventDefault();
    els.cashFormError.textContent = '';

    const amountValue = utils.parseMoney(els.cashAmount.value);
    if (els.cashDirection.value === 'out' && els.cashStatus.value === 'realizado' && Number.isFinite(amountValue)) {
      const summary = Store.cashSummary();
      const existing = els.cashId.value
        ? Store.state.cashEntries.find((item) => item.id === els.cashId.value)
        : null;
      const available = summary.balance + (
        existing && existing.direction === 'out' && existing.status === 'realizado' ? existing.amount : 0
      );
      if (amountValue > available) {
        const answer = await Dialog.confirm({
          title: 'O saldo vai ficar negativo',
          message: `Na conta tem ${utils.formatMoney(available)} e essa despesa é de ${utils.formatMoney(amountValue)}. O saldo ficaria em ${utils.formatMoney(available - amountValue)}.`,
          confirmLabel: 'Lançar mesmo assim'
        });
        if (!answer) return;
      }
    }

    const payload = {
      id: els.cashId.value,
      direction: els.cashDirection.value,
      status: els.cashStatus.value,
      amount: amountValue,
      description: els.cashDescription.value,
      channel: els.cashChannel.value || null,
      category: els.cashCategory.value,
      entryDate: els.cashDate.value,
      note: els.cashNote.value
    };

    const result = Store.saveCashEntry(payload);
    if (!result.ok) {
      els.cashFormError.textContent = result.error || 'Verifique o lançamento e tente novamente.';
      els.cashAmount.focus();
      return;
    }

    let uploadError = '';
    const receiptFile = els.cashReceiptFile && els.cashReceiptFile.files
      ? els.cashReceiptFile.files[0]
      : null;
    if (receiptFile) {
      try {
        const uploaded = await SupabaseSync.uploadCashReceipt(receiptFile, result.entry.id);
        Store.saveCashEntry({
          ...payload,
          id: result.entry.id,
          receiptUrl: uploaded.url,
          receiptName: uploaded.name
        });
      } catch (error) {
        uploadError = error && error.message ? error.message : 'Não foi possível enviar o anexo.';
      }
    }

    els.cashDialog.close();
    renderAll();

    const entry = result.entry;
    if (uploadError) {
      Toast.warning(
        'Lançamento salvo, anexo falhou',
        `${entry.description} foi salvo, mas o arquivo não subiu (${uploadError}). Edite o lançamento e tente de novo.`
      );
      return;
    }

    Toast.success(
      result.created ? 'Lançamento criado' : 'Lançamento atualizado',
      `${entry.description} · ${utils.formatMoney(entry.amount)} · ${entry.status === 'previsto' ? 'previsto' : 'realizado'}${receiptFile ? ' · anexo salvo' : ''}`
    );
  }

  function handleCashRealize(entryId) {
    const entry = Store.realizeCashEntry(entryId);
    if (!entry) return;
    renderAll();
    const summary = Store.cashSummary();
    Toast.success(
      entry.direction === 'in' ? 'Recebido' : 'Pago',
      `${entry.description} · ${utils.formatMoney(entry.amount)}. Saldo em conta: ${utils.formatMoney(summary.balance)}.`
    );
  }

  async function handleCashDelete(entryId) {
    const entry = Store.state.cashEntries.find((item) => item.id === entryId);
    if (!entry) return;
    const answer = await Dialog.confirm({
      title: 'Excluir este lançamento?',
      message: `${entry.description} · ${utils.formatMoney(entry.amount)}`,
      confirmLabel: 'Excluir',
      tone: 'danger'
    });
    if (!answer) return;
    Store.deleteCashEntry(entryId);
    renderAll();
    Toast.info('Lançamento excluído', `${entry.description} saiu do caixa.`);
  }

  function marketSyncLabel(config) {
    if (!config.lastSync) return 'Nunca';
    return utils.dateKey(config.lastSync) === utils.dateKey(new Date())
      ? `Hoje, ${utils.formatTime(config.lastSync)}`
      : utils.formatDateTime(config.lastSync);
  }

  /** Situação da loja em uma frase. */
  function marketSituation(market) {
    const config = Store.state.marketplaces[market.id];
    const state = Integrations.channelState(market.id);
    if (config.expired) {
      return { tone: 'red', label: 'Autorização vencida', text: 'Nenhuma venda entra até você conectar de novo. As vendas deste período entram assim que conectar.' };
    }
    if (config.apiConnected && !config.enabled) {
      return { tone: 'amber', label: 'Pausada', text: 'Não recebe vendas nem corrige quantidades.' };
    }
    if (config.apiConnected && config.autoStock) {
      return { tone: 'green', label: 'Ligada', text: 'As vendas entram sozinhas e a quantidade dos anúncios é corrigida na hora.' };
    }
    if (config.apiConnected) {
      return { tone: 'blue', label: 'Só recebe vendas', text: 'As vendas entram sozinhas. A quantidade dos anúncios ainda é corrigida à mão.' };
    }
    if (state.ready) {
      return { tone: 'amber', label: 'Pronta para ligar', text: 'Falta só você autorizar com a conta da loja.' };
    }
    if ((state.saved || []).length) {
      return { tone: 'amber', label: 'Falta uma chave', text: 'Falta só colar uma chave do aplicativo da loja.' };
    }
    return {
      tone: 'gray',
      label: 'Não ligada',
      text: Integrations.isSupported(market.id)
        ? 'Por enquanto as vendas são registradas à mão. Ligue a loja para entrarem sozinhas.'
        : Integrations.guide(market.id).note
    };
  }

  /** Aviso de venda neste aparelho, mesmo com o ERP fechado. */
  function renderAlertStrip() {
    const state = Alerts.state();
    const looks = {
      ligado: ['Este aparelho avisa quando vender', 'Mesmo com o ERP fechado. Vendeu sem ter no estoque? O aviso diz também.',
        '<button type="button" class="btn btn-ghost btn-sm" data-alerts="test">Mandar um teste</button><button type="button" class="btn btn-ghost btn-sm" data-alerts="disable">Desligar</button>'],
      desligado: ['Receba um aviso na hora que vender', 'Neste aparelho, mesmo com o ERP fechado.',
        '<button type="button" class="btn btn-primary btn-sm" data-alerts="enable"><svg class="icon"><use href="#i-bell"/></svg>Ligar avisos</button>'],
      bloqueado: ['Os avisos de venda estão bloqueados', 'Libere as notificações deste site nas configurações do navegador e abra o ERP de novo.', ''],
      instalar: ['Receba um aviso na hora que vender', 'No iPhone: toque em Compartilhar, depois em Adicionar à Tela de Início. Abra o ERP por esse ícone e volte aqui.', '']
    };
    els.alertStrip.hidden = !state;
    if (!state) return;
    const [title, text, actions] = looks[state];
    els.alertStrip.innerHTML = `
      <span class="info-strip-icon"><svg class="icon"><use href="#i-bell"/></svg></span>
      <div><strong>${title}</strong><p>${text}</p></div>
      ${actions ? `<div class="alert-strip-actions">${actions}</div>` : ''}`;
  }

  async function handleAlerts(button) {
    const action = button.dataset.alerts;
    try {
      const out = await withBusy(button, 'Um instante…', () => Alerts[action]());
      if (action === 'disable') Toast.success('Avisos desligados', 'Este aparelho não avisa mais.');
      else if (out.delivered) Toast.success('Aviso mandado', 'Ele aparece em alguns segundos.');
      else Toast.warning('O aviso não chegou', 'O serviço de avisos do navegador recusou. Tente de novo daqui a pouco.');
    } catch (error) {
      Toast.danger('Não deu para mudar os avisos', error.message);
    }
    renderAlertStrip();
  }

  function renderMarketplaces() {
    renderAlertStrip();
    const connected = Store.connectedCount();
    els.marketSummary.textContent = connected
      ? `${connected} de ${MARKETPLACES.length} lojas ligadas. Vendeu em uma, baixa em todas.`
      : 'Nenhuma loja ligada ainda. Ligue a primeira para as vendas entrarem sozinhas.';

    els.marketGrid.innerHTML = MARKETPLACES.map((market) => {
      const config = Store.state.marketplaces[market.id];
      const situation = marketSituation(market);
      const fees = config.fees || { commissionPct: 0, fixedFee: 0 };
      const cheapFee = Store.cheapFeeText(market.id);
      const live = config.apiConnected === true;
      const state = Integrations.channelState(market.id);
      const stats = Integrations.listingStats(market.id);
      const notes = [
        stats.wrong ? `${stats.wrong} com quantidade errada` : '',
        stats.unlinked ? `${stats.unlinked} sem produto ligado` : '',
        stats.errors ? `${stats.errors} com erro` : ''
      ].filter(Boolean);

      let primary;
      if (live && !config.expired) {
        primary = `<button type="button" class="btn btn-soft btn-sm" data-market-sync="${market.id}">
              <svg class="icon"><use href="#i-refresh"/></svg>
              Buscar agora
            </button>`;
      } else if (live || state.ready) {
        primary = `<button type="button" class="btn btn-primary btn-sm" data-market-connect="${market.id}">
              <svg class="icon"><use href="#i-link"/></svg>
              ${live ? 'Conectar de novo' : 'Conectar'}
            </button>`;
      } else {
        primary = `<button type="button" class="btn btn-soft btn-sm" data-market-open="${market.id}">
              Como ligar
            </button>`;
      }

      return `
        <article class="market-card ${live && !config.expired ? 'is-online' : ''}">
          <header class="market-head">
            <div class="market-id">
              ${marketplaceLogo(market, 'lg')}
              <div>
                <h3>${escapeText(market.name)}</h3>
                <p>${escapeText(live ? (config.credentials.account || 'Conta autorizada') : market.description)}</p>
              </div>
            </div>
            <span class="status-pill tone-${situation.tone}"><span class="dot"></span>${situation.label}</span>
          </header>

          <p class="market-say">${escapeText(situation.text)}</p>

          <dl class="market-meta">
            <div>
              <dt>Anúncios</dt>
              <dd class="${stats.total ? '' : 'muted-value'}">${stats.total ? utils.formatNumber(stats.total) : 'Nenhum'}</dd>
            </div>
            <div>
              <dt>Última busca</dt>
              <dd class="${config.lastSync ? '' : 'muted-value'}">${marketSyncLabel(config)}</dd>
            </div>
            <div class="full">
              <dt>Taxas</dt>
              <dd class="market-fee-value">${utils.formatNumber(fees.commissionPct)}% + ${utils.formatMoney(fees.fixedFee)} por unidade</dd>
              ${cheapFee ? `<dd class="market-fee-cheap">${escapeText(cheapFee)}</dd>` : ''}
            </div>
            ${notes.length ? `<div class="full"><dt>Resolver</dt><dd><button type="button" class="text-btn is-alert" data-listings-channel="${market.id}">${notes.join(' · ')}</button></dd></div>` : ''}
            ${config.lastError && !config.expired ? `<div class="full"><dt>Último erro</dt><dd class="market-error">${escapeText(config.lastError)}</dd></div>` : ''}
          </dl>

          <footer class="market-foot">
            <button type="button" class="btn btn-ghost btn-sm" data-market-open="${market.id}">
              <svg class="icon"><use href="#i-sliders"/></svg>
              Configurar
            </button>
            ${primary}
            ${live ? `<label class="switch" title="${config.enabled ? 'Pausar esta loja' : 'Voltar a usar esta loja'}">
              <input type="checkbox" data-market-toggle="${market.id}" ${config.enabled ? 'checked' : ''} aria-label="Usar ${escapeText(market.name)}">
              <span class="switch-track"><span class="switch-thumb"></span></span>
            </label>` : ''}
          </footer>
        </article>
      `;
    }).join('');
  }

  function escapeText(value) {
    return utils.escapeHtml(value);
  }

  // O campo da chave é de texto comum: em campo de senha o navegador oferece a senha do site, e ela entraria no lugar
  // da chave. Quem esconde as letras é o CSS (.key-input). Os data-* pedem o mesmo ao 1Password, LastPass, Bitwarden e Dashlane.
  const NOT_A_LOGIN = 'type="text" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" data-1p-ignore data-lpignore="true" data-bwignore="true" data-form-type="other"';

  const marketKeyFields = (market, fields, hint) => `
      <div class="field-row">${fields.map((field) => `
        <label class="field">
          <span>${escapeText(field.label)}</span>
          <input class="key-input" data-market-key="${field.name}" placeholder="${hint}" ${NOT_A_LOGIN}>
          <small class="key-note" role="status"></small>
        </label>`).join('')}
      </div>
      <button type="button" class="btn btn-primary btn-sm" data-market-keys="${market.id}">
        <svg class="icon"><use href="#i-lock"/></svg>
        ${fields.length === 1 ? 'Guardar a chave' : 'Guardar as chaves'}
      </button>`;

  /** Chave colada errada, ou renovada no site da loja: dá para trocar com a loja ligada ou não. */
  const marketKeySwap = (market, guide) => (guide.isNew ? '' : `
      <details class="market-keys">
        <summary>Trocar a chave</summary>
        ${marketKeyFields(market, guide.fields, 'Vazio: fica como está')}
      </details>`);

  function renderMarketConnectBox(market, config) {
    const name = escapeText(market.name);
    const state = Integrations.channelState(market.id);
    const guide = Integrations.guide(market.id);

    if (config.expired) {
      return `
        <p class="form-hint">${escapeText(marketSituation(market).text)}</p>
        <button type="button" class="btn btn-primary btn-sm" data-market-connect="${market.id}">
          <svg class="icon"><use href="#i-link"/></svg>
          Conectar de novo
        </button>
        ${marketKeySwap(market, guide)}`;
    }
    if (config.apiConnected) {
      const expires = state.expires ? ` A autorização vale até ${utils.formatDateTime(state.expires).split(' ')[0].replace(',', '')}.` : '';
      return `
        <p class="form-hint">Ligada como <strong>${escapeText(config.credentials.account || 'conta autorizada')}</strong>. Última busca: ${escapeText(marketSyncLabel(config))}.${expires}</p>
        <div class="supabase-actions">
          <button type="button" class="btn btn-soft btn-sm" data-market-sync="${market.id}">
            <svg class="icon"><use href="#i-refresh"/></svg>
            Buscar anúncios e pedidos
          </button>
          <button type="button" class="btn btn-ghost btn-sm" data-market-prices="${market.id}">
            <svg class="icon"><use href="#i-tag"/></svg>
            Mandar os preços do ERP
          </button>
        </div>
        ${marketKeySwap(market, guide)}`;
    }

    const note = guide.note ? `<p class="form-hint">${escapeText(guide.note)}</p>` : '';
    if (!Integrations.isSupported(market.id)) return note;
    if (state.online === false) {
      return `<p class="form-hint">O servidor das lojas ainda não foi publicado. Assim que ele entrar no ar, o botão de ligar aparece aqui.</p>${note}`;
    }
    if (state.ready) {
      return `
        <ol class="guide-steps">${guide.connect.map((step) => `<li>${escapeText(step)}</li>`).join('')}</ol>
        <button type="button" class="btn btn-primary btn-sm" data-market-connect="${market.id}">
          <svg class="icon"><use href="#i-link"/></svg>
          Conectar com ${name}
        </button>
        ${marketKeySwap(market, guide)}`;
    }
    return `
      ${note}
      <ol class="guide-steps">${guide.setup.map((step) => `<li>${escapeText(step)}</li>`).join('')}</ol>
      ${guide.site ? `<p><a class="btn btn-ghost btn-sm" href="${guide.site[1]}" target="_blank" rel="noopener"><svg class="icon"><use href="#i-link"/></svg>${escapeText(guide.site[0])}</a></p>` : ''}
      ${guide.isNew ? `<dl class="guide-links">
        <div><dt>Endereço de retorno</dt><dd><code>${escapeText(guide.returnUrl)}</code></dd></div>
        <div><dt>Endereço de avisos</dt><dd><code>${escapeText(guide.noticeUrl)}</code></dd></div>
      </dl>` : ''}
      ${marketKeyFields(market, guide.missing, '')}`;
  }

  const marketKeyInputs = () => $$('[data-market-key]', els.marketConnectBox);

  /** Diz embaixo do campo quantas letras vieram e se servem; nunca o que foi colado. Devolve false se não dá para guardar. */
  function showKeyNote(input, saving) {
    const { tone, text } = Integrations.checkKey(els.marketId.value, input.dataset.marketKey, input.value);
    const quiet = !saving && !input.value.trim(); // só apagou o campo
    const note = input.nextElementSibling;
    note.className = `key-note is-${tone}`;
    note.textContent = quiet ? '' : `${saving && tone === 'bad' ? 'Não guardei. ' : ''}${text}`;
    input.classList.toggle('is-invalid', tone === 'bad' && !quiet);
    if (note.textContent) note.scrollIntoView({ block: 'nearest' }); // no celular ela nasce atrás do rodapé da janela
    return tone !== 'bad';
  }

  async function handleMarketKeys(marketId, button) {
    const inputs = marketKeyInputs();
    const filled = inputs.filter((input) => input.value.trim());
    // Em "Trocar a chave", a que ficou vazia continua como está. Na primeira vez, faltam todas as que aparecem.
    const needed = filled.length && button.closest('details') ? filled : inputs;
    const refused = needed.filter((input) => !showKeyNote(input, true));
    if (refused.length) {
      refused[0].focus();
      return;
    }
    const keys = Object.fromEntries(filled.map((input) => [input.dataset.marketKey, input.value.trim()]));
    try {
      await withBusy(button, 'Guardando…', () => Integrations.saveKeys(marketId, keys));
      if (els.marketId.value === marketId) showMarketConnection(marketId); // pode já estar em outra loja
      renderAll();
      Toast.success('Chave guardada', Store.state.marketplaces[marketId].apiConnected ? 'Já está valendo.' : 'Agora é só conectar a loja.');
    } catch (error) {
      Toast.danger('A chave não foi guardada', error.message, 9000);
    }
  }

  /** A parte da ligação, sozinha: guardar a chave não desfaz a taxa que a pessoa estava mudando embaixo. */
  function showMarketConnection(marketId) {
    const market = MARKETPLACES.find((item) => item.id === marketId);
    els.marketDialogSub.textContent = marketSituation(market).text;
    els.marketConnectBox.innerHTML = renderMarketConnectBox(market, Store.state.marketplaces[marketId]);
    // Falta colar chave: o cursor já espera no primeiro campo. Os de "Trocar a chave" estão recolhidos e não contam.
    const first = marketKeyInputs().find((input) => !input.closest('details'));
    if (first) first.focus();
  }

  function openMarketDialog(marketId) {
    const market = MARKETPLACES.find((item) => item.id === marketId);
    if (!market) return;
    const config = Store.state.marketplaces[marketId];

    els.marketFormError.textContent = '';
    els.marketId.value = marketId;
    els.marketDialogTitle.textContent = market.name;
    els.marketCommission.value = String((config.fees || {}).commissionPct || 0).replace('.', ',');
    els.marketFixedFee.value = String((config.fees || {}).fixedFee || 0).replace('.', ',');
    els.marketCheapFee.textContent = Store.cheapFeeText(marketId);
    els.marketAutoStock.checked = config.autoStock === true;
    els.marketAutoStock.disabled = !config.apiConnected;
    els.marketReserve.value = config.stockReserve ? String(config.stockReserve) : '';
    els.marketCap.value = config.stockCap == null ? '' : String(config.stockCap);
    const still = Integrations.handsOffNames(marketId);
    els.marketHandsOff.hidden = !still.length;
    els.marketHandsOff.textContent = `Nestes o ERP não mexe em ${market.name}: ${still.join('; ')}.`;
    els.clearMarketBtn.hidden = !config.apiConnected;

    if (!els.marketDialog.open) els.marketDialog.showModal();
    showMarketConnection(marketId); // depois de abrir: janela fechada não recebe o cursor
  }

  function handleMarketToggle(input) {
    const marketId = input.dataset.marketToggle;
    const market = MARKETPLACES.find((item) => item.id === marketId);
    const wantsEnabled = input.checked;
    if (!Store.setMarketplaceEnabled(marketId, wantsEnabled).ok) {
      input.checked = !wantsEnabled;
      Toast.warning('Loja não ligada', `Conecte ${market.name} primeiro.`);
      return;
    }
    renderAll();
    if (wantsEnabled) Toast.success(`${market.name} voltou`, 'As vendas voltam a entrar sozinhas.');
    else Toast.warning(`${market.name} pausada`, 'As vendas de lá não baixam o estoque até você ligar de novo.', 8000);
  }

  async function handleMarketSubmit(event) {
    event.preventDefault();
    // Chave colada e Enter (ou Salvar): guarda a chave. Senão a janela fecharia e ela se perderia sem aviso.
    if (marketKeyInputs().some((input) => input.value.trim())) {
      const button = $('[data-market-keys]', els.marketConnectBox);
      if (!button.disabled) handleMarketKeys(els.marketId.value, button);
      return;
    }
    const fail = (message, input) => {
      els.marketFormError.textContent = message;
      input.focus();
    };
    els.marketFormError.textContent = '';

    const marketId = els.marketId.value;
    const market = MARKETPLACES.find((item) => item.id === marketId);
    if (!market) return;
    const before = Store.state.marketplaces[marketId];
    const old = { ...before.fees };

    const commission = utils.parseMoney(els.marketCommission.value.trim() || '0');
    if (!Number.isFinite(commission) || commission < 0 || commission >= 100) {
      fail('Informe a comissão em % (ex: 14) entre 0 e 99,99.', els.marketCommission);
      return;
    }
    const fixedFee = utils.parseMoney(els.marketFixedFee.value.trim() || '0');
    if (!Number.isFinite(fixedFee) || fixedFee < 0) {
      fail('Informe a tarifa fixa por unidade (ex: 6,50).', els.marketFixedFee);
      return;
    }
    const whole = (input) => (input.value.trim() === '' ? null : Number(input.value));
    const stockReserve = whole(els.marketReserve) || 0;
    const stockCap = whole(els.marketCap);
    if (!Number.isInteger(stockReserve) || stockReserve < 0) {
      fail('Segurar: use um número inteiro (ex: 1).', els.marketReserve);
      return;
    }
    if (stockCap !== null && (!Number.isInteger(stockCap) || stockCap < 0)) {
      fail('Mostrar no máximo: use um número inteiro, ou deixe vazio.', els.marketCap);
      return;
    }
    const autoStock = els.marketAutoStock.checked && before.apiConnected === true;

    // Primeira vez: mostra o que vai mudar na loja antes de deixar o ERP mexer sozinho.
    if (autoStock && !before.autoStock) {
      const changes = Integrations.differences(marketId, { stockReserve, stockCap });
      const answer = await Dialog.confirm({
        title: `Corrigir ${market.name} sozinho?`,
        message: changes.length
          ? `${plural(changes.length, 'anúncio vai mudar', 'anúncios vão mudar')} de quantidade agora. Depois disso, cada venda ou contagem corrige a loja na hora.`
          : 'As quantidades de hoje já estão certas. Daqui para frente, cada venda ou contagem corrige a loja na hora.',
        lines: changes.slice(0, 12).map(({ listing, from, to }) => `${listing.sku} · ${listing.title}: ${from == null ? '?' : from} → ${to}`)
          .concat(changes.length > 12 ? [`e mais ${changes.length - 12}`] : [])
          .concat(Integrations.handsOffNames(marketId).map((name) => `Não mexo: ${name}`)),
        confirmLabel: 'Ligar a correção'
      });
      if (!answer) return;
    }

    const result = Store.saveMarketplace(marketId, {
      fees: { commissionPct: commission, fixedFee }, autoStock, stockReserve, stockCap
    });
    if (!result.ok) {
      els.marketFormError.textContent = result.error || 'Não foi possível salvar.';
      return;
    }

    els.marketDialog.close();
    renderAll();
    Toast.success(`${market.name} salva`, marketSituation(market).text);

    const priced = Store.state.products.filter((product) => product.channelPrices && (product.channelPrices[marketId] || {}).price > 0).length;
    if (!priced || (old.commissionPct === commission && old.fixedFee === fixedFee)) return;
    const recalc = await Dialog.confirm({
      title: 'Refazer o lucro dos produtos?',
      message: `A taxa de ${market.name} mudou. Posso recalcular a taxa e o lucro ${priced === 1 ? 'do produto que tem' : `dos ${priced} produtos que têm`} preço nela. Os preços continuam iguais.`,
      confirmLabel: 'Recalcular',
      cancelLabel: 'Deixar como está'
    });
    if (!recalc) return;
    const changed = Store.recalcFees(marketId);
    renderAll();
    Toast.success('Lucro recalculado', `${plural(changed, 'produto atualizado', 'produtos atualizados')} com a taxa nova.`);
  }

  async function handleClearMarket() {
    const marketId = els.marketId.value;
    const market = MARKETPLACES.find((item) => item.id === marketId);
    if (!market) return;

    const answer = await Dialog.confirm({
      title: `Desligar ${market.name}?`,
      message: `As vendas de lá deixam de entrar sozinhas e as quantidades deixam de ser corrigidas. Os anúncios em ${market.name} continuam no ar.`,
      confirmLabel: 'Desligar',
      tone: 'danger'
    });
    if (!answer) return;

    try {
      await Integrations.disconnect(marketId);
      els.marketDialog.close();
      await Promise.all([SupabaseSync.refresh(), Integrations.loadStatus(), Integrations.refreshListings()]);
      renderAll();
      Toast.info(`${market.name} desligada`, 'Agora as vendas de lá precisam ser registradas à mão.');
    } catch (error) {
      Toast.danger('Não foi possível desligar', error.message, 8000);
    }
  }

  async function withBusy(button, label, task) {
    const original = button ? button.innerHTML : '';
    if (button) {
      button.disabled = true;
      button.classList.add('is-syncing');
      button.innerHTML = `<svg class="icon"><use href="#i-refresh"/></svg> ${label}`;
    }
    try {
      return await task();
    } finally {
      if (button && button.isConnected) {
        button.disabled = false;
        button.classList.remove('is-syncing');
        button.innerHTML = original;
      }
    }
  }

  async function handleMarketConnect(marketId, button) {
    const market = MARKETPLACES.find((item) => item.id === marketId);
    if (!market) return;
    try {
      await withBusy(button, 'Abrindo…', () => Integrations.connect(marketId));
    } catch (error) {
      Toast.danger(`Não deu para conectar ${market.name}`, error.message, 9000);
    }
  }

  async function handleMarketSync(marketId, button) {
    const market = MARKETPLACES.find((item) => item.id === marketId);
    if (!market) return;
    try {
      const result = await withBusy(button, 'Buscando…', async () => {
        // Primeiro sobe o que foi feito aqui, para a loja receber os números de agora.
        await SupabaseSync.flush();
        const answer = await Integrations.sync(marketId);
        await Promise.all([SupabaseSync.refresh(), Integrations.refreshListings()]);
        return answer;
      });
      renderAll();
      if (els.marketDialog.open) openMarketDialog(marketId);
      const parts = [
        plural(result.listings || 0, 'anúncio', 'anúncios'),
        plural(result.newOrders || 0, 'pedido novo', 'pedidos novos')
      ];
      if (result.cancelled) parts.push(plural(result.cancelled, 'cancelamento', 'cancelamentos'));
      if (result.unlinked) parts.push(`${result.unlinked} sem produto ligado`);
      Toast.success(`${market.name} em dia`, parts.join(' · '), 8000);
    } catch (error) {
      Toast.danger(`${market.name} não respondeu`, error.message, 9000);
    }
  }

  async function handleMarketPrices(marketId, button) {
    const market = MARKETPLACES.find((item) => item.id === marketId);
    if (!market) return;
    try {
      const { changes } = await withBusy(button, 'Comparando…', async () => {
        await SupabaseSync.flush();
        return Integrations.prices(marketId, true);
      });
      if (!changes.length) {
        Toast.info('Preços iguais', `Os anúncios em ${market.name} já estão com o preço do ERP.`);
        return;
      }
      const answer = await Dialog.confirm({
        title: `Mudar ${plural(changes.length, 'preço', 'preços')} em ${market.name}?`,
        lines: changes.slice(0, 15).map((change) => `${change.sku} · ${change.title}: ${utils.formatMoney(change.from)} → ${utils.formatMoney(change.to)}`)
          .concat(changes.length > 15 ? [`e mais ${changes.length - 15}`] : []),
        confirmLabel: 'Mudar os preços'
      });
      if (!answer) return;
      const result = await withBusy(button, 'Mandando…', () => Integrations.prices(marketId, false));
      await Integrations.refreshListings();
      renderAll();
      const failed = result.failed || [];
      if (failed.length) {
        Toast.warning('Alguns preços não mudaram', failed.slice(0, 3).map((item) => `${item.sku}: ${item.error}`).join(' · '), 12000);
      } else {
        Toast.success('Preços mudados', `${plural(result.updated, 'anúncio atualizado', 'anúncios atualizados')} em ${market.name}.`, 8000);
      }
    } catch (error) {
      Toast.danger('Não deu para mandar os preços', error.message, 9000);
    }
  }

  /* ---------------------------------------------------------
     Simulação de lucro por canal
     --------------------------------------------------------- */

  const SIM_STORAGE_KEY = 'the3dig.simulation';
  const SIM_TARGET_MARGIN = 20;
  const SIM_RIVALS_HISTORY_KEY = 'the3dig.simulation.rivals';
  const SIM_RIVALS_HISTORY_MAX = 20;

  const SIM_RIVAL_SEARCHES = [
    { id: 'mercadolivre', label: 'Mercado Livre', short: 'ML' },
    { id: 'shopee', label: 'Shopee', short: 'Shopee' },
    { id: 'googleshopping', label: 'Google Shopping', short: 'Shopping' },
    { id: 'amazon', label: 'Amazon', short: 'Amazon' }
  ];

  let simRivalsHistory = [];
  let simRivalsRenderedName = null;

  let simState = {
    channel: 'mercadolivre',
    name: '',
    cost: '',
    price: '',
    qty: '',
    extra: '',
    commission: '',
    fixedFee: '',
    extraTerm: ''
  };

  function simFeesFor(channelId) {
    const config = Store.state.marketplaces[channelId];
    const fees = config && config.fees ? config.fees : {};
    return {
      commissionPct: Number(fees.commissionPct) || 0,
      fixedFee: Number(fees.fixedFee) || 0
    };
  }

  function formatFeeInput(value) {
    return String(Number(value) || 0).replace('.', ',');
  }

  function renderSimChannels() {
    if (!els.simChannelBar) return;
    els.simChannelBar.innerHTML = MARKETPLACES.map((market) => {
      const fees = simFeesFor(market.id);
      const active = market.id === simState.channel;
      return `
        <button type="button" class="sim-channel-btn${active ? ' is-active' : ''}" data-sim-channel="${market.id}" title="Carregar as taxas configuradas de ${escapeText(market.name)}">
          ${marketplaceLogo(market, 'compact')}
          <span class="sim-channel-text">
            <span class="sim-channel-name">${escapeText(market.name)}</span>
            <span class="sim-channel-fee">${utils.formatNumber(fees.commissionPct)}% · ${utils.formatMoney(fees.fixedFee)}</span>
          </span>
        </button>
      `;
    }).join('');
  }

  // As taxas vêm sempre da aba Lojas, na faixa do preço digitado (nunca de uma simulação antiga
  // guardada no aparelho), a não ser que o usuário tenha digitado outra taxa nesta sessão.
  let simFeesEdited = false;

  function loadSimFees() {
    const price = simNumber(simState.price);
    const fees = price > 0 ? Store.feesForPrice(simState.channel, price) : simFeesFor(simState.channel);
    simState.commission = formatFeeInput(fees.commissionPct);
    simState.fixedFee = formatFeeInput(fees.fixedFee);
    els.simCommission.value = simState.commission;
    els.simFixedFee.value = simState.fixedFee;
  }

  function refreshSimFees() {
    renderSimChannels();
    if (els.simForm) recalcSim();
  }

  function handleSimChannelClick(event) {
    const button = event.target.closest('[data-sim-channel]');
    if (!button) return;

    const channelId = button.dataset.simChannel;
    simState.channel = channelId;
    simFeesEdited = false;

    renderSimChannels();
    saveSimState();
    recalcSim();

    const market = MARKETPLACES.find((item) => item.id === channelId);
    if (market && els.simFormHint) {
      els.simFormHint.textContent = `Taxas de ${market.name} carregadas — edite na hora se precisar.`;
    }
  }

  function handleSimInput(event) {
    const map = {
      simName: 'name',
      simCost: 'cost',
      simPrice: 'price',
      simQty: 'qty',
      simExtra: 'extra',
      simCommission: 'commission',
      simFixedFee: 'fixedFee'
    };
    const key = map[event.target.id];
    if (!key) return;

    if (key === 'commission' || key === 'fixedFee') simFeesEdited = true;
    simState[key] = event.target.value;
    saveSimState();
    recalcSim();
  }

  function handleSimKeydown(event) {
    if (event.key !== 'Enter' || event.target.tagName !== 'INPUT') return;
    // Enter nos campos da simulação não envia o formulário: apenas recalcula e mantém o foco.
    event.preventDefault();
    saveSimState();
    recalcSim();
  }

  function handleSimFocusout(event) {
    if (event.target.tagName !== 'INPUT') return;
    // Ao sair do campo (Tab, clique fora ou Enter) garante custo/embalagem, lucro, margem e selo atualizados.
    saveSimState();
    recalcSim();
  }

  function saveSimState() {
    try {
      window.localStorage.setItem(SIM_STORAGE_KEY, JSON.stringify(simState));
    } catch (error) { /* armazenamento indisponível */ }
  }

  function loadSimState() {
    let saved = null;
    try {
      saved = JSON.parse(window.localStorage.getItem(SIM_STORAGE_KEY) || 'null');
    } catch (error) { saved = null; }

    if (saved && typeof saved === 'object') {
      Object.keys(simState).forEach((key) => {
        if (typeof saved[key] === 'string') simState[key] = saved[key];
      });
    }

    if (!MARKETPLACES.some((market) => market.id === simState.channel)) {
      simState.channel = 'mercadolivre';
    }

    els.simName.value = simState.name;
    els.simCost.value = simState.cost;
    els.simPrice.value = simState.price;
    els.simQty.value = simState.qty;
    els.simExtra.value = simState.extra;
    if (els.simRivalsExtra) els.simRivalsExtra.value = simState.extraTerm || '';
  }

  function simNumber(value, max) {
    const parsed = utils.parseMoney(value);
    if (!Number.isFinite(parsed) || parsed < 0) return 0;
    return typeof max === 'number' ? Math.min(parsed, max) : parsed;
  }

  function simQty() {
    const n = Math.floor(simNumber(simState.qty));
    return n >= 1 ? Math.min(n, 1000) : 1;
  }

  function clearSimQuick() {
    ['cost', 'price', 'qty', 'extra', 'name'].forEach((key) => { simState[key] = ''; });
    els.simCost.value = '';
    els.simPrice.value = '';
    els.simQty.value = '';
    els.simExtra.value = '';
    els.simName.value = '';
    saveSimState();
    recalcSim();
    els.simCost.focus();
  }

  const SIM_VERDICTS = {
    loss: ['is-loss', 'Prejuízo'],
    low: ['is-low', 'Lucro baixo'],
    good: ['is-good', 'Vale a pena']
  };

  function renderSimCompare() {
    if (!els.simCompare) return;
    const price = simNumber(simState.price);
    const cost = simNumber(simState.cost);
    if (!(price > 0)) {
      els.simCompare.innerHTML = '<p class="sim-compare-empty">Digite por quanto os outros vendem para ver o lucro em cada loja.</p>';
      return;
    }
    const rows = Store.compareChannels({ cost, price, qty: simQty(), extra: simNumber(simState.extra) });
    const perPiece = simQty() > 1 ? ' por peça' : '';
    els.simCompare.innerHTML = rows.map((row) => {
      const [tone, label] = SIM_VERDICTS[row.verdict];
      const hasCost = row.cost > 0;
      const profitText = hasCost ? utils.formatMoney(row.profit) : '—';
      const pctText = hasCost ? `${formatPct(row.costPct)}% do custo` : 'digite o custo';
      return `
        <div class="sim-compare-row ${hasCost ? tone : ''}" data-sim-compare="${row.channelId}">
          ${marketplaceLogo(row.channel, 'compact')}
          <div class="sim-compare-main">
            <strong>${escapeText(row.name)}</strong>
            <span>Taxas ${utils.formatMoney(row.totalFees)} · pague até <b>${utils.formatMoney(row.maxUnitCost)}</b>${perPiece}</span>
            ${row.note ? `<em>${escapeText(row.note)}</em>` : ''}
          </div>
          <div class="sim-compare-profit">
            <strong>${profitText}</strong>
            <span>${pctText}</span>
            ${hasCost ? `<i>${label}</i>` : ''}
          </div>
        </div>
      `;
    }).join('') + '<p class="sim-compare-hint">“Pague até” = custo máximo para sobrar 20% do custo. “Lucro baixo” = menos de 20% ou menos de R$ 3,00 por venda.</p>';
  }

  function setSimSeal(costPct, profit) {
    const seal = els.simSeal;
    seal.hidden = false;
    seal.classList.remove('is-loss', 'is-low', 'is-good');
    if (profit <= 0) {
      seal.classList.add('is-loss');
      seal.textContent = 'Prejuízo';
    } else if (profit < 3 || (costPct != null && costPct < SIM_TARGET_MARGIN)) {
      seal.classList.add('is-low');
      seal.textContent = 'Lucro baixo';
    } else {
      seal.classList.add('is-good');
      seal.textContent = 'Vale a pena';
    }
  }

  /**
   * Preço que cobre o custo e deixa de lucro uma porcentagem dele (paguei R$ 15, 20% é R$ 3).
   * Sem taxa digitada (typed), vale a da loja na faixa em que o preço sugerido cai.
   */
  function simPriceFor(totalCost, costPct, channelId, typed) {
    const amount = totalCost * (1 + costPct / 100);
    if (!typed) return utils.formatMoney(Store.priceToKeep(channelId, amount));
    const factor = 1 - typed.commission / 100;
    if (factor <= 0) return '—';
    return utils.formatMoney(utils.round2((amount + typed.fixedFee) / factor));
  }

  function recalcSim() {
    if (!simFeesEdited) loadSimFees();
    const cost = simNumber(simState.cost);
    const extra = simNumber(simState.extra);
    const price = simNumber(simState.price);
    const commissionPct = simNumber(simState.commission, 99.99);
    const fixedFee = simNumber(simState.fixedFee);

    const totalCost = utils.round2(cost * simQty() + extra);
    const commissionValue = price * (commissionPct / 100);
    const fees = utils.round2(commissionValue + fixedFee);
    const profit = utils.round2(price - totalCost - fees);
    const costPct = totalCost > 0 ? (profit / totalCost) * 100 : null;

    renderSimCompare();
    els.simTotalFees.textContent = utils.formatMoney(fees);
    els.simFeesDetail.textContent = commissionPct > 0
      ? `comissão ${formatPct(commissionPct)}% (${utils.formatMoney(commissionValue)}) + tarifa ${utils.formatMoney(fixedFee)}`
      : `tarifa fixa ${utils.formatMoney(fixedFee)}`;
    els.simCheapFee.textContent = Store.cheapFeeText(simState.channel);

    if (price > 0) {
      els.simProfit.textContent = utils.formatMoney(profit);
      els.simProfit.classList.toggle('is-neg', profit < 0);
      els.simProfit.classList.toggle('is-pos', profit > 0);
      els.simMargin.textContent = costPct == null ? '—' : `${formatPct(costPct)}%`;
      els.simMarginDetail.textContent = costPct == null ? 'informe o custo' : `${utils.formatMoney(profit)} por venda`;
      setSimSeal(costPct, profit);
    } else {
      els.simProfit.textContent = '—';
      els.simProfit.classList.remove('is-neg', 'is-pos');
      els.simMargin.textContent = '—';
      els.simMarginDetail.textContent = 'informe um preço de venda';
      els.simSeal.hidden = true;
    }

    // Empate e 20% sobre o custo saem assim que existe custo total — preço de venda é opcional.
    if (totalCost > 0) {
      const typed = simFeesEdited ? { commission: commissionPct, fixedFee } : null;
      els.simBreakeven.textContent = simPriceFor(totalCost, 0, simState.channel, typed);
      els.simTarget20.textContent = simPriceFor(totalCost, SIM_TARGET_MARGIN, simState.channel, typed);
    } else {
      els.simBreakeven.textContent = '—';
      els.simTarget20.textContent = '—';
    }

    const name = simState.name.trim();
    renderSimRivalsBar();
    if (els.simRivalsHint) {
      els.simRivalsHint.textContent = name
        ? `Abrir a busca por “${name}” em uma aba dedicada (os atalhos reutilizam a mesma aba).`
        : 'Digite o nome do produto para buscar referências de preço.';
    }
  }

  /* ---- Pesquisar concorrência: atalhos + histórico ---- */

  function simRivalUrl(searchId, term, extraTerm) {
    const suffix = String(extraTerm || '').trim();
    const fullTerm = suffix ? `${term} ${suffix}` : term;
    const query = encodeURIComponent(fullTerm);
    if (searchId === 'shopee') return `https://shopee.com.br/search?keyword=${query}`;
    if (searchId === 'googleshopping') return `https://www.google.com/search?tbm=shop&q=${query}`;
    if (searchId === 'amazon') return `https://www.amazon.com.br/s?k=${query}`;
    // Mercado Livre: formato canônico com hífens; encodeURIComponent como reserva.
    const slug = String(fullTerm).toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return `https://lista.mercadolivre.com.br/${slug || query}`;
  }

  function simRivalButtonInner(search) {
    const market = MARKETPLACES.find((item) => item.id === search.id);
    if (market) return `${marketplaceLogo(market, 'compact')}<span>${escapeText(search.label)}</span>`;
    return `<svg class="icon"><use href="#i-search"/></svg><span>${escapeText(search.label)}</span>`;
  }

  function renderSimRivalsBar() {
    if (!els.simRivalsBar) return;
    const name = simState.name.trim();
    if (name === simRivalsRenderedName) return;
    simRivalsRenderedName = name;

    // Com nome preenchido os atalhos viram âncoras target="the3dig_pesquisa" rel="noopener":
    // todas reaproveitam a mesma aba de pesquisa e a abertura é nativa do navegador,
    // sem risco de bloqueio de popup.
    const quick = SIM_RIVAL_SEARCHES.map((search) => (
      name
        ? `<a class="btn btn-soft" data-sim-search="${search.id}" href="${escapeText(simRivalUrl(search.id, name, simState.extraTerm))}" target="the3dig_pesquisa" rel="noopener" title="Abrir a busca por “${escapeText(name)}” no ${escapeText(search.label)}">${simRivalButtonInner(search)}</a>`
        : `<button type="button" class="btn btn-soft" data-sim-search="${search.id}" disabled title="Digite o nome do produto primeiro">${simRivalButtonInner(search)}</button>`
    )).join('');

    els.simRivalsBar.innerHTML = `
      ${quick}
      <button type="button" class="btn btn-primary" data-rivals-add${name ? '' : ' disabled'} title="Adicionar este produto à lista de concorrência">
        <svg class="icon"><use href="#i-plus"/></svg>
        <span>Adicionar à lista</span>
      </button>
    `;
  }

  function handleSimRivalsBarClick(event) {
    if (event.target.closest('[data-rivals-add]')) {
      addSimRivalsEntry(true);
      return;
    }
    // A busca abre pela âncora (target="the3dig_pesquisa"); aqui só registramos o histórico.
    if (event.target.closest('a[data-sim-search]')) addSimRivalsEntry(false);
  }

  function handleSimRivalsExtraChange() {
    if (!els.simRivalsExtra) return;
    simState.extraTerm = els.simRivalsExtra.value;
    saveSimState();
    // Re-renderiza atalhos e histórico para as URLs saírem com o termo extra.
    simRivalsRenderedName = null;
    renderSimRivalsBar();
    renderSimRivalsHistory();
  }

  function loadSimRivalsHistory() {
    let saved = null;
    try {
      saved = JSON.parse(window.localStorage.getItem(SIM_RIVALS_HISTORY_KEY) || 'null');
    } catch (error) { saved = null; }

    if (!Array.isArray(saved)) return;
    simRivalsHistory = saved
      .filter((item) => item && typeof item === 'object' && typeof item.name === 'string' && item.name.trim())
      .slice(0, SIM_RIVALS_HISTORY_MAX)
      .map((item) => ({
        name: String(item.name).trim().slice(0, 120),
        cost: Number(item.cost) || 0,
        extra: Number(item.extra) || 0,
        qty: Math.max(1, Math.floor(Number(item.qty) || 1)),
        channel: MARKETPLACES.some((market) => market.id === item.channel) ? item.channel : 'mercadolivre',
        commission: Number(item.commission) || 0,
        fixedFee: Number(item.fixedFee) || 0,
        typedFees: item.typedFees === true
      }));
  }

  function saveSimRivalsHistory() {
    try {
      window.localStorage.setItem(SIM_RIVALS_HISTORY_KEY, JSON.stringify(simRivalsHistory));
    } catch (error) { /* armazenamento indisponível */ }
  }

  function addSimRivalsEntry(notify) {
    const name = simState.name.trim();
    if (!name) {
      Toast.warning('Nome do produto', 'Digite o nome do produto para pesquisar a concorrência.');
      return;
    }

    const entry = {
      name: name.slice(0, 120),
      cost: simNumber(simState.cost),
      extra: simNumber(simState.extra),
      qty: simQty(),
      channel: simState.channel,
      commission: simNumber(simState.commission, 99.99),
      fixedFee: simNumber(simState.fixedFee),
      typedFees: simFeesEdited
    };
    const key = entry.name.toLocaleLowerCase('pt-BR');
    simRivalsHistory = simRivalsHistory.filter((item) => item.key !== key);
    simRivalsHistory.unshift({ ...entry, key });
    if (simRivalsHistory.length > SIM_RIVALS_HISTORY_MAX) {
      simRivalsHistory.length = SIM_RIVALS_HISTORY_MAX;
    }

    saveSimRivalsHistory();
    renderSimRivalsHistory();
    if (notify) {
      Toast.success('Produto na lista', `“${entry.name}” salvo na pesquisa de concorrência.`, 3500);
    }
  }

  function simRivalTargetPrice(entry) {
    const totalCost = utils.round2((Number(entry.cost) || 0) * (entry.qty || 1) + (Number(entry.extra) || 0));
    if (totalCost <= 0) return '—';
    return simPriceFor(totalCost, SIM_TARGET_MARGIN, entry.channel, entry.typedFees ? entry : null);
  }

  function simRivalsRowHtml(entry, index) {
    const market = MARKETPLACES.find((item) => item.id === entry.channel);
    const links = SIM_RIVAL_SEARCHES.map((search) => (
      `<a class="sim-rival-link" data-sim-search="${search.id}" href="${escapeText(simRivalUrl(search.id, entry.name, simState.extraTerm))}" target="the3dig_pesquisa" rel="noopener" title="Reabrir a busca no ${escapeText(search.label)}">${escapeText(search.short)}</a>`
    )).join('');
    return `
      <li class="sim-rival-row">
        <button type="button" class="sim-rival-load" data-rivals-load="${index}" title="Carregar “${escapeText(entry.name)}” na simulação">
          <strong>${escapeText(entry.name)}</strong>
        </button>
        <span class="sim-rival-field"><em>Custo</em><strong>${utils.formatMoney(entry.cost)}</strong></span>
        <span class="sim-rival-field"><em>Canal</em><strong>${market ? escapeText(market.name) : '—'}</strong></span>
        <span class="sim-rival-field is-target"><em>Preço 20%</em><strong>${simRivalTargetPrice(entry)}</strong></span>
        <span class="sim-rival-links">${links}</span>
        <button type="button" class="sim-rival-remove" data-rivals-remove="${index}" aria-label="Remover ${escapeText(entry.name)} da lista" title="Remover da lista">
          <svg class="icon"><use href="#i-x"/></svg>
        </button>
      </li>
    `;
  }

  function renderSimRivalsHistory() {
    const list = els.simRivalsList;
    if (!list) return;
    if (!simRivalsHistory.length) {
      list.hidden = true;
      list.innerHTML = '';
      return;
    }

    list.hidden = false;
    list.innerHTML = `
      <div class="sim-rivals-list-head">
        <span>Produtos na lista (${simRivalsHistory.length}) — clique no nome para carregar na simulação</span>
        <button type="button" class="sim-rivals-clear" data-rivals-clear>Limpar lista</button>
      </div>
      <ul class="sim-rivals-rows">
        ${simRivalsHistory.map((entry, index) => simRivalsRowHtml(entry, index)).join('')}
      </ul>
    `;
  }

  function handleSimRivalsListClick(event) {
    const removeBtn = event.target.closest('[data-rivals-remove]');
    if (removeBtn) {
      const index = Number(removeBtn.dataset.rivalsRemove);
      if (!Number.isInteger(index) || !simRivalsHistory[index]) return;
      simRivalsHistory.splice(index, 1);
      saveSimRivalsHistory();
      renderSimRivalsHistory();
      return;
    }

    if (event.target.closest('[data-rivals-clear]')) {
      simRivalsHistory = [];
      saveSimRivalsHistory();
      renderSimRivalsHistory();
      return;
    }

    const loadBtn = event.target.closest('[data-rivals-load]');
    if (loadBtn) {
      const entry = simRivalsHistory[Number(loadBtn.dataset.rivalsLoad)];
      if (entry) loadSimRivalEntry(entry);
    }
  }

  function loadSimRivalEntry(entry) {
    simState.name = entry.name;
    simState.cost = entry.cost > 0 ? formatFeeInput(entry.cost) : '';
    simState.extra = entry.extra > 0 ? formatFeeInput(entry.extra) : '';
    simState.qty = entry.qty > 1 ? String(entry.qty) : '';
    simState.price = '';
    if (MARKETPLACES.some((market) => market.id === entry.channel)) {
      simState.channel = entry.channel;
    }
    // Taxas sempre as atuais do canal, não as do dia em que o produto foi salvo.
    simFeesEdited = false;

    els.simName.value = simState.name;
    els.simCost.value = simState.cost;
    els.simPrice.value = '';
    els.simQty.value = simState.qty;
    els.simExtra.value = simState.extra;

    renderSimChannels();
    saveSimState();
    recalcSim();
  }

  function initSimulation() {
    if (!els.simForm) return;
    loadSimState();
    loadSimRivalsHistory();
    renderSimChannels();
    renderSimRivalsHistory();
    recalcSim();
  }

  function showProducts(filter) {
    productFilter = filter;
    searchQuery = '';
    els.productSearch.value = '';
    activeChannelFilter = null;
    stale.add('products');
    navigate('products');
  }

  window.ERP.App = { renderAll, navigate, showProducts, openProduct: openProductDialog, marketplaceLogo, warnOversold };

  init();
})();
