import { fetchCandles, isUsdtSymbol, watchTicker } from '../domain/market';
import type { Candle, FeedState, MarketTicker } from '../domain/market';
import type { AppState, StateChange } from '../domain/state';
import { rsi } from '../domain/indicators';
import { renderCandleChart, renderMacdChart, renderRsiChart } from './chart';

const priceFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const quantityFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 8 });
const feedLabels: Record<FeedState, string> = {
  connecting: 'Подключение', live: 'В реальном времени', polling: 'Обновление REST', stale: 'Данные устарели', error: 'Ошибка источника',
};

export function createMarketView(
  container: HTMLElement,
  initialState: AppState,
  onStateChange: (change: StateChange) => Promise<AppState>,
) {
  let state = initialState;
  let selectedSymbol = state.watchlist[0] ?? 'BTCUSDT';
  let interval = '1h';
  let candles: Candle[] = [];
  const feeds = new Map<string, () => void>();
  const tickers = new Map<string, MarketTicker>();
  const statuses = new Map<string, FeedState>();
  let chartRequest = 0;
  let showSma = true;
  let showEma = true;
  let showBollinger = false;

  function renderHoldingRows() {
    if (!state.holdings.length) return '<tr><td colspan="7" class="empty-table">Позиции пока не добавлены. Введите количество и среднюю цену выше.</td></tr>';
    return state.holdings.map((holding, index) => {
      const ticker = tickers.get(holding.symbol);
      const value = ticker ? ticker.lastPrice * holding.quantity : undefined;
      const pnl = ticker ? (ticker.lastPrice - holding.averageEntry) * holding.quantity : undefined;
      return `<tr><td class="watch-name">${holding.symbol.slice(0, -4)}<small>/USDT</small></td><td>${quantityFormat.format(holding.quantity)}</td><td>${priceFormat.format(holding.averageEntry)}</td><td data-holding-price="${index}">${ticker ? priceFormat.format(ticker.lastPrice) : '—'}</td><td data-holding-value="${index}">${value === undefined ? '—' : `${priceFormat.format(value)} USDT`}</td><td data-holding-pnl="${index}" class="${pnl === undefined ? 'muted' : pnl >= 0 ? 'positive' : 'negative'}">${pnl === undefined ? '—' : `${pnl >= 0 ? '+' : ''}${priceFormat.format(pnl)} USDT`}</td><td><button class="remove-holding" type="button" data-remove-holding="${index}" aria-label="Удалить позицию ${holding.symbol}">×</button></td></tr>`;
    }).join('');
  }

  function render() {
    container.innerHTML = `
      <div class="page-heading">
        <div><div class="eyebrow">${new Intl.DateTimeFormat('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())}</div><h1>Обзор рынка</h1><p>Котировки, технические индикаторы и локальный портфель.</p></div>
        <div class="page-heading-actions"><span class="market-source"><i></i> BINANCE SPOT</span><button class="button button-secondary" data-action="refresh" type="button"><span aria-hidden="true">↻</span> Обновить</button></div>
      </div>
      <div class="notice notice-info"><span class="notice-icon" aria-hidden="true">i</span><div><strong>Только публичные рыночные данные</strong><span>Нет подключения ключей или отправки ордеров. Цены могут обновляться с задержкой.</span></div><span class="paper-badge">БЕЗОПАСНЫЙ РЕЖИМ</span></div>

      <div class="section-title-row"><div><h2>Избранные активы</h2><span class="section-subtitle">Spot-пары с котировкой в USDT</span></div><form class="inline-add" data-form="watchlist"><label class="visually-hidden" for="watch-symbol">Символ USDT-пары</label><input id="watch-symbol" name="symbol" placeholder="Например, LINKUSDT" autocomplete="off" maxlength="24" required/><button class="button button-accent" type="submit">＋ Добавить</button></form></div>
      <section class="asset-grid market-asset-grid" aria-label="Избранные активы">
        ${state.watchlist.map((symbol) => {
          const ticker = tickers.get(symbol);
          const status = statuses.get(symbol) ?? 'connecting';
          const changeClass = ticker ? ticker.changePercent >= 0 ? 'positive' : 'negative' : 'muted';
          return `<article class="asset-card live-asset ${selectedSymbol === symbol ? 'is-selected' : ''}" data-market-card="${symbol}">
            <button type="button" class="asset-select" data-select-symbol="${symbol}" aria-label="Открыть график ${symbol}" aria-pressed="${selectedSymbol === symbol}">
              <span class="asset-topline"><span class="asset-icon coin-${symbol === 'BTCUSDT' ? 0 : symbol === 'ETHUSDT' ? 1 : 2}">${symbol.startsWith('BTC') ? '₿' : symbol.startsWith('ETH') ? '◆' : '●'}</span><span class="feed-indicator feed-${status}" data-feed-symbol="${symbol}"><i></i><span>${feedLabels[status]}</span></span></span>
              <span class="asset-name">${symbol.slice(0, -4)} <span>/ USDT</span></span>
              <span class="asset-price" data-price-symbol="${symbol}">${ticker ? priceFormat.format(ticker.lastPrice) : 'Загрузка…'}</span>
              <span class="asset-footer"><span data-updated-symbol="${symbol}">${ticker ? `Обновлено ${new Date(ticker.updatedAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : 'Ожидание котировки'}</span><span class="${changeClass}" data-change-symbol="${symbol}">${ticker ? `${ticker.changePercent >= 0 ? '+' : ''}${ticker.changePercent.toFixed(2)}%` : '—'}</span></span>
            </button>
            ${state.watchlist.length > 1 ? `<button type="button" class="remove-watch" data-remove-symbol="${symbol}" aria-label="Убрать ${symbol} из избранного">×</button>` : ''}
          </article>`;
        }).join('')}
      </section>

      <div class="market-layout">
        <section class="panel main-chart-panel" aria-labelledby="chart-title">
          <div class="panel-heading chart-heading"><div><div class="chart-title-line"><h2 id="chart-title">${selectedSymbol.slice(0, -4)} <span>/ USDT</span></h2><strong data-selected-price>${tickers.has(selectedSymbol) ? priceFormat.format(tickers.get(selectedSymbol)!.lastPrice) : '—'}</strong></div><span class="section-subtitle" data-selected-change>${tickers.has(selectedSymbol) ? `${tickers.get(selectedSymbol)!.changePercent >= 0 ? '+' : ''}${tickers.get(selectedSymbol)!.changePercent.toFixed(2)}% за 24 ч` : 'Источник: Binance Spot · цены в USDT'}</span></div>
            <label class="select-label"><span class="visually-hidden">Интервал графика</span><select data-interval aria-label="Интервал графика">${[['1m', '1 мин'], ['5m', '5 мин'], ['15m', '15 мин'], ['1h', '1 час'], ['4h', '4 часа'], ['1d', '1 день']].map(([value, label]) => `<option value="${value}" ${interval === value ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
          </div>
          <div class="chart-toolbar" aria-label="Индикаторы цены">
            <label><input type="checkbox" data-indicator="sma" ${showSma ? 'checked' : ''}/> SMA 20</label>
            <label><input type="checkbox" data-indicator="ema" ${showEma ? 'checked' : ''}/> EMA 20</label>
            <label><input type="checkbox" data-indicator="bollinger" ${showBollinger ? 'checked' : ''}/> Bollinger 20, 2</label>
            <span class="chart-freshness" data-chart-freshness>Загрузка свечей…</span>
          </div>
          <div class="chart-data" aria-live="polite"><div class="chart-empty"><span class="loading-spinner"></span>Загружаем историю свечей</div></div>
          <div class="chart-legend market-legend"><span><i class="legend-dot price-dot"></i>Свечи</span><span><i class="legend-dot sma-key"></i>SMA 20</span><span><i class="legend-dot ema-key"></i>EMA 20</span><span><i class="legend-dot volume-dot"></i>Объём</span><span class="legend-spacer"></span><span data-candle-count>— свечей</span></div>
        </section>

        <aside class="panel watchlist-panel live-watchlist"><div class="panel-heading"><div><h2>Наблюдаемые</h2><span class="section-subtitle">Котировка · изменение за 24 ч</span></div></div>
          <div class="watchlist-row watchlist-header"><span>АКТИВ</span><span>ЦЕНА</span><span>24 Ч</span></div>
          ${state.watchlist.map((symbol) => {
            const ticker = tickers.get(symbol);
            return `<button type="button" class="watchlist-row watchlist-select ${selectedSymbol === symbol ? 'is-active' : ''}" data-select-symbol="${symbol}"><span class="watch-name"><i class="tiny-coin">${symbol.startsWith('BTC') ? '₿' : symbol.startsWith('ETH') ? '◆' : '●'}</i>${symbol.slice(0, -4)}<small>/USDT</small></span><span data-price-symbol="${symbol}">${ticker ? priceFormat.format(ticker.lastPrice) : '—'}</span><span class="${ticker ? ticker.changePercent >= 0 ? 'positive' : 'negative' : 'muted'}" data-change-symbol="${symbol}">${ticker ? `${ticker.changePercent >= 0 ? '+' : ''}${ticker.changePercent.toFixed(2)}%` : '—'}</span></button>`;
          }).join('')}
          <div class="source-note"><span class="source-dot"></span><span data-source-status>Подключение к Binance Spot</span></div>
        </aside>
      </div>

      <div class="indicator-grid">
        <section class="panel indicator-panel"><div class="panel-heading"><div><h2>RSI <span class="indicator-period">14</span></h2><span class="section-subtitle">Индекс относительной силы</span></div><strong data-rsi-value>—</strong></div><div data-rsi-chart class="mini-chart"><div class="chart-empty small-empty">Ожидаем свечи</div></div><div class="indicator-scale"><span>Перепроданность 30</span><span>Перекупленность 70</span></div></section>
        <section class="panel indicator-panel"><div class="panel-heading"><div><h2>MACD <span class="indicator-period">12 · 26 · 9</span></h2><span class="section-subtitle">Схождение и расхождение средних</span></div><strong data-macd-value>—</strong></div><div data-macd-chart class="mini-chart"><div class="chart-empty small-empty">Ожидаем свечи</div></div><div class="indicator-scale"><span>Линия MACD</span><span>Сигнальная линия</span></div></section>
      </div>

      <section class="panel portfolio-panel" id="portfolio"><div class="panel-heading"><div><h2>Ручной портфель</h2><span class="section-subtitle">Позиции вводятся вручную и сохраняются локально</span></div><strong class="portfolio-total" data-portfolio-total>— USDT</strong></div>
        <form class="holding-form" data-form="holding"><label>Актив<select name="symbol">${state.watchlist.map((symbol) => `<option value="${symbol}">${symbol}</option>`).join('')}</select></label><label>Количество<input name="quantity" type="number" min="0.00000001" step="any" placeholder="0.00" required/></label><label>Средняя цена, USDT<input name="averageEntry" type="number" min="0.00000001" step="any" placeholder="0.00" required/></label><button class="button button-accent" type="submit">＋ Добавить позицию</button></form>
        <div class="table-scroll"><table class="holdings-table"><thead><tr><th>АКТИВ</th><th>КОЛИЧЕСТВО</th><th>СРЕДНЯЯ ЦЕНА</th><th>ТЕКУЩАЯ ЦЕНА</th><th>ОЦЕНКА</th><th>НЕРЕАЛИЗОВАННЫЙ P&L</th><th></th></tr></thead><tbody data-holdings>
          ${renderHoldingRows()}
        </tbody></table></div>
      </section>

      <div class="market-disclaimer"><span>Данные: Binance Spot public API</span><span>Оценка портфеля основана на последних полученных котировках</span></div>
      <div class="toast" role="status" aria-live="polite"></div>
    `;

    container.querySelectorAll<HTMLButtonElement>('[data-select-symbol]').forEach((button) => button.addEventListener('click', () => {
      const symbol = button.dataset.selectSymbol;
      if (!symbol || symbol === selectedSymbol) return;
      selectedSymbol = symbol;
      render();
      void loadChart();
    }));
    container.querySelector('[data-interval]')?.addEventListener('change', (event) => {
      interval = (event.currentTarget as HTMLSelectElement).value;
      void loadChart();
    });
    container.querySelectorAll<HTMLInputElement>('[data-indicator]').forEach((input) => input.addEventListener('change', () => {
      showSma = container.querySelector<HTMLInputElement>('[data-indicator="sma"]')!.checked;
      showEma = container.querySelector<HTMLInputElement>('[data-indicator="ema"]')!.checked;
      showBollinger = container.querySelector<HTMLInputElement>('[data-indicator="bollinger"]')!.checked;
      drawChart();
    }));
    container.querySelector('[data-form="watchlist"]')?.addEventListener('submit', (event) => {
      event.preventDefault();
      const form = event.currentTarget as HTMLFormElement;
      const field = form.elements.namedItem('symbol') as HTMLInputElement;
      const symbol = field.value.replace(/[\s/]/g, '').toUpperCase();
      if (!isUsdtSymbol(symbol)) return showToast('Введите spot-пару с котировкой в USDT, например LINKUSDT.');
      if (state.watchlist.includes(symbol)) return showToast('Этот актив уже есть в списке.');
      if (state.watchlist.length >= 50) return showToast('Список ограничен 50 активами.');
      void save((current) => {
        if (current.watchlist.includes(symbol)) return current;
        if (current.watchlist.length >= 50) throw new Error('Список ограничен 50 активами.');
        return { ...current, watchlist: [...current.watchlist, symbol] };
      });
    });
    container.querySelectorAll<HTMLButtonElement>('[data-remove-symbol]').forEach((button) => button.addEventListener('click', () => {
      const symbol = button.dataset.removeSymbol!;
      const watchlist = state.watchlist.filter((item) => item !== symbol);
      if (!watchlist.length) return showToast('В списке должен остаться хотя бы один актив.');
      if (selectedSymbol === symbol) selectedSymbol = watchlist[0];
      void save((current) => {
        const remaining = current.watchlist.filter((item) => item !== symbol);
        if (!remaining.length) throw new Error('В списке должен остаться хотя бы один актив.');
        return { ...current, watchlist: remaining };
      });
    }));
    container.querySelector('[data-form="holding"]')?.addEventListener('submit', (event) => {
      event.preventDefault();
      const form = event.currentTarget as HTMLFormElement;
      const symbol = (form.elements.namedItem('symbol') as HTMLSelectElement).value;
      const quantity = Number((form.elements.namedItem('quantity') as HTMLInputElement).value);
      const averageEntry = Number((form.elements.namedItem('averageEntry') as HTMLInputElement).value);
      if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(averageEntry) || averageEntry <= 0) {
        return showToast('Количество и средняя цена должны быть положительными числами.');
      }
      void save((current) => ({ ...current, holdings: [...current.holdings, { symbol, quantity, averageEntry }] }));
    });
    container.querySelector('[data-holdings]')?.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-remove-holding]');
      if (!button) return;
      const index = Number(button.dataset.removeHolding);
      const holding = state.holdings[index];
      if (!holding) return;
      button.disabled = true;
      void save((current) => {
        const latest = current.holdings[index];
        if (!latest || latest.symbol !== holding.symbol || latest.quantity !== holding.quantity ||
            latest.averageEntry !== holding.averageEntry) throw new Error('Позиции изменились. Повторите удаление.');
        return { ...current, holdings: current.holdings.filter((_, position) => position !== index) };
      }).finally(() => { if (button.isConnected) button.disabled = false; });
    });
    container.querySelector('[data-action="refresh"]')?.addEventListener('click', () => {
      void Promise.all(state.watchlist.map(refreshTicker));
      void loadChart();
    });
    drawChart();
    updatePortfolio();
  }

  function drawChart() {
    const area = container.querySelector<HTMLElement>('.chart-data');
    if (area && candles.length) area.innerHTML = renderCandleChart(candles, { symbol: selectedSymbol, showSma, showEma, showBollinger });
    const rsiArea = container.querySelector<HTMLElement>('[data-rsi-chart]');
    if (rsiArea && candles.length) rsiArea.innerHTML = renderRsiChart(candles);
    const macdArea = container.querySelector<HTMLElement>('[data-macd-chart]');
    if (macdArea && candles.length) macdArea.innerHTML = renderMacdChart(candles);
    if (candles.length) {
      const price = candles.map((candle) => candle.close);
      const rsiValues = rsi(price, 14);
      const latestRsi = [...rsiValues].reverse().find((value) => value !== null);
      const rsiLabel = container.querySelector<HTMLElement>('[data-rsi-value]');
      if (rsiLabel) rsiLabel.textContent = latestRsi === undefined ? '—' : latestRsi.toFixed(1);
      const macdLabel = container.querySelector<HTMLElement>('[data-macd-value]');
      if (macdLabel) macdLabel.textContent = candles.length >= 34 ? '12 · 26 · 9' : 'Недостаточно данных';
      const freshness = container.querySelector<HTMLElement>('[data-chart-freshness]');
      if (freshness) freshness.textContent = `Последняя свеча ${new Date(candles[candles.length - 1].closeTime).toLocaleString('ru-RU')}`;
      const count = container.querySelector<HTMLElement>('[data-candle-count]');
      if (count) count.textContent = `${candles.length} свечей`;
    }
  }

  async function loadChart() {
    const request = ++chartRequest;
    candles = [];
    const area = container.querySelector<HTMLElement>('.chart-data');
    if (area) area.innerHTML = '<div class="chart-empty"><span class="loading-spinner"></span>Загружаем историю свечей</div>';
    const rsiArea = container.querySelector<HTMLElement>('[data-rsi-chart]');
    const macdArea = container.querySelector<HTMLElement>('[data-macd-chart]');
    if (rsiArea) rsiArea.innerHTML = '<div class="chart-empty small-empty">Ожидаем свечи</div>';
    if (macdArea) macdArea.innerHTML = '<div class="chart-empty small-empty">Ожидаем свечи</div>';
    const rsiLabel = container.querySelector<HTMLElement>('[data-rsi-value]');
    const macdLabel = container.querySelector<HTMLElement>('[data-macd-value]');
    if (rsiLabel) rsiLabel.textContent = '—';
    if (macdLabel) macdLabel.textContent = '—';
    const freshness = container.querySelector<HTMLElement>('[data-chart-freshness]');
    if (freshness) freshness.textContent = `${selectedSymbol} · ${interval}`;
    try {
      const rows = await fetchCandles(selectedSymbol, interval);
      if (request !== chartRequest) return;
      candles = rows;
      if (!rows.length) throw new Error('Для выбранной пары пока нет свечей.');
      drawChart();
    } catch (error) {
      if (request !== chartRequest) return;
      if (area) area.innerHTML = `<div class="chart-error"><strong>Не удалось загрузить свечи</strong><span>${escapeText(error instanceof Error ? error.message : 'Ошибка источника')}</span><button class="button button-secondary" data-action="retry-chart" type="button">Повторить</button></div>`;
      area?.querySelector('[data-action="retry-chart"]')?.addEventListener('click', () => void loadChart());
    }
  }

  async function refreshTicker(symbol: string) {
    const stop = feeds.get(symbol);
    stop?.();
    feeds.delete(symbol);
    const unsubscribe = watchTicker(symbol, (ticker) => {
      tickers.set(symbol, ticker);
      updateTickerDisplay(symbol, ticker);
    }, (status, message) => updateStatus(symbol, status, message));
    feeds.set(symbol, unsubscribe);
  }

  function updateTickerDisplay(symbol: string, ticker: MarketTicker) {
    const price = priceFormat.format(ticker.lastPrice);
    const change = `${ticker.changePercent >= 0 ? '+' : ''}${ticker.changePercent.toFixed(2)}%`;
    container.querySelectorAll<HTMLElement>(`[data-price-symbol="${symbol}"]`).forEach((element) => { element.textContent = price; });
    container.querySelectorAll<HTMLElement>(`[data-change-symbol="${symbol}"]`).forEach((element) => {
      element.textContent = change;
      element.classList.toggle('positive', ticker.changePercent >= 0);
      element.classList.toggle('negative', ticker.changePercent < 0);
      element.classList.remove('muted');
    });
    const updated = container.querySelector<HTMLElement>(`[data-updated-symbol="${symbol}"]`);
    if (updated) updated.textContent = `Обновлено ${new Date(ticker.updatedAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
    if (symbol === selectedSymbol) {
      const selectedPrice = container.querySelector<HTMLElement>('[data-selected-price]');
      if (selectedPrice) selectedPrice.textContent = price;
      const selectedChange = container.querySelector<HTMLElement>('[data-selected-change]');
      if (selectedChange) selectedChange.textContent = `${change} за 24 ч`;
    }
    updatePortfolio();
  }

  function updateStatus(symbol: string, status: FeedState, message?: string) {
    statuses.set(symbol, status);
    const indicator = container.querySelector<HTMLElement>(`[data-feed-symbol="${symbol}"]`);
    if (indicator) {
      indicator.className = `feed-indicator feed-${status}`;
      const text = indicator.querySelector('span');
      if (text) text.textContent = feedLabels[status];
      if (message) indicator.title = message;
    }
    const source = container.querySelector<HTMLElement>('[data-source-status]');
    if (source && symbol === selectedSymbol) source.textContent = message || feedLabels[status];
  }

  function updatePortfolio() {
    let total = 0;
    state.holdings.forEach((holding, index) => {
      const ticker = tickers.get(holding.symbol);
      const price = ticker?.lastPrice;
      const value = price === undefined ? undefined : price * holding.quantity;
      const pnl = price === undefined ? undefined : (price - holding.averageEntry) * holding.quantity;
      if (value !== undefined) total += value;
      const priceEl = container.querySelector<HTMLElement>(`[data-holding-price="${index}"]`);
      const valueEl = container.querySelector<HTMLElement>(`[data-holding-value="${index}"]`);
      const pnlEl = container.querySelector<HTMLElement>(`[data-holding-pnl="${index}"]`);
      if (priceEl) priceEl.textContent = price === undefined ? '—' : priceFormat.format(price);
      if (valueEl) valueEl.textContent = value === undefined ? '—' : `${priceFormat.format(value)} USDT`;
      if (pnlEl) {
        pnlEl.textContent = pnl === undefined ? '—' : `${pnl >= 0 ? '+' : ''}${priceFormat.format(pnl)} USDT`;
        pnlEl.classList.toggle('positive', pnl !== undefined && pnl >= 0);
        pnlEl.classList.toggle('negative', pnl !== undefined && pnl < 0);
        pnlEl.classList.toggle('muted', pnl === undefined);
      }
    });
    const totalEl = container.querySelector<HTMLElement>('[data-portfolio-total]');
    if (totalEl) totalEl.textContent = state.holdings.length ? `${priceFormat.format(total)} USDT` : '— USDT';
  }

  async function save(change: StateChange) {
    try {
      state = await onStateChange(change);
      if (!container.isConnected) return;
      if (!state.watchlist.includes(selectedSymbol)) selectedSymbol = state.watchlist[0];
      for (const stop of feeds.values()) stop();
      feeds.clear();
      render();
      for (const symbol of new Set([...state.watchlist, ...state.holdings.map((holding) => holding.symbol)])) void refreshTicker(symbol);
      void loadChart();
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Не удалось сохранить изменения.');
    }
  }

  function showToast(message: string) {
    const toast = container.querySelector<HTMLElement>('.toast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('is-visible');
    window.setTimeout(() => toast.classList.remove('is-visible'), 3000);
  }

  render();
  for (const symbol of new Set([...state.watchlist, ...state.holdings.map((holding) => holding.symbol)])) void refreshTicker(symbol);
  void loadChart();
  return () => {
    for (const stop of feeds.values()) stop();
    feeds.clear();
  };
}

function escapeText(value: string) {
  const element = document.createElement('span');
  element.textContent = value;
  return element.innerHTML;
}
