import { readFileSync } from 'node:fs';
import { get as httpsGet } from 'node:https';
import { fetchCandles, fetchTicker } from './binance.mjs';

const moexCa = readFileSync(new URL('./certs/moex-root.pem', import.meta.url));
const symbolPattern = /^[A-Z0-9._:-]{1,32}$/;
const currencies = ['RUB', 'USD', 'EUR', 'USDT'];

function providerError(message, status = 502) {
  return Object.assign(new Error(message), { status });
}

function positive(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : undefined;
}

function tableRows(table) {
  if (!Array.isArray(table?.columns) || !Array.isArray(table?.data)) return [];
  return table.data.map((row) => Object.fromEntries(table.columns.map((key, index) => [key, row[index]])));
}

function moexMarket(type) {
  return type === 'bond' ? 'bonds' : 'shares';
}

function preferredBoard(type, board) {
  return type === 'bond' ? board === 'TQOB' : ['TQBR', 'TQTF'].includes(board);
}

export function parseMoexQuote(data, symbol, type) {
  const rows = tableRows(data.marketdata).filter((row) => row.SECID === symbol);
  const market = rows.find((row) => preferredBoard(type, row.BOARDID) && positive(row.LAST)) ??
    rows.find((row) => positive(row.LAST)) ??
    rows.find((row) => preferredBoard(type, row.BOARDID)) ?? rows[0];
  const rawPrice = positive(market?.LAST) ?? positive(market?.LCURRENTPRICE) ?? positive(market?.MARKETPRICE);
  if (!market || !rawPrice) throw providerError('MOEX не вернула цену инструмента', 404);
  const security = tableRows(data.securities).find((row) => row.SECID === symbol && row.BOARDID === market.BOARDID);
  let price = rawPrice;
  if (type === 'bond') {
    const faceValue = positive(security?.FACEVALUE);
    if (!faceValue || !['SUR', 'RUB'].includes(security?.FACEUNIT)) {
      throw providerError('MOEX не вернула номинал облигации в RUB');
    }
    const accrued = Number(security?.ACCRUEDINT ?? 0);
    if (!Number.isFinite(accrued) || accrued < 0) throw providerError('MOEX вернула некорректный НКД');
    price = rawPrice * faceValue / 100 + accrued;
  }
  return {
    price,
    currency: 'RUB',
    source: 'MOEX ISS',
    asOf: positive(market.LAST) ? `${market.SYSTIME ?? ''} MSK`.trim() : String(security?.PREVDATE ?? market.SYSTIME ?? ''),
    delayed: true,
  };
}

function moexJson(url) {
  return new Promise((resolve, reject) => {
    const request = httpsGet(url, { ca: moexCa, timeout: 8000 }, (response) => {
      if (response.statusCode !== 200) {
        response.resume();
        reject(providerError(`MOEX ответила HTTP ${response.statusCode}`));
        return;
      }
      const chunks = [];
      let size = 0;
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size > 2 * 1024 * 1024) request.destroy(providerError('Ответ MOEX слишком большой'));
        else chunks.push(chunk);
      });
      response.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch { reject(providerError('MOEX вернула некорректный JSON')); }
      });
    });
    request.on('timeout', () => request.destroy(providerError('Превышено время ожидания MOEX')));
    request.on('error', reject);
  });
}

async function fetchJson(url, headers = {}) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw providerError(`Источник котировок ответил HTTP ${response.status}`);
  return response.json();
}

function validateInstrument(source, symbol, type) {
  if (!symbolPattern.test(symbol)) throw providerError('Некорректный код инструмента', 400);
  if (source === 'binance' && (type !== 'crypto' || !/^(?!USDT)[A-Z0-9]{2,20}USDT$/.test(symbol))) {
    throw providerError('Binance принимает только криптопары USDT', 400);
  }
  if (['moex', 'twelve-data'].includes(source) && !['stock', 'etf', 'bond'].includes(type)) {
    throw providerError('Источник принимает только биржевые бумаги', 400);
  }
  if (!['binance', 'moex', 'twelve-data'].includes(source)) throw providerError('Неизвестный источник котировок', 400);
}

export function createPortfolioData({ requestJson = fetchJson, requestMoex = moexJson,
  market = { fetchTicker, fetchCandles }, apiKey = process.env.TWELVEDATA_API_KEY ?? '', now = Date.now } = {}) {
  const cache = new Map();
  const pending = new Map();
  async function cached(key, ttlMs, load) {
    const entry = cache.get(key);
    if (entry && now() - entry.at < ttlMs) return entry.value;
    if (pending.has(key)) return pending.get(key);
    const request = (async () => {
      try {
        const value = await load();
        cache.set(key, { value, at: now() });
        return value;
      } catch (error) {
        if (entry) return { ...entry.value, stale: true };
        throw error;
      } finally {
        pending.delete(key);
      }
    })();
    pending.set(key, request);
    return request;
  }

  async function quote(source, symbol, type) {
    validateInstrument(source, symbol, type);
    return cached(`quote:${source}:${symbol}:${type}`, source === 'binance' ? 30_000 : 300_000, async () => {
      if (source === 'binance') {
        const ticker = await market.fetchTicker(symbol);
        return { price: ticker.lastPrice, currency: 'USDT', source: 'Binance Spot', asOf: new Date(ticker.updatedAt).toISOString(), delayed: false };
      }
      if (source === 'moex') {
        const url = `https://iss.moex.com/iss/engines/stock/markets/${moexMarket(type)}/securities/${symbol}.json?iss.meta=off`;
        return parseMoexQuote(await requestMoex(url), symbol, type);
      }
      if (!apiKey) throw providerError('Для международных котировок задайте TWELVEDATA_API_KEY', 503);
      const url = `https://api.twelvedata.com/quote?symbol=${encodeURIComponent(symbol)}`;
      const data = await requestJson(url, { Authorization: `apikey ${apiKey}` });
      if (data.status === 'error') throw providerError(`Twelve Data: ${data.message ?? 'нет данных'}`);
      if (data.symbol !== symbol) throw providerError('Twelve Data вернула другой инструмент');
      const price = positive(data.close);
      if (!price || !currencies.includes(data.currency)) throw providerError('Twelve Data не вернула цену или валюту');
      return { price, currency: data.currency, source: 'Twelve Data', asOf: data.datetime ?? '', delayed: true };
    });
  }

  async function history(source, symbol, type) {
    validateInstrument(source, symbol, type);
    return cached(`history:${source}:${symbol}:${type}`, 6 * 60 * 60_000, async () => {
      let points;
      if (source === 'binance') {
        const start = now() - 150 * 24 * 60 * 60_000;
        points = (await market.fetchCandles(symbol, '1d', start)).map((row) => ({ date: new Date(row.openTime).toISOString().slice(0, 10), close: row.close }));
      } else if (source === 'moex') {
        const start = new Date(now() - 150 * 24 * 60 * 60_000).toISOString().slice(0, 10);
        const url = `https://iss.moex.com/iss/engines/stock/markets/${moexMarket(type)}/securities/${symbol}/candles.json?interval=24&from=${start}&iss.meta=off`;
        const data = await requestMoex(url);
        points = tableRows(data.candles).map((row) => ({ date: String(row.begin).slice(0, 10), close: Number(row.close) }));
      } else {
        if (!apiKey) throw providerError('Для международных котировок задайте TWELVEDATA_API_KEY', 503);
        const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(symbol)}&interval=1day&outputsize=100`;
        const data = await requestJson(url, { Authorization: `apikey ${apiKey}` });
        if (data.status === 'error') throw providerError(`Twelve Data: ${data.message ?? 'нет данных'}`);
        if (data.meta?.symbol && data.meta.symbol !== symbol) throw providerError('Twelve Data вернула историю другого инструмента');
        points = (Array.isArray(data.values) ? data.values : []).map((row) => ({ date: row.datetime, close: Number(row.close) }));
      }
      points = points.filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.date) && positive(row.close)).sort((a, b) => a.date.localeCompare(b.date)).slice(-100);
      if (!points.length) throw providerError('Нет истории цен для инструмента', 404);
      return { source, points };
    });
  }

  async function fx(base) {
    if (!['RUB', 'USD', 'EUR'].includes(base)) throw providerError('Неподдерживаемая базовая валюта', 400);
    return cached(`fx:${base}`, 60 * 60_000, async () => {
      const quotes = currencies.filter((currency) => currency !== base);
      const url = `https://api.frankfurter.dev/v2/rates?base=${base}&quotes=${quotes.join(',')}`;
      const rows = await requestJson(url);
      if (!Array.isArray(rows)) throw providerError('Frankfurter вернул некорректные курсы');
      const rates = { [base]: 1 };
      const dates = {};
      for (const row of rows) {
        if (row.base === base && quotes.includes(row.quote) && positive(row.rate)) {
          rates[row.quote] = 1 / Number(row.rate);
          dates[row.quote] = row.date;
        }
      }
      if (quotes.some((currency) => !positive(rates[currency]))) throw providerError('Не хватает валютных курсов для оценки портфеля');
      return { base, rates, dates, source: 'Frankfurter' };
    });
  }
  return { quote, history, fx };
}
