import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let storeModule;
try {
  storeModule = await import('../../server/store.mjs');
} catch {
  // Keep the missing implementation as an assertion failure during RED.
}

const directories = [];
afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function createStore() {
  expect(typeof storeModule?.openStore, 'openStore must be exported').toBe('function');
  const directory = mkdtempSync(join(tmpdir(), 'tokenseller-store-'));
  directories.push(directory);
  return storeModule.openStore(join(directory, 'state.sqlite'));
}

describe('SQLite app state store', () => {
  it('creates a valid default state', () => {
    const store = createStore();
    try {
      expect(store.getState()).toEqual({
        schemaVersion: 1,
        watchlist: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'],
        holdings: [],
        portfolio: { baseCurrency: 'RUB', assets: [] },
        settings: { theme: 'dark', quoteAsset: 'USDT' },
        strategies: [],
        paperAccounts: [],
      });
    } finally {
      store.close();
    }
  });

  it('persists valid state across store instances', () => {
    const directory = mkdtempSync(join(tmpdir(), 'tokenseller-store-'));
    directories.push(directory);
    const path = join(directory, 'state.sqlite');
    const state = {
      schemaVersion: 1,
      watchlist: ['BTCUSDT'],
      holdings: [{ symbol: 'BTCUSDT', quantity: 0.25, averageEntry: 60000 }],
      settings: { theme: 'light', quoteAsset: 'USDT' },
      strategies: [],
      paperAccounts: [],
    };
    expect(typeof storeModule?.openStore, 'openStore must be exported').toBe('function');
    const first = storeModule.openStore(path);
    try {
      first.saveState(state);
    } finally {
      first.close();
    }
    const second = storeModule.openStore(path);
    try {
      expect(second.getState()).toEqual(state);
    } finally {
      second.close();
    }
  });

  it('rejects invalid state without overwriting persisted state', () => {
    const store = createStore();
    try {
      const before = store.getState();
      expect(() => store.saveState({ ...before, watchlist: ['BTC/USDT'] })).toThrow(/watchlist/i);
      expect(store.getState()).toEqual(before);
    } finally {
      store.close();
    }
  });

  it('persists positions from different asset classes', () => {
    const store = createStore();
    try {
      const state = store.getState();
      const assets = [
        { id: 'stock-1', type: 'stock', name: 'Apple', symbol: 'AAPL', currency: 'USD', quantity: 3, averageEntry: 180, currentPrice: 190, quoteSource: 'twelve-data' },
        { id: 'etf-1', type: 'etf', name: 'Фонд', symbol: 'FXUS', currency: 'RUB', quantity: 5, averageEntry: 120, currentPrice: 125, quoteSource: 'moex' },
        { id: 'bond-1', type: 'bond', name: 'Облигация', symbol: 'SU26238RMFS4', currency: 'RUB', quantity: 10, averageEntry: 900, currentPrice: 950, quoteSource: 'manual' },
        { id: 'crypto-1', type: 'crypto', name: 'Ethereum', symbol: 'ETHUSDT', currency: 'USDT', quantity: 0.5, averageEntry: 3000, currentPrice: 3200, quoteSource: 'binance' },
        { id: 'cash-1', type: 'cash', name: 'Наличные', symbol: '', currency: 'EUR', quantity: 1000, averageEntry: 1, currentPrice: 1, quoteSource: 'manual' },
        { id: 'property-1', type: 'real-estate', name: 'Квартира', symbol: '', currency: 'RUB', quantity: 1, averageEntry: 8000000, currentPrice: 8500000, quoteSource: 'manual' },
        { id: 'other-1', type: 'other', name: 'Золото', symbol: '', currency: 'USD', quantity: 2, averageEntry: 2500, currentPrice: 2600, quoteSource: 'manual' },
      ];
      store.saveState({ ...state, portfolio: { baseCurrency: 'RUB', assets } });
      expect(store.getState().portfolio).toEqual({ baseCurrency: 'RUB', assets });
    } finally {
      store.close();
    }
  });

  it('rejects invalid portfolio positions without changing saved data', () => {
    const store = createStore();
    try {
      const before = store.getState();
      const valid = { id: 'stock-1', type: 'stock', name: 'Apple', symbol: 'AAPL', currency: 'USD', quantity: 3, averageEntry: 180, currentPrice: 190, quoteSource: 'twelve-data' };
      const invalid = [
        [{ ...valid, quantity: -1 }],
        [{ ...valid, currentPrice: Number.POSITIVE_INFINITY }],
        [{ ...valid, type: 'option' }],
        [{ ...valid, quoteSource: 'binance' }],
        [valid, { ...valid }],
      ];
      for (const assets of invalid) {
        expect(() => store.saveState({ ...before, portfolio: { baseCurrency: 'USD', assets } })).toThrow();
        expect(store.getState()).toEqual(before);
      }
    } finally {
      store.close();
    }
  });

  it('stores confirmed target weights only when all assets total 100%', () => {
    const store = createStore();
    try {
      const state = store.getState();
      const asset = { id: 'stock-1', type: 'stock', name: 'Apple', symbol: 'AAPL', currency: 'USD', quantity: 3, averageEntry: 180, currentPrice: 190, quoteSource: 'manual' };
      const portfolio = { baseCurrency: 'RUB', assets: [asset], targetWeights: { 'stock-1': 100 } };
      store.saveState({ ...state, portfolio });
      expect(store.getState().portfolio.targetWeights['stock-1']).toBe(100);
      expect(() => store.saveState({ ...state, portfolio: { ...portfolio, targetWeights: { 'stock-1': 90 } } })).toThrow(/target weights/);
      expect(() => store.saveState({ ...state, portfolio: { ...portfolio, targetWeights: { other: 100 } } })).toThrow(/target weights/);
    } finally { store.close(); }
  });
});
