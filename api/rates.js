const { URL } = require('node:url');
const { buildCbuUrl, fetchCbuRates, sendJson } = require('../lib/cbu');

/**
 * Handle GET /api/rates requests for both Vercel Serverless Functions and local Node server.
 */
async function handleRates(req, res, options = {}) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const reqUrl = new URL(req.url || '/', `http://${req.headers?.host || 'localhost'}`);
  const dateParam = req.query?.date ?? reqUrl.searchParams.get('date');
  const targetUrl = buildCbuUrl(dateParam);

  if (!targetUrl) {
    sendJson(res, 400, {
      error: "Sana formati noto'g'ri. YYYY-MM-DD ko'rinishida yuboring."
    });
    return;
  }

  const ratesFetcher = options.fetchRates || fetchCbuRates;

  try {
    const data = await ratesFetcher(targetUrl);
    sendJson(res, 200, data);
  } catch (err) {
    sendJson(res, 502, {
      error: "Markaziy bank API'sidan ma'lumot olishda xatolik yuz berdi.",
      details: err.message
    });
  }
}

module.exports = handleRates;
module.exports.handleRates = handleRates;
