import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const MAX_STATE_BYTES = 256 * 1024;

export function defaultAppState() {
  return {
    schemaVersion: 1,
    watchlist: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'],
    holdings: [],
    settings: { theme: 'dark', quoteAsset: 'USDT' },
    strategies: [],
    paperAccounts: [],
  };
}

const symbolPattern = /^(?!USDT)[A-Z0-9]{2,20}USDT$/;
const rootKeys = ['schemaVersion', 'watchlist', 'holdings', 'settings', 'strategies', 'paperAccounts'];

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function assertOnlyKeys(value, allowed, label) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new TypeError(`${label} contains unknown field "${key}"`);
  }
}

function assertFinitePositive(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new TypeError(`${label} must be a finite positive number`);
  }
}

function assertSafeJson(value, label = 'state', seen = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (typeof value !== 'object' || seen.has(value)) throw new TypeError(`${label} must contain JSON data only`);
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) assertSafeJson(item, label, seen);
  } else {
    if (!isRecord(value)) throw new TypeError(`${label} must contain plain objects`);
    for (const key of Object.keys(value)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        throw new TypeError(`${label} contains an unsafe field`);
      }
      assertSafeJson(value[key], label, seen);
    }
  }
  seen.delete(value);
}

export function validateAppState(state) {
  if (!isRecord(state)) throw new TypeError('state must be an object');
  assertOnlyKeys(state, rootKeys, 'state');
  if (state.schemaVersion !== 1) throw new TypeError('schemaVersion must be 1');
  if (!Array.isArray(state.watchlist) || state.watchlist.length < 1 || state.watchlist.length > 50 ||
      state.watchlist.some((symbol) => typeof symbol !== 'string' || !symbolPattern.test(symbol)) ||
      new Set(state.watchlist).size !== state.watchlist.length) {
    throw new TypeError('watchlist must contain 1–50 unique USDT symbols');
  }
  if (!Array.isArray(state.holdings) || state.holdings.length > 100) {
    throw new TypeError('holdings must be an array of at most 100 positions');
  }
  for (const holding of state.holdings) {
    if (!isRecord(holding)) throw new TypeError('holding must be an object');
    assertOnlyKeys(holding, ['symbol', 'quantity', 'averageEntry'], 'holding');
    if (typeof holding.symbol !== 'string' || !symbolPattern.test(holding.symbol)) {
      throw new TypeError('holding symbol must be a USDT pair');
    }
    assertFinitePositive(holding.quantity, 'holding quantity');
    assertFinitePositive(holding.averageEntry, 'holding averageEntry');
  }
  if (!isRecord(state.settings)) throw new TypeError('settings must be an object');
  assertOnlyKeys(state.settings, ['theme', 'quoteAsset'], 'settings');
  if (!['light', 'dark'].includes(state.settings.theme) || state.settings.quoteAsset !== 'USDT') {
    throw new TypeError('settings must use a supported theme and USDT quote asset');
  }
  for (const field of ['strategies', 'paperAccounts']) {
    if (!Array.isArray(state[field]) || state[field].length > 100) {
      throw new TypeError(`${field} must be an array with at most 100 entries`);
    }
  }
  assertSafeJson(state);
  if (Buffer.byteLength(JSON.stringify(state), 'utf8') > MAX_STATE_BYTES) {
    throw new TypeError(`state exceeds ${MAX_STATE_BYTES} bytes`);
  }
  return state;
}

export function openStore(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      json TEXT NOT NULL
    )
  `);
  const read = db.prepare('SELECT json FROM app_state WHERE id = 1');
  const insertDefault = db.prepare('INSERT OR IGNORE INTO app_state (id, json) VALUES (1, ?)');
  insertDefault.run(JSON.stringify(defaultAppState()));
  const write = db.prepare('INSERT INTO app_state (id, json) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json');
  const save = db.transaction((json) => write.run(json));

  return {
    getState() {
      const row = read.get();
      return JSON.parse(row.json);
    },
    saveState(state) {
      validateAppState(state);
      const json = JSON.stringify(state);
      save(json);
      return JSON.parse(json);
    },
    close() {
      db.close();
    },
  };
}
