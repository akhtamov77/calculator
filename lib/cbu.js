const https = require('node:https');

const CBU_BASE_URL = 'https://cbu.uz/uz/arkhiv-kursov-valyut/json/';

/**
 * Send a JSON response compatible with both Node http.ServerResponse and Vercel functions.
 */
function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

/**
 * Build the CBU API URL for either the latest rates or a validated YYYY-MM-DD date.
 */
function buildCbuUrl(dateParam) {
  if (!dateParam) {
    return CBU_BASE_URL;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
    return null;
  }
  return `${CBU_BASE_URL}all/${dateParam}/`;
}

/**
 * Fetch JSON from the CBU endpoint with a timeout and basic validation.
 */
function fetchCbuRates(targetUrl, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      targetUrl,
      {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'ValyutaKalkulyatori/1.0'
        },
        timeout: timeoutMs
      },
      (res) => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          const err = new Error(`CBU API returned status ${res.statusCode}`);
          err.statusCode = res.statusCode;
          reject(err);
          return;
        }

        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          try {
            const raw = Buffer.concat(chunks).toString('utf8');
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed)) {
              reject(new Error('Invalid CBU payload: expected JSON array'));
              return;
            }
            resolve(parsed);
          } catch (parseErr) {
            reject(new Error(`Failed to parse CBU JSON: ${parseErr.message}`));
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('CBU API request timed out'));
    });

    req.on('error', (err) => {
      reject(err);
    });
  });
}

module.exports = {
  CBU_BASE_URL,
  buildCbuUrl,
  fetchCbuRates,
  sendJson
};
