const REST_ROOT = 'https://api.binance.com/api/v3';
const intervalPattern = /^(1|3|5|15|30)m$|^(1|2|4|6|8|12)h$|^(1|3)d$|^1w$|^1M$/;
const symbolPattern = /^(?!USDT)[A-Z0-9]{2,20}USDT$/;

export class ProviderError extends Error {
  constructor(message, { status = 502, retryAfterMs = 0, cause } = {}) {
    super(message, { cause });
    this.name = 'ProviderError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

function validateSymbol(symbol) {
  if (typeof symbol !== 'string' || !symbolPattern.test(symbol)) throw new TypeError('symbol must be a USDT spot pair');
}

function retryDelay(response) {
  const header = response.headers.get('retry-after');
  if (header === null) return 1000;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, Math.min(30000, seconds * 1000));
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(0, Math.min(30000, date - Date.now())) : 1000;
}

async function requestJson(url, fetchImpl, wait) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let response;
    try {
      response = await fetchImpl(url, { headers: { accept: 'application/json' } });
    } catch (cause) {
      throw new ProviderError('Не удалось подключиться к Binance Spot', { cause });
    }
    if (response.status === 429 && attempt === 0) {
      const delay = retryDelay(response);
      await wait(delay);
      continue;
    }
    if (!response.ok) {
      const retryAfterMs = response.status === 429 ? retryDelay(response) : 0;
      throw new ProviderError(
        response.status === 429 ? 'Binance ограничила частоту запросов' : `Binance вернула HTTP ${response.status}`,
        { status: response.status, retryAfterMs },
      );
    }
    try {
      return await response.json();
    } catch (cause) {
      throw new ProviderError('Binance вернула некорректный JSON', { cause });
    }
  }
  throw new ProviderError('Binance ограничила частоту запросов', { status: 429, retryAfterMs: 1000 });
}

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function finiteField(value, label, { positive = false, nonNegative = false } = {}) {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number) || (positive && number <= 0) || (nonNegative && number < 0)) {
    throw new ProviderError(`Binance returned an invalid ${label}`);
  }
  return number;
}

export async function fetchTicker(symbol, fetchImpl = fetch, waitImpl = wait) {
  validateSymbol(symbol);
  const url = new URL(`${REST_ROOT}/ticker/24hr`);
  url.searchParams.set('symbol', symbol);
  const data = await requestJson(url, fetchImpl, waitImpl);
  if (!data || data.symbol !== symbol) throw new ProviderError('Binance returned a mismatched ticker symbol');
  return {
    symbol,
    lastPrice: finiteField(data.lastPrice, 'last price', { positive: true }),
    changePercent: finiteField(data.priceChangePercent, 'price change'),
    quoteVolume: finiteField(data.quoteVolume, 'quote volume', { nonNegative: true }),
    highPrice: finiteField(data.highPrice, '24-hour high', { positive: true }),
    lowPrice: finiteField(data.lowPrice, '24-hour low', { positive: true }),
    updatedAt: Date.now(),
  };
}

export async function fetchCandles(symbol, interval, startTime, endTime, fetchImpl = fetch) {
  validateSymbol(symbol);
  if (typeof interval !== 'string' || !intervalPattern.test(interval)) throw new TypeError('interval is not supported by Binance Spot');
  if (startTime !== undefined && (!Number.isSafeInteger(startTime) || startTime < 0)) throw new TypeError('startTime must be a non-negative integer');
  if (endTime !== undefined && (!Number.isSafeInteger(endTime) || endTime < 0)) throw new TypeError('endTime must be a non-negative integer');
  if (startTime !== undefined && endTime !== undefined && startTime > endTime) throw new RangeError('startTime must not exceed endTime');
  const url = new URL(`${REST_ROOT}/klines`);
  url.searchParams.set('symbol', symbol);
  url.searchParams.set('interval', interval);
  url.searchParams.set('limit', '300');
  if (startTime !== undefined) url.searchParams.set('startTime', String(startTime));
  if (endTime !== undefined) url.searchParams.set('endTime', String(endTime));
  const data = await requestJson(url, fetchImpl, wait);
  if (!Array.isArray(data)) throw new ProviderError('Binance returned malformed candle history');
  const candles = data.map((row) => {
    if (!Array.isArray(row) || row.length < 7 || !Number.isSafeInteger(Number(row[0])) || !Number.isSafeInteger(Number(row[6]))) {
      throw new ProviderError('Binance returned a malformed candle');
    }
    const candle = {
      openTime: Number(row[0]),
      open: finiteField(row[1], 'candle open', { positive: true }),
      high: finiteField(row[2], 'candle high', { positive: true }),
      low: finiteField(row[3], 'candle low', { positive: true }),
      close: finiteField(row[4], 'candle close', { positive: true }),
      volume: finiteField(row[5], 'candle volume', { nonNegative: true }),
      closeTime: Number(row[6]),
    };
    if (candle.high < Math.max(candle.open, candle.close, candle.low) ||
        candle.low > Math.min(candle.open, candle.close, candle.high) || candle.closeTime < candle.openTime) {
      throw new ProviderError('Binance returned an invalid candle range');
    }
    return candle;
  }).sort((left, right) => left.openTime - right.openTime);
  for (let index = 1; index < candles.length; index += 1) {
    if (candles[index - 1].openTime === candles[index].openTime) throw new ProviderError('Binance returned duplicate candle timestamps');
  }
  return candles;
}
