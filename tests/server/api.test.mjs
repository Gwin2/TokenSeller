import { afterEach, describe, expect, it } from 'vitest';

let apiModule;
let storeModule;
try {
  [apiModule, storeModule] = await Promise.all([
    import('../../server/server.mjs'),
    import('../../server/store.mjs'),
  ]);
} catch {
  // Keep the missing API as an assertion failure during RED.
}

let server;
let api;
afterEach(async () => {
  if (server?.listening) await new Promise((resolve) => server.close(resolve));
  api?.close();
  server = undefined;
  api = undefined;
});

async function startApi(market, portfolioData, marketNews) {
  expect(typeof apiModule?.createApiHandler).toBe('function');
  expect(typeof storeModule?.openStore).toBe('function');
  api = apiModule.createApiHandler({ store: storeModule.openStore(':memory:'), market, portfolioData, marketNews });
  const { createServer } = await import('node:http');
  server = createServer((request, response) => api(request, response, () => {
    response.writeHead(404).end();
  }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${server.address().port}/api/state`;
}

describe('local state API', () => {
  it('reads and persists the validated application state', async () => {
    const url = await startApi();
    const initial = await fetch(url);
    expect(initial.status).toBe(200);
    const state = await initial.json();
    expect(state.schemaVersion).toBe(1);

    const updated = { ...state, watchlist: ['BTCUSDT'] };
    const saved = await fetch(url, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(updated),
    });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual(updated);
  });

  it('rejects malformed or oversized state without saving it', async () => {
    const url = await startApi();
    const before = await (await fetch(url)).json();
    const invalid = await fetch(url, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...before, watchlist: ['BTC/USDT'] }),
    });
    expect(invalid.status).toBe(400);

    const oversized = await fetch(url, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...before, padding: 'x'.repeat(257 * 1024) }),
    });
    expect(oversized.status).toBe(413);
    expect(await (await fetch(url)).json()).toEqual(before);
  });

  it('serves validated market requests through the injected public provider', async () => {
    const market = {
      fetchTicker: async (symbol) => ({ symbol, lastPrice: 42 }),
      fetchCandles: async (symbol, interval, startTime, endTime) => [{ symbol, interval, startTime, endTime }],
    };
    const base = (await startApi(market)).replace('/api/state', '');
    const ticker = await fetch(`${base}/api/market/ticker?symbol=BTCUSDT`);
    expect(await ticker.json()).toEqual({ symbol: 'BTCUSDT', lastPrice: 42 });
    const history = await fetch(`${base}/api/market/klines?symbol=ETHUSDT&interval=1h&startTime=10&endTime=20`);
    expect(await history.json()).toEqual([{ symbol: 'ETHUSDT', interval: '1h', startTime: 10, endTime: 20 }]);
  });

  it('serves portfolio quotes, history and FX through the local API', async () => {
    const calls = [];
    const portfolioData = {
      quote: async (...args) => { calls.push(args); return { price: 275, currency: 'RUB' }; },
      history: async () => ({ points: [{ date: '2026-12-17', close: 275 }] }),
      fx: async () => ({ base: 'RUB', rates: { RUB: 1, USD: 83 } }),
    };
    const base = (await startApi(undefined, portfolioData)).replace('/api/state', '');
    const quote = await fetch(`${base}/api/portfolio/quote?source=moex&symbol=SBER&type=stock`);
    expect(await quote.json()).toEqual({ price: 275, currency: 'RUB' });
    expect(calls).toEqual([['moex', 'SBER', 'stock']]);
    const history = await fetch(`${base}/api/portfolio/history?source=moex&symbol=SBER&type=stock`);
    expect((await history.json()).points).toHaveLength(1);
    const fx = await fetch(`${base}/api/portfolio/fx?base=RUB`);
    expect((await fx.json()).rates.USD).toBe(83);
    expect((await fetch(`${base}/api/portfolio/quote`, { method: 'POST' })).status).toBe(405);
    expect((await fetch(`${base}/api/portfolio/unknown`)).status).toBe(404);
  });

  it('serves asset news without accepting writes', async () => {
    const marketNews = { search: async (symbol, name, market) => ({ symbol, name, market, articles: [] }) };
    const base = (await startApi(undefined, undefined, marketNews)).replace('/api/state', '');
    const response = await fetch(`${base}/api/portfolio/news?symbol=SBER&name=%D0%A1%D0%B1%D0%B5%D1%80%D0%B1%D0%B0%D0%BD%D0%BA&market=ru`);
    expect(await response.json()).toMatchObject({ symbol: 'SBER', market: 'ru' });
    expect((await fetch(`${base}/api/portfolio/news`, { method: 'POST' })).status).toBe(405);
  });

  it('exposes provider backoff details when Binance rate-limits a request', async () => {
    const market = {
      fetchTicker: async () => { throw Object.assign(new Error('Rate limited'), { status: 429, retryAfterMs: 250 }); },
      fetchCandles: async () => [],
    };
    const base = (await startApi(market)).replace('/api/state', '');
    const response = await fetch(`${base}/api/market/ticker?symbol=BTCUSDT`);
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('0.25');
    expect(await response.json()).toMatchObject({ error: 'Rate limited', retryAfterMs: 250 });
  });
});
