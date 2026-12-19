const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { buildCbuUrl, createServer, parseEnvContent } = require('../server.js');

const SAMPLE_CBU_PAYLOAD = [
  {
    id: 69,
    Code: '840',
    Ccy: 'USD',
    CcyNm_RU: 'Доллар США',
    CcyNm_UZ: 'AQSH dollari',
    CcyNm_EN: 'US Dollar',
    Nominal: '1',
    Rate: '12800.00',
    Diff: '25.50',
    Date: '13.12.2026'
  },
  {
    id: 21,
    Code: '978',
    Ccy: 'EUR',
    CcyNm_RU: 'Евро',
    CcyNm_UZ: 'Evro',
    CcyNm_EN: 'Euro',
    Nominal: '1',
    Rate: '13440.00',
    Diff: '-12.00',
    Date: '13.12.2026'
  },
  {
    id: 57,
    Code: '643',
    Ccy: 'RUB',
    CcyNm_RU: 'Российский рубль',
    CcyNm_UZ: 'Rossiya rubli',
    CcyNm_EN: 'Russian Ruble',
    Nominal: '1',
    Rate: '128.00',
    Diff: '0.50',
    Date: '13.12.2026'
  },
  {
    id: 35,
    Code: '392',
    Ccy: 'JPY',
    CcyNm_RU: 'Японская иена',
    CcyNm_UZ: 'Yaponiya iyenasi',
    CcyNm_EN: 'Japan Yen',
    Nominal: '10',
    Rate: '832.00',
    Diff: '4.10',
    Date: '13.12.2026'
  }
];

function httpGet(port, path) {
  return new Promise((resolve, reject) => {
    http
      .get(`http://127.0.0.1:${port}${path}`, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8')
          });
        });
      })
      .on('error', reject);
  });
}

test('converter module normalizes rates and respects Rate & Nominal', async () => {
  const converter = await import('../converter.mjs');

  const normalized = converter.normalizeCbuRates(SAMPLE_CBU_PAYLOAD);
  assert.equal(normalized.date, '13.12.2026');
  assert.equal(normalized.currencies.has('UZS'), true);
  assert.equal(normalized.currencies.get('JPY').unitRateInUzs, 83.2);

  // USD -> UZS
  assert.equal(converter.convertCurrency(10, 'USD', 'UZS', normalized.currencies), 128000);
  // UZS -> USD
  assert.equal(converter.convertCurrency(128000, 'UZS', 'USD', normalized.currencies), 10);
  // USD -> EUR
  const usdToEur = converter.convertCurrency(105, 'USD', 'EUR', normalized.currencies);
  assert.equal(Number(usdToEur.toFixed(4)), 100);
  // RUB -> USD
  assert.equal(converter.convertCurrency(100, 'RUB', 'USD', normalized.currencies), 1);
  // Nominal = 10 currency (JPY -> UZS)
  assert.equal(converter.convertCurrency(10, 'JPY', 'UZS', normalized.currencies), 832);
  // Nominal = 10 currency (JPY -> USD)
  assert.equal(converter.convertCurrency(1000, 'JPY', 'USD', normalized.currencies), 6.5);

  // Convert 1 currency into all 4 target currencies at once
  const multi = converter.convertToCurrencies(100, 'USD', converter.PRIMARY_CURRENCIES, normalized.currencies);
  assert.equal(multi.length, 4);
  assert.deepEqual(
    multi.map((item) => [item.code, Number(item.amount.toFixed(4)), item.isSource]),
    [
      ['USD', 100, true],
      ['EUR', 95.2381, false],
      ['RUB', 10000, false],
      ['UZS', 1280000, false]
    ]
  );
});

test('converter module parses and formats inputs cleanly', async () => {
  const converter = await import('../converter.mjs');

  assert.equal(converter.parseAmountInput('1 250,50'), 1250.5);
  assert.equal(converter.parseAmountInput(''), 0);
  assert.equal(converter.parseAmountInput('abc'), null);
  assert.equal(converter.formatNumber(12800.5, 2), '12 800.5');
  assert.equal(converter.formatConvertedAmount(0.0078125), '0.007813');
  assert.equal(converter.cbuDateToIso('13.12.2026'), '2026-12-13');
  assert.equal(converter.cbuDateToIso('invalid'), '');
});

test('normalizeCbuRates rejects empty or invalid payloads', async () => {
  const converter = await import('../converter.mjs');

  assert.throws(() => converter.normalizeCbuRates([]));
  assert.throws(() => converter.normalizeCbuRates(null));
  assert.throws(() => converter.normalizeCbuRates([{ Ccy: 'USD', Rate: 'bad', Nominal: '1' }]));
});

test('buildCbuUrl validates dates correctly', () => {
  assert.equal(buildCbuUrl(), 'https://cbu.uz/uz/arkhiv-kursov-valyut/json/');
  assert.equal(buildCbuUrl('2026-12-13'), 'https://cbu.uz/uz/arkhiv-kursov-valyut/json/all/2026-12-13/');
  assert.equal(buildCbuUrl('13.12.2026'), null);
  assert.equal(buildCbuUrl('../../etc/passwd'), null);
});

test('parseEnvContent parses .env entries and ignores comments', () => {
  const parsed = parseEnvContent(`
# Comment line
PORT=3000
SUPABASE_URL="https://demo.supabase.co"
SUPABASE_PUBLISHABLE_KEY='sb_publishable_abc'
export SUPABASE_PROFILES_TABLE=profiles # inline comment
`);
  assert.deepEqual(parsed, {
    PORT: '3000',
    SUPABASE_URL: 'https://demo.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_abc',
    SUPABASE_PROFILES_TABLE: 'profiles'
  });
});

test('server serves static files, /api/config, protects dotfiles, and proxies /api/rates', async () => {
  let shouldFail = false;
  const server = createServer({
    env: {
      SUPABASE_URL: 'https://env-test.supabase.co',
      SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_env_key',
      SUPABASE_CALCULATIONS_TABLE: 'calculations',
      SUPABASE_PROFILES_TABLE: 'profiles'
    },
    fetchRates: async () => {
      if (shouldFail) {
        throw new Error('Upstream unavailable');
      }
      return SAMPLE_CBU_PAYLOAD;
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const htmlRes = await httpGet(port, '/');
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers['content-type'], /text\/html/);
    assert.match(htmlRes.body, /Valyuta kalkulyatori/);

    const mjsRes = await httpGet(port, '/converter.mjs');
    assert.equal(mjsRes.status, 200);
    assert.match(mjsRes.headers['content-type'], /application\/javascript/);

    const supaMjsRes = await httpGet(port, '/supabase.mjs');
    assert.equal(supaMjsRes.status, 200);
    assert.match(supaMjsRes.headers['content-type'], /application\/javascript/);

    // Dotfiles must never be served statically
    const envFileRes = await httpGet(port, '/.env');
    assert.equal(envFileRes.status, 403);
    const gitFileRes = await httpGet(port, '/.git/config');
    assert.equal(gitFileRes.status, 403);

    // /api/config exposes public Supabase config from .env
    const configRes = await httpGet(port, '/api/config');
    assert.equal(configRes.status, 200);
    assert.deepEqual(JSON.parse(configRes.body), {
      supabaseUrl: 'https://env-test.supabase.co',
      supabaseAnonKey: 'sb_publishable_env_key',
      calculationsTable: 'calculations',
      profilesTable: 'profiles'
    });

    const apiRes = await httpGet(port, '/api/rates');
    assert.equal(apiRes.status, 200);
    const parsed = JSON.parse(apiRes.body);
    assert.equal(parsed.length, 4);
    assert.equal(parsed[0].Date, '13.12.2026');

    const badDateRes = await httpGet(port, '/api/rates?date=13-12-2026');
    assert.equal(badDateRes.status, 400);

    shouldFail = true;
    const errRes = await httpGet(port, '/api/rates');
    assert.equal(errRes.status, 502);
    const errBody = JSON.parse(errRes.body);
    assert.ok(errBody.error);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('supabase module builds calculation payload and validates config', async () => {
  const converter = await import('../converter.mjs');
  const supa = await import('../supabase.mjs');

  const normalized = converter.normalizeCbuRates(SAMPLE_CBU_PAYLOAD);

  assert.deepEqual(
    supa.buildCalculationPayload(100, 'usd', normalized.currencies, 'user-123'),
    {
      amount: 100,
      from_currency: 'USD',
      result_uzs: 1280000,
      user_id: 'user-123'
    }
  );

  assert.deepEqual(
    supa.buildCalculationPayload(15, 'JPY', normalized.currencies),
    {
      amount: 15,
      from_currency: 'JPY',
      result_uzs: 1248
    }
  );

  assert.throws(() => supa.buildCalculationPayload(0, 'USD', normalized.currencies));
  assert.throws(() => supa.buildCalculationPayload(-5, 'USD', normalized.currencies));

  // Default empty/placeholder configs must fail validation with .env guidance
  assert.throws(
    () => supa.validateSupabaseConfig({ url: '', anonKey: '' }),
    /SUPABASE_URL/
  );
  assert.throws(
    () => supa.validateSupabaseConfig({ url: 'https://your-project-ref.supabase.co', anonKey: 'sb_publishable_your_key_here' }),
    /SUPABASE_URL/
  );
  assert.throws(
    () => supa.validateSupabaseConfig({ url: 'https://demo.supabase.co/', anonKey: 'sb_publishable_your_key_here' }),
    /SUPABASE_PUBLISHABLE_KEY/
  );

  // loadSupabaseConfig loads runtime values from /api/config
  const loaded = await supa.loadSupabaseConfig({
    force: true,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        supabaseUrl: 'https://loaded-from-env.supabase.co/',
        supabaseAnonKey: 'sb_publishable_loaded',
        calculationsTable: 'calculations',
        profilesTable: 'profiles'
      })
    })
  });
  assert.equal(loaded.url, 'https://loaded-from-env.supabase.co');
  assert.equal(loaded.anonKey, 'sb_publishable_loaded');

  assert.deepEqual(
    supa.validateSupabaseConfig({
      url: 'https://demo.supabase.co///',
      anonKey: 'anon-secret-key',
      table: 'calculations'
    }),
    {
      url: 'https://demo.supabase.co',
      anonKey: 'anon-secret-key',
      table: 'calculations',
      profilesTable: 'profiles'
    }
  );
});

test('supabase saveCalculation requires login and sends user_id when authenticated', async () => {
  const supa = await import('../supabase.mjs');
  const calls = [];
  const session = {
    access_token: 'user-jwt-token',
    refresh_token: 'refresh-tok',
    user: { id: 'user-uuid-1', email: 'ali@example.com' }
  };

  const payload = { amount: 100, from_currency: 'USD', result_uzs: 1280000 };

  await assert.rejects(
    () =>
      supa.saveCalculation(payload, {
        config: { url: 'https://demo.supabase.co', anonKey: 'sb_publishable_test_key', table: 'calculations' },
        session: null
      }),
    /Avval tizimga kiring/
  );

  const mockFetchOk = async (url, init) => {
    calls.push({ url, init });
    return {
      ok: true,
      status: 201,
      headers: { get: () => '' }
    };
  };

  const saved = await supa.saveCalculation(payload, {
    config: {
      url: 'https://demo.supabase.co/',
      anonKey: 'sb_publishable_test_key',
      table: 'calculations'
    },
    session,
    fetchImpl: mockFetchOk
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://demo.supabase.co/rest/v1/calculations');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.apikey, 'sb_publishable_test_key');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer user-jwt-token');
  assert.equal(calls[0].init.headers.Prefer, 'return=minimal');
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    ...payload,
    user_id: 'user-uuid-1'
  });
  assert.equal(saved.user_id, 'user-uuid-1');

  const mockFetchErr = async () => ({
    ok: false,
    status: 401,
    json: async () => ({
      message: 'new row violates row-level security policy',
      hint: 'Create an INSERT policy for authenticated role'
    })
  });

  await assert.rejects(
    () =>
      supa.saveCalculation(payload, {
        config: { url: 'https://demo.supabase.co', anonKey: 'sb_publishable_test_key', table: 'calculations' },
        session,
        fetchImpl: mockFetchErr
      }),
    /new row violates row-level security policy/
  );
});

test('supabase auth and fetchUserCalculations work with email/password and order newest first', async () => {
  const supa = await import('../supabase.mjs');
  const calls = [];
  const config = {
    url: 'https://demo.supabase.co',
    anonKey: 'sb_publishable_test_key',
    table: 'calculations'
  };

  await assert.rejects(() => supa.signUpWithEmail('ali@example.com', '123456', { config }));
  await assert.rejects(
    () => supa.signUpWithEmail('bad-email', '123456', { config, data: { full_name: 'Ali Valiyev' } })
  );
  await assert.rejects(
    () => supa.signUpWithEmail('ali@example.com', '123', { config, data: { full_name: 'Ali Valiyev' } })
  );

  const mockAuthFetch = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith('/auth/v1/token?grant_type=password')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          access_token: 'jwt-abc',
          refresh_token: 'ref-abc',
          user: { id: 'u-1', email: 'ali@example.com' }
        })
      };
    }
    if (url.includes('/rest/v1/calculations')) {
      return {
        ok: true,
        status: 200,
        json: async () => [
          {
            id: 2,
            amount: 50,
            from_currency: 'EUR',
            result_uzs: 672000,
            user_id: 'u-1',
            created_at: '2026-12-19T12:10:00Z'
          }
        ]
      };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };

  const loginRes = await supa.signInWithEmail('ali@example.com', 'secret123', {
    config,
    fetchImpl: mockAuthFetch
  });
  assert.equal(loginRes.session.user.email, 'ali@example.com');
  assert.equal(loginRes.session.access_token, 'jwt-abc');

  const rows = await supa.fetchUserCalculations({
    config,
    session: loginRes.session,
    fetchImpl: mockAuthFetch
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].from_currency, 'EUR');

  const listCall = calls.find((c) => c.url.includes('/rest/v1/calculations'));
  assert.match(listCall.url, /user_id=eq\.u-1/);
  assert.match(listCall.url, /order=created_at\.desc/);
  assert.equal(listCall.init.headers.Authorization, 'Bearer jwt-abc');
});

test('supabase signUp sends full_name metadata and profiles read/update works', async () => {
  const supa = await import('../supabase.mjs');
  const calls = [];
  const config = {
    url: 'https://demo.supabase.co',
    anonKey: 'sb_publishable_test_key',
    table: 'calculations',
    profilesTable: 'profiles'
  };
  const session = {
    access_token: 'jwt-user-1',
    refresh_token: 'ref-1',
    user: { id: 'user-1', email: 'ali@example.com' }
  };

  const mockFetch = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith('/auth/v1/signup')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          access_token: 'jwt-user-1',
          refresh_token: 'ref-1',
          user: {
            id: 'user-1',
            email: 'ali@example.com',
            user_metadata: { full_name: 'Ali Valiyev' }
          }
        })
      };
    }
    if (url.includes('/rest/v1/profiles') && init.method === 'GET') {
      return {
        ok: true,
        status: 200,
        json: async () => [{ id: 'user-1', full_name: 'Ali Valiyev' }]
      };
    }
    if (url.includes('/rest/v1/profiles') && init.method === 'PATCH') {
      const body = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        json: async () => [{ id: 'user-1', full_name: body.full_name }]
      };
    }
    return { ok: true, status: 200, json: async () => [] };
  };

  const signUpRes = await supa.signUpWithEmail('Ali@Example.com', 'secret123', {
    config,
    data: { full_name: 'Ali Valiyev' },
    fetchImpl: mockFetch
  });
  assert.equal(signUpRes.session.user.id, 'user-1');

  const signUpCall = calls.find((c) => c.url.endsWith('/auth/v1/signup'));
  assert.deepEqual(JSON.parse(signUpCall.init.body), {
    email: 'ali@example.com',
    password: 'secret123',
    data: { full_name: 'Ali Valiyev' }
  });

  const profile = await supa.fetchUserProfile({ config, session, fetchImpl: mockFetch });
  assert.deepEqual(profile, { id: 'user-1', full_name: 'Ali Valiyev' });

  const updated = await supa.updateUserProfile('Vali Aliyev', {
    config,
    session,
    fetchImpl: mockFetch
  });
  assert.deepEqual(updated, { id: 'user-1', full_name: 'Vali Aliyev' });

  const patchCall = calls.find((c) => c.init.method === 'PATCH');
  assert.match(patchCall.url, /\/rest\/v1\/profiles\?id=eq\.user-1$/);
  assert.equal(patchCall.init.headers.Authorization, 'Bearer jwt-user-1');
  assert.deepEqual(JSON.parse(patchCall.init.body), { full_name: 'Vali Aliyev' });
});

test('vercel serverless handlers (api/rates.js and api/config.js) work standalone', async () => {
  const handleRates = require('../api/rates.js');
  const handleConfig = require('../api/config.js');
  const fs = require('node:fs');
  const path = require('node:path');

  const vercelCfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'vercel.json'), 'utf8'));
  assert.equal(vercelCfg.framework, null);
  assert.ok(vercelCfg.functions['api/*.js']);

  function createMockRes() {
    const headers = {};
    let body = '';
    return {
      statusCode: 0,
      headers,
      setHeader(k, v) {
        headers[k.toLowerCase()] = v;
      },
      end(chunk) {
        body += chunk || '';
      },
      getBody() {
        return JSON.parse(body);
      }
    };
  }

  // api/config.js
  const cfgRes = createMockRes();
  handleConfig(
    { method: 'GET', url: '/api/config' },
    cfgRes,
    {
      env: {
        SUPABASE_URL: 'https://vercel-proj.supabase.co',
        SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_vercel'
      }
    }
  );
  assert.equal(cfgRes.statusCode, 200);
  assert.deepEqual(cfgRes.getBody(), {
    supabaseUrl: 'https://vercel-proj.supabase.co',
    supabaseAnonKey: 'sb_publishable_vercel',
    calculationsTable: 'calculations',
    profilesTable: 'profiles'
  });

  // api/rates.js with Vercel-style req.query.date
  let requestedUrl = '';
  const ratesRes = createMockRes();
  await handleRates(
    { method: 'GET', url: '/api/rates?date=2026-12-19', query: { date: '2026-12-19' } },
    ratesRes,
    {
      fetchRates: async (url) => {
        requestedUrl = url;
        return SAMPLE_CBU_PAYLOAD;
      }
    }
  );
  assert.equal(ratesRes.statusCode, 200);
  assert.equal(requestedUrl, 'https://cbu.uz/uz/arkhiv-kursov-valyut/json/all/2026-12-19/');
  assert.equal(ratesRes.getBody().length, 4);

  // Method not allowed
  const postRes = createMockRes();
  await handleRates({ method: 'POST', url: '/api/rates' }, postRes);
  assert.equal(postRes.statusCode, 405);
});
