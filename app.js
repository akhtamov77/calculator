import {
  PRIMARY_CURRENCIES,
  FEATURED_FOREIGN_CURRENCIES,
  normalizeCbuRates,
  convertToCurrencies,
  parseAmountInput,
  formatNumber,
  formatConvertedAmount,
  cbuDateToIso
} from './converter.mjs';
import {
  buildCalculationPayload,
  saveCalculation,
  fetchUserCalculations,
  fetchUserProfile,
  updateUserProfile,
  loadSupabaseConfig,
  signInWithEmail,
  signUpWithEmail,
  signOutUser,
  getAuthUser,
  refreshAuthSession
} from './supabase.mjs';

const CBU_DIRECT_URL = 'https://cbu.uz/uz/arkhiv-kursov-valyut/json/';
const SESSION_STORAGE_KEY = 'valyuta_supabase_session';

const state = {
  currencies: new Map(),
  date: '',
  selectedDateIso: '',
  fromCurrency: 'USD',
  isLoading: false,
  isSaving: false,
  isAuthLoading: false,
  isProfileSaving: false,
  isProfileOpen: false,
  isSavedLoading: false,
  hasData: false,
  searchQuery: '',
  authMode: 'login',
  session: null,
  profile: null,
  savedCalculations: []
};

const els = {
  authTabs: document.getElementById('auth-tabs'),
  authTabLogin: document.getElementById('auth-tab-login'),
  authTabSignup: document.getElementById('auth-tab-signup'),
  authForm: document.getElementById('auth-form'),
  authFullNameWrap: document.getElementById('auth-fullname-wrap'),
  authFullName: document.getElementById('auth-fullname'),
  authEmail: document.getElementById('auth-email'),
  authPassword: document.getElementById('auth-password'),
  authSubmitBtn: document.getElementById('auth-submit-btn'),
  authUserBar: document.getElementById('auth-user-bar'),
  authUserDisplay: document.getElementById('auth-user-display'),
  profileToggleBtn: document.getElementById('profile-toggle-btn'),
  logoutBtn: document.getElementById('logout-btn'),
  profileMenu: document.getElementById('profile-menu'),
  profileEmailText: document.getElementById('profile-email-text'),
  profileForm: document.getElementById('profile-form'),
  profileFullNameInput: document.getElementById('profile-fullname-input'),
  saveProfileBtn: document.getElementById('save-profile-btn'),
  profileFeedback: document.getElementById('profile-feedback'),
  authFeedback: document.getElementById('auth-feedback'),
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
  fromAmount: document.getElementById('from-amount'),
  fromName: document.getElementById('from-name'),
  sourceUnitNote: document.getElementById('source-unit-note'),
  multiResultsGrid: document.getElementById('multi-results-grid'),
  rateSummary: document.getElementById('rate-summary'),
  nominalNote: document.getElementById('nominal-note'),
  saveBtn: document.getElementById('save-btn'),
  saveBtnText: document.getElementById('save-btn-text'),
  saveFeedback: document.getElementById('save-feedback'),
  featuredRates: document.getElementById('featured-rates'),
  ratesList: document.getElementById('rates-list'),
  currencyCount: document.getElementById('currency-count'),
  currencySearch: document.getElementById('currency-search'),
  apiSourcePill: document.getElementById('api-source-pill'),
  savedCount: document.getElementById('saved-count'),
  refreshSavedBtn: document.getElementById('refresh-saved-btn'),
  savedGuestNote: document.getElementById('saved-guest-note'),
  savedLoading: document.getElementById('saved-loading'),
  savedError: document.getElementById('saved-error'),
  savedEmpty: document.getElementById('saved-empty'),
  savedList: document.getElementById('saved-list')
};

function createEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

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

function syncSaveButtonState() {
  els.saveBtn.disabled = !state.hasData || state.isSaving;
}

function showFeedback(el, type, message) {
  el.className = `save-feedback ${type === 'success' ? 'is-success' : 'is-error'}`;
  el.textContent = message;
  el.hidden = false;
}

function clearFeedback(el) {
  el.hidden = true;
  el.textContent = '';
}

function showSaveFeedback(type, message) {
  showFeedback(els.saveFeedback, type, message);
}

function clearSaveFeedback() {
  clearFeedback(els.saveFeedback);
}

function persistSession(session) {
  state.session = session;
  try {
    if (session) {
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    } else {
      localStorage.removeItem(SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}

function readStoredSession() {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && parsed.access_token && parsed.user?.id ? parsed : null;
  } catch {
    return null;
  }
}

function getDisplayUserName() {
  if (!state.session || !state.session.user) return '';
  const profileName = String(state.profile?.full_name || '').trim();
  if (profileName) return profileName;
  return state.session.user.email || '';
}

function syncAuthUI() {
  const isLoggedIn = Boolean(state.session && state.session.user?.email);
  const isSignup = state.authMode === 'signup';

  els.authTabs.hidden = isLoggedIn;
  els.authForm.hidden = isLoggedIn;
  els.authUserBar.hidden = !isLoggedIn;
  els.profileMenu.hidden = !isLoggedIn || !state.isProfileOpen;

  els.authTabLogin.classList.toggle('is-active', !isSignup);
  els.authTabLogin.setAttribute('aria-selected', String(!isSignup));
  els.authTabSignup.classList.toggle('is-active', isSignup);
  els.authTabSignup.setAttribute('aria-selected', String(isSignup));

  els.authFullNameWrap.hidden = !isSignup;
  els.authFullName.required = isSignup;
  els.authPassword.setAttribute('autocomplete', isSignup ? 'new-password' : 'current-password');
  els.authSubmitBtn.textContent = isSignup ? 'Ro‘yxatdan o‘tish' : 'Kirish';

  els.authUserDisplay.textContent = isLoggedIn ? getDisplayUserName() : '';
  els.profileEmailText.textContent = isLoggedIn ? state.session.user.email : '';
  els.profileToggleBtn.setAttribute('aria-expanded', String(isLoggedIn && state.isProfileOpen));

  els.authTabLogin.disabled = state.isAuthLoading;
  els.authTabSignup.disabled = state.isAuthLoading;
  els.authSubmitBtn.disabled = state.isAuthLoading;
  els.logoutBtn.disabled = state.isAuthLoading;
  els.authFullName.disabled = state.isAuthLoading;
  els.authEmail.disabled = state.isAuthLoading;
  els.authPassword.disabled = state.isAuthLoading;

  els.profileFullNameInput.disabled = state.isProfileSaving;
  els.saveProfileBtn.disabled = state.isProfileSaving;

  els.refreshSavedBtn.hidden = !isLoggedIn;
  els.refreshSavedBtn.disabled = state.isSavedLoading;
  els.refreshSavedBtn.classList.toggle('is-spinning', state.isSavedLoading);
}

function setAuthMode(mode) {
  state.authMode = mode === 'signup' ? 'signup' : 'login';
  clearFeedback(els.authFeedback);
  syncAuthUI();
}

function formatSavedTimestamp(isoString) {
  if (!isoString) return '';
  const dt = new Date(isoString);
  if (Number.isNaN(dt.getTime())) return String(isoString);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(dt.getDate())}.${pad(dt.getMonth() + 1)}.${dt.getFullYear()}, ${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

function renderSavedCalculations() {
  const isLoggedIn = Boolean(state.session && state.session.user?.id);
  els.savedCount.textContent = String(state.savedCalculations.length);

  if (!isLoggedIn) {
    els.savedGuestNote.hidden = false;
    els.savedLoading.hidden = true;
    els.savedError.hidden = true;
    els.savedEmpty.hidden = true;
    els.savedList.hidden = true;
    els.savedList.innerHTML = '';
    return;
  }

  els.savedGuestNote.hidden = true;
  els.savedLoading.hidden = !state.isSavedLoading;

  if (state.isSavedLoading) {
    els.savedEmpty.hidden = true;
    els.savedList.hidden = true;
    return;
  }

  const hasError = !els.savedError.hidden;
  if (hasError) {
    els.savedEmpty.hidden = true;
    els.savedList.hidden = true;
    return;
  }

  if (state.savedCalculations.length === 0) {
    els.savedEmpty.hidden = false;
    els.savedList.hidden = true;
    els.savedList.innerHTML = '';
    return;
  }

  els.savedEmpty.hidden = true;
  els.savedList.hidden = false;
  els.savedList.innerHTML = '';

  for (const row of state.savedCalculations) {
    const item = createEl('div', 'saved-item');
    item.setAttribute('role', 'listitem');

    const main = createEl('div', 'saved-item-main');
    const amountNum = Number(row.amount);
    const resultNum = Number(row.result_uzs);
    const amountStr = Number.isFinite(amountNum) ? formatConvertedAmount(amountNum) : String(row.amount);
    const resultStr = Number.isFinite(resultNum) ? formatNumber(resultNum, 2) : String(row.result_uzs);

    main.appendChild(createEl('span', 'saved-item-source', `${amountStr} ${row.from_currency}`));
    main.appendChild(createEl('span', 'saved-item-arrow', '→'));
    main.appendChild(createEl('span', 'saved-item-uzs', `${resultStr} so‘m`));

    const dateEl = createEl('span', 'saved-item-date', formatSavedTimestamp(row.created_at));
    item.append(main, dateEl);
    els.savedList.appendChild(item);
  }
}

async function runWithSessionRetry(actionFn) {
  try {
    return await actionFn(state.session);
  } catch (err) {
    const msg = String(err?.message || '');
    const maybeExpired = msg.includes('401') || /jwt|token|expired/i.test(msg);
    if (!maybeExpired || !state.session?.refresh_token) {
      throw err;
    }

    try {
      const refreshed = await refreshAuthSession(state.session.refresh_token);
      persistSession(refreshed.session);
      syncAuthUI();
      return await actionFn(state.session);
    } catch {
      persistSession(null);
      state.savedCalculations = [];
      syncAuthUI();
      renderSavedCalculations();
      throw new Error('Sessiya muddati tugagan. Iltimos, qayta tizimga kiring.');
    }
  }
}

async function loadSavedCalculations() {
  if (!state.session || !state.session.user?.id) {
    state.savedCalculations = [];
    renderSavedCalculations();
    return;
  }

  state.isSavedLoading = true;
  clearFeedback(els.savedError);
  syncAuthUI();
  renderSavedCalculations();

  try {
    const rows = await runWithSessionRetry((session) => fetchUserCalculations({ session }));
    state.savedCalculations = rows;
  } catch (err) {
    state.savedCalculations = [];
    showFeedback(els.savedError, 'error', err?.message || 'Saqlangan hisob-kitoblarni yuklab bo‘lmadi.');
  } finally {
    state.isSavedLoading = false;
    syncAuthUI();
    renderSavedCalculations();
  }
}

async function loadUserProfile() {
  if (!state.session || !state.session.user?.id) {
    state.profile = null;
    els.profileFullNameInput.value = '';
    syncAuthUI();
    return;
  }

  clearFeedback(els.profileFeedback);
  try {
    const profile = await runWithSessionRetry((session) => fetchUserProfile({ session }));
    state.profile = profile;
    els.profileFullNameInput.value = profile?.full_name || '';
  } catch (err) {
    state.profile = null;
    els.profileFullNameInput.value = '';
    showFeedback(
      els.profileFeedback,
      'error',
      err?.message || 'Profil ma’lumotlarini o‘qib bo‘lmadi.'
    );
  } finally {
    syncAuthUI();
  }
}

async function restoreSession() {
  try {
    await loadSupabaseConfig();
  } catch (err) {
    showFeedback(
      els.authFeedback,
      'error',
      err?.message || 'Supabase sozlamalarini yuklab bo‘lmadi.'
    );
    syncAuthUI();
    renderSavedCalculations();
    return;
  }

  const stored = readStoredSession();
  if (!stored) {
    syncAuthUI();
    renderSavedCalculations();
    return;
  }

  try {
    const user = await getAuthUser(stored.access_token);
    persistSession({ ...stored, user });
  } catch {
    if (stored.refresh_token) {
      try {
        const refreshed = await refreshAuthSession(stored.refresh_token);
        persistSession(refreshed.session);
      } catch {
        persistSession(null);
      }
    } else {
      persistSession(null);
    }
  }

  syncAuthUI();
  if (state.session) {
    await Promise.all([loadUserProfile(), loadSavedCalculations()]);
  } else {
    renderSavedCalculations();
  }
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
      // Static server without /api/rates falls back to direct CBU endpoint.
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
    btn.classList.toggle('is-active', btn.dataset.ccy === state.fromCurrency);
  }
}

function updateCurrencyMeta() {
  const fromItem = state.currencies.get(state.fromCurrency);
  els.fromName.textContent = fromItem ? fromItem.nameUz : state.fromCurrency;
  els.sourceUnitNote.textContent = `${state.fromCurrency} → ${PRIMARY_CURRENCIES.join(', ')}`;
  syncQuickCurrencyButtons();

  if (!state.hasData || !fromItem) {
    els.rateSummary.hidden = true;
    return;
  }

  if (fromItem.code === 'UZS') {
    const usd = state.currencies.get('USD');
    const eur = state.currencies.get('EUR');
    const rub = state.currencies.get('RUB');
    const parts = [usd, eur, rub]
      .filter(Boolean)
      .map((item) => `${item.nominal} ${item.code} = ${formatNumber(item.rate, 2)} so‘m`);
    els.nominalNote.textContent = `CBU nominal kurslari: ${parts.join('  •  ')}`;
    els.rateSummary.hidden = false;
    return;
  }

  els.nominalNote.textContent = `CBU nominal kursi: ${fromItem.nominal} ${fromItem.code} = ${formatNumber(fromItem.rate, 2)} UZS`;
  els.rateSummary.hidden = false;
}

function createCopyButton(formattedAmount, code) {
  const btn = createEl('button', 'copy-btn');
  btn.type = 'button';
  btn.title = `${code} natijasini nusxalash`;

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  rect.setAttribute('x', '9');
  rect.setAttribute('y', '9');
  rect.setAttribute('width', '13');
  rect.setAttribute('height', '13');
  rect.setAttribute('rx', '2');
  rect.setAttribute('ry', '2');

  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1');
  svg.append(rect, path);

  const label = createEl('span', '', 'Nusxalash');
  btn.append(svg, label);

  btn.addEventListener('click', async (event) => {
    event.stopPropagation();
    if (!formattedAmount || formattedAmount === '—') return;
    try {
      await navigator.clipboard.writeText(`${formattedAmount} ${code}`);
      label.textContent = 'Nusxalandi!';
      setTimeout(() => {
        label.textContent = 'Nusxalash';
      }, 1500);
    } catch {
      label.textContent = 'Xato';
      setTimeout(() => {
        label.textContent = 'Nusxalash';
      }, 1500);
    }
  });

  return btn;
}

function renderMultiResults() {
  updateCurrencyMeta();
  if (!state.hasData) return;

  const parsedAmount = parseAmountInput(els.fromAmount.value);
  const effectiveAmount = parsedAmount === null ? null : parsedAmount;
  const results = convertToCurrencies(
    effectiveAmount === null ? 0 : effectiveAmount,
    state.fromCurrency,
    PRIMARY_CURRENCIES,
    state.currencies
  );

  els.multiResultsGrid.innerHTML = '';

  for (const item of results) {
    const card = createEl('div', 'result-card');
    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');
    card.setAttribute('aria-label', `${item.code} valyutasiga o‘tish`);
    if (item.isSource) {
      card.classList.add('is-source');
    }

    const top = createEl('div', 'result-card-top');
    const ccyWrap = createEl('div', 'result-card-ccy');
    ccyWrap.appendChild(createEl('span', 'result-ccy-pill', item.code));
    ccyWrap.appendChild(createEl('span', 'result-ccy-name', item.nameUz));
    top.appendChild(ccyWrap);

    if (item.isSource) {
      top.appendChild(createEl('span', 'source-tag', 'Kiritilgan'));
    }

    const displayAmount =
      effectiveAmount === null
        ? '—'
        : formatConvertedAmount(item.amount ?? 0);

    const valueEl = createEl('div', 'result-value', `${displayAmount} ${item.code}`);

    const footer = createEl('div', 'result-card-footer');
    const unitText =
      item.unitRate !== null
        ? `1 ${state.fromCurrency} = ${formatConvertedAmount(item.unitRate)} ${item.code}`
        : '—';
    footer.appendChild(createEl('span', 'result-rate-line', unitText));
    footer.appendChild(createCopyButton(displayAmount, item.code));

    card.append(top, valueEl, footer);

    const activateCard = () => {
      setSourceCurrency(item.code);
    };
    card.addEventListener('click', activateCard);
    card.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        activateCard();
      }
    });

    els.multiResultsGrid.appendChild(card);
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

function setSourceCurrency(code) {
  if (!state.currencies.has(code)) return;
  state.fromCurrency = code;
  els.fromCurrency.value = code;
  clearSaveFeedback();
  renderMultiResults();
  renderFeaturedRates();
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
    if (state.fromCurrency === code) {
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
    btn.addEventListener('click', () => setSourceCurrency(code));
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
    els.ratesList.appendChild(createEl('div', 'empty-search', 'Mos valyuta topilmadi.'));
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
    row.addEventListener('click', () => setSourceCurrency(item.code));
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

    populateSelectOptions(els.fromCurrency, state.fromCurrency);
    renderMultiResults();
    renderFeaturedRates();
    renderAllRatesList();
    syncSaveButtonState();
  } catch (err) {
    const { title, message } = describeFetchError(err);
    showError(title, message);
  } finally {
    setLoading(false);
    syncSaveButtonState();
  }
}

async function handleAuthSubmit(event) {
  event.preventDefault();
  if (state.authMode === 'signup') {
    await handleSignUp();
  } else {
    await handleLogin();
  }
}

async function handleLogin() {
  if (state.isAuthLoading) return;
  clearFeedback(els.authFeedback);

  state.isAuthLoading = true;
  syncAuthUI();

  try {
    const result = await signInWithEmail(els.authEmail.value, els.authPassword.value);
    persistSession(result.session);
    els.authPassword.value = '';
    clearSaveFeedback();
    showFeedback(els.authFeedback, 'success', 'Tizimga muvaffaqiyatli kirdingiz!');
    syncAuthUI();
    await Promise.all([loadUserProfile(), loadSavedCalculations()]);
  } catch (err) {
    showFeedback(els.authFeedback, 'error', err?.message || 'Tizimga kirishda xatolik yuz berdi.');
  } finally {
    state.isAuthLoading = false;
    syncAuthUI();
  }
}

async function handleSignUp() {
  if (state.isAuthLoading) return;
  clearFeedback(els.authFeedback);

  state.isAuthLoading = true;
  syncAuthUI();

  try {
    const fullName = els.authFullName.value;
    const result = await signUpWithEmail(els.authEmail.value, els.authPassword.value, {
      data: { full_name: fullName }
    });
    if (result?.session) {
      persistSession(result.session);
      els.authPassword.value = '';
      els.authFullName.value = '';
      clearSaveFeedback();
      showFeedback(els.authFeedback, 'success', 'Ro‘yxatdan o‘tdingiz va tizimga kirdingiz!');
      syncAuthUI();
      await Promise.all([loadUserProfile(), loadSavedCalculations()]);
    } else {
      showFeedback(
        els.authFeedback,
        'success',
        'Ro‘yxatdan o‘tish muvaffaqiyatli! Emailingizga yuborilgan havolani tasdiqlab, tizimga kiring.'
      );
    }
  } catch (err) {
    showFeedback(els.authFeedback, 'error', err?.message || 'Ro‘yxatdan o‘tishda xatolik yuz berdi.');
  } finally {
    state.isAuthLoading = false;
    syncAuthUI();
  }
}

async function handleLogout() {
  if (state.isAuthLoading) return;
  clearFeedback(els.authFeedback);
  clearFeedback(els.profileFeedback);
  clearSaveFeedback();

  state.isAuthLoading = true;
  syncAuthUI();

  try {
    await signOutUser(state.session?.access_token);
  } catch {
    // Clear local session even if remote logout fails.
  } finally {
    persistSession(null);
    state.profile = null;
    state.isProfileOpen = false;
    state.savedCalculations = [];
    els.profileFullNameInput.value = '';
    state.isAuthLoading = false;
    syncAuthUI();
    renderSavedCalculations();
    showFeedback(els.authFeedback, 'success', 'Tizimdan chiqdingiz.');
  }
}

function handleToggleProfileMenu() {
  state.isProfileOpen = !state.isProfileOpen;
  if (state.isProfileOpen) {
    clearFeedback(els.profileFeedback);
    els.profileFullNameInput.value = state.profile?.full_name || '';
  }
  syncAuthUI();
  if (state.isProfileOpen) {
    els.profileFullNameInput.focus();
  }
}

async function handleUpdateProfile(event) {
  event.preventDefault();
  if (!state.session || !state.session.user?.id || state.isProfileSaving) return;
  clearFeedback(els.profileFeedback);

  state.isProfileSaving = true;
  els.saveProfileBtn.textContent = 'Saqlanmoqda...';
  syncAuthUI();

  try {
    const updated = await runWithSessionRetry((session) =>
      updateUserProfile(els.profileFullNameInput.value, { session })
    );
    state.profile = updated;
    els.profileFullNameInput.value = updated?.full_name || '';
    showFeedback(els.profileFeedback, 'success', 'Ism yangilandi!');
    syncAuthUI();
  } catch (err) {
    showFeedback(els.profileFeedback, 'error', err?.message || 'Ismni yangilab bo‘lmadi.');
  } finally {
    state.isProfileSaving = false;
    els.saveProfileBtn.textContent = 'Ismni yangilash';
    syncAuthUI();
  }
}

async function handleSaveCalculation() {
  if (!state.hasData || state.isSaving) return;
  clearSaveFeedback();

  if (!state.session || !state.session.access_token || !state.session.user?.id) {
    showSaveFeedback('error', 'Avval tizimga kiring');
    els.authEmail.focus();
    return;
  }

  const parsedAmount = parseAmountInput(els.fromAmount.value);
  if (parsedAmount === null) {
    showSaveFeedback('error', 'Saqlash uchun to‘g‘ri raqamli summa kiriting.');
    return;
  }

  let payload;
  try {
    payload = buildCalculationPayload(
      parsedAmount,
      state.fromCurrency,
      state.currencies,
      state.session.user.id
    );
  } catch (err) {
    showSaveFeedback('error', err.message);
    return;
  }

  state.isSaving = true;
  els.saveBtnText.textContent = 'Saqlanmoqda...';
  syncSaveButtonState();

  try {
    await runWithSessionRetry((session) => saveCalculation(payload, { session }));
    showSaveFeedback('success', 'Bazaga saqlandi!');
    await loadSavedCalculations();
  } catch (err) {
    showSaveFeedback('error', err?.message || 'Bazaga saqlashda xatolik yuz berdi.');
  } finally {
    state.isSaving = false;
    els.saveBtnText.textContent = 'Bazaga saqlash';
    syncSaveButtonState();
  }
}

function bindEvents() {
  els.authTabLogin.addEventListener('click', () => setAuthMode('login'));
  els.authTabSignup.addEventListener('click', () => setAuthMode('signup'));
  els.authForm.addEventListener('submit', handleAuthSubmit);
  els.profileToggleBtn.addEventListener('click', handleToggleProfileMenu);
  els.profileForm.addEventListener('submit', handleUpdateProfile);
  els.logoutBtn.addEventListener('click', handleLogout);
  els.refreshSavedBtn.addEventListener('click', loadSavedCalculations);

  els.fromAmount.addEventListener('input', () => {
    clearSaveFeedback();
    renderMultiResults();
  });

  els.fromCurrency.addEventListener('change', (e) => {
    setSourceCurrency(e.target.value);
  });

  document.querySelectorAll('.chip-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      setSourceCurrency(btn.dataset.ccy);
    });
  });

  document.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      els.fromAmount.value = btn.dataset.amount || '1';
      clearSaveFeedback();
      renderMultiResults();
    });
  });

  els.saveBtn.addEventListener('click', handleSaveCalculation);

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
syncAuthUI();
renderSavedCalculations();
restoreSession();
loadRates();
