export interface MarketTicker {
  symbol: string;
  lastPrice: number;
  changePercent: number;
  quoteVolume: number;
  highPrice: number;
  lowPrice: number;
  updatedAt: number;
}

export interface Candle {
  openTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  closeTime: number;
}

export type FeedState = 'connecting' | 'live' | 'polling' | 'stale' | 'error';

export function isUsdtSymbol(value: string): boolean {
  return /^(?!USDT)[A-Z0-9]{2,20}USDT$/.test(value);
}

async function readApiJson<T>(url: string, fetchImpl: typeof fetch): Promise<T> {
  const response = await fetchImpl(url);
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string; retryAfterMs?: number };
    const error = new Error(body.error ?? `Локальный API вернул HTTP ${response.status}`) as Error & { status?: number; retryAfterMs?: number };
    error.status = response.status;
    error.retryAfterMs = body.retryAfterMs;
    throw error;
  }
  return response.json() as Promise<T>;
}

export function fetchTicker(symbol: string, fetchImpl: typeof fetch = fetch): Promise<MarketTicker> {
  if (!isUsdtSymbol(symbol)) throw new TypeError('Ожидается USDT spot-пара');
  return readApiJson(`/api/market/ticker?symbol=${encodeURIComponent(symbol)}`, fetchImpl);
}

export function fetchCandles(
  symbol: string,
  interval: string,
  fetchImpl: typeof fetch = fetch,
  startTime?: number,
  endTime?: number,
): Promise<Candle[]> {
  if (!isUsdtSymbol(symbol)) throw new TypeError('Ожидается USDT spot-пара');
  const params = new URLSearchParams({ symbol, interval });
  if (startTime !== undefined) {
    if (!Number.isSafeInteger(startTime) || startTime < 0) throw new RangeError('startTime must be a non-negative integer');
    params.set('startTime', String(startTime));
  }
  if (endTime !== undefined) {
    if (!Number.isSafeInteger(endTime) || endTime < 0) throw new RangeError('endTime must be a non-negative integer');
    params.set('endTime', String(endTime));
  }
  return readApiJson(`/api/market/klines?${params}`, fetchImpl);
}

export function watchTicker(
  symbol: string,
  onTicker: (ticker: MarketTicker) => void,
  onStatus: (status: FeedState, message?: string) => void,
  options: {
    socketFactory?: (url: string) => WebSocket;
    tickerFetcher?: (pair: string) => Promise<MarketTicker>;
    reconnectMinMs?: number;
    reconnectMaxMs?: number;
    pollMs?: number;
  } = {},
): () => void {
  if (!isUsdtSymbol(symbol)) throw new TypeError('Ожидается USDT spot-пара');
  const socketFactory = options.socketFactory ?? ((url) => new WebSocket(url));
  const tickerFetcher = options.tickerFetcher ?? ((pair) => fetchTicker(pair));
  const reconnectMin = options.reconnectMinMs ?? 1000;
  const reconnectMax = options.reconnectMaxMs ?? 30000;
  const pollMs = options.pollMs ?? 15000;
  let socket: WebSocket | undefined;
  let retryTimer = 0;
  let retryDelay = reconnectMin;
  let lastUpdate = 0;
  let stopped = false;

  const poll = window.setInterval(() => {
    if (stopped || (socket?.readyState === 1 && Date.now() - lastUpdate < 30000)) return;
    void tickerFetcher(symbol).then((ticker) => {
      lastUpdate = Date.now();
      onTicker(ticker);
      onStatus('polling');
    }).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : 'Не удалось получить котировку';
      onStatus(lastUpdate && Date.now() - lastUpdate > 30000 ? 'stale' : 'error', message);
    });
  }, pollMs);
  const staleCheck = window.setInterval(() => {
    if (lastUpdate && Date.now() - lastUpdate > 30000) onStatus('stale', 'Котировка не обновлялась более 30 секунд');
  }, 5000);

  const connect = () => {
    if (stopped) return;
    onStatus('connecting');
    try {
      socket = socketFactory(`wss://stream.binance.com:9443/ws/${symbol.toLowerCase()}@ticker`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось открыть WebSocket';
      onStatus('polling', message);
      scheduleReconnect();
      return;
    }
    socket.addEventListener('open', () => {
      retryDelay = reconnectMin;
      onStatus('live');
    });
    socket.addEventListener('message', (event) => {
      try {
        const row = JSON.parse(String(event.data)) as Record<string, unknown>;
        const ticker: MarketTicker = {
          symbol: String(row.s),
          lastPrice: Number(row.c),
          changePercent: Number(row.P),
          quoteVolume: Number(row.q),
          highPrice: Number(row.h),
          lowPrice: Number(row.l),
          updatedAt: Date.now(),
        };
        if (ticker.symbol !== symbol || ![ticker.lastPrice, ticker.changePercent, ticker.quoteVolume, ticker.highPrice, ticker.lowPrice].every(Number.isFinite) || ticker.lastPrice <= 0) {
          throw new TypeError('Binance прислал некорректную котировку');
        }
        lastUpdate = ticker.updatedAt;
        onTicker(ticker);
        onStatus('live');
      } catch (error) {
        onStatus('error', error instanceof Error ? error.message : 'Некорректный ответ WebSocket');
      }
    });
    socket.addEventListener('close', () => {
      socket = undefined;
      if (!stopped) {
        onStatus('polling', 'WebSocket отключён; REST-обновление продолжится');
        scheduleReconnect();
      }
    });
    socket.addEventListener('error', () => socket?.close());
  };

  const scheduleReconnect = () => {
    if (stopped || retryTimer) return;
    retryTimer = window.setTimeout(() => {
      retryTimer = 0;
      connect();
    }, retryDelay);
    retryDelay = Math.min(reconnectMax, retryDelay * 2);
  };

  connect();
  void tickerFetcher(symbol).then((ticker) => {
    if (stopped) return;
    lastUpdate = Date.now();
    onTicker(ticker);
    if (socket?.readyState !== 1) onStatus('polling');
  }).catch((error: unknown) => {
    if (!stopped) onStatus('error', error instanceof Error ? error.message : 'Не удалось получить котировку');
  });

  return () => {
    stopped = true;
    window.clearInterval(poll);
    window.clearInterval(staleCheck);
    if (retryTimer) window.clearTimeout(retryTimer);
    socket?.close();
  };
}
