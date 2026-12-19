const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');

const ROOT_DIR = __dirname;

/**
 * Parse KEY=VALUE pairs from .env file content without external dependencies.
 */
function parseEnvContent(content) {
  const parsed = {};
  const lines = String(content || '').split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const cleanLine = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
    const eqIdx = cleanLine.indexOf('=');
    if (eqIdx <= 0) continue;

    const key = cleanLine.slice(0, eqIdx).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;

    let value = cleanLine.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    } else {
      const commentIdx = value.indexOf(' #');
      if (commentIdx !== -1) {
        value = value.slice(0, commentIdx).trim();
      }
    }

    parsed[key] = value;
  }

  return parsed;
}

/**
 * Load environment variables from a .env file into targetEnv if not already set.
 */
function loadEnvFile(envPath = path.join(ROOT_DIR, '.env'), targetEnv = process.env) {
  if (!fs.existsSync(envPath)) {
    return {};
  }
  const content = fs.readFileSync(envPath, 'utf8');
  const parsed = parseEnvContent(content);
  for (const [key, value] of Object.entries(parsed)) {
    if (targetEnv[key] === undefined) {
      targetEnv[key] = value;
    }
  }
  return parsed;
}

loadEnvFile();

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const CBU_BASE_URL = 'https://cbu.uz/uz/arkhiv-kursov-valyut/json/';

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
  const segments = safePath.split('/').filter(Boolean);
  if (segments.some((seg) => seg.startsWith('.'))) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }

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
  const env = options.env || process.env;

  return http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (req.method === 'GET' && reqUrl.pathname === '/api/config') {
      sendJson(res, 200, {
        supabaseUrl: String(env.SUPABASE_URL || '').trim(),
        supabaseAnonKey: String(env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY || '').trim(),
        calculationsTable: String(env.SUPABASE_CALCULATIONS_TABLE || 'calculations').trim(),
        profilesTable: String(env.SUPABASE_PROFILES_TABLE || 'profiles').trim()
      });
      return;
    }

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
  fetchCbuRates,
  loadEnvFile,
  parseEnvContent
};
