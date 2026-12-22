/* =========================================================
   The3dig ERP — interface e interações
   ========================================================= */
(function () {
  'use strict';

  const { Store, MARKETPLACES, SALES_CHANNELS, utils, Toast, Sound, Importer } = window.ERP;

  const VIEWS = ['dashboard', 'sales', 'products', 'purchases', 'customers', 'marketplaces', 'simulation', 'cash', 'reports'];
  const HASH_BY_VIEW = {
    dashboard: '#painel',
    products: '#produtos',
    marketplaces: '#marketplaces',
    simulation: '#simulacao',
    cash: '#caixa',
    sales: '#vendas',
    reports: '#relatorios',
    purchases: '#compras',
    customers: '#clientes'
  };
  const VIEW_BY_HASH = {
    painel: 'dashboard',
    dashboard: 'dashboard',
    produtos: 'products',
    products: 'products',
    marketplaces: 'marketplaces',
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
  let productSortKey = 'name';
  let productSortDir = 'asc';

  const PRODUCT_SORT_KEY = 'the3dig.products.sort';
  const PRODUCT_SORT_FIELDS = ['name', 'cost', 'stock'];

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
    els.cashDate = $('#cashDate');
    els.cashNote = $('#cashNote');
    els.cashFormError = $('#cashFormError');
    els.cashBalanceHint = $('#cashBalanceHint');
    els.cashReceiptFile = $('#cashReceiptFile');
    els.cashReceiptCurrent = $('#cashReceiptCurrent');

    els.marketSummary = $('#marketSummary');
    els.marketGrid = $('#marketGrid');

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
    els.testSupabaseBtn = $('#testSupabaseBtn');
    els.pushSupabaseBtn = $('#pushSupabaseBtn');
    els.pullSupabaseBtn = $('#pullSupabaseBtn');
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
      if (cloudStarted) runAutoPull();
      if (currentView === 'dashboard') {
        renderChrome();
        renderDashboard();
      }
    }, 60000);
  }

  let cloudStarted = false;
  let realtimeTimer = null;

  function runAutoPull() {
    return window.ERP.SupabaseSync.autoPull().then((result) => {
      markSyncChip(result.ok);
      if (result.ok && !result.skipped) renderAll();
      if (result.conflict) {
        Toast.warning('Conflito resolvido', 'Uma alteração local conflitava com o banco (ex.: SKU repetido). Mantivemos a versão do banco.', 8000);
      }
      return result;
    });
  }

  function startCloudSync() {
    if (cloudStarted || !window.ERP.SupabaseSync?.config()) return;
    cloudStarted = true;
    runAutoPull();
    window.ERP.SupabaseSync.startRealtime(() => {
      // Agrupa rajadas de eventos (ex.: importação) em uma única leitura.
      if (realtimeTimer) window.clearTimeout(realtimeTimer);
      realtimeTimer = window.setTimeout(runAutoPull, 900);
    });
    if (window.ERP.Integrations) window.ERP.Integrations.handleReturn();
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
        syncChannelInputs();
        updateChannelProfit(cpInput.dataset.cpPrice || cpInput.dataset.cpFees);
        return;
      }
      renderPricingPreview();
    });

    els.productForm.addEventListener('change', () => {
      renderPricingPreview();
    });

    els.marketForm.addEventListener('input', () => {
      els.marketFormError.textContent = '';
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

    [els.productDialog, els.marketDialog, els.importDialog, els.cashDialog].forEach((dialog) => {
      if (!dialog) return;
      dialog.addEventListener('click', (event) => {
        if (event.target === dialog) dialog.close();
      });
    });

    window.addEventListener('hashchange', () => {
      const next = viewFromHash();
      if (next !== currentView) navigate(next, { replaceHash: true });
    });
  }

  function handleClick(event) {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;

    const nav = target.closest('[data-nav]');
    if (nav) {
      event.preventDefault();
      activeChannelFilter = nav.dataset.channelFilter || null;
      navigate(nav.dataset.nav);
      if (activeChannelFilter) renderProducts();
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

    const marketPush = target.closest('[data-market-push]');
    if (marketPush) {
      handleMarketPush(marketPush.dataset.marketPush, marketPush.dataset.pushPrices === '1', marketPush);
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

    if (target.closest('#testSupabaseBtn')) {
      handleTestSupabase();
      return;
    }

    if (target.closest('#pushSupabaseBtn')) {
      handlePushSupabase();
      return;
    }

    if (target.closest('#pullSupabaseBtn')) {
      handlePullSupabase();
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
      openProductDialog(editButton.dataset.editProduct);
      return;
    }

    const deleteButton = target.closest('[data-delete-product]');
    if (deleteButton) {
      handleDeleteProduct(deleteButton.dataset.deleteProduct);
      return;
    }

    const marketOpen = target.closest('[data-market-open]');
    if (marketOpen) {
      openMarketDialog(marketOpen.dataset.marketOpen);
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

  // Cliques seguidos no +/− viram um único ajuste (uma linha no histórico).
  const stepTimers = new Map();
  function handleStockStep(productId, step) {
    const input = stockInputFor(productId);
    const current = input ? Number(input.value) : 0;
    const next = Math.max(0, (Number.isFinite(current) ? current : 0) + step);
    if (input) input.value = String(next);
    clearTimeout(stepTimers.get(productId));
    stepTimers.set(productId, setTimeout(() => {
      stepTimers.delete(productId);
      applyStock(productId, next);
    }, 650));
  }

  function applyStock(productId, value) {
    const result = Store.updateStock(productId, Number(value));
    if (!result.ok) {
      Toast.warning('Estoque não atualizado', result.error);
      renderProducts();
      return;
    }

    renderAll();
    queueAutoSync();

    if (result.before !== result.product.stock) {
      Toast.info(
        'Estoque atualizado',
        `${result.product.name}: ${utils.formatNumber(result.product.stock)} unidade(s).`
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

  let autoSyncTimer = null;

  function markSyncChip(ok) {
    if (!els.saveChip) return;
    if (ok) {
      els.saveChip.classList.remove('is-warning');
      if (els.saveChipLabel.textContent !== 'Sessão temporária') {
        els.saveChipLabel.textContent = 'Salvo no banco';
      }
    } else {
      els.saveChip.classList.add('is-warning');
      els.saveChipLabel.textContent = 'Modo offline';
    }
  }

  function queueAutoSync() {
    if (!cloudStarted) return;
    if (autoSyncTimer) window.clearTimeout(autoSyncTimer);
    autoSyncTimer = window.setTimeout(() => {
      window.ERP.SupabaseSync.autoPush().then((result) => markSyncChip(result.ok));
    }, 650);
  }

  function renderAll() {
    Sound.setEnabled(Store.state.settings.sound !== false);
    syncSoundUI();
    renderChrome();
    renderDashboard();
    renderProducts();
    renderMarketplaces();
    refreshSimFees();
    if (window.ERP.Sales) window.ERP.Sales.render();
    if (window.ERP.Reports) window.ERP.Reports.render();
    if (window.ERP.Purchases) window.ERP.Purchases.render();
    if (window.ERP.Customers) window.ERP.Customers.render();
    if (window.ERP.Command) window.ERP.Command.renderPending();
  }

  function renderChrome() {
    const low = Store.lowStock();
    const issues = Store.catalogIssues();

    if (els.reviewBell) {
      const pending = issues.missingCost.length;
      els.reviewBell.hidden = pending === 0;
      els.reviewBellCount.textContent = String(pending);
      els.reviewBell.title = pending
        ? `${pending} ${pending === 1 ? 'pendência' : 'pendências'} para revisão manual`
        : 'Nenhuma pendência no catálogo';
    }

    els.lowStockBanner.hidden = low.length === 0;
    els.navStockCount.hidden = low.length === 0;
    els.navStockCount.textContent = String(low.length);

    if (low.length) {
      const names = low.slice(0, 3).map((product) => product.name).join(', ');
      const extra = low.length > 3 ? ` e mais ${low.length - 3}` : '';
      els.bannerTitle.textContent = `${low.length} ${low.length === 1 ? 'produto precisa' : 'produtos precisam'} de reposição`;
      els.bannerText.textContent = `${names}${extra} no nível mínimo de estoque.`;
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
        label: 'Pedidos hoje',
        value: utils.formatNumber(totals.orders),
        sub: 'vendas registradas hoje',
        icon: 'i-bag',
        tone: 'blue'
      }),
      kpiCard({
        label: 'Canais conectados (API)',
        value: `${connected}/${MARKETPLACES.length}`,
        sub: connected === 0
          ? 'Nenhuma API conectada'
          : (connected === 1 ? '1 canal com API ativa' : `${connected} canais com API ativa`),
        icon: 'i-store',
        tone: 'amber'
      })
    ].join('');

    renderChannelDashboard();
    renderCash();

    const low = Store.lowStock();
    els.lowStockCount.textContent = String(low.length);

    if (low.length) {
      els.lowStockList.innerHTML = low.slice(0, 5).map((product) => {
        const ratio = product.minStock > 0 ? product.stock / product.minStock : 0;
        const width = Math.max(6, Math.min(100, Math.round(ratio * 100)));
        return `
          <li class="stock-row">
            <div class="stock-meta">
              <div class="stock-name" title="${utils.escapeHtml(product.name)}">${utils.escapeHtml(product.name)}</div>
              <div class="stock-sku">${utils.escapeHtml(product.sku)}</div>
            </div>
            <div class="stock-meter" aria-hidden="true">
              <span class="${product.stock === 0 ? 'is-out' : ''}" style="width:${width}%"></span>
            </div>
            <div class="stock-qty">
              <strong>${utils.formatNumber(product.stock)} un.</strong>
              <span>mín. ${utils.formatNumber(product.minStock)}</span>
            </div>
          </li>
        `;
      }).join('');
    } else {
      els.lowStockList.innerHTML = `
        <li class="stock-empty">
          <span class="stock-empty-icon"><svg class="icon"><use href="#i-check"/></svg></span>
          <div>
            <strong>Estoque saudável</strong>
            <p>Nenhum produto abaixo do mínimo.</p>
          </div>
        </li>
      `;
    }

    const sales = Store.todaySales();
    const recent = sales.slice(0, 5);
    els.salesCount.textContent = `${sales.length} hoje`;

    if (recent.length) {
      els.recentSales.innerHTML = recent.map((sale) => {
        const summary = sale.items.map((item) => `${item.qty}× ${item.name}`).join(' + ');
        const itemCount = sale.items.reduce((sum, item) => sum + item.qty, 0);
        return `
          <li class="sale-row">
            <span class="sale-icon"><svg class="icon"><use href="#i-bag"/></svg></span>
            <div class="sale-info">
              <strong title="${utils.escapeHtml(summary)}">${utils.escapeHtml(summary)}</strong>
              <span>${utils.formatTime(sale.at)} · ${utils.escapeHtml(sale.channel)} · ${plural(itemCount, 'item', 'itens')} · lucro ${utils.formatMoney(sale.profit || 0)}</span>
            </div>
            <span class="sale-total">${utils.formatMoney(sale.total)}</span>
          </li>
        `;
      }).join('');
    } else {
      els.recentSales.innerHTML = `
        <li class="sales-empty">
          <span class="sales-empty-icon"><svg class="icon"><use href="#i-bag"/></svg></span>
          <strong>Nenhuma venda registrada hoje</strong>
          <p>As vendas aparecerão aqui quando os canais estiverem conectados via API oficial.</p>
        </li>
      `;
    }

    els.salesFootNote.textContent = sales.length
      ? `Total do dia: ${utils.formatMoney(totals.revenue)} · lucro ${utils.formatMoney(totals.profit)} (${utils.formatNumber(totals.marginPct)}%) · ${plural(totals.items, 'item', 'itens')} · ${plural(inventory.products, 'produto', 'produtos')} no catálogo`
      : 'Sem canais conectados via API, as vendas ficam em zero.';
  }

  function configEnabled(channelId) {
    const config = Store.state.marketplaces[channelId];
    return Boolean(config && config.enabled);
  }

  function renderChannelDashboard() {
    if (!els.channelDashboardGrid) return;

    els.channelDashboardGrid.innerHTML = MARKETPLACES.map((market) => {
      const metrics = Store.channelDashboard(market.id);
      const hasAttention = metrics.attention > 0;
      const hasProducts = metrics.products > 0;
      const status = metrics.status;
      const connected = status.key === 'connected';
      const pending = status.key === 'pending' || status.key === 'paused';
      const tone = hasAttention ? 'red' : (connected ? 'green' : (pending ? 'amber' : 'gray'));
      const statusLabel = hasAttention
        ? `${metrics.attention} ${metrics.attention === 1 ? 'atenção' : 'atenções'}`
        : (connected ? 'API conectada' : (pending ? 'Integração pendente' : 'Não conectado'));

      const issues = [];
      if (metrics.missingCost) issues.push(`${metrics.missingCost} sem custo`);
      if (metrics.low) issues.push(`${metrics.low} estoque baixo`);
      if (!connected) issues.push('API não conectada');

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
                <span>${hasProducts ? `${metrics.products} produtos · ${utils.formatNumber(metrics.units)} unidades` : 'Sem produtos no canal'}</span>
              </div>
            </div>
            <span class="channel-status tone-${tone}"><span class="dot"></span>${escapeText(statusLabel)}</span>
          </header>

          <div class="channel-dashboard-metrics">
            <div>
              <span>Vendas hoje</span>
              <strong>${utils.formatMoney(metrics.revenue)}</strong>
              <em>${plural(metrics.orders, 'pedido', 'pedidos')} · ${plural(metrics.items, 'item', 'itens')}</em>
            </div>
            <div>
              <span>Lucro hoje</span>
              <strong>${utils.formatMoney(metrics.profit)}</strong>
              <em>${utils.formatNumber(metrics.marginPct)}% líquido</em>
            </div>
          </div>

          <div class="channel-dashboard-issue ${hasAttention ? 'is-critical' : ''}">
            <span>${issues.length ? 'O que precisa de atenção' : 'Situação do canal'}</span>
            <p>${escapeText(issueText)}</p>
          </div>

          <footer class="channel-dashboard-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-market-open="${market.id}">
              Configurar canal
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

  function handleSimulateSale() {
    const result = Store.simulateSale();

    if (!result.ok) {
      Toast.warning('Não foi possível vender', result.error);
      return;
    }

    Sound.sale();
    const summary = result.sale.items.map((item) => `${item.qty}× ${item.name}`).join(' + ');
    Toast.success(
      'Venda registrada',
      `${summary} · ${utils.formatMoney(result.sale.total)} · lucro ${utils.formatMoney(result.sale.profit)} (${utils.formatNumber(result.sale.marginPct)}%)`
    );

    renderAll();
    queueAutoSync();

    if (result.becameLow) {
      window.setTimeout(() => {
        Sound.alarm();
        Toast.danger(
          'Estoque baixo!',
          `${result.product.name} agora tem ${result.product.stock} unidade(s). Reponha para não perder vendas.`
        );
        pulseCriticalUI();
      }, 650);
    } else if (Store.lowStock().length) {
      window.setTimeout(pulseCriticalUI, 420);
    }
  }

  function flashProductRow(productId) {
    const row = document.querySelector(`tr[data-product-id="${productId}"]`);
    if (!row) return;
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    row.classList.remove('is-price-blocked');
    void row.offsetWidth;
    row.classList.add('is-price-blocked');
    window.setTimeout(() => row.classList.remove('is-price-blocked'), 3200);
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

  function channelChipHtml(entry) {
    const logoClass = entry.logo && /\.svg(\?|$)/i.test(entry.logo) ? ' is-svg' : '';
    const tone = entry.profit >= 0 ? 'ok' : 'bad';
    const title = `${entry.name}: venda ${utils.formatMoney(entry.price)} · taxas ${utils.formatMoney(entry.fees)} · lucro ${utils.formatMoney(entry.profit)} (${formatPct(entry.marginPct)}% sobre o custo total) · clique para editar`;
    return `
      <div class="cp-chip ${tone}" data-channel="${entry.id}" title="${utils.escapeHtml(title)}">
        <div class="cp-top">
          <span class="cp-logo${logoClass}" aria-hidden="true">
            ${entry.logo ? `<img src="${entry.logo}" alt="">` : utils.escapeHtml(entry.short)}
          </span>
          <strong class="cp-price">${utils.formatMoney(entry.price)}</strong>
        </div>
        <span class="cp-fee">Taxas ${utils.formatMoney(entry.fees)}</span>
        <span class="cp-profit">Lucro ${utils.formatMoney(entry.profit)} · ${formatPct(entry.marginPct)}%</span>
      </div>
    `;
  }

  function renderProducts() {
    const all = Store.state.products;
    const summary = Store.inventorySummary();
    renderSortUI();
    const query = searchQuery.trim().toLowerCase();
    const demoCount = Store.hasDemoData();
    const issues = Store.catalogIssues();

    if (els.catalogReview) {
      els.catalogReview.hidden = issues.total === 0;
      if (issues.total > 0) {
        const missing = issues.missingCost.length;
        els.catalogReviewText.textContent = `${plural(missing, 'produto sem custo', 'produtos sem custo')}. Corrija o cadastro para calcular o lucro real por canal.`;
      }
    }

    if (els.clearDemoInlineBtn) {
      els.clearDemoInlineBtn.hidden = demoCount === 0;
      els.clearDemoInlineBtn.title = demoCount
        ? `Remover ${plural(demoCount, 'produto fictício', 'produtos fictícios')} de demonstração`
        : '';
    }

    let filtered = all;

    if (activeChannelFilter) {
      filtered = filtered.filter((product) => (
        Boolean(product.channelPrices && product.channelPrices[activeChannelFilter] && Number(product.channelPrices[activeChannelFilter].price) > 0) ||
        (product.channel || 'mercadolivre') === activeChannelFilter
      ));
    }

    if (query) {
      filtered = filtered.filter((product) => (
        product.name.toLowerCase().includes(query) ||
        product.sku.toLowerCase().includes(query)
      ));
    }

    filtered = filtered.slice().sort(compareProducts);

    els.inventorySummary.textContent = `${plural(summary.products, 'produto', 'produtos')} · ${plural(summary.units, 'unidade', 'unidades')} · custo ${utils.formatMoney(summary.costValue)} · venda ${utils.formatMoney(summary.value)}`;
    els.productCount.textContent = query
      ? `${filtered.length} de ${all.length} ${all.length === 1 ? 'produto' : 'produtos'}`
      : plural(all.length, 'produto', 'produtos');

    if (!filtered.length) {
      const isSearch = Boolean(query);
      els.productsTbody.innerHTML = `
        <tr class="empty-row">
          <td colspan="3" class="table-empty">
            <span class="empty-icon"><svg class="icon"><use href="#${isSearch ? 'i-search' : 'i-box'}"/></svg></span>
            <strong>${isSearch ? 'Nenhum produto encontrado' : 'Seu catálogo está vazio'}</strong>
            <p>${isSearch ? 'Tente outro nome ou SKU.' : 'Importe sua planilha ou cadastre o primeiro produto.'}</p>
            ${isSearch ? '' : '<button type="button" class="btn btn-primary btn-sm" data-new-product><svg class="icon"><use href="#i-plus"/></svg>Novo produto</button>'}
          </td>
        </tr>
      `;
      return;
    }

    els.productsTbody.innerHTML = filtered.map((product) => {
      const stockQty = Number(product.stock) || 0;
      const tone = stockQty === 0 ? 'out' : (product.minStock > 0 && stockQty <= product.minStock ? 'low' : 'ok');
      const stockLabel = stockQty === 0 ? 'Sem estoque' : `${utils.formatNumber(stockQty)} un.`;
      const hue = utils.hue(product.name);
      const totalCost = Store.totalCostOf(product);
      const extraCostValue = Number(product.extraCost) || 0;
      const entries = Store.channelEntriesFor(product.channelPrices, totalCost);
      const missingCostBadge = !(Number(product.cost) > 0)
        ? '<span class="issue-badge cost">Custo pendente</span>'
        : '';
      const channelsHtml = entries.length
        ? `<div class="cp-grid">${entries.map(channelChipHtml).join('')}</div>`
        : '<span class="cp-empty">Sem preços por canal — edite em Precificação.</span>';

      return `
        <tr data-product-id="${utils.escapeHtml(product.id)}">
          <td class="col-product">
            <div class="prod-cell">
              <span class="prod-avatar" style="--h:${hue}">${utils.escapeHtml(utils.initials(product.name))}</span>
              <div class="prod-info">
                <strong title="${utils.escapeHtml(product.name)}">${utils.escapeHtml(product.name)}</strong>
                <span>SKU ${utils.escapeHtml(product.sku)} · ${plural(entries.length, 'canal', 'canais')}</span>
                ${missingCostBadge}
                <div class="prod-actions">
                  <button type="button" class="icon-btn" data-price-product="${utils.escapeHtml(product.id)}" title="Ver preços por canal" aria-label="Preços por canal de ${utils.escapeHtml(product.name)}">
                    <svg class="icon"><use href="#i-tag"/></svg>
                  </button>
                  <button type="button" class="icon-btn" data-stock-history="${utils.escapeHtml(product.id)}" title="Histórico e ajuste de estoque" aria-label="Histórico de estoque de ${utils.escapeHtml(product.name)}">
                    <svg class="icon"><use href="#i-history"/></svg>
                  </button>
                  <button type="button" class="icon-btn" data-edit-product="${utils.escapeHtml(product.id)}" title="Editar produto" aria-label="Editar ${utils.escapeHtml(product.name)}">
                    <svg class="icon"><use href="#i-pencil"/></svg>
                  </button>
                  <button type="button" class="icon-btn danger" data-delete-product="${utils.escapeHtml(product.id)}" title="Excluir produto" aria-label="Excluir ${utils.escapeHtml(product.name)}">
                    <svg class="icon"><use href="#i-trash"/></svg>
                  </button>
                </div>
              </div>
            </div>
          </td>
          <td class="col-custoestoque">
            <div class="ce-stack">
              <div class="ce-custo">
                <span class="ce-label">Custo total</span>
                <strong>${utils.formatMoney(totalCost)}</strong>
                ${extraCostValue > 0 ? `<span class="ce-sub">compra ${utils.formatMoney(product.cost || 0)} + ${utils.formatMoney(extraCostValue)}</span>` : ''}
              </div>
              <div class="ce-estoque">
                <span class="ce-label">Estoque</span>
                <div class="stock-editor">
                  <button type="button" class="stock-step" data-stock-step="-1" data-stock-id="${utils.escapeHtml(product.id)}" aria-label="Diminuir estoque de ${utils.escapeHtml(product.name)}">−</button>
                  <input class="stock-input" type="number" min="0" step="1" inputmode="numeric" value="${stockQty}" data-stock-input="${utils.escapeHtml(product.id)}" aria-label="Estoque de ${utils.escapeHtml(product.name)}">
                  <button type="button" class="stock-step" data-stock-step="1" data-stock-id="${utils.escapeHtml(product.id)}" aria-label="Aumentar estoque de ${utils.escapeHtml(product.name)}">+</button>
                </div>
                <span class="stock-badge ${tone}">${stockLabel}</span>
              </div>
            </div>
          </td>
          <td class="col-channels">${channelsHtml}</td>
        </tr>
      `;
    }).join('');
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

  function setProductTab(tab) {
    const target = tab === 'pricing' ? 'pricing' : 'basic';
    $$('[data-product-tab]').forEach((button) => {
      const active = button.dataset.productTab === target;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', String(active));
    });
    $$('[data-product-panel]').forEach((panel) => {
      panel.hidden = panel.dataset.productPanel !== target;
    });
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
      els.productMinStock.value = String(product.minStock);
      dialogChannelPrices = Store.channelPricesFor(product);
    } else {
      els.productCost.value = '';
      els.productExtraCost.value = '';
      els.productStock.value = '0';
      els.productMinStock.value = '0';
    }

    setProductTab(opts.tab === 'pricing' ? 'pricing' : 'basic');
    renderPricingPreview();
    els.productDialogTitle.textContent = product ? 'Editar produto' : 'Novo produto';
    els.productDialog.showModal();
    window.setTimeout(() => {
      if (opts.tab === 'pricing') {
        const selector = dialogFocusChannel ? `[data-cp-price="${dialogFocusChannel}"]` : '[data-cp-price]';
        const channelInput = els.pricingPreview ? els.pricingPreview.querySelector(selector) : null;
        if (channelInput) {
          channelInput.focus();
          channelInput.select();
        }
      } else {
        els.productSku.focus();
        if (!product) els.productSku.select();
      }
    }, 40);
  }

  function productFromForm() {
    const cost = utils.parseMoney(els.productCost.value);
    const price = utils.parseMoney(els.productPrice.value);
    return {
      id: els.productId.value,
      sku: els.productSku.value,
      name: els.productName.value,
      cost: Number.isFinite(cost) ? Math.max(0, cost) : 0,
      price: Number.isFinite(price) ? Math.max(0, price) : 0
    };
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

    const result = Store.saveProduct({
      id: els.productId.value,
      sku: els.productSku.value,
      name: els.productName.value,
      cost: costText === '' ? 0 : utils.parseMoney(costText),
      extraCost: extraCostText === '' ? 0 : utils.parseMoney(extraCostText),
      price: utils.parseMoney(els.productPrice.value),
      stock: utils.hasDigits(stockText) ? Number(stockText) : NaN,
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

      if (firstInvalid) firstInvalid.focus();
      return;
    }

    els.productDialog.close();

    Toast.success(
      result.created ? 'Produto cadastrado' : 'Produto atualizado',
      `${result.product.name} · preço base ${utils.formatMoney(result.product.price)} · custo ${utils.formatMoney(result.product.cost)}`
    );

    renderAll();
    queueAutoSync();
  }

  function handleDeleteProduct(productId) {
    const product = Store.state.products.find((item) => item.id === productId);
    if (!product) return;

    const confirmed = window.confirm(
      `Excluir o produto "${product.name}"?\n\nO histórico de vendas é mantido, mas o cadastro será removido.`
    );
    if (!confirmed) return;

    Store.deleteProduct(productId);
    Toast.info('Produto excluído', `${product.name} saiu do catálogo.`);
    renderAll();
    queueAutoSync();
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

  function handleImportFile(event) {
    const file = event.target.files && event.target.files[0];
    event.target.value = '';
    if (!file) return;

    const confirmed = window.confirm(
      `Importar o backup "${file.name}"?\n\nOs produtos, vendas e configurações atuais serão substituídos.`
    );
    if (!confirmed) return;

    const reader = new FileReader();

    reader.onload = () => {
      try {
        const result = Store.importBackup(String(reader.result || ''));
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
    };

    reader.onerror = () => {
      Toast.danger('Falha ao importar', 'Não foi possível ler o arquivo.');
    };

    reader.readAsText(file);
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

  function saveSupabaseConfig() {
    return true;
  }

  function openReceipt(value) {
    const popup = window.open('', '_blank');
    if (popup) popup.opener = null;
    window.ERP.SupabaseSync.receiptSignedUrl(value)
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

  async function handleTestSupabase() {
    if (!saveSupabaseConfig()) return;
    if (!window.ERP.SupabaseSync?.config()) {
      Toast.warning('Conexão não configurada', 'Informe a URL e a chave do Supabase.');
      return;
    }
    try {
      await window.ERP.SupabaseSync.testConnection();
      Toast.success('Supabase conectado', 'A conexão foi validada e o banco está acessível.');
    } catch (error) {
      Toast.danger('Falha no Supabase', error.message || 'Não foi possível conectar ao banco.', 8000);
    }
  }

  async function handlePushSupabase() {
    if (!saveSupabaseConfig()) return;
    try {
      const sent = await window.ERP.SupabaseSync.pushAll();
      Toast.success(
        'ERP enviado ao Supabase',
        `${plural(sent.products, 'produto', 'produtos')} · ${plural(sent.sales, 'venda', 'vendas')} · ${plural(sent.marketplaces, 'marketplace', 'marketplaces')}.`,
        7000
      );
    } catch (error) {
      Toast.danger('Falha ao enviar', error.message || 'Não foi possível atualizar o Supabase.', 8000);
    }
  }

  async function handlePullSupabase() {
    if (!saveSupabaseConfig()) return;
    const confirmed = window.confirm(
      'Buscar tudo do Supabase e substituir os dados deste aparelho?\n\nAlterações locais ainda não enviadas serão perdidas.'
    );
    if (!confirmed) return;

    try {
      const result = await window.ERP.SupabaseSync.pullProducts();
      searchQuery = '';
      els.productSearch.value = '';
      renderAll();
      Toast.success('Supabase carregado', `${plural(result.added, 'produto atualizado no ERP', 'produtos atualizados no ERP')}.`, 7000);
    } catch (error) {
      Toast.danger('Falha ao buscar', error.message || 'Não foi possível carregar o Supabase.', 8000);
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

  function handleSheetFile(event) {
    const file = event.target.files && event.target.files[0];
    event.target.value = '';
    if (!file) return;

    els.sheetFileName.textContent = file.name;
    const reader = new FileReader();
    reader.onload = () => {
      const bytes = new Uint8Array(reader.result);
      let text = '';
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch (error) {
        try {
          text = new TextDecoder('macintosh').decode(bytes);
        } catch (fallbackError) {
          text = new TextDecoder('latin1').decode(bytes);
        }
      }
      els.sheetPaste.value = text;
      handleParseSheet();
    };
    reader.onerror = () => {
      Toast.danger('Falha ao ler o arquivo', 'Não foi possível abrir o CSV selecionado.');
    };
    reader.readAsArrayBuffer(file);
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
        const result = Importer.parse(els.sheetPaste.value);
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
          <td class="num">${utils.formatMoney(product.cost)}</td>
          <td class="num">${utils.formatNumber(product.stock)}</td>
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

  function handleImportSheet() {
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
      queueAutoSync();

      const summary = `${result.channelName}: ${plural(result.updated, 'SKU atualizado', 'SKUs atualizados')}${result.added ? ` e ${plural(result.added, 'produto adicionado', 'produtos adicionados')}` : ''}.`;
      if (result.errors && result.errors.length) {
        Toast.warning(
          'Preços importados com avisos',
          `${summary} ${plural(result.errors.length, 'linha ignorada', 'linhas ignoradas')}.`,
          7000
        );
      } else {
        Toast.success('Preços do canal importados', `${summary} Sincronizando com o Supabase.`);
      }
      return;
    }

    const modeInput = document.querySelector('input[name="importMode"]:checked');
    const mode = modeInput ? modeInput.value : 'merge';

    if (mode === 'replace') {
      const confirmed = window.confirm(
        `Substituir o catálogo atual por ${plural(pendingSheet.length, 'produto', 'produtos')} da planilha?\n\nOs produtos atuais serão removidos. O histórico de vendas é mantido.`
      );
      if (!confirmed) return;
    }

    const result = Store.importProducts(pendingSheet, { mode });
    if (!result.ok) {
      els.importSheetError.textContent = result.error || 'Não foi possível importar a planilha.';
      return;
    }

    searchQuery = '';
    els.productSearch.value = '';
    els.importDialog.close();
    renderAll();
    queueAutoSync();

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

  function handleClearDemo() {
    const count = Store.hasDemoData();
    if (!count) {
      Toast.info('Nada para limpar', 'Não há produtos de exemplo no catálogo.');
      return;
    }

    const confirmed = window.confirm(
      `Remover ${plural(count, 'produto fictício', 'produtos fictícios')} de demonstração?\n\nAs vendas ligadas a esses produtos também serão removidas. Seus produtos reais não são afetados.`
    );
    if (!confirmed) return;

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
      els.cashCategory.value = entry.category || 'Outros';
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
      els.cashCategory.value = 'Venda';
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
        const confirmed = window.confirm(
          `Saldo em conta (MEI): ${utils.formatMoney(available)}.\nEssa despesa é de ${utils.formatMoney(amountValue)} — o saldo ficaria em ${utils.formatMoney(available - amountValue)}.\n\nLançar mesmo assim?`
        );
        if (!confirmed) return;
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
        const uploaded = await window.ERP.SupabaseSync.uploadCashReceipt(receiptFile, result.entry.id);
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
    queueAutoSync();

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
    queueAutoSync();
    const summary = Store.cashSummary();
    Toast.success(
      entry.direction === 'in' ? 'Recebido' : 'Pago',
      `${entry.description} · ${utils.formatMoney(entry.amount)}. Saldo em conta: ${utils.formatMoney(summary.balance)}.`
    );
  }

  function handleCashDelete(entryId) {
    const entry = Store.state.cashEntries.find((item) => item.id === entryId);
    if (!entry) return;
    const confirmed = window.confirm(`Excluir o lançamento "${entry.description}" (${utils.formatMoney(entry.amount)})?`);
    if (!confirmed) return;
    Store.deleteCashEntry(entryId);
    renderAll();
    queueAutoSync();
    Toast.info('Lançamento excluído', `${entry.description} saiu do caixa.`);
  }

  function marketSyncLabel(config) {
    if (!config.lastSync) return 'Nunca';
    return utils.dateKey(config.lastSync) === utils.dateKey(new Date())
      ? `Hoje, ${utils.formatTime(config.lastSync)}`
      : utils.formatDateTime(config.lastSync);
  }

  function renderMarketplaces() {
    const connected = Store.connectedCount();
    const Integrations = window.ERP.Integrations;
    els.marketSummary.textContent = `${connected} de ${MARKETPLACES.length} canais conectados via API.`;

    els.marketGrid.innerHTML = MARKETPLACES.map((market) => {
      const config = Store.state.marketplaces[market.id];
      const status = Store.marketplaceStatus(market.id);
      const fees = config.fees || { commissionPct: 0, fixedFee: 0 };
      const supported = Integrations ? Integrations.isSupported(market.id) : false;
      const connectedNow = config.apiConnected === true;
      const account = config.credentials.account
        ? utils.escapeHtml(config.credentials.account)
        : (connectedNow ? 'Conta conectada' : 'Não conectada');
      const listings = Integrations ? Integrations.listingStats(market.id) : null;
      const listingsText = listings && listings.total
        ? `${listings.linked} de ${listings.total} ligados por SKU`
        : (connectedNow ? 'Sincronize para ver' : '—');

      let primary;
      if (connectedNow) {
        primary = `<button type="button" class="btn btn-soft btn-sm" data-market-sync="${market.id}">
              <svg class="icon"><use href="#i-refresh"/></svg>
              Sincronizar
            </button>`;
      } else if (supported) {
        primary = `<button type="button" class="btn btn-primary btn-sm" data-market-connect="${market.id}">
              <svg class="icon"><use href="#i-link"/></svg>
              Conectar
            </button>`;
      } else {
        primary = `<button type="button" class="btn btn-soft btn-sm" disabled title="Integração oficial em preparação">
              Em breve
            </button>`;
      }

      return `
        <article class="market-card ${connectedNow ? 'is-online' : ''}">
          <header class="market-head">
            <div class="market-id">
              ${marketplaceLogo(market, 'lg')}
              <div>
                <h3>${escapeText(market.name)}</h3>
                <p>${escapeText(market.description)}</p>
              </div>
            </div>
            <span class="status-pill tone-${status.tone}"><span class="dot"></span>${escapeText(status.label)}</span>
          </header>

          <dl class="market-meta">
            <div>
              <dt>Conta</dt>
              <dd class="${config.credentials.account ? '' : 'muted-value'}">${account}</dd>
            </div>
            <div>
              <dt>Última sync</dt>
              <dd class="${config.lastSync ? '' : 'muted-value'}">${marketSyncLabel(config)}</dd>
            </div>
            <div class="full">
              <dt>Anúncios</dt>
              <dd class="${listings && listings.total ? '' : 'muted-value'}">${escapeText(listingsText)}</dd>
            </div>
            <div class="full">
              <dt>Taxas do canal</dt>
              <dd class="market-fee-value">Comissão ${utils.formatNumber(fees.commissionPct)}% · Tarifa ${utils.formatMoney(fees.fixedFee)}/un.</dd>
            </div>
            ${config.lastError ? `<div class="full"><dt>Último erro</dt><dd class="market-error">${escapeText(config.lastError)}</dd></div>` : ''}
          </dl>

          <footer class="market-foot">
            <button type="button" class="btn btn-ghost btn-sm" data-market-open="${market.id}">
              <svg class="icon"><use href="#i-sliders"/></svg>
              Configurar
            </button>
            ${primary}
            <label class="switch" title="${config.enabled ? 'Pausar integração' : 'Ativar integração'}">
              <input type="checkbox" data-market-toggle="${market.id}" ${config.enabled ? 'checked' : ''} ${connectedNow ? '' : 'disabled'} aria-label="Ativar ${escapeText(market.name)}">
              <span class="switch-track"><span class="switch-thumb"></span></span>
            </label>
          </footer>
        </article>
      `;
    }).join('');
  }

  function escapeText(value) {
    return utils.escapeHtml(value);
  }

  function renderMarketConnectBox(market, config) {
    const Integrations = window.ERP.Integrations;
    const supported = Integrations ? Integrations.isSupported(market.id) : false;
    if (!supported) {
      return `<p class="form-hint">A integração oficial com ${escapeText(market.name)} está em preparação. Ela exige cadastro de desenvolvedor no próprio canal; enquanto isso, use as taxas acima para precificar.</p>`;
    }
    if (!config.apiConnected) {
      return `
        <p class="form-hint">Você será levado ao site oficial do ${escapeText(market.name)} para autorizar o ERP. Depois disso, anúncios e pedidos passam a ser sincronizados.</p>
        <button type="button" class="btn btn-primary btn-sm" data-market-connect="${market.id}">
          <svg class="icon"><use href="#i-link"/></svg>
          Conectar com ${escapeText(market.name)}
        </button>`;
    }
    return `
      <p class="form-hint">Conectado como <strong>${escapeText(config.credentials.account || 'conta autorizada')}</strong>. Última sincronização: ${escapeText(marketSyncLabel(config))}.</p>
      <div class="supabase-actions">
        <button type="button" class="btn btn-soft btn-sm" data-market-sync="${market.id}">
          <svg class="icon"><use href="#i-refresh"/></svg>
          Buscar anúncios e pedidos
        </button>
        <button type="button" class="btn btn-soft btn-sm" data-market-push="${market.id}">
          <svg class="icon"><use href="#i-upload"/></svg>
          Enviar estoque
        </button>
        <button type="button" class="btn btn-ghost btn-sm" data-market-push="${market.id}" data-push-prices="1">
          <svg class="icon"><use href="#i-tag"/></svg>
          Enviar estoque + preços
        </button>
      </div>`;
  }

  function openMarketDialog(marketId) {
    const market = MARKETPLACES.find((item) => item.id === marketId);
    if (!market) return;
    const config = Store.state.marketplaces[marketId];

    els.marketFormError.textContent = '';
    els.marketId.value = marketId;
    els.marketDialogTitle.textContent = market.name;
    els.marketDialogSub.textContent = `${market.description}. Configure as taxas reais e a conexão oficial.`;
    els.marketCommission.value = String((config.fees || {}).commissionPct || 0).replace('.', ',');
    els.marketFixedFee.value = String((config.fees || {}).fixedFee || 0).replace('.', ',');
    els.marketConnectBox.innerHTML = renderMarketConnectBox(market, config);
    els.clearMarketBtn.hidden = !config.apiConnected;

    if (!els.marketDialog.open) els.marketDialog.showModal();
    window.setTimeout(() => els.marketCommission.focus(), 40);
  }

  function handleMarketToggle(input) {
    const marketId = input.dataset.marketToggle;
    const market = MARKETPLACES.find((item) => item.id === marketId);
    if (!market) return;

    const wantsEnabled = input.checked;
    const status = Store.marketplaceStatus(marketId);

    if (wantsEnabled && status.key !== 'connected') {
      input.checked = false;
      Toast.warning(
        'Canal não conectado',
        `Conecte ${market.name} pela API oficial antes de ativar.`
      );
      return;
    }

    const result = Store.setMarketplaceEnabled(marketId, wantsEnabled);
    if (!result.ok) {
      input.checked = !wantsEnabled;
      Toast.warning('Não foi possível alterar', 'Conecte o canal pela API oficial primeiro.');
      return;
    }

    renderAll();
    queueAutoSync();
    Toast.success(
      wantsEnabled ? 'Canal retomado' : 'Canal pausado',
      wantsEnabled
        ? `${market.name} voltou a sincronizar pela API conectada.`
        : `${market.name} foi pausado. Pedidos novos não baixam estoque até reativar.`
    );
  }

  function handleMarketSubmit(event) {
    event.preventDefault();
    els.marketFormError.textContent = '';

    const marketId = els.marketId.value;
    const market = MARKETPLACES.find((item) => item.id === marketId);
    if (!market) return;

    const commission = utils.parseMoney(els.marketCommission.value.trim() || '0');
    const fixedFee = utils.parseMoney(els.marketFixedFee.value.trim() || '0');

    if (!Number.isFinite(commission) || commission < 0 || commission >= 100) {
      els.marketFormError.textContent = 'Informe a comissão em % (ex: 14) entre 0 e 99,99.';
      els.marketCommission.focus();
      return;
    }

    if (!Number.isFinite(fixedFee) || fixedFee < 0) {
      els.marketFormError.textContent = 'Informe a tarifa fixa por unidade (ex: 6,50).';
      els.marketFixedFee.focus();
      return;
    }

    const result = Store.saveMarketplace(marketId, {
      fees: { commissionPct: commission, fixedFee }
    });

    if (!result.ok) {
      els.marketFormError.textContent = result.error || 'Não foi possível salvar as configurações.';
      return;
    }

    els.marketDialog.close();
    renderAll();
    queueAutoSync();

    Toast.success(
      'Taxas salvas',
      `${market.name}: comissão de ${utils.formatNumber(commission)}% + ${utils.formatMoney(fixedFee)} por unidade.`
    );
  }

  async function handleClearMarket() {
    const marketId = els.marketId.value;
    const market = MARKETPLACES.find((item) => item.id === marketId);
    if (!market) return;

    const confirmed = window.confirm(
      `Desconectar ${market.name}?\n\nO ERP para de receber pedidos e de atualizar anúncios. Seus anúncios no ${market.name} não são alterados.`
    );
    if (!confirmed) return;

    try {
      await window.ERP.Integrations.disconnect(marketId);
      els.marketDialog.close();
      await runAutoPull();
      renderAll();
      Toast.info('Canal desconectado', `${market.name} foi desconectado do ERP.`);
    } catch (error) {
      Toast.danger('Não foi possível desconectar', error.message || 'Tente novamente.', 8000);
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
      await withBusy(button, 'Abrindo…', () => window.ERP.Integrations.connect(marketId));
    } catch (error) {
      Toast.danger(`Não foi possível conectar ${market.name}`, error.message || 'Tente novamente.', 9000);
    }
  }

  async function handleMarketSync(marketId, button) {
    const market = MARKETPLACES.find((item) => item.id === marketId);
    if (!market) return;

    if (Store.state.marketplaces[marketId].apiConnected !== true) {
      Toast.warning('Canal não conectado', `Conecte ${market.name} antes de sincronizar.`);
      return;
    }

    try {
      // Envia alterações locais antes, para a baixa de estoque partir dos números certos.
      await window.ERP.SupabaseSync.autoPush();
      const result = await withBusy(button, 'Sincronizando…', () => window.ERP.Integrations.sync(marketId));
      await runAutoPull();
      await window.ERP.Integrations.refreshListings();
      renderAll();
      if (els.marketDialog.open) openMarketDialog(marketId);
      const parts = [
        plural(result.listings || 0, 'anúncio', 'anúncios'),
        plural(result.newOrders || 0, 'pedido novo', 'pedidos novos')
      ];
      if (result.cancelled) parts.push(plural(result.cancelled, 'cancelamento', 'cancelamentos'));
      if (result.unlinked) parts.push(`${result.unlinked} sem SKU no ERP`);
      Toast.success(`${market.name} sincronizado`, parts.join(' · '), 8000);
    } catch (error) {
      Toast.danger('Falha na sincronização', error.message || 'Tente novamente.', 9000);
    }
  }

  async function handleMarketPush(marketId, includePrices, button) {
    const market = MARKETPLACES.find((item) => item.id === marketId);
    if (!market) return;
    try {
      await window.ERP.SupabaseSync.autoPush();
      const preview = await withBusy(button, 'Calculando…', () => (
        window.ERP.Integrations.push(marketId, { includePrices, dryRun: true })
      ));
      const changes = preview.changes || [];
      if (!changes.length) {
        Toast.info('Nada para enviar', `Estoque${includePrices ? ' e preços' : ''} do ${market.name} já batem com o ERP.`);
        return;
      }
      const lines = changes.slice(0, 12).map((c) => {
        const bits = [];
        if (c.stock) bits.push(`estoque ${c.stock.from} → ${c.stock.to}`);
        if (c.price) bits.push(`preço ${utils.formatMoney(c.price.from)} → ${utils.formatMoney(c.price.to)}`);
        return `• ${c.sku}: ${bits.join(', ')}`;
      });
      if (changes.length > 12) lines.push(`… e mais ${changes.length - 12}.`);
      const ok = window.confirm(
        `Atualizar ${plural(changes.length, 'anúncio', 'anúncios')} no ${market.name}?\n\n${lines.join('\n')}`
      );
      if (!ok) return;
      const result = await withBusy(button, 'Enviando…', () => (
        window.ERP.Integrations.push(marketId, { includePrices, dryRun: false })
      ));
      await window.ERP.Integrations.refreshListings();
      renderAll();
      if (result.failed && result.failed.length) {
        Toast.warning(
          'Envio parcial',
          `${result.updated} atualizados · ${result.failed.length} com erro (${result.failed.slice(0, 3).map((f) => f.sku).join(', ')}).`,
          10000
        );
      } else {
        Toast.success('Anúncios atualizados', `${plural(result.updated, 'anúncio atualizado', 'anúncios atualizados')} no ${market.name}.`, 8000);
      }
    } catch (error) {
      Toast.danger('Falha ao enviar', error.message || 'Tente novamente.', 9000);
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

  // As taxas vêm sempre da aba Marketplaces (nunca de uma simulação antiga guardada no
  // aparelho), a não ser que o usuário tenha digitado outra taxa nesta sessão.
  let simFeesEdited = false;

  function loadSimFees() {
    const fees = simFeesFor(simState.channel);
    simState.commission = formatFeeInput(fees.commissionPct);
    simState.fixedFee = formatFeeInput(fees.fixedFee);
    els.simCommission.value = simState.commission;
    els.simFixedFee.value = simState.fixedFee;
  }

  function refreshSimFees() {
    renderSimChannels();
    if (!els.simForm) return;
    if (!simFeesEdited) loadSimFees();
    recalcSim();
  }

  function handleSimChannelClick(event) {
    const button = event.target.closest('[data-sim-channel]');
    if (!button) return;

    const channelId = button.dataset.simChannel;
    simState.channel = channelId;

    simFeesEdited = false;
    loadSimFees();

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
    loadSimFees();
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

  function simBreakevenPrice(totalCost, fixedFee, commissionPct) {
    const factor = 1 - commissionPct / 100;
    if (factor <= 0) return '—';
    return utils.formatMoney(utils.round2((totalCost + fixedFee) / factor));
  }

  // Preço para o lucro ser uma porcentagem do custo pago (paguei R$ 15, 20% é R$ 3).
  function simTargetPrice(totalCost, fixedFee, commissionPct, costPct) {
    const factor = 1 - commissionPct / 100;
    if (factor <= 0) return '—';
    return utils.formatMoney(utils.round2((totalCost * (1 + costPct / 100) + fixedFee) / factor));
  }

  function recalcSim() {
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
      els.simBreakeven.textContent = simBreakevenPrice(totalCost, fixedFee, commissionPct);
      els.simTarget20.textContent = simTargetPrice(totalCost, fixedFee, commissionPct, SIM_TARGET_MARGIN);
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
        fixedFee: Number(item.fixedFee) || 0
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
      fixedFee: simNumber(simState.fixedFee)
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
    return simTargetPrice(totalCost, Number(entry.fixedFee) || 0, Number(entry.commission) || 0, SIM_TARGET_MARGIN);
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
    loadSimFees();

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

  window.ERP.App = { renderAll: () => renderAll(), queueAutoSync: () => queueAutoSync() };

  init();
})();
