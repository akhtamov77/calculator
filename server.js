const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const CBU_BASE_URL = 'https://cbu.uz/uz/arkhiv-kursov-valyut/json/';
const ROOT_DIR = __dirname;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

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

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function serveStatic(reqPath, res, method = 'GET') {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(reqPath);
  } catch {
    sendJson(res, 400, { error: 'Bad request' });
    return;
  }

  const safePath = decodedPath === '/' ? '/index.html' : decodedPath;
  const resolved = path.resolve(ROOT_DIR, `.${safePath}`);

  if (!resolved.startsWith(ROOT_DIR + path.sep) && resolved !== path.join(ROOT_DIR, 'index.html')) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }

  fs.readFile(resolved, (err, content) => {
    if (err) {
      if (err.code === 'ENOENT') {
        sendJson(res, 404, { error: 'Not found' });
      } else {
        sendJson(res, 500, { error: 'Internal server error' });
      }
      return;
    }

    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream'
    });
    res.end(method === 'HEAD' ? undefined : content);
  });
}

function createServer(options = {}) {
  const ratesFetcher = options.fetchRates || fetchCbuRates;

  return http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (req.method === 'GET' && reqUrl.pathname === '/api/rates') {
      const dateParam = reqUrl.searchParams.get('date');
      const targetUrl = buildCbuUrl(dateParam);

      if (!targetUrl) {
        sendJson(res, 400, {
          error: "Sana formati noto'g'ri. YYYY-MM-DD ko'rinishida yuboring."
        });
        return;
      }

      try {
        const data = await ratesFetcher(targetUrl);
        sendJson(res, 200, data);
      } catch (err) {
        sendJson(res, 502, {
          error: "Markaziy bank API'sidan ma'lumot olishda xatolik yuz berdi.",
          details: err.message
        });
      }
      return;
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      serveStatic(reqUrl.pathname, res, req.method);
      return;
    }

    sendJson(res, 405, { error: 'Method not allowed' });
  });
}

if (require.main === module) {
  const server = createServer();
  server.listen(PORT, HOST, () => {
    console.log(`Valyuta kalkulyatori ishga tushdi: http://${HOST}:${PORT}`);
  });
}

module.exports = {
  buildCbuUrl,
  createServer,
  fetchCbuRates
};
