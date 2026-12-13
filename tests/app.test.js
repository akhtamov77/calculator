const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { buildCbuUrl, createServer } = require('../server.js');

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

test('server serves static files and proxies /api/rates', async () => {
  let shouldFail = false;
  const server = createServer({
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
