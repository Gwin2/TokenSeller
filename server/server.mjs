import { createServer } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openStore, MAX_STATE_BYTES } from './store.mjs';
import { fetchCandles, fetchTicker } from './binance.mjs';
import { createPortfolioData } from './portfolio-data.mjs';
import { createMarketNews } from './market-news.mjs';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readJsonBody(request) {
  let size = 0;
  let oversized = false;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_STATE_BYTES) oversized = true;
    else if (!oversized) chunks.push(chunk);
  }
  if (oversized) throw new HttpError(413, 'Request body exceeds 256 KiB');
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'Request body must be valid JSON');
  }
}

function sendJson(response, status, value, headers = {}) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
    'x-content-type-options': 'nosniff',
    ...headers,
  });
  response.end(body);
}

export function createApiHandler({
  store = openStore(resolve(process.env.TOKENSELLER_DATA_DIR ?? 'data', 'tokenseller.sqlite')),
  market = { fetchTicker, fetchCandles },
  portfolioData = createPortfolioData(),
  marketNews = createMarketNews(),
} = {}) {
  const handler = (request, response, next = () => {}) => {
    let pathname;
    try {
      var url = new URL(request.url, 'http://127.0.0.1');
      pathname = url.pathname;
    } catch {
      sendJson(response, 400, { error: 'Invalid request URL' });
      return;
    }
    if (pathname === '/api/market/ticker' || pathname === '/api/market/klines') {
      if (request.method !== 'GET') {
        response.setHeader('allow', 'GET');
        sendJson(response, 405, { error: 'Method not allowed' });
        return;
      }
      const symbol = url.searchParams.get('symbol') ?? '';
      const parseTime = (key) => {
        const value = url.searchParams.get(key);
        if (value === null || value === '') return undefined;
        if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new TypeError(`${key} must be a non-negative integer`);
        return Number(value);
      };
      let pending;
      try {
        pending = pathname === '/api/market/ticker'
          ? market.fetchTicker(symbol)
          : market.fetchCandles(symbol, url.searchParams.get('interval') ?? '', parseTime('startTime'), parseTime('endTime'));
      } catch (error) {
        sendJson(response, 400, { error: error.message });
        return;
      }
      void Promise.resolve(pending)
        .then((result) => sendJson(response, 200, result))
        .catch((error) => {
          const status = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599 ? error.status : 502;
          const headers = error.retryAfterMs ? { 'retry-after': String(error.retryAfterMs / 1000) } : {};
          sendJson(response, status, { error: error.message, retryAfterMs: error.retryAfterMs ?? 0 }, headers);
        });
      return;
    }
    if (pathname.startsWith('/api/market/')) {
      sendJson(response, 404, { error: 'Unknown market endpoint' });
      return;
    }
    if (pathname.startsWith('/api/portfolio/')) {
      if (!['/api/portfolio/quote', '/api/portfolio/history', '/api/portfolio/fx', '/api/portfolio/news'].includes(pathname)) {
        sendJson(response, 404, { error: 'Unknown portfolio endpoint' });
        return;
      }
      if (request.method !== 'GET') {
        response.setHeader('allow', 'GET');
        sendJson(response, 405, { error: 'Method not allowed' });
        return;
      }
      let pending;
      try {
        pending = pathname === '/api/portfolio/news'
          ? marketNews.search(url.searchParams.get('symbol') ?? '', url.searchParams.get('name') ?? '', url.searchParams.get('market') ?? '')
          : pathname === '/api/portfolio/fx'
          ? portfolioData.fx(url.searchParams.get('base') ?? '')
          : portfolioData[pathname === '/api/portfolio/quote' ? 'quote' : 'history'](
            url.searchParams.get('source') ?? '', url.searchParams.get('symbol') ?? '', url.searchParams.get('type') ?? '');
      } catch (error) {
        sendJson(response, error.status ?? 400, { error: error.message });
        return;
      }
      void Promise.resolve(pending)
        .then((result) => sendJson(response, 200, result))
        .catch((error) => sendJson(response, error.status ?? 502, { error: error.message }));
      return;
    }
    if (pathname !== '/api/state') return next();
    if (request.method === 'GET') {
      sendJson(response, 200, store.getState());
      return;
    }
    if (request.method !== 'PUT') {
      response.setHeader('allow', 'GET, PUT');
      sendJson(response, 405, { error: 'Method not allowed' });
      return;
    }
    void readJsonBody(request)
      .then((state) => sendJson(response, 200, store.saveState(state)))
      .catch((error) => sendJson(response, error instanceof HttpError ? error.status : 400, {
        error: error instanceof HttpError ? error.message : error.message,
      }));
  };
  handler.close = () => store.close();
  return handler;
}

const mimeTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

function serveStatic(root, request, response) {
  if (!['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(405, { allow: 'GET, HEAD' }).end();
    return;
  }
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
  } catch {
    response.writeHead(400).end();
    return;
  }
  let file = resolve(root, `.${pathname}`);
  if (file !== root && !file.startsWith(`${root}${sep}`)) {
    response.writeHead(403).end();
    return;
  }
  try {
    if (!statSync(file).isFile()) file = resolve(root, 'index.html');
  } catch {
    file = resolve(root, 'index.html');
  }
  const type = mimeTypes[extname(file)] ?? 'application/octet-stream';
  response.writeHead(200, { 'content-type': type, 'x-content-type-options': 'nosniff' });
  if (request.method === 'HEAD') response.end();
  else createReadStream(file).pipe(response);
}

function startServer() {
  const root = resolve('dist');
  const api = createApiHandler();
  const server = createServer((request, response) => api(request, response, () => serveStatic(root, request, response)));
  const port = Number(process.env.PORT ?? 4173);
  server.listen(port, process.env.TOKENSELLER_HOST ?? '127.0.0.1', () => {
    process.stdout.write(`TokenSeller is available at http://127.0.0.1:${port}\n`);
  });
  const close = () => server.close(() => {
    api.close();
    process.exit(0);
  });
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
}

if (process.argv[1] && import.meta.url === pathToFileURL(fileURLToPath(import.meta.url)).href &&
    resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startServer();
}
