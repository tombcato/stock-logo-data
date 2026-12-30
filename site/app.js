/* global window, document, IntersectionObserver, URLSearchParams, location, history */
(function () {
  'use strict';

  var PAGE_SIZE = 120;
  var LOGO_BASE =
    (document.querySelector('meta[name="logo-base"]') || {}).content || 'logos/';
  var CDN_LOGO_BASE = (
    (document.querySelector('meta[name="cdn-logo-base"]') || {}).content || ''
  ).trim();
  if (CDN_LOGO_BASE && CDN_LOGO_BASE.charAt(CDN_LOGO_BASE.length - 1) !== '/') {
    CDN_LOGO_BASE += '/';
  }
  var ICON_DOWNLOAD =
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" aria-hidden="true"><path d="M12 4v11m0 0 4-4m-4 4-4-4M5 19h14" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var ICON_COPY =
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" stroke="currentColor" stroke-width="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  var MARKET_LABELS = {
    SH: '沪市',
    SZ: '深市',
    BJ: '北交所',
    HK: '港股',
    US: '美股',
    CRYPTO: '加密货币',
  };
  var TABS = [
    { id: 'ALL', label: '全部' },
    { id: 'SH', label: '沪市' },
    { id: 'SZ', label: '深市' },
    { id: 'BJ', label: '北交所' },
    { id: 'HK', label: '港股' },
    { id: 'US', label: '美股' },
    { id: 'CRYPTO', label: '加密货币' },
  ];
  var HOT_SEARCHES = [
    { label: '贵州茅台', q: '600519' },
    { label: '平安银行', q: '000001' },
    { label: '腾讯控股', q: '00700' },
    { label: 'Apple', q: 'AAPL' },
    { label: 'NVIDIA', q: 'NVDA' },
    { label: '比特币', q: 'BTC' },
    { label: 'Ethereum', q: 'ETH' },
    { label: '阿里巴巴', q: 'BABA' },
  ];
  var HISTORY_KEY = 'stock-logo-search-history';
  var MAX_HISTORY = 8;
  var THEME_KEY = 'stock-logo-theme';
  var THEME_MODES = ['system', 'light', 'dark'];
  var THEME_LABELS = { system: '跟随系统', light: '浅色', dark: '深色' };
  var THEME_ICONS = {
    system:
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="2"/><path d="M12 3.5a8.5 8.5 0 0 1 0 17Z" fill="currentColor"/></svg>',
    light:
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="4.2" stroke="currentColor" stroke-width="2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    dark:
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" aria-hidden="true"><path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5a8.5 8.5 0 1 0 10.7 10.7Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
  };

  var input = document.getElementById('q');
  var clearBtn = document.getElementById('clear');
  var tabsEl = document.getElementById('tabs');
  var gridEl = document.getElementById('grid');
  var emptyEl = document.getElementById('empty');
  var emptySuggestEl = document.getElementById('empty-suggest');
  var generatedEl = document.getElementById('generated');
  var sentinel = document.getElementById('sentinel');
  var searchPanel = document.getElementById('search-panel');
  var historyGroup = document.getElementById('history-group');
  var historyChips = document.getElementById('history-chips');
  var hotChips = document.getElementById('hot-chips');
  var clearHistoryBtn = document.getElementById('clear-history');
  var themeToggle = document.getElementById('theme-toggle');
  var themeMode = 'system';
  var darkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function readThemeMode() {
    try {
      var stored = localStorage.getItem(THEME_KEY);
      return THEME_MODES.indexOf(stored) === -1 ? 'system' : stored;
    } catch (e) {
      return 'system';
    }
  }

  function applyTheme(mode, persist) {
    themeMode = THEME_MODES.indexOf(mode) === -1 ? 'system' : mode;
    var dark = themeMode === 'dark' || (themeMode === 'system' && darkQuery && darkQuery.matches);
    document.documentElement.classList.toggle('theme-dark', !!dark);
    document.documentElement.dataset.theme = themeMode;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#0b1020' : '#2563eb');
    if (persist) {
      try {
        if (themeMode === 'system') localStorage.removeItem(THEME_KEY);
        else localStorage.setItem(THEME_KEY, themeMode);
      } catch (e) {
        // 忽略存储异常
      }
    }
    if (themeToggle) {
      var label = '切换主题（当前：' + THEME_LABELS[themeMode] + '）';
      themeToggle.title = label;
      themeToggle.setAttribute('aria-label', label);
      themeToggle.dataset.themeMode = themeMode;
      themeToggle.innerHTML = THEME_ICONS[themeMode];
    }
  }

  function cycleTheme() {
    var index = THEME_MODES.indexOf(themeMode);
    applyTheme(THEME_MODES[(index + 1) % THEME_MODES.length], true);
  }

  if (themeToggle) themeToggle.addEventListener('click', cycleTheme);
  if (darkQuery) {
    var onSystemThemeChange = function () {
      if (themeMode === 'system') applyTheme('system', false);
    };
    if (darkQuery.addEventListener) darkQuery.addEventListener('change', onSystemThemeChange);
    else if (darkQuery.addListener) darkQuery.addListener(onSystemThemeChange);
  }
  applyTheme(readThemeMode(), false);

  var state = {
    all: [],
    bySymbol: Object.create(null),
    filtered: [],
    query: '',
    market: 'ALL',
    rendered: 0,
    loaded: false,
  };

  /** 归一化：小写、全角转半角、去空白，便于搜索「万科A」匹配「万 科Ａ」 */
  function normalizeText(value) {
    return String(value)
      .toLowerCase()
      .replace(/[\uff01-\uff5e]/g, function (ch) {
        return String.fromCharCode(ch.charCodeAt(0) - 0xfee0);
      })
      .replace(/\s+/g, '');
  }

  function prepareStocks(stocks) {
    return stocks.map(function (item) {
      var symbol = String(item.s);
      var name = String(item.n || symbol);
      var fullName = String(item.f || '');
      var market = String(item.m || '');
      return {
        symbol: symbol,
        market: market,
        name: name,
        fullName: fullName,
        light: item.l === 1,
        image: LOGO_BASE + encodeURIComponent(symbol) + '.png',
        haystack: normalizeText(
          [
            symbol,
            symbol.replace(/[.-]/g, ''),
            name,
            fullName,
            item.p || '',
            MARKET_LABELS[market] || market,
          ].join(' '),
        ),
      };
    });
  }

  function renderTabs() {
    var counts = { ALL: state.all.length };
    state.all.forEach(function (stock) {
      counts[stock.market] = (counts[stock.market] || 0) + 1;
    });
    tabsEl.innerHTML = '';
    TABS.forEach(function (tab) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tab' + (state.market === tab.id ? ' is-active' : '');
      btn.dataset.market = tab.id;
      btn.setAttribute('aria-pressed', state.market === tab.id ? 'true' : 'false');
      btn.appendChild(document.createTextNode(tab.label + ' '));
      var count = document.createElement('span');
      count.className = 'tab-count';
      count.textContent = String(counts[tab.id] || 0);
      btn.appendChild(count);
      tabsEl.appendChild(btn);
    });
  }

  function createCard(stock) {
    var card = document.createElement('article');
    card.className = 'card';
    card.title = stock.fullName
      ? stock.symbol + ' ' + stock.name + '（' + stock.fullName + '）'
      : stock.symbol + ' ' + stock.name;

    var actions = document.createElement('div');
    actions.className = 'card-actions';
    var downloadBtn = document.createElement('button');
    downloadBtn.type = 'button';
    downloadBtn.className = 'card-action';
    downloadBtn.dataset.action = 'download';
    downloadBtn.dataset.symbol = stock.symbol;
    downloadBtn.title = '下载图片';
    downloadBtn.setAttribute('aria-label', '下载 ' + stock.symbol + ' 图片');
    downloadBtn.innerHTML = ICON_DOWNLOAD;
    var copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'card-action';
    copyBtn.dataset.action = 'copy';
    copyBtn.dataset.symbol = stock.symbol;
    copyBtn.title = '复制图片地址';
    copyBtn.setAttribute('aria-label', '复制 ' + stock.symbol + ' 图片地址');
    copyBtn.setAttribute('aria-haspopup', 'menu');
    copyBtn.innerHTML = ICON_COPY;
    actions.appendChild(downloadBtn);
    actions.appendChild(copyBtn);
    card.appendChild(actions);

    var thumb = document.createElement('div');
    thumb.className = stock.light ? 'thumb thumb--dark' : 'thumb';
    var img = document.createElement('img');
    img.src = stock.image;
    img.alt = stock.name + ' Logo';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.addEventListener('error', function () {
      thumb.innerHTML = '';
      var fallback = document.createElement('span');
      fallback.className = 'fallback';
      fallback.textContent = stock.name.slice(0, 1) || '?';
      thumb.appendChild(fallback);
    });
    thumb.appendChild(img);

    var code = document.createElement('div');
    code.className = 'code';
    code.textContent = stock.symbol;

    var name = document.createElement('div');
    name.className = 'name';
    name.textContent = stock.name;

    card.appendChild(thumb);
    card.appendChild(code);
    card.appendChild(name);
    return card;
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function escapeMarkdown(value) {
    return String(value).replace(/([\\\[\]])/g, '\\$1');
  }

  function logoUrl(stock) {
    if (CDN_LOGO_BASE) return CDN_LOGO_BASE + encodeURIComponent(stock.symbol) + '.png';
    try {
      return new URL(stock.image, location.href).href;
    } catch (e) {
      return stock.image;
    }
  }

  function copyVariants(stock) {
    var url = logoUrl(stock);
    var name = stock.name || stock.symbol;
    return {
      url: url,
      markdown: '![' + escapeMarkdown(name) + '](' + url + ')',
      html: '<img src="' + escapeHtml(url) + '" alt="' + escapeHtml(name) + '" loading="lazy">',
    };
  }

  var toastEl = document.getElementById('toast');
  var toastTimer = null;
  function showToast(message, isError) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.classList.toggle('is-error', !!isError);
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.hidden = true;
    }, 2200);
  }

  function fallbackCopy(text) {
    var textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-1000px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    var ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (e) {
      ok = false;
    }
    textarea.remove();
    if (!ok) throw new Error('copy failed');
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).catch(function () {
        return fallbackCopy(text);
      });
    }
    return new Promise(function (resolve) {
      fallbackCopy(text);
      resolve();
    });
  }

  var copyMenu = document.getElementById('copy-menu');
  var copyMenuStock = null;
  var copyMenuAnchor = null;

  function openCopyMenu(stock, anchor) {
    if (!copyMenu) return;
    copyMenuStock = stock;
    copyMenuAnchor = anchor;
    var variants = copyVariants(stock);
    var samples = copyMenu.querySelectorAll('.copy-menu-sample');
    for (var i = 0; i < samples.length; i++) {
      samples[i].textContent = variants[samples[i].dataset.sample] || '';
    }
    copyMenu.hidden = false;
    var rect = anchor.getBoundingClientRect();
    var menuRect = copyMenu.getBoundingClientRect();
    var margin = 8;
    var left = Math.max(
      margin,
      Math.min(rect.right - menuRect.width, window.innerWidth - menuRect.width - margin),
    );
    var top = rect.bottom + 6;
    if (top + menuRect.height > window.innerHeight - margin) {
      top = Math.max(margin, rect.top - menuRect.height - 6);
    }
    copyMenu.style.left = left + 'px';
    copyMenu.style.top = top + 'px';
    var firstItem = copyMenu.querySelector('.copy-menu-item');
    if (firstItem) firstItem.focus();
  }

  function closeCopyMenu(restoreFocus) {
    if (!copyMenu || copyMenu.hidden) return;
    var anchor = copyMenuAnchor;
    var active = document.activeElement;
    var inside = active && copyMenu.contains(active);
    copyMenu.hidden = true;
    copyMenuStock = null;
    copyMenuAnchor = null;
    if (restoreFocus && anchor && inside) anchor.focus();
  }

  function downloadLogo(stock) {
    var filename = stock.symbol + '.png';
    fetch(stock.image)
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.blob();
      })
      .then(function (blob) {
        var url = URL.createObjectURL(blob);
        var link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.rel = 'noopener';
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(function () {
          URL.revokeObjectURL(url);
        }, 1500);
        showToast('已开始下载 ' + filename);
      })
      .catch(function () {
        showToast('下载失败，已在新标签打开图片', true);
        window.open(new URL(stock.image, location.href).href, '_blank', 'noopener');
      });
  }

  gridEl.addEventListener('click', function (event) {
    var btn = event.target.closest('button[data-action]');
    if (!btn) return;
    var stock = state.bySymbol[btn.dataset.symbol];
    if (!stock) return;
    event.preventDefault();
    event.stopPropagation();
    if (btn.dataset.action === 'download') {
      closeCopyMenu(false);
      downloadLogo(stock);
    } else if (btn.dataset.action === 'copy') {
      if (!copyMenu || copyMenu.hidden || copyMenuAnchor !== btn) {
        openCopyMenu(stock, btn);
      } else {
        closeCopyMenu(true);
      }
    }
  });

  if (copyMenu) {
    copyMenu.addEventListener('click', function (event) {
      var item = event.target.closest('.copy-menu-item');
      if (!item || !copyMenuStock) return;
      var stock = copyMenuStock;
      var format = item.dataset.copyFormat;
      var variants = copyVariants(stock);
      var labels = { url: 'URL', markdown: 'Markdown', html: 'HTML' };
      copyText(variants[format])
        .then(function () {
          closeCopyMenu(true);
          showToast('已复制 ' + (labels[format] || '') + ' 链接');
        })
        .catch(function () {
          closeCopyMenu(true);
          showToast('复制失败，请手动复制', true);
        });
    });
  }

  document.addEventListener('click', function (event) {
    if (!copyMenu || copyMenu.hidden) return;
    if (copyMenu.contains(event.target)) return;
    if (event.target.closest && event.target.closest('button[data-action="copy"]')) return;
    closeCopyMenu(false);
  });

  window.addEventListener(
    'scroll',
    function () {
      closeCopyMenu(false);
    },
    true,
  );
  window.addEventListener('resize', function () {
    closeCopyMenu(false);
  });

  function appendPage() {
    if (state.rendered >= state.filtered.length) return;
    var end = Math.min(state.rendered + PAGE_SIZE, state.filtered.length);
    var frag = document.createDocumentFragment();
    for (var i = state.rendered; i < end; i++) {
      frag.appendChild(createCard(state.filtered[i]));
    }
    gridEl.appendChild(frag);
    state.rendered = end;
  }

  function syncUrl() {
    try {
      var params = new URLSearchParams();
      if (state.query.trim()) params.set('q', state.query.trim());
      if (state.market !== 'ALL') params.set('m', state.market);
      var query = params.toString();
      history.replaceState(null, '', location.pathname + (query ? '?' + query : ''));
    } catch (e) {
      // file:// 等环境下忽略
    }
  }

  function loadHistory() {
    try {
      var raw = localStorage.getItem(HISTORY_KEY);
      var list = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(list)) return [];
      return list
        .filter(function (item) {
          return typeof item === 'string' && item.trim();
        })
        .slice(0, MAX_HISTORY);
    } catch (e) {
      return [];
    }
  }

  function saveHistoryList(list) {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
    } catch (e) {
      // 隐私模式或存储不可用时忽略
    }
  }

  function createChip(label, query) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'search-chip';
    btn.dataset.q = query;
    btn.textContent = label;
    return btn;
  }

  function renderSearchPanel() {
    if (hotChips) {
      hotChips.innerHTML = '';
      HOT_SEARCHES.forEach(function (item) {
        hotChips.appendChild(createChip(item.label, item.q));
      });
    }
    var history = loadHistory();
    if (historyGroup && historyChips) {
      historyGroup.hidden = history.length === 0;
      historyChips.innerHTML = '';
      history.forEach(function (term) {
        historyChips.appendChild(createChip(term, term));
      });
    }
  }

  function renderEmptySuggest() {
    if (!emptySuggestEl) return;
    emptySuggestEl.innerHTML = '';
    HOT_SEARCHES.slice(0, 6).forEach(function (item) {
      emptySuggestEl.appendChild(createChip(item.label, item.q));
    });
  }

  function updateSearchPanel() {
    if (!searchPanel) return;
    var shouldShow = document.activeElement === input && !input.value.trim();
    if (shouldShow) {
      renderSearchPanel();
      searchPanel.hidden = false;
    } else {
      searchPanel.hidden = true;
    }
  }

  function addHistory(term) {
    var value = String(term || '').trim();
    if (!value) return;
    var list = loadHistory().filter(function (item) {
      return item !== value;
    });
    list.unshift(value);
    saveHistoryList(list.slice(0, MAX_HISTORY));
    renderSearchPanel();
  }

  var filterTimer = null;
  var historyTimer = null;

  function flushFilters() {
    if (filterTimer) {
      clearTimeout(filterTimer);
      filterTimer = null;
    }
    applyFilters();
  }

  function applyQuery(q) {
    input.value = q;
    state.query = q;
    clearBtn.hidden = !q;
    if (searchPanel) searchPanel.hidden = true;
    if (historyTimer) {
      clearTimeout(historyTimer);
      historyTimer = null;
    }
    flushFilters();
    if (q) addHistory(q);
    input.focus();
  }

  function scheduleHistoryRecord() {
    if (historyTimer) clearTimeout(historyTimer);
    var value = input.value.trim();
    if (!value) {
      historyTimer = null;
      return;
    }
    historyTimer = setTimeout(function () {
      historyTimer = null;
      addHistory(input.value.trim());
    }, 1200);
  }

  function applyFilters(sync) {
    var tokens = state.query
      .trim()
      .split(/\s+/)
      .map(normalizeText)
      .filter(Boolean);
    state.filtered = state.all.filter(function (stock) {
      if (state.market !== 'ALL' && stock.market !== state.market) return false;
      for (var i = 0; i < tokens.length; i++) {
        if (stock.haystack.indexOf(tokens[i]) === -1) return false;
      }
      return true;
    });
    state.rendered = 0;
    gridEl.innerHTML = '';
    emptyEl.hidden = state.filtered.length > 0;
    if (!emptyEl.hidden) renderEmptySuggest();
    appendPage();
    if (sync !== false) syncUrl();
  }

  var observer = null;
  if ('IntersectionObserver' in window) {
    observer = new IntersectionObserver(
      function (entries) {
        if (entries.some(function (entry) { return entry.isIntersecting; })) {
          if (state.rendered < state.filtered.length) appendPage();
        }
      },
      { rootMargin: '600px 0px' },
    );
    observer.observe(sentinel);
  }

  function setMarket(market) {
    if (state.market === market) return;
    state.market = market;
    var buttons = tabsEl.querySelectorAll('.tab');
    for (var i = 0; i < buttons.length; i++) {
      var active = buttons[i].dataset.market === market;
      buttons[i].classList.toggle('is-active', active);
      buttons[i].setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    flushFilters();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  tabsEl.addEventListener('click', function (event) {
    var target = event.target.closest('.tab');
    if (target) setMarket(target.dataset.market);
  });

  input.addEventListener('focus', updateSearchPanel);
  input.addEventListener('input', function () {
    state.query = input.value;
    clearBtn.hidden = !input.value;
    if (!input.value.trim()) updateSearchPanel();
    else if (searchPanel) searchPanel.hidden = true;
    if (filterTimer) clearTimeout(filterTimer);
    filterTimer = setTimeout(function () {
      filterTimer = null;
      applyFilters();
    }, 80);
    scheduleHistoryRecord();
  });
  input.addEventListener('keydown', function (event) {
    if (event.key === 'Enter' && input.value.trim()) {
      addHistory(input.value.trim());
      if (searchPanel) searchPanel.hidden = true;
      flushFilters();
    }
  });

  function handleSearchChipClick(event) {
    if (event.target.closest && event.target.closest('#clear-history')) {
      saveHistoryList([]);
      renderSearchPanel();
      input.focus();
      return;
    }
    var chip = event.target.closest('.search-chip');
    if (chip && chip.dataset.q !== undefined) applyQuery(chip.dataset.q);
  }

  if (searchPanel) searchPanel.addEventListener('click', handleSearchChipClick);
  if (emptySuggestEl) emptySuggestEl.addEventListener('click', handleSearchChipClick);

  document.addEventListener('click', function (event) {
    if (!searchPanel || searchPanel.hidden) return;
    if (event.target.closest && event.target.closest('.search-wrap')) return;
    searchPanel.hidden = true;
  });

  function clearSearch() {
    input.value = '';
    state.query = '';
    clearBtn.hidden = true;
    flushFilters();
    input.focus();
    updateSearchPanel();
  }

  clearBtn.addEventListener('click', clearSearch);

  var copyrightDialog = document.getElementById('copyright-dialog');
  var openCopyrightBtn = document.getElementById('open-copyright');
  var closeCopyrightBtn = document.getElementById('close-copyright');
  var copyrightBody = document.getElementById('copyright-dialog-body');

  function openCopyright() {
    if (!copyrightDialog) return;
    var source = document.querySelector('.copyright');
    if (source && copyrightBody) {
      copyrightBody.innerHTML = '';
      for (var i = 0; i < source.children.length; i++) {
        var child = source.children[i];
        if (child.tagName === 'H2') continue;
        copyrightBody.appendChild(child.cloneNode(true));
      }
    }
    if (typeof copyrightDialog.showModal === 'function') {
      copyrightDialog.showModal();
    } else {
      copyrightDialog.setAttribute('open', '');
    }
    document.body.classList.add('dialog-open');
  }

  function closeCopyright() {
    if (!copyrightDialog) return;
    if (typeof copyrightDialog.close === 'function') copyrightDialog.close();
    else copyrightDialog.removeAttribute('open');
    document.body.classList.remove('dialog-open');
  }

  if (openCopyrightBtn) openCopyrightBtn.addEventListener('click', openCopyright);
  if (closeCopyrightBtn) closeCopyrightBtn.addEventListener('click', closeCopyright);
  if (copyrightDialog) {
    copyrightDialog.addEventListener('click', function (event) {
      if (event.target === copyrightDialog) closeCopyright();
    });
    copyrightDialog.addEventListener('close', function () {
      document.body.classList.remove('dialog-open');
    });
  }

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && copyMenu && !copyMenu.hidden) {
      event.preventDefault();
      closeCopyMenu(true);
      return;
    }
    if (event.key === 'Escape' && searchPanel && !searchPanel.hidden) {
      event.preventDefault();
      searchPanel.hidden = true;
      return;
    }
    if (copyrightDialog && copyrightDialog.hasAttribute('open')) return;
    var target = event.target;
    var editing =
      target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
    if (event.key === '/' && !editing) {
      event.preventDefault();
      input.focus();
      input.select();
    } else if (event.key === 'Escape' && document.activeElement === input && input.value) {
      event.preventDefault();
      clearSearch();
    }
  });

  function initFromUrl() {
    var params = new URLSearchParams(location.search);
    var q = params.get('q') || '';
    var m = params.get('m') || 'ALL';
    state.query = q;
    input.value = q;
    clearBtn.hidden = !q;
    state.market = TABS.some(function (t) { return t.id === m; }) ? m : 'ALL';
  }

  function enhanceSeo() {
    try {
      if (location.protocol !== 'http:' && location.protocol !== 'https:') return;
      var base = location.origin + location.pathname;
      var canonical = document.getElementById('canonical');
      if (canonical) canonical.setAttribute('href', base);
      var ogUrl = document.getElementById('og-url');
      if (ogUrl) ogUrl.setAttribute('content', base);
      var ogImage = document.getElementById('og-image');
      if (ogImage) {
        ogImage.setAttribute('content', new URL(ogImage.getAttribute('content'), base).href);
      }
      var twitterImage = document.getElementById('twitter-image');
      if (twitterImage) {
        twitterImage.setAttribute(
          'content',
          new URL(twitterImage.getAttribute('content'), base).href,
        );
      }
      var ld = document.getElementById('ld-json');
      if (ld) {
        ld.textContent = JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'WebSite',
          name: '股票 Logo 图鉴',
          alternateName: 'Stock Logo Gallery',
          description: '收录 A 股、港股、美股上市公司 Logo，支持按股票代码、股票简称或公司全称搜索。',
          url: base,
          inLanguage: 'zh-CN',
          potentialAction: {
            '@type': 'SearchAction',
            target: {
              '@type': 'EntryPoint',
              urlTemplate: base + '?q={search_term_string}',
            },
            'query-input': 'required name=search_term_string',
          },
        });
      }
    } catch (e) {
      // SEO 增强失败不影响页面
    }
  }

  function load() {
    initFromUrl();
    enhanceSeo();
    fetch('stocks.json', { cache: 'no-cache' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        state.all = prepareStocks(data.stocks || []);
        state.bySymbol = Object.create(null);
        state.all.forEach(function (stock) {
          state.bySymbol[stock.symbol] = stock;
        });
        state.loaded = true;
        var descMeta = document.querySelector('meta[name="description"]');
        if (descMeta) {
          descMeta.setAttribute(
            'content',
            '收录 ' +
              state.all.length +
              ' 个 A 股、港股、美股上市公司 Logo 与加密货币图标，支持按股票代码、股票简称、公司全称或币种符号搜索。',
          );
        }
        generatedEl.textContent = data.generatedAt
          ? new Date(data.generatedAt).toLocaleDateString('zh-CN')
          : '--';
        renderTabs();
        applyFilters(false);
      })
      .catch(function (error) {
        console.error(error);
        emptyEl.hidden = false;
        var title = emptyEl.querySelector('p');
        var sub = emptyEl.querySelector('.empty-sub');
        if (title) title.textContent = '数据加载失败';
        if (sub) sub.textContent = '请通过本地服务器打开（node scripts/serve-site.mjs）';
      });
  }

  load();
})();
