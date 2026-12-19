const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');

const { buildCbuUrl, fetchCbuRates, sendJson } = require('./lib/cbu');
const handleRates = require('./api/rates');
const handleConfig = require('./api/config');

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

    if (reqUrl.pathname === '/api/config') {
      handleConfig(req, res, { env });
      return;
    }

    if (reqUrl.pathname === '/api/rates') {
      await handleRates(req, res, { fetchRates: ratesFetcher });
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
