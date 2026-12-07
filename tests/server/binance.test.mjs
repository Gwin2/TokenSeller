import { describe, expect, it } from 'vitest';

let binance;
try {
  binance = await import('../../server/binance.mjs');
} catch {
  // The missing implementation is asserted below during RED.
}

function api() {
  expect(typeof binance?.fetchTicker).toBe('function');
  expect(typeof binance?.fetchCandles).toBe('function');
  return binance;
}

const jsonResponse = (value, status = 200, headers = {}) => new Response(JSON.stringify(value), { status, headers });

describe('Binance public market adapter', () => {
  it('normalizes and validates a 24-hour ticker', async () => {
    const fetchImpl = async () => jsonResponse({
      symbol: 'BTCUSDT', lastPrice: '64000.5', priceChangePercent: '2.1',
      quoteVolume: '900000', highPrice: '65000', lowPrice: '62000',
    });
    const ticker = await api().fetchTicker('BTCUSDT', fetchImpl);
    expect(ticker).toMatchObject({ symbol: 'BTCUSDT', lastPrice: 64000.5, changePercent: 2.1, quoteVolume: 900000 });
    expect(ticker.updatedAt).toEqual(expect.any(Number));
  });

  it('sorts valid candles chronologically and rejects malformed prices', async () => {
    const rows = [
      [3600000, '12', '14', '11', '13', '4', 7199999],
      [0, '10', '13', '9', '12', '3', 3599999],
    ];
    const fetchImpl = async () => jsonResponse(rows);
    const candles = await api().fetchCandles('ETHUSDT', '1h', undefined, undefined, fetchImpl);
    expect(candles.map((candle) => candle.openTime)).toEqual([0, 3600000]);
    await expect(api().fetchCandles('ETHUSDT', '1h', undefined, undefined, async () => jsonResponse([
      [0, '10', '8', '9', '12', '3', 3599999],
    ]))).rejects.toThrow(/candle/i);
  });

  it('backs off using Retry-After after a rate limit', async () => {
    let attempts = 0;
    const waits = [];
    const fetchImpl = async () => {
      attempts += 1;
      if (attempts === 1) return jsonResponse({ code: -1003 }, 429, { 'retry-after': '0.25' });
      return jsonResponse({
        symbol: 'BTCUSDT', lastPrice: '10', priceChangePercent: '0',
        quoteVolume: '100', highPrice: '11', lowPrice: '9',
      });
    };
    const ticker = await api().fetchTicker('BTCUSDT', fetchImpl, async (milliseconds) => { waits.push(milliseconds); });
    expect(attempts).toBe(2);
    expect(waits).toEqual([250]);
    expect(ticker.lastPrice).toBe(10);
  });

  it('returns a typed provider error after repeated rate limits', async () => {
    const fetchImpl = async () => jsonResponse({ code: -1003 }, 429, { 'retry-after': '0' });
    await expect(api().fetchTicker('BTCUSDT', fetchImpl, async () => {})).rejects.toMatchObject({ status: 429 });
  });
});
