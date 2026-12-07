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
});
