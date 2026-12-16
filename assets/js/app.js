/* =========================================================
   The3dig ERP — interface e interações
   ========================================================= */
(function () {
  'use strict';

  const { Store, MARKETPLACES, utils, Toast, Sound, Importer, MIN_MARGIN_PCT } = window.ERP;

  const VIEWS = ['dashboard', 'products', 'marketplaces'];
  const HASH_BY_VIEW = {
    dashboard: '#painel',
    products: '#produtos',
    marketplaces: '#marketplaces'
  };
  const VIEW_BY_HASH = {
    painel: 'dashboard',
    dashboard: 'dashboard',
    produtos: 'products',
    products: 'products',
    marketplaces: 'marketplaces',
    canais: 'marketplaces'
  };

  const $ = (selector, root) => (root || document).querySelector(selector);
  const $$ = (selector, root) => Array.from((root || document).querySelectorAll(selector));

  let currentView = 'dashboard';
  let searchQuery = '';
  let pendingSheet = null;
  let pendingSheetMeta = null;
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
    els.simulateSaleBtn = $('#simulateSaleBtn');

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

    els.marketSummary = $('#marketSummary');
    els.marketGrid = $('#marketGrid');

    els.productDialog = $('#productDialog');
    els.productForm = $('#productForm');
    els.productDialogTitle = $('#productDialogTitle');
    els.productId = $('#productId');
    els.productSku = $('#productSku');
    els.productName = $('#productName');
    els.productCost = $('#productCost');
    els.productPrice = $('#productPrice');
    els.productStock = $('#productStock');
    els.productMinStock = $('#productMinStock');
    els.productChannel = $('#productChannel');
    els.productCompetition = $('#productCompetition');
    els.productCompetitionUrl = $('#productCompetitionUrl');
    els.competitionSearchBtn = $('#competitionSearchBtn');
    els.productPriceWarning = $('#productPriceWarning');
    els.pricingPreview = $('#pricingPreview');
    els.channelFloors = $('#channelFloors');
    els.productFormError = $('#productFormError');

    els.marketDialog = $('#marketDialog');
    els.marketForm = $('#marketForm');
    els.marketDialogTitle = $('#marketDialogTitle');
    els.marketDialogSub = $('#marketDialogSub');
    els.marketId = $('#marketId');
    els.marketAccount = $('#marketAccount');
    els.marketEnvironment = $('#marketEnvironment');
    els.marketClientId = $('#marketClientId');
    els.marketClientSecret = $('#marketClientSecret');
    els.marketAccessToken = $('#marketAccessToken');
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
    els.importSheetBtn = $('#importSheetBtn');
    els.importSheetError = $('#importSheetError');
    els.chooseBackupBtn = $('#chooseBackupBtn');
    els.supabaseUrl = $('#supabaseUrl');
    els.supabaseAnonKey = $('#supabaseAnonKey');
    els.testSupabaseBtn = $('#testSupabaseBtn');
    els.pushSupabaseBtn = $('#pushSupabaseBtn');
    els.pullSupabaseBtn = $('#pullSupabaseBtn');
    els.sheetSyncUrl = $('#sheetSyncUrl');
    els.saveSheetSyncBtn = $('#saveSheetSyncBtn');
    els.clearDemoBtn = $('#clearDemoBtn');
    els.demoZoneText = $('#demoZoneText');
  }

  function bootstrapInitialCatalog() {
    if (window.ERP.SupabaseSync?.config()) return false;
    if (!Array.isArray(window.THE3DIG_INITIAL_CATALOG)) return false;
    if (!Store.state || !Store.state.products.length) return false;
    if (Store.hasDemoData() !== Store.state.products.length) return false;

    Store.clearDemoData();
    const imported = Store.importProducts(window.THE3DIG_INITIAL_CATALOG, { mode: 'replace' });
    Store.saveMarketplace('mercadolivre', {
      credentials: Store.state.marketplaces.mercadolivre.credentials,
      fees: { commissionPct: 12.5, fixedFee: 6.85 }
    });

    return imported.ok;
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
    const bootstrapped = bootstrapInitialCatalog();
    cacheElements();
    populateChannelSelect();
    Sound.setEnabled(Store.state.settings.sound !== false);
    bindEvents();
    syncSoundUI();
    setTodayLabel();
    navigate(viewFromHash(), { replaceHash: true });
    renderAll();

    if (window.ERP.SupabaseSync?.config()) {
      window.ERP.SupabaseSync.autoPull().then((result) => {
        markSyncChip(result.ok);
        if (result.ok) {
          renderAll();
        }
      });

      window.ERP.SupabaseSync.startRealtime((table) => {
        if (table === 'products') {
          window.ERP.SupabaseSync.autoPull().then((result) => {
            markSyncChip(result.ok);
            if (result.ok) renderAll();
          });
        } else {
          renderAll();
        }
      });
    }

    if (bootstrapped) {
      Toast.success(
        'Catálogo real carregado',
        '46 produtos da aba Mercado Livre substituíram os dados fictícios da v1.0.'
      );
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

      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (els.updateAppBtn) els.updateAppBtn.hidden = true;
        window.location.reload();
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
      if (window.ERP.SupabaseSync?.config()) {
        window.ERP.SupabaseSync.autoPull().then((result) => {
          markSyncChip(result.ok);
          if (result.ok) renderAll();
        });
      }
      if (currentView === 'dashboard') {
        renderChrome();
        renderDashboard();
      }
    }, 60000);
  }

  function viewFromHash() {
    const raw = String(location.hash || '').replace(/^#\/?/, '').trim().toLowerCase();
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

  function populateChannelSelect() {
    if (!els.productChannel) return;
    els.productChannel.innerHTML = MARKETPLACES.map((market) => (
      `<option value="${market.id}">${escapeText(market.name)}</option>`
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
    if (location.hash !== hash) {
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

    els.productForm.addEventListener('input', (event) => {
      if (event.target.matches('input, select')) {
        event.target.classList.remove('is-invalid');
        event.target.removeAttribute('aria-invalid');
        els.productFormError.textContent = '';
      }
      renderPricingPreview();
    });

    els.productForm.addEventListener('change', () => {
      renderPricingPreview();
    });

    els.marketForm.addEventListener('input', () => {
      els.marketFormError.textContent = '';
    });

    els.productSearch.addEventListener('input', () => {
      searchQuery = els.productSearch.value;
      activeChannelFilter = null;
      renderProducts();
    });

    els.importFile.addEventListener('change', handleImportFile);
    els.sheetFile.addEventListener('change', handleSheetFile);

    els.sheetPaste.addEventListener('input', () => {
      pendingSheet = null;
      pendingSheetMeta = null;
      els.importSheetBtn.disabled = true;
      els.sheetPreview.hidden = true;
      els.importSheetError.textContent = '';
      els.sheetFileName.textContent = '';
    });

    [els.productDialog, els.marketDialog, els.importDialog].forEach((dialog) => {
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

    if (target.closest('#applySuggestedBtn')) {
      handleApplySuggested();
      return;
    }

    if (target.closest('#competitionSearchBtn')) {
      handleCompetitionSearch();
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

  function handleStockStep(productId, step) {
    const input = stockInputFor(productId);
    const current = input ? Number(input.value) : 0;
    const next = Math.max(0, (Number.isFinite(current) ? current : 0) + step);
    if (input) input.value = String(next);
    applyStock(productId, next);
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
    if (!window.ERP.SupabaseSync?.config()) return;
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
  }

  function renderChrome() {
    const low = Store.lowStock();
    const issues = Store.catalogIssues();

    if (els.reviewBell) {
      const pending = issues.missingCost.length + issues.belowFloor.length;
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
      if (metrics.belowFloor) issues.push(`${metrics.belowFloor} abaixo do piso`);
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

    if (!result.ok && result.blocked) {
      Sound.alarm();
      Toast.danger(
        'Venda bloqueada pelo piso de 20%',
        `${result.product.name} no ${result.channelName}: preço ${utils.formatMoney(result.price)}, mas o piso seguro é ${utils.formatMoney(result.floor)}. Ajuste o preço para vender com margem.`,
        7200
      );
      navigate('products');
      renderAll();
      window.setTimeout(() => flashProductRow(result.product.id), 60);
      return;
    }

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
    const ordered = [
      ...issues.missingCost,
      ...issues.belowFloor
    ].filter((product, index, list) => (
      list.findIndex((item) => item.id === product.id) === index
    ));

    if (!ordered.length) {
      Toast.success('Catálogo conferido', 'Não há custo ausente nem preço abaixo do piso.');
      return;
    }

    searchQuery = '';
    els.productSearch.value = '';
    renderProducts();

    const product = ordered[0];
    openProductDialog(product.id, { tab: 'pricing' });

    if (!(Number(product.cost) > 0)) {
      setProductTab('basic');
      window.setTimeout(() => els.productCost.focus(), 80);
      Toast.warning(
        'Custo ausente',
        `${product.sku} · ${product.name}. Informe o custo real antes de usar o piso de margem.`,
        7000
      );
    } else {
      Toast.warning(
        'Preço abaixo do piso',
        `${product.sku} · ${product.name}. Ajuste o preço ou a concorrência para atingir pelo menos 20%.`,
        7000
      );
    }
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
        const below = issues.belowFloor.length;
        const zero = issues.zeroStock.length;
        const pieces = [];
        if (missing) pieces.push(`${plural(missing, 'produto sem custo', 'produtos sem custo')}`);
        if (below) pieces.push(`${plural(below, 'preço abaixo do piso', 'preços abaixo do piso')}`);
        if (zero) pieces.push(`${plural(zero, 'produto com estoque zero', 'produtos com estoque zero')}`);
        els.catalogReviewText.textContent = `${pieces.join(' · ')}. Você pode corrigir manualmente cada cadastro.`;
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
        <tr>
          <td colspan="6" class="table-empty">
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
      const pricing = Store.pricingForProduct(product);
      const suggestion = pricing.suggestion;
      const suggested = suggestion.available ? suggestion.price : null;
      const anchor = pricing.anchor;
      const market = MARKETPLACES.find((item) => item.id === pricing.channel);
      const channelShort = market ? market.short : '—';
      const margin = pricing.current;
      const marginTone = margin.marginOk ? 'ok' : 'bad';
      const floorLabel = pricing.floorPossible ? utils.formatMoney(pricing.floor) : '—';
      const priceTitle = pricing.belowFloor
        ? `Preço abaixo do piso de ${floorLabel} no ${pricing.channelName}`
        : `Margem líquida de ${utils.formatNumber(margin.marginPct)}% no ${pricing.channelName}`;
      const suggestDetail = anchor
        ? `De ${utils.formatMoney(anchor.fullPrice)} · -${utils.formatNumber(anchor.discountPct)}%`
        : (product.competitionPrice ? 'Ajuste no piso' : 'Informe a concorrência');
      const missingCostBadge = !(Number(product.cost) > 0)
        ? '<span class="issue-badge cost">Custo pendente</span>'
        : '';

      return `
        <tr data-product-id="${utils.escapeHtml(product.id)}">
          <td>
            <div class="prod-cell">
              <span class="prod-avatar" style="--h:${hue}">${utils.escapeHtml(utils.initials(product.name))}</span>
              <div class="prod-info">
                <strong title="${utils.escapeHtml(product.name)}">${utils.escapeHtml(product.name)}</strong>
                <span>SKU ${utils.escapeHtml(product.sku)} · ${utils.escapeHtml(channelShort)} · margem ${utils.formatNumber(margin.marginPct)}%</span>
                ${missingCostBadge}
              </div>
            </div>
          </td>
          <td class="num col-cost">${utils.formatMoney(product.cost || 0)}</td>
          <td>
            <div class="price-summary ${pricing.belowFloor ? 'is-below' : ''}" title="${utils.escapeHtml(priceTitle)}">
              <strong>${utils.formatMoney(product.price)}</strong>
              <span class="price-meta">piso ${floorLabel} · <em class="${marginTone}">${utils.formatNumber(margin.marginPct)}%</em></span>
              ${pricing.belowFloor ? '<span class="price-alert">Abaixo do piso de 20%</span>' : ''}
            </div>
          </td>
          <td class="col-suggest">
            <div class="suggest-summary">
              <strong>${suggested != null ? utils.formatMoney(suggested) : '—'}</strong>
              <span>${utils.escapeHtml(suggestDetail)}</span>
            </div>
          </td>
          <td class="col-stock">
            <div class="stock-editor">
              <button type="button" class="stock-step" data-stock-step="-1" data-stock-id="${utils.escapeHtml(product.id)}" aria-label="Diminuir estoque de ${utils.escapeHtml(product.name)}">−</button>
              <input class="stock-input" type="number" min="0" step="1" inputmode="numeric" value="${stockQty}" data-stock-input="${utils.escapeHtml(product.id)}" aria-label="Estoque de ${utils.escapeHtml(product.name)}">
              <button type="button" class="stock-step" data-stock-step="1" data-stock-id="${utils.escapeHtml(product.id)}" aria-label="Aumentar estoque de ${utils.escapeHtml(product.name)}">+</button>
            </div>
            <span class="stock-badge ${tone}">${stockLabel}</span>
          </td>
          <td>
            <div class="row-actions">
              <button type="button" class="icon-btn" data-price-product="${utils.escapeHtml(product.id)}" title="Precificação e concorrência" aria-label="Precificar ${utils.escapeHtml(product.name)}">
                <svg class="icon"><use href="#i-tag"/></svg>
              </button>
              <button type="button" class="icon-btn" data-edit-product="${utils.escapeHtml(product.id)}" title="Editar produto" aria-label="Editar ${utils.escapeHtml(product.name)}">
                <svg class="icon"><use href="#i-pencil"/></svg>
              </button>
              <button type="button" class="icon-btn danger" data-delete-product="${utils.escapeHtml(product.id)}" title="Excluir produto" aria-label="Excluir ${utils.escapeHtml(product.name)}">
                <svg class="icon"><use href="#i-trash"/></svg>
              </button>
            </div>
          </td>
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
      els.productPrice,
      els.productStock,
      els.productMinStock,
      els.productCompetition
    ].forEach((input) => {
      input.classList.remove('is-invalid');
      input.removeAttribute('aria-invalid');
    });
    els.productPriceWarning.hidden = true;
    els.productPriceWarning.textContent = '';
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
      els.productPrice.value = product.price.toFixed(2).replace('.', ',');
      els.productStock.value = String(product.stock);
      els.productMinStock.value = String(product.minStock);
      els.productChannel.value = product.channel || 'mercadolivre';
      els.productCompetition.value = product.competitionPrice
        ? product.competitionPrice.toFixed(2).replace('.', ',')
        : '';
      els.productCompetitionUrl.value = product.competitionUrl || '';
    } else {
      els.productChannel.value = 'mercadolivre';
      els.productCost.value = '';
      els.productStock.value = '0';
      els.productMinStock.value = '0';
      els.productCompetition.value = '';
      els.productCompetitionUrl.value = '';
    }

    setProductTab(opts.tab === 'pricing' ? 'pricing' : 'basic');
    renderPricingPreview();
    els.productDialogTitle.textContent = product ? 'Editar produto' : 'Novo produto';
    els.productDialog.showModal();
    window.setTimeout(() => {
      if (opts.tab === 'pricing') {
        els.productCompetition.focus();
      } else {
        els.productSku.focus();
        if (!product) els.productSku.select();
      }
    }, 40);
  }

  function productFromForm() {
    const cost = utils.parseMoney(els.productCost.value);
    const price = utils.parseMoney(els.productPrice.value);
    const competition = utils.parseMoney(els.productCompetition.value);
    return {
      id: els.productId.value,
      sku: els.productSku.value,
      name: els.productName.value,
      cost: Number.isFinite(cost) ? Math.max(0, cost) : 0,
      price: Number.isFinite(price) ? Math.max(0, price) : 0,
      competitionPrice: Number.isFinite(competition) && competition > 0 ? competition : null,
      competitionUrl: els.productCompetitionUrl.value,
      channel: els.productChannel.value || 'mercadolivre'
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

  function renderChannelFloors(pricing) {
    if (!els.channelFloors) return;
    const draftPrice = utils.parseMoney(els.productPrice.value);
    const salePrice = Number.isFinite(draftPrice) ? draftPrice : pricing.current.price;

    els.channelFloors.innerHTML = `
      <p class="channel-floors-title">Valor real da venda por canal</p>
      <div class="floor-grid channel-real-grid">
        ${pricing.channels.map((channel) => {
          const active = channel.id === pricing.channel;
          const market = MARKETPLACES.find((item) => item.id === channel.id);
          const margin = Store.priceMargin(salePrice, productFromForm().cost, channel.id);
          const below = !margin.marginOk;
          return `
            <div class="floor-item channel-real-item ${active ? 'is-active' : ''} ${below ? 'is-below' : ''}">
              <div class="channel-real-head">
                ${marketplaceLogo(market, 'compact')}
              </div>
              <span class="floor-value">Venda ${utils.formatMoney(salePrice)}</span>
              <span class="floor-fee">Taxas ${utils.formatMoney(margin.totalFees)}</span>
              <strong class="floor-profit ${below ? 'bad' : 'ok'}">Lucro ${utils.formatMoney(margin.net)}</strong>
              <em class="floor-margin ${below ? 'bad' : 'ok'}">${utils.formatNumber(margin.marginPct)}% líquido</em>
              <span class="floor-fee">Piso ${channel.possible ? utils.formatMoney(channel.floor) : '—'}</span>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  function renderPricingPreview() {
    if (!els.pricingPreview || !els.productChannel) return;
    const draft = productFromForm();
    const pricing = Store.pricingForProduct(draft);
    const margin = pricing.current;
    const suggestion = pricing.suggestion;
    const suggested = suggestion.available ? suggestion.price : null;
    const suggestedMargin = pricing.suggestedMargin;
    const anchor = pricing.anchor;
    const parsedPrice = utils.parseMoney(els.productPrice.value);
    const hasPrice = Number.isFinite(parsedPrice) && parsedPrice > 0;
    const below = hasPrice && pricing.belowFloor;
    const impossible = !pricing.floorPossible;
    const statusLabel = impossible
      ? 'Taxas inviáveis'
      : !hasPrice
        ? 'Informe o preço'
        : below
          ? 'Abaixo do piso'
          : 'Dentro do piso';
    const statusTone = impossible || below ? 'red' : !hasPrice ? 'gray' : 'green';

    els.productPriceWarning.hidden = !below && !impossible;
    if (impossible) {
      els.productPriceWarning.textContent = 'As taxas do canal não permitem uma margem de 20%. Reduza a comissão ou a tarifa fixa.';
    } else if (below) {
      els.productPriceWarning.textContent = `Atenção: o preço de venda está abaixo do piso de 20% no ${pricing.channelName}. Vendas abaixo de ${utils.formatMoney(pricing.floor)} serão bloqueadas.`;
    } else {
      els.productPriceWarning.textContent = '';
    }

    let suggestionNote = 'Informe a concorrência para calcular';
    if (suggestion.available) {
      if (suggestion.reason === 'competition') suggestionNote = 'logo abaixo da concorrência';
      else if (suggestion.reason === 'competition-below-floor') suggestionNote = 'concorrência abaixo do seu piso';
      else suggestionNote = 'ajustado ao piso de 20%';
    }

    els.pricingPreview.innerHTML = `
      <div class="pricing-preview-head">
        <div>
          <p class="pricing-preview-title">Precificação no ${escapeText(pricing.channelName)}</p>
          <p class="pricing-preview-sub">Comissão ${utils.formatNumber(pricing.floorInfo.commissionPct)}% + tarifa ${utils.formatMoney(pricing.floorInfo.fixedFee)} por unidade</p>
        </div>
        <span class="status-pill tone-${statusTone}">
          <span class="dot"></span>
          ${statusLabel}
        </span>
      </div>

      <div class="pricing-metrics">
        <div class="pricing-metric">
          <span>Piso de 20%</span>
          <strong>${pricing.floorPossible ? utils.formatMoney(pricing.floor) : 'Impossível'}</strong>
          <em>preço mínimo seguro</em>
        </div>
        <div class="pricing-metric">
          <span>Margem no preço atual</span>
          <strong class="${margin.marginOk ? 'ok' : 'bad'}">${utils.formatMoney(margin.net)}</strong>
          <em class="${margin.marginOk ? 'ok' : 'bad'}">${utils.formatNumber(margin.marginPct)}% líquido</em>
        </div>
        <div class="pricing-metric">
          <span>Preço sugerido</span>
          <strong>${suggested != null ? utils.formatMoney(suggested) : '—'}</strong>
          <em>${escapeText(suggestionNote)}</em>
        </div>
        <div class="pricing-metric">
          <span>Margem no sugerido</span>
          <strong class="${suggestedMargin && suggestedMargin.marginOk ? 'ok' : ''}">${suggestedMargin ? utils.formatMoney(suggestedMargin.net) : '—'}</strong>
          <em>${suggestedMargin ? `${utils.formatNumber(suggestedMargin.marginPct)}% líquido` : 'sem concorrência'}</em>
        </div>
      </div>

      ${anchor ? `
        <div class="anchor-preview">
          <div class="anchor-de">
            <span>De</span>
            <strong><s>${utils.formatMoney(anchor.fullPrice)}</s></strong>
          </div>
          <div class="anchor-por">
            <span>Por</span>
            <strong>${utils.formatMoney(anchor.por)}</strong>
          </div>
          <div class="anchor-off">
            <span>Desconto</span>
            <strong>-${utils.formatNumber(anchor.discountPct)}%</strong>
            <em>${utils.formatMoney(anchor.discount)}</em>
          </div>
        </div>
      ` : '<p class="anchor-empty">Informe o preço da concorrência para calcular o preço sugerido e a âncora De/Por.</p>'}

      ${suggestion.reason === 'competition-below-floor' ? `
        <p class="pricing-note danger">
          A concorrência está abaixo do seu piso de 20%. Para não perder margem, o sugerido foi elevado ao piso mínimo.
        </p>
      ` : ''}

      ${suggested != null ? `
        <button type="button" class="btn btn-soft btn-sm" id="applySuggestedBtn">
          <svg class="icon"><use href="#i-check"/></svg>
          Aplicar preço sugerido de ${utils.formatMoney(suggested)}
        </button>
      ` : ''}
    `;

    renderChannelFloors(pricing);
  }

  function handleCompetitionSearch() {
    const name = els.productName.value.trim();
    if (!name) {
      Toast.warning('Informe o nome do produto', 'O nome é usado para montar a busca da concorrência.');
      els.productName.focus();
      setProductTab('basic');
      return;
    }

    const url = `https://www.google.com/search?tbm=shop&q=${encodeURIComponent(name)}`;
    window.open(url, '_blank', 'noopener');
    Toast.info(
      'Busca aberta',
      'Compare os anúncios equivalentes e cole o menor preço no campo de concorrência.'
    );
  }

  function handleApplySuggested() {
    const pricing = Store.pricingForProduct(productFromForm());
    if (!pricing.suggestion.available) {
      Toast.warning('Sem preço de concorrência', 'Preencha o preço da concorrência para calcular o preço sugerido.');
      els.productCompetition.focus();
      return;
    }
    els.productPrice.value = pricing.suggestion.price.toFixed(2).replace('.', ',');
    els.productPrice.classList.remove('is-invalid');
    renderPricingPreview();
    Toast.info(
      'Preço sugerido aplicado',
      `${utils.formatMoney(pricing.suggestion.price)} · margem de ${utils.formatNumber(pricing.suggestedMargin.marginPct)}% no ${pricing.channelName}.`
    );
  }

  function handleProductSubmit(event) {
    event.preventDefault();
    clearProductErrors();

    const stockText = els.productStock.value.trim();
    const minStockText = els.productMinStock.value.trim();
    const costText = els.productCost.value.trim();
    const competitionText = els.productCompetition.value.trim();

    const result = Store.saveProduct({
      id: els.productId.value,
      sku: els.productSku.value,
      name: els.productName.value,
      cost: costText === '' ? 0 : utils.parseMoney(costText),
      price: utils.parseMoney(els.productPrice.value),
      stock: utils.hasDigits(stockText) ? Number(stockText) : NaN,
      minStock: minStockText === '' ? 0 : (utils.hasDigits(minStockText) ? Number(minStockText) : NaN),
      competitionPrice: competitionText === '' ? null : utils.parseMoney(competitionText),
      competitionUrl: els.productCompetitionUrl.value,
      channel: els.productChannel.value
    });

    if (!result.ok) {
      const fieldMap = {
        sku: els.productSku,
        name: els.productName,
        cost: els.productCost,
        price: els.productPrice,
        stock: els.productStock,
        minStock: els.productMinStock,
        competitionPrice: els.productCompetition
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

      if (firstInvalid) {
        if (result.errors.competitionPrice) setProductTab('pricing');
        firstInvalid.focus();
      }
      return;
    }

    els.productDialog.close();

    if (result.warning) {
      Toast.warning(
        'Produto salvo com alerta',
        `${result.product.name}: preço abaixo do piso de ${utils.formatMoney(result.warning.floor)} no ${result.warning.channel}. Vendas abaixo desse valor serão bloqueadas.`
      );
    } else {
      Toast.success(
        result.created ? 'Produto cadastrado' : 'Produto atualizado',
        `${result.product.name} · ${utils.formatMoney(result.product.price)} · margem ${utils.formatNumber(result.pricing.current.marginPct)}%`
      );
    }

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
    const url = els.supabaseUrl.value.trim().replace(/\/$/, '');
    const key = els.supabaseAnonKey.value.trim();
    if (url && !/^https:\/\/[^\s]+\.supabase\.co$/i.test(url)) {
      Toast.warning('URL inválida', 'Use a Project URL no formato https://xxxxx.supabase.co');
      els.supabaseUrl.focus();
      return false;
    }
    if ((url && !key) || (!url && key)) {
      Toast.warning('Configuração incompleta', 'Informe a Project URL e a anon/publishable key juntas.');
      return false;
    }
    Store.setSupabaseConfig(url, key);
    return true;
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
      'Buscar os produtos do Supabase e substituir o catálogo local?\n\nProdutos cadastrados no ERP que não existem no banco serão removidos do catálogo local.'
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

  function openImportDialog() {
    pendingSheet = null;
    if (els.sheetSyncUrl) {
      els.sheetSyncUrl.value = Store.state.settings.sheetSyncUrl || '';
    }
    if (els.supabaseUrl) {
      els.supabaseUrl.value = Store.state.settings.supabaseUrl || '';
      els.supabaseAnonKey.value = Store.state.settings.supabaseAnonKey || '';
    }
    pendingSheetMeta = null;
    els.sheetPaste.value = '';
    els.sheetFileName.textContent = '';
    els.sheetFile.value = '';
    els.importSheetError.textContent = '';
    els.sheetPreview.hidden = true;
    els.sheetPreview.innerHTML = '';
    els.importSheetBtn.disabled = true;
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
      els.sheetPaste.value = String(reader.result || '');
      handleParseSheet();
    };
    reader.onerror = () => {
      Toast.danger('Falha ao ler o arquivo', 'Não foi possível abrir o CSV selecionado.');
    };
    reader.readAsText(file);
  }

  function handleParseSheet() {
    els.importSheetError.textContent = '';
    els.sheetPreview.hidden = true;
    pendingSheet = null;
    pendingSheetMeta = null;
    els.importSheetBtn.disabled = true;

    try {
      const result = Importer.parse(els.sheetPaste.value);
      pendingSheet = result.products;
      pendingSheetMeta = result;

      if (!result.products.length) {
        els.importSheetError.textContent = 'Nenhum produto válido foi encontrado. Confira o cabeçalho e as linhas da planilha.';
        return;
      }

      renderSheetPreview(result);
      els.importSheetBtn.disabled = false;
    } catch (error) {
      els.importSheetError.textContent = error.message || 'Não foi possível analisar a planilha.';
    }
  }

  function renderSheetPreview(result) {
    const previewRows = result.products.slice(0, 5).map((product) => {
      const price = product.price != null
        ? product.price
        : Store.recommendedPriceFor(product, product.channel);
      return `
        <tr>
          <td>${escapeText(product.name)}</td>
          <td class="mono">${escapeText(product.sku)}</td>
          <td class="num">${utils.formatMoney(product.cost)}</td>
          <td class="num">${utils.formatNumber(product.stock)}</td>
          <td class="num">${utils.formatMoney(price)}</td>
        </tr>
      `;
    }).join('');

    const warnings = result.warnings.slice(0, 4).map((warning) => `<li>${escapeText(warning)}</li>`).join('');
    const skipped = result.skipped.slice(0, 4).map((item) => `<li>Linha ${item.line}: ${escapeText(item.reason)}</li>`).join('');
    const extra = result.products.length > 5
      ? `<p class="muted small">Mostrando 5 de ${result.products.length} produtos.</p>`
      : '';

    els.sheetPreview.innerHTML = `
      <div class="preview-head">
        <div>
          <strong>Prévia da importação</strong>
          <p>Separador detectado: ${escapeText(result.delimiter)}. Cabeçalho ${result.headerDetected ? 'reconhecido' : 'não encontrado (usei a ordem nome, SKU, custo, estoque).'}</p>
        </div>
        <span class="count-pill soft">${result.products.length} válidos</span>
      </div>
      <div class="preview-table-wrap">
        <table class="preview-table">
          <thead>
            <tr>
              <th>Produto</th>
              <th>SKU</th>
              <th class="num">Custo</th>
              <th class="num">Estoque</th>
              <th class="num">Venda</th>
            </tr>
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

  function renderMarketplaces() {
    const connected = Store.connectedCount();
    els.marketSummary.textContent = `${connected} de ${MARKETPLACES.length} canais conectados via API.`;

    els.marketGrid.innerHTML = MARKETPLACES.map((market) => {
      const config = Store.state.marketplaces[market.id];
      const status = Store.marketplaceStatus(market.id);
      const credentials = config.credentials;
      const fees = config.fees || { commissionPct: 0, fixedFee: 0 };

      const maskedId = credentials.clientId
        ? `•••• ${utils.escapeHtml(credentials.clientId.slice(-4))}`
        : 'Não informado';
      const account = credentials.account
        ? utils.escapeHtml(credentials.account)
        : 'Sem apelido';
      const environment = credentials.environment === 'sandbox' ? 'Sandbox' : 'Produção';
      const lastSync = config.lastSync
        ? (utils.dateKey(config.lastSync) === utils.dateKey(new Date())
            ? `Hoje, ${utils.formatTime(config.lastSync)}`
            : utils.formatDateTime(config.lastSync))
        : 'Nunca';
      const connectedNow = status.key === 'connected';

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
              <dd>${account}</dd>
            </div>
            <div>
              <dt>Ambiente</dt>
              <dd>${environment}</dd>
            </div>
            <div>
              <dt>Client ID</dt>
              <dd class="mono ${credentials.clientId ? '' : 'muted-value'}">${maskedId}</dd>
            </div>
            <div>
              <dt>Última sync</dt>
              <dd class="${config.lastSync ? '' : 'muted-value'}">${lastSync}</dd>
            </div>
            <div class="full">
              <dt>Taxas do canal</dt>
              <dd class="market-fee-value">Comissão ${utils.formatNumber(fees.commissionPct)}% · Tarifa ${utils.formatMoney(fees.fixedFee)}/un.</dd>
            </div>
          </dl>

          <footer class="market-foot">
            <button type="button" class="btn btn-ghost btn-sm" data-market-open="${market.id}">
              <svg class="icon"><use href="#i-sliders"/></svg>
              Configurar
            </button>
            <button type="button" class="btn btn-soft btn-sm" data-market-sync="${market.id}" ${connectedNow ? '' : 'disabled'}>
              <svg class="icon"><use href="#i-refresh"/></svg>
              Sincronizar
            </button>
            <label class="switch" title="${config.enabled ? 'Pausar integração' : 'Ativar integração'}">
              <input type="checkbox" data-market-toggle="${market.id}" ${config.enabled ? 'checked' : ''} aria-label="Ativar ${escapeText(market.name)}">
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

  function openMarketDialog(marketId, options) {
    const market = MARKETPLACES.find((item) => item.id === marketId);
    if (!market) return;
    const config = Store.state.marketplaces[marketId];
    const credentials = config.credentials;
    const opts = options || {};

    els.marketFormError.textContent = '';
    els.marketId.value = marketId;
    els.marketDialogTitle.textContent = market.name;
    els.marketDialogSub.textContent = `${market.description}. Configure as taxas reais e, se quiser, as chaves da API.`;
    els.marketCommission.value = String((config.fees || {}).commissionPct || 0).replace('.', ',');
    els.marketFixedFee.value = String((config.fees || {}).fixedFee || 0).replace('.', ',');
    els.marketAccount.value = credentials.account;
    els.marketEnvironment.value = credentials.environment;
    els.marketClientId.value = credentials.clientId;
    els.marketClientSecret.value = credentials.clientSecret;
    els.marketAccessToken.value = credentials.accessToken;
    els.clearMarketBtn.hidden = !(credentials.clientId || credentials.clientSecret || credentials.accessToken);

    els.marketDialog.showModal();
    window.setTimeout(() => {
      const shouldFocusCredentials = opts.focusCredentials && !credentials.clientId;
      (shouldFocusCredentials ? els.marketClientId : els.marketAccount).focus();
    }, 40);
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
        `${market.name} não tem a API oficial autenticada. Salvar chaves não ativa o canal.`
      );
      return;
    }

    const result = Store.setMarketplaceEnabled(marketId, wantsEnabled);
    if (!result.ok) {
      input.checked = !wantsEnabled;
      Toast.warning('Não foi possível alterar', 'Verifique as credenciais do canal.');
      return;
    }

    renderAll();
    Toast.success(
      wantsEnabled ? 'Canal retomado' : 'Canal pausado',
      wantsEnabled
        ? `${market.name} voltou a sincronizar pela API conectada.`
        : `${market.name} foi pausado, sem perder as chaves.`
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

    const credentials = {
      account: els.marketAccount.value,
      environment: els.marketEnvironment.value,
      clientId: els.marketClientId.value,
      clientSecret: els.marketClientSecret.value,
      accessToken: els.marketAccessToken.value
    };

    const result = Store.saveMarketplace(marketId, {
      credentials,
      fees: { commissionPct: commission, fixedFee }
    });

    if (!result.ok) {
      els.marketFormError.textContent = result.error || 'Não foi possível salvar as configurações.';
      return;
    }

    els.marketDialog.close();
    renderAll();
    queueAutoSync();

    if (result.full) {
      Toast.info(
        'Chaves e taxas salvas',
        `${market.name} continua como integração pendente: a API oficial ainda não foi autenticada nem validada.`
      );
    } else if (result.hasAny) {
      Toast.warning(
        'Taxas salvas',
        'As credenciais estão incompletas e o canal continua sem conexão com a API oficial.'
      );
    } else {
      Toast.success(
        'Taxas salvas',
        `${market.name}: comissão de ${utils.formatNumber(commission)}% + ${utils.formatMoney(fixedFee)} por unidade.`
      );
    }
  }

  function handleClearMarket() {
    const marketId = els.marketId.value;
    const market = MARKETPLACES.find((item) => item.id === marketId);
    if (!market) return;

    const confirmed = window.confirm(
      `Remover as chaves de ${market.name}?\n\nO canal será desconectado deste navegador.`
    );
    if (!confirmed) return;

    Store.clearMarketplaceCredentials(marketId);
    els.marketDialog.close();
    renderAll();
    Toast.info('Chaves removidas', `${market.name} foi desconectado deste navegador.`);
  }

  function handleMarketSync(marketId, button) {
    const market = MARKETPLACES.find((item) => item.id === marketId);
    if (!market) return;

    const status = Store.marketplaceStatus(marketId);
    if (status.key !== 'connected') {
      Toast.warning(
        'Canal não conectado',
        `Configure as chaves e ative ${market.name} antes de sincronizar.`
      );
      return;
    }

    button.disabled = true;
    button.classList.add('is-syncing');
    button.innerHTML = `<svg class="icon"><use href="#i-refresh"/></svg> Sincronizando…`;

    window.setTimeout(() => {
      const result = Store.syncMarketplace(marketId);
      renderAll();

      if (result.ok) {
        Toast.success(`${market.name} sincronizado`, 'Catálogo e pedidos atualizados (simulação).');
      } else {
        Toast.warning('Não foi possível sincronizar', 'Ative o canal e tente novamente.');
      }
    }, 800);
  }

  init();
})();
