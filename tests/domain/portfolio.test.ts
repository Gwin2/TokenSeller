import { describe, expect, it } from 'vitest';
import { buildPortfolioSnapshot } from '../../src/domain/portfolio';
import type { AppState } from '../../src/domain/state';

const state: AppState = {
  schemaVersion: 1, watchlist: ['BTCUSDT'],
  holdings: [{ symbol: 'BTCUSDT', quantity: 0.1, averageEntry: 40000 }],
  portfolio: { baseCurrency: 'RUB', assets: [
    { id: 'stock-1', type: 'stock', name: 'Apple', symbol: 'AAPL', currency: 'USD', quantity: 2, averageEntry: 180, currentPrice: 190, quoteSource: 'twelve-data' },
    { id: 'cash-1', type: 'cash', name: 'Наличные', symbol: '', currency: 'RUB', quantity: 1000, averageEntry: 1, currentPrice: 1, quoteSource: 'manual' },
  ] },
  settings: { theme: 'dark', quoteAsset: 'USDT' }, strategies: [], paperAccounts: [],
};

describe('portfolio valuation', () => {
  it('combines legacy crypto and traditional positions in RUB', () => {
    const quotes = new Map([
      ['legacy:0', { price: 45000, currency: 'USDT' as const, source: 'Binance', asOf: '' }],
      ['stock-1', { price: 200, currency: 'USD' as const, source: 'Twelve Data', asOf: '' }],
    ]);
    const result = buildPortfolioSnapshot(state, quotes, { base: 'RUB', rates: { RUB: 1, USD: 80, USDT: 79 } });
    expect(result.complete).toBe(true);
    expect(result.totalBase).toBe(4500 * 79 + 400 * 80 + 1000);
    expect(result.pnlBase).toBe(500 * 79 + 40 * 80);
    expect(result.rows.map((row) => row.type)).toEqual(['crypto', 'stock', 'cash']);
  });

  it('does not present a partial total as a complete portfolio value', () => {
    const result = buildPortfolioSnapshot(state, new Map(), { base: 'RUB', rates: { RUB: 1, USD: 80, USDT: 79 } });
    expect(result.complete).toBe(false);
    expect(result.totalBase).toBeUndefined();
    expect(result.rows[0].priceStatus).toBe('missing');
    expect(result.rows[1].priceStatus).toBe('manual');
  });

  it('uses the saved manual fallback when a provider returns another currency', () => {
    const quotes = new Map([['stock-1', { price: 200, currency: 'EUR' as const, source: 'Twelve Data', asOf: '' }]]);
    const result = buildPortfolioSnapshot({ ...state, holdings: [] }, quotes, { base: 'RUB', rates: { RUB: 1, USD: 80 } });
    expect(result.rows[0].price).toBe(190);
    expect(result.rows[0].priceStatus).toBe('manual');
  });
});
