import {
  PRIMARY_CURRENCIES,
  FEATURED_FOREIGN_CURRENCIES,
  normalizeCbuRates,
  convertCurrency,
  parseAmountInput,
  formatNumber,
  formatConvertedAmount,
  cbuDateToIso
} from './converter.mjs';

const CBU_DIRECT_URL = 'https://cbu.uz/uz/arkhiv-kursov-valyut/json/';

const state = {
  currencies: new Map(),
  date: '',
  selectedDateIso: '',
  fromCurrency: 'USD',
  toCurrency: 'UZS',
  activeSide: 'from',
  isLoading: false,
  hasData: false,
  searchQuery: ''
};

const els = {
  rateDateBadge: document.getElementById('rate-date-badge'),
  rateDateValue: document.getElementById('rate-date-value'),
  datePicker: document.getElementById('date-picker'),
  refreshBtn: document.getElementById('refresh-btn'),
  loadingBanner: document.getElementById('loading-banner'),
  errorBanner: document.getElementById('error-banner'),
  errorTitle: document.getElementById('error-title'),
  errorMessage: document.getElementById('error-message'),
  retryBtn: document.getElementById('retry-btn'),
  fromCurrency: document.getElementById('from-currency'),
  toCurrency: document.getElementById('to-currency'),
  fromAmount: document.getElementById('from-amount'),
  toAmount: document.getElementById('to-amount'),
  fromName: document.getElementById('from-name'),
  toName: document.getElementById('to-name'),
  swapBtn: document.getElementById('swap-btn'),
  copyBtn: document.getElementById('copy-btn'),
  copyText: document.getElementById('copy-text'),
  unitRateText: document.getElementById('unit-rate-text'),
  reverseRateText: document.getElementById('reverse-rate-text'),
  nominalNote: document.getElementById('nominal-note'),
  featuredRates: document.getElementById('featured-rates'),
  ratesList: document.getElementById('rates-list'),
  currencyCount: document.getElementById('currency-count'),
  currencySearch: document.getElementById('currency-search'),
  apiSourcePill: document.getElementById('api-source-pill')
};

function setLoading(loading) {
  state.isLoading = loading;
  els.loadingBanner.hidden = !loading;
  els.refreshBtn.disabled = loading;
  els.refreshBtn.classList.toggle('is-spinning', loading);
  if (loading && !state.hasData) {
    els.rateDateValue.textContent = 'Yuklanmoqda...';
    els.rateDateBadge.classList.remove('is-error');
  }
}

function showError(title, message) {
  els.errorTitle.textContent = title;
  els.errorMessage.textContent = message;
  els.errorBanner.hidden = false;
  if (!state.hasData) {
    els.rateDateValue.textContent = 'Yuklanmadi';
    els.rateDateBadge.classList.add('is-error');
  }
}

function hideError() {
  els.errorBanner.hidden = true;
  els.rateDateBadge.classList.remove('is-error');
}

async function fetchJsonWithTimeout(url, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' }
    });
    if (!response.ok) {
      const err = new Error(`HTTP ${response.status}`);
      err.status = response.status;
      throw err;
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRatesFromApi(dateIso) {
  const isHttpOrigin = window.location.protocol === 'http:' || window.location.protocol === 'https:';
  const proxyUrl = dateIso ? `/api/rates?date=${encodeURIComponent(dateIso)}` : '/api/rates';
  const directUrl = dateIso ? `${CBU_DIRECT_URL}all/${dateIso}/` : CBU_DIRECT_URL;

  if (isHttpOrigin) {
    try {
      const data = await fetchJsonWithTimeout(proxyUrl);
      els.apiSourcePill.textContent = 'cbu.uz (proxy)';
      return data;
    } catch (proxyErr) {
      // If running under a static server without /api/rates, fall back to direct CBU endpoint.
      if (proxyErr.status !== 404) {
        throw proxyErr;
      }
    }
  }

  const data = await fetchJsonWithTimeout(directUrl);
  els.apiSourcePill.textContent = 'cbu.uz';
  return data;
}

function describeFetchError(err) {
  if (err && err.name === 'AbortError') {
    return {
      title: 'So‘rov vaqti tugadi',
      message: 'Markaziy bank serveri uzoq vaqt javob bermadi. Internet aloqasini tekshirib, qayta urinib ko‘ring.'
    };
  }
  if (err && err.message && err.message.includes('HTTP')) {
    return {
      title: 'Server xatoligi yuz berdi',
      message: `API javob bermadi (${err.message}). Tanlangan sana uchun ma’lumot mavjud emasligi ham mumkin.`
    };
  }
  return {
    title: 'API’dan ma’lumot olib bo‘lmadi',
    message: 'Internet aloqasini tekshiring yoki ilovani lokal server (npm start) orqali ishga tushiring.'
  };
}

function populateSelectOptions(selectEl, selectedCode) {
  const available = Array.from(state.currencies.values());
  const primaryList = PRIMARY_CURRENCIES.map((code) => state.currencies.get(code)).filter(Boolean);
  const otherList = available
    .filter((item) => !PRIMARY_CURRENCIES.includes(item.code))
    .sort((a, b) => a.code.localeCompare(b.code));

  selectEl.innerHTML = '';

  const primaryGroup = document.createElement('optgroup');
  primaryGroup.label = 'Asosiy valyutalar';
  for (const item of primaryList) {
    const opt = document.createElement('option');
    opt.value = item.code;
    opt.textContent = `${item.code} — ${item.nameUz}`;
    primaryGroup.appendChild(opt);
  }
  selectEl.appendChild(primaryGroup);

  if (otherList.length > 0) {
    const otherGroup = document.createElement('optgroup');
    otherGroup.label = 'Barcha valyutalar';
    for (const item of otherList) {
      const opt = document.createElement('option');
      opt.value = item.code;
      opt.textContent = `${item.code} — ${item.nameUz}`;
      otherGroup.appendChild(opt);
    }
    selectEl.appendChild(otherGroup);
  }

  if (state.currencies.has(selectedCode)) {
    selectEl.value = selectedCode;
  }
}

function syncQuickCurrencyButtons() {
  const buttons = document.querySelectorAll('.chip-btn');
  for (const btn of buttons) {
    const target = btn.dataset.target;
    const ccy = btn.dataset.ccy;
    const activeCode = target === 'from' ? state.fromCurrency : state.toCurrency;
    btn.classList.toggle('is-active', ccy === activeCode);
  }
}

function updateCurrencyMeta() {
  const fromItem = state.currencies.get(state.fromCurrency);
  const toItem = state.currencies.get(state.toCurrency);
  els.fromName.textContent = fromItem ? fromItem.nameUz : state.fromCurrency;
  els.toName.textContent = toItem ? toItem.nameUz : state.toCurrency;
  syncQuickCurrencyButtons();
}

function updateRateSummary() {
  if (!state.hasData) return;
  const oneUnit = convertCurrency(1, state.fromCurrency, state.toCurrency, state.currencies);
  const reverseUnit = convertCurrency(1, state.toCurrency, state.fromCurrency, state.currencies);

  if (oneUnit !== null && reverseUnit !== null) {
    els.unitRateText.textContent = `1 ${state.fromCurrency} = ${formatConvertedAmount(oneUnit)} ${state.toCurrency}`;
    els.reverseRateText.textContent = `1 ${state.toCurrency} = ${formatConvertedAmount(reverseUnit)} ${state.fromCurrency}`;
  }

  const fromItem = state.currencies.get(state.fromCurrency);
  const toItem = state.currencies.get(state.toCurrency);
  const notes = [];

  if (fromItem && fromItem.code !== 'UZS') {
    notes.push(`${fromItem.nominal} ${fromItem.code} = ${formatNumber(fromItem.rate, 2)} UZS`);
  }
  if (toItem && toItem.code !== 'UZS') {
    notes.push(`${toItem.nominal} ${toItem.code} = ${formatNumber(toItem.rate, 2)} UZS`);
  }

  if (notes.length > 0) {
    els.nominalNote.textContent = `CBU nominal kursi: ${notes.join('  •  ')}`;
    els.nominalNote.hidden = false;
  } else {
    els.nominalNote.hidden = true;
  }
}

function recalculate() {
  updateCurrencyMeta();
  updateRateSummary();
  if (!state.hasData) return;

  if (state.activeSide === 'from') {
    const amount = parseAmountInput(els.fromAmount.value);
    if (amount === null) {
      els.toAmount.value = '';
      return;
    }
    if (els.fromAmount.value.trim() === '') {
      els.toAmount.value = '';
      return;
    }
    const result = convertCurrency(amount, state.fromCurrency, state.toCurrency, state.currencies);
    els.toAmount.value = result === null ? '' : formatConvertedAmount(result);
  } else {
    const amount = parseAmountInput(els.toAmount.value);
    if (amount === null) {
      els.fromAmount.value = '';
      return;
    }
    if (els.toAmount.value.trim() === '') {
      els.fromAmount.value = '';
      return;
    }
    const result = convertCurrency(amount, state.toCurrency, state.fromCurrency, state.currencies);
    els.fromAmount.value = result === null ? '' : formatConvertedAmount(result);
  }
}

function formatDiffBadge(diff) {
  if (!Number.isFinite(diff) || diff === 0) {
    return { text: '0.00', cls: 'diff-flat' };
  }
  const sign = diff > 0 ? '+' : '';
  return {
    text: `${sign}${formatNumber(diff, 2)}`,
    cls: diff > 0 ? 'diff-up' : 'diff-down'
  };
}

function selectCurrencyFromBoard(code) {
  if (code === state.toCurrency) {
    state.toCurrency = state.fromCurrency;
  }
  state.fromCurrency = code;
  if (state.fromCurrency === state.toCurrency) {
    state.toCurrency = code === 'UZS' ? 'USD' : 'UZS';
  }
  els.fromCurrency.value = state.fromCurrency;
  els.toCurrency.value = state.toCurrency;
  state.activeSide = 'from';
  recalculate();
  renderFeaturedRates();
}

function createEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function renderFeaturedRates() {
  if (!state.hasData) return;
  els.featuredRates.innerHTML = '';

  for (const code of FEATURED_FOREIGN_CURRENCIES) {
    const item = state.currencies.get(code);
    if (!item) continue;

    const diffInfo = formatDiffBadge(item.diff);
    const btn = createEl('button', 'rate-card');
    btn.type = 'button';
    if (state.fromCurrency === code || state.toCurrency === code) {
      btn.classList.add('is-selected');
    }

    const left = createEl('div', 'rate-card-left');
    left.appendChild(createEl('span', 'ccy-badge', item.code));
    const infoWrap = createEl('div');
    infoWrap.appendChild(createEl('div', 'rate-card-name', item.nameUz));
    infoWrap.appendChild(createEl('div', 'rate-card-nominal', `${item.nominal} ${item.code}`));
    left.appendChild(infoWrap);

    const right = createEl('div', 'rate-card-right');
    right.appendChild(createEl('div', 'rate-card-value', `${formatNumber(item.rate, 2)} so‘m`));
    right.appendChild(createEl('span', `diff-badge ${diffInfo.cls}`, diffInfo.text));

    btn.append(left, right);
    btn.addEventListener('click', () => selectCurrencyFromBoard(code));
    els.featuredRates.appendChild(btn);
  }
}

function renderAllRatesList() {
  if (!state.hasData) return;
  const query = state.searchQuery.trim().toLowerCase();

  const items = Array.from(state.currencies.values())
    .filter((item) => item.code !== 'UZS')
    .filter((item) => {
      if (!query) return true;
      return (
        item.code.toLowerCase().includes(query) ||
        item.nameUz.toLowerCase().includes(query) ||
        item.nameEn.toLowerCase().includes(query)
      );
    })
    .sort((a, b) => a.code.localeCompare(b.code));

  els.currencyCount.textContent = String(items.length);
  els.ratesList.innerHTML = '';

  if (items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-search';
    empty.textContent = 'Mos valyuta topilmadi.';
    els.ratesList.appendChild(empty);
    return;
  }

  for (const item of items) {
    const row = createEl('button', 'rate-row');
    row.type = 'button';
    row.setAttribute('role', 'listitem');

    const left = createEl('span', 'rate-row-left');
    left.appendChild(createEl('span', 'rate-row-code', item.code));
    left.appendChild(createEl('span', 'rate-row-title', item.nameUz));

    const right = createEl(
      'span',
      'rate-row-right',
      `${item.nominal} ${item.code} = ${formatNumber(item.rate, 2)} so‘m`
    );

    row.append(left, right);
    row.addEventListener('click', () => selectCurrencyFromBoard(item.code));
    els.ratesList.appendChild(row);
  }
}

async function loadRates(dateIso = '') {
  setLoading(true);
  hideError();

  try {
    const rawList = await fetchRatesFromApi(dateIso);
    const normalized = normalizeCbuRates(rawList);

    state.currencies = normalized.currencies;
    state.date = normalized.date || dateIso;
    state.hasData = true;

    els.rateDateValue.textContent = state.date || 'Noma’lum sana';
    const apiIso = cbuDateToIso(state.date);
    if (apiIso && !els.datePicker.value) {
      els.datePicker.value = apiIso;
    }

    if (!state.currencies.has(state.fromCurrency)) {
      state.fromCurrency = 'USD';
    }
    if (!state.currencies.has(state.toCurrency)) {
      state.toCurrency = 'UZS';
    }

    populateSelectOptions(els.fromCurrency, state.fromCurrency);
    populateSelectOptions(els.toCurrency, state.toCurrency);

    recalculate();
    renderFeaturedRates();
    renderAllRatesList();
  } catch (err) {
    const { title, message } = describeFetchError(err);
    showError(title, message);
  } finally {
    setLoading(false);
  }
}

function bindEvents() {
  els.fromAmount.addEventListener('input', () => {
    state.activeSide = 'from';
    recalculate();
  });

  els.toAmount.addEventListener('input', () => {
    state.activeSide = 'to';
    recalculate();
  });

  els.fromCurrency.addEventListener('change', (e) => {
    state.fromCurrency = e.target.value;
    state.activeSide = 'from';
    recalculate();
    renderFeaturedRates();
  });

  els.toCurrency.addEventListener('change', (e) => {
    state.toCurrency = e.target.value;
    state.activeSide = 'from';
    recalculate();
    renderFeaturedRates();
  });

  document.querySelectorAll('.chip-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.target;
      const ccy = btn.dataset.ccy;
      if (!state.currencies.has(ccy)) return;
      if (target === 'from') {
        state.fromCurrency = ccy;
        els.fromCurrency.value = ccy;
      } else {
        state.toCurrency = ccy;
        els.toCurrency.value = ccy;
      }
      state.activeSide = 'from';
      recalculate();
      renderFeaturedRates();
    });
  });

  document.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      els.fromAmount.value = btn.dataset.amount || '1';
      state.activeSide = 'from';
      recalculate();
    });
  });

  els.swapBtn.addEventListener('click', () => {
    const prevFrom = state.fromCurrency;
    state.fromCurrency = state.toCurrency;
    state.toCurrency = prevFrom;
    els.fromCurrency.value = state.fromCurrency;
    els.toCurrency.value = state.toCurrency;
    els.swapBtn.classList.toggle('is-rotated');
    state.activeSide = 'from';
    recalculate();
    renderFeaturedRates();
  });

  els.copyBtn.addEventListener('click', async () => {
    const value = els.toAmount.value.trim();
    if (!value) return;
    try {
      await navigator.clipboard.writeText(`${value} ${state.toCurrency}`);
      els.copyText.textContent = 'Nusxalandi!';
      setTimeout(() => {
        els.copyText.textContent = 'Nusxalash';
      }, 1500);
    } catch {
      els.copyText.textContent = 'Nusxalab bo‘lmadi';
      setTimeout(() => {
        els.copyText.textContent = 'Nusxalash';
      }, 1500);
    }
  });

  els.currencySearch.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderAllRatesList();
  });

  els.datePicker.addEventListener('change', (e) => {
    state.selectedDateIso = e.target.value;
    loadRates(state.selectedDateIso);
  });

  els.refreshBtn.addEventListener('click', () => {
    loadRates(state.selectedDateIso);
  });

  els.retryBtn.addEventListener('click', () => {
    loadRates(state.selectedDateIso);
  });
}

bindEvents();
loadRates();
