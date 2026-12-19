import { convertCurrency } from './converter.mjs';

export const SUPABASE_CONFIG = {
  url: '',
  anonKey: '',
  table: 'calculations',
  profilesTable: 'profiles'
};

let configLoadPromise = null;

/**
 * Update in-memory Supabase runtime configuration (loaded from server .env).
 */
export function setSupabaseConfig(partial = {}) {
  if (typeof partial.url === 'string') {
    SUPABASE_CONFIG.url = partial.url.trim().replace(/\/+$/, '');
  } else if (typeof partial.supabaseUrl === 'string') {
    SUPABASE_CONFIG.url = partial.supabaseUrl.trim().replace(/\/+$/, '');
  }

  if (typeof partial.anonKey === 'string') {
    SUPABASE_CONFIG.anonKey = partial.anonKey.trim();
  } else if (typeof partial.supabaseAnonKey === 'string') {
    SUPABASE_CONFIG.anonKey = partial.supabaseAnonKey.trim();
  }

  if (typeof partial.table === 'string' && partial.table.trim()) {
    SUPABASE_CONFIG.table = partial.table.trim();
  } else if (typeof partial.calculationsTable === 'string' && partial.calculationsTable.trim()) {
    SUPABASE_CONFIG.table = partial.calculationsTable.trim();
  }

  if (typeof partial.profilesTable === 'string' && partial.profilesTable.trim()) {
    SUPABASE_CONFIG.profilesTable = partial.profilesTable.trim();
  }

  return SUPABASE_CONFIG;
}

/**
 * Load public Supabase configuration from `/api/config` (backed by `.env` on server.js).
 */
export async function loadSupabaseConfig(options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const endpoint = options.endpoint || '/api/config';

  if (configLoadPromise && !options.force) {
    return configLoadPromise;
  }

  configLoadPromise = (async () => {
    const response = await fetchWithTimeout(
      fetchImpl,
      endpoint,
      {
        method: 'GET',
        headers: { Accept: 'application/json' }
      },
      options.timeoutMs
    );

    if (!response.ok) {
      throw new Error(`Supabase konfiguratsiyasini yuklab bo‘lmadi (HTTP ${response.status}).`);
    }

    const data = await response.json();
    return setSupabaseConfig(data);
  })();

  try {
    return await configLoadPromise;
  } catch (err) {
    configLoadPromise = null;
    throw err;
  }
}

async function resolveConfig(options = {}) {
  if (options.config) {
    return validateSupabaseConfig(options.config);
  }
  if (
    (!SUPABASE_CONFIG.url || !SUPABASE_CONFIG.anonKey) &&
    typeof window !== 'undefined' &&
    (window.location?.protocol === 'http:' || window.location?.protocol === 'https:')
  ) {
    await loadSupabaseConfig(options);
  }
  return validateSupabaseConfig(SUPABASE_CONFIG);
}

/**
 * Round converted UZS result cleanly for numeric storage.
 */
function roundResultUzs(value) {
  if (Math.abs(value) < 0.01) {
    return Number(value.toFixed(6));
  }
  return Number(value.toFixed(2));
}

function isJwtToken(value) {
  return typeof value === 'string' && /^eyJ[^.]+\.[^.]+\.[^.]+$/.test(value.trim());
}

/**
 * Build headers for Supabase REST or Auth requests using user JWT when available.
 */
function buildHeaders(anonKey, accessToken = '', extra = {}) {
  const headers = {
    apikey: anonKey,
    ...extra
  };
  const bearer = accessToken || (isJwtToken(anonKey) ? anonKey : '');
  if (bearer) {
    headers.Authorization = `Bearer ${bearer}`;
  }
  return headers;
}

/**
 * Extract a readable error message from a Supabase JSON error response.
 */
async function readSupabaseError(response) {
  let reason = `HTTP ${response.status}`;
  try {
    const errBody = await response.json();
    if (errBody && typeof errBody === 'object') {
      const parts = [
        errBody.error_description,
        errBody.msg,
        errBody.message,
        errBody.details,
        errBody.hint
      ].filter(Boolean);
      if (parts.length > 0) {
        reason = parts.join(' — ');
      }
    }
  } catch {
    // Ignore JSON parse errors on non-JSON error responses.
  }
  return reason;
}

/**
 * Perform a fetch request with an AbortController timeout.
 */
async function fetchWithTimeout(fetchImpl, url, init, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error('Supabase serveriga ulanish vaqti tugadi. Qayta urinib ko‘ring.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Build the record payload expected by the Supabase `calculations` table.
 */
export function buildCalculationPayload(amount, fromCurrency, currencies, userId) {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Saqlash uchun 0 dan katta yaroqli summa kiriting.');
  }

  const normalizedCode = String(fromCurrency || '').trim().toUpperCase();
  const resultUzs = convertCurrency(amount, normalizedCode, 'UZS', currencies);
  if (resultUzs === null || !Number.isFinite(resultUzs)) {
    throw new Error(`${normalizedCode || 'Tanlangan'} valyutasi bo‘yicha so‘mdagi natija hisoblanmadi.`);
  }

  const payload = {
    amount,
    from_currency: normalizedCode,
    result_uzs: roundResultUzs(resultUzs)
  };

  if (userId) {
    payload.user_id = String(userId).trim();
  }

  return payload;
}

const URL_PLACEHOLDERS = new Set(['SIZNING_PROJECT_URL', 'https://your-project-ref.supabase.co']);
const KEY_PLACEHOLDERS = new Set(['SIZNING_ANON_KEY', 'sb_publishable_your_key_here']);

/**
 * Validate Supabase project URL and publishable/anon key before making a network request.
 */
export function validateSupabaseConfig(config = SUPABASE_CONFIG) {
  const url = String(config?.url || '').trim().replace(/\/+$/, '');
  const anonKey = String(config?.anonKey || '').trim();
  const table = String(config?.table || 'calculations').trim();
  const profilesTable = String(config?.profilesTable || 'profiles').trim();

  if (!url || URL_PLACEHOLDERS.has(url) || !/^https?:\/\/.+/i.test(url)) {
    throw new Error(
      'Supabase URL sozlanmagan. Loyiha ildizidagi .env faylida SUPABASE_URL ni ko‘rsating va serverni qayta ishga tushiring.'
    );
  }

  if (!anonKey || KEY_PLACEHOLDERS.has(anonKey)) {
    throw new Error(
      'Supabase kaliti sozlanmagan. Loyiha ildizidagi .env faylida SUPABASE_PUBLISHABLE_KEY ni ko‘rsating va serverni qayta ishga tushiring.'
    );
  }

  return { url, anonKey, table, profilesTable };
}

function normalizeSessionResponse(data) {
  if (!data || typeof data !== 'object') {
    return null;
  }
  const sessionObj = data.session && typeof data.session === 'object' ? data.session : data;
  const accessToken = sessionObj.access_token || '';
  const refreshToken = sessionObj.refresh_token || '';
  const user = data.user || sessionObj.user || null;

  if (!accessToken || !user || !user.id) {
    return { user, session: null };
  }

  return {
    user,
    session: {
      access_token: accessToken,
      refresh_token: refreshToken,
      expires_in: sessionObj.expires_in || 3600,
      user
    }
  };
}

/**
 * Register a new user with email, password, and full_name metadata via Supabase Auth.
 */
export async function signUpWithEmail(email, password, options = {}) {
  const { url, anonKey } = await resolveConfig(options);
  const fetchImpl = options.fetchImpl || fetch;

  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanPassword = String(password || '');
  const cleanFullName = String(
    options.data?.full_name ?? options.options?.data?.full_name ?? options.fullName ?? ''
  ).trim();

  if (!cleanFullName) {
    throw new Error('Ismingizni kiriting.');
  }
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('To‘g‘ri email manzilini kiriting.');
  }
  if (cleanPassword.length < 6) {
    throw new Error('Parol kamida 6 ta belgidan iborat bo‘lishi kerak.');
  }

  const response = await fetchWithTimeout(
    fetchImpl,
    `${url}/auth/v1/signup`,
    {
      method: 'POST',
      headers: buildHeaders(anonKey, '', { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        email: cleanEmail,
        password: cleanPassword,
        data: {
          full_name: cleanFullName
        }
      })
    },
    options.timeoutMs
  );

  if (!response.ok) {
    const reason = await readSupabaseError(response);
    if (/email address .* is invalid/i.test(reason)) {
      throw new Error(
        `Ro‘yxatdan o‘tishda xatolik: ${reason}. Haqiqiy (mavjud) email manzilidan foydalaning yoki Supabase Auth → Email sozlamasida "Confirm email" ni o‘chiring.`
      );
    }
    throw new Error(`Ro‘yxatdan o‘tishda xatolik: ${reason}`);
  }

  const data = await response.json();
  return normalizeSessionResponse(data);
}

/**
 * Sign in an existing user with email and password via Supabase Auth.
 */
export async function signInWithEmail(email, password, options = {}) {
  const { url, anonKey } = await resolveConfig(options);
  const fetchImpl = options.fetchImpl || fetch;

  const cleanEmail = String(email || '').trim();
  const cleanPassword = String(password || '');
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('To‘g‘ri email manzilini kiriting.');
  }
  if (!cleanPassword) {
    throw new Error('Parolni kiriting.');
  }

  const response = await fetchWithTimeout(
    fetchImpl,
    `${url}/auth/v1/token?grant_type=password`,
    {
      method: 'POST',
      headers: buildHeaders(anonKey, '', { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ email: cleanEmail, password: cleanPassword })
    },
    options.timeoutMs
  );

  if (!response.ok) {
    const reason = await readSupabaseError(response);
    throw new Error(`Kirishda xatolik: ${reason}`);
  }

  const data = await response.json();
  const normalized = normalizeSessionResponse(data);
  if (!normalized || !normalized.session) {
    throw new Error('Sessiya ma’lumotlari olinmadi. Qayta urinib ko‘ring.');
  }
  return normalized;
}

/**
 * Refresh an existing session using refresh_token.
 */
export async function refreshAuthSession(refreshToken, options = {}) {
  const { url, anonKey } = await resolveConfig(options);
  const fetchImpl = options.fetchImpl || fetch;

  if (!refreshToken) {
    throw new Error('Yangilash tokeni topilmadi.');
  }

  const response = await fetchWithTimeout(
    fetchImpl,
    `${url}/auth/v1/token?grant_type=refresh_token`,
    {
      method: 'POST',
      headers: buildHeaders(anonKey, '', { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ refresh_token: refreshToken })
    },
    options.timeoutMs
  );

  if (!response.ok) {
    const reason = await readSupabaseError(response);
    throw new Error(`Sessiyani yangilab bo‘lmadi: ${reason}`);
  }

  const data = await response.json();
  const normalized = normalizeSessionResponse(data);
  if (!normalized || !normalized.session) {
    throw new Error('Yangilangan sessiya yaroqsiz.');
  }
  return normalized;
}

/**
 * Validate an access token and return the current user profile.
 */
export async function getAuthUser(accessToken, options = {}) {
  const { url, anonKey } = await resolveConfig(options);
  const fetchImpl = options.fetchImpl || fetch;

  const response = await fetchWithTimeout(
    fetchImpl,
    `${url}/auth/v1/user`,
    {
      method: 'GET',
      headers: buildHeaders(anonKey, accessToken)
    },
    options.timeoutMs
  );

  if (!response.ok) {
    const reason = await readSupabaseError(response);
    throw new Error(`Foydalanuvchi tekshiruvida xato: ${reason}`);
  }

  return await response.json();
}

/**
 * Sign out the current user on Supabase Auth.
 */
export async function signOutUser(accessToken, options = {}) {
  const { url, anonKey } = await resolveConfig(options);
  const fetchImpl = options.fetchImpl || fetch;
  if (!accessToken) return;

  await fetchWithTimeout(
    fetchImpl,
    `${url}/auth/v1/logout`,
    {
      method: 'POST',
      headers: buildHeaders(anonKey, accessToken)
    },
    options.timeoutMs
  );
}

/**
 * Insert a calculation row into Supabase via PostgREST API for the logged-in user.
 */
export async function saveCalculation(payload, options = {}) {
  const { url, anonKey, table } = await resolveConfig(options);
  const fetchImpl = options.fetchImpl || fetch;
  const session = options.session;

  if (!session || !session.access_token || !session.user?.id) {
    throw new Error('Avval tizimga kiring');
  }

  const record = {
    ...payload,
    user_id: payload.user_id || session.user.id
  };

  const response = await fetchWithTimeout(
    fetchImpl,
    `${url}/rest/v1/${encodeURIComponent(table)}`,
    {
      method: 'POST',
      headers: buildHeaders(anonKey, session.access_token, {
        'Content-Type': 'application/json',
        Prefer: 'return=minimal'
      }),
      body: JSON.stringify(record)
    },
    options.timeoutMs
  );

  if (!response.ok) {
    const reason = await readSupabaseError(response);
    throw new Error(`Supabase xatosi: ${reason}`);
  }

  const contentType = response.headers?.get?.('content-type') || '';
  if (contentType.includes('application/json')) {
    return await response.json();
  }
  return record;
}

/**
 * Fetch saved calculations belonging only to the current user, newest first.
 */
export async function fetchUserCalculations(options = {}) {
  const { url, anonKey, table } = await resolveConfig(options);
  const fetchImpl = options.fetchImpl || fetch;
  const session = options.session;

  if (!session || !session.access_token || !session.user?.id) {
    throw new Error('Avval tizimga kiring');
  }

  const userId = encodeURIComponent(session.user.id);
  const query = `select=id,amount,from_currency,result_uzs,user_id,created_at&user_id=eq.${userId}&order=created_at.desc`;
  const endpoint = `${url}/rest/v1/${encodeURIComponent(table)}?${query}`;

  const response = await fetchWithTimeout(
    fetchImpl,
    endpoint,
    {
      method: 'GET',
      headers: buildHeaders(anonKey, session.access_token, {
        Accept: 'application/json'
      })
    },
    options.timeoutMs
  );

  if (!response.ok) {
    const reason = await readSupabaseError(response);
    throw new Error(`Saqlangan hisob-kitoblarni yuklab bo‘lmadi: ${reason}`);
  }

  const rows = await response.json();
  return Array.isArray(rows) ? rows : [];
}

/**
 * Fetch the current user's profile (`full_name`) from `profiles`.
 */
export async function fetchUserProfile(options = {}) {
  const { url, anonKey, profilesTable } = await resolveConfig(options);
  const fetchImpl = options.fetchImpl || fetch;
  const session = options.session;

  if (!session || !session.access_token || !session.user?.id) {
    throw new Error('Avval tizimga kiring');
  }

  const userId = encodeURIComponent(session.user.id);
  const endpoint = `${url}/rest/v1/${encodeURIComponent(profilesTable)}?select=id,full_name&id=eq.${userId}&limit=1`;

  const response = await fetchWithTimeout(
    fetchImpl,
    endpoint,
    {
      method: 'GET',
      headers: buildHeaders(anonKey, session.access_token, {
        Accept: 'application/json'
      })
    },
    options.timeoutMs
  );

  if (!response.ok) {
    const reason = await readSupabaseError(response);
    throw new Error(`Profil ma’lumotlarini o‘qib bo‘lmadi: ${reason}`);
  }

  const rows = await response.json();
  if (Array.isArray(rows) && rows.length > 0) {
    return rows[0];
  }
  return null;
}

/**
 * Update the current user's `full_name` in `profiles` (with insert fallback if row does not exist yet).
 */
export async function updateUserProfile(fullName, options = {}) {
  const { url, anonKey, profilesTable } = await resolveConfig(options);
  const fetchImpl = options.fetchImpl || fetch;
  const session = options.session;

  if (!session || !session.access_token || !session.user?.id) {
    throw new Error('Avval tizimga kiring');
  }

  const cleanFullName = String(fullName || '').trim();
  if (!cleanFullName) {
    throw new Error('Ism bo‘sh bo‘lishi mumkin emas.');
  }

  const userId = encodeURIComponent(session.user.id);
  const patchEndpoint = `${url}/rest/v1/${encodeURIComponent(profilesTable)}?id=eq.${userId}`;

  const patchResponse = await fetchWithTimeout(
    fetchImpl,
    patchEndpoint,
    {
      method: 'PATCH',
      headers: buildHeaders(anonKey, session.access_token, {
        'Content-Type': 'application/json',
        Prefer: 'return=representation'
      }),
      body: JSON.stringify({ full_name: cleanFullName })
    },
    options.timeoutMs
  );

  if (!patchResponse.ok) {
    const reason = await readSupabaseError(patchResponse);
    throw new Error(`Profilni yangilab bo‘lmadi: ${reason}`);
  }

  const updatedRows = await patchResponse.json();
  if (Array.isArray(updatedRows) && updatedRows.length > 0) {
    return updatedRows[0];
  }

  // Fallback for users created before the profiles trigger existed
  const insertEndpoint = `${url}/rest/v1/${encodeURIComponent(profilesTable)}`;
  const insertResponse = await fetchWithTimeout(
    fetchImpl,
    insertEndpoint,
    {
      method: 'POST',
      headers: buildHeaders(anonKey, session.access_token, {
        'Content-Type': 'application/json',
        Prefer: 'return=representation'
      }),
      body: JSON.stringify({ id: session.user.id, full_name: cleanFullName })
    },
    options.timeoutMs
  );

  if (!insertResponse.ok) {
    const reason = await readSupabaseError(insertResponse);
    throw new Error(`Profilni saqlab bo‘lmadi: ${reason}`);
  }

  const insertedRows = await insertResponse.json();
  return Array.isArray(insertedRows) && insertedRows.length > 0
    ? insertedRows[0]
    : { id: session.user.id, full_name: cleanFullName };
}
