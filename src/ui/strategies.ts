import { fetchCandles } from '../domain/market';
import type { AppState } from '../domain/state';
import { runBacktest } from '../domain/backtest';
import type { BacktestResult } from '../domain/backtest';
import { exportStrategyJson, parseStrategyJson, validateStrategy } from '../domain/strategy';
import type { Strategy } from '../domain/strategy';

const numberFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const dateFormat = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' });

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);
}

function defaultStrategy(): Strategy {
  return {
    schemaVersion: 1,
    id: 'sma20-cross',
    name: 'Пересечение SMA 20',
    symbol: 'BTCUSDT',
    interval: '1h',
    positionSizePct: 10,
    entry: [{ left: { type: 'price' }, operator: 'crossAbove', right: { type: 'indicator', name: 'sma', period: 20 } }],
    exit: [{ left: { type: 'price' }, operator: 'crossBelow', right: { type: 'indicator', name: 'sma', period: 20 } }],
  };
}

function readSavedStrategies(state: AppState): Strategy[] {
  const saved: Strategy[] = [];
  for (const candidate of state.strategies) {
    try { saved.push(validateStrategy(candidate)); } catch { /* malformed persisted entries stay hidden */ }
  }
  return saved;
}

export function createStrategyView(
  container: HTMLElement,
  initialState: AppState,
  onStateChange: (state: AppState) => Promise<void>,
) {
  let state = initialState;
  let lastResult: BacktestResult | undefined;
  let running = false;
  let selectedId = readSavedStrategies(state)[0]?.id ?? '';

  function currentStrategy() {
    const textarea = container.querySelector<HTMLTextAreaElement>('[data-strategy-json]');
    if (!textarea) throw new Error('Редактор стратегии недоступен');
    return parseStrategyJson(textarea.value);
  }

  function showMessage(message: string, isError = false) {
    const output = container.querySelector<HTMLElement>('[data-strategy-status]');
    if (!output) return;
    output.textContent = message;
    output.classList.toggle('is-error', isError);
    output.classList.toggle('is-success', !isError);
  }

  function renderResult(result: BacktestResult) {
    const trades = result.trades.map((trade) => `<tr><td>${dateFormat.format(trade.entryTime)}</td><td>${numberFormat.format(trade.entryPrice)}</td><td>${dateFormat.format(trade.exitTime)}</td><td>${numberFormat.format(trade.exitPrice)}</td><td class="${trade.netPnl >= 0 ? 'positive' : 'negative'}">${trade.netPnl >= 0 ? '+' : ''}${numberFormat.format(trade.netPnl)} USDT</td><td>${numberFormat.format(trade.fees + trade.slippageCost)} USDT</td></tr>`).join('');
    const points = result.equityCurve.map((point) => point.equity);
    const min = Math.min(...points, result.initialBalance);
    const max = Math.max(...points, result.initialBalance);
    const span = Math.max(max - min, 1);
    const path = points.map((value, index) => `${index ? 'L' : 'M'} ${(index / Math.max(points.length - 1, 1)) * 1000} ${96 - ((value - min) / span) * 82}`).join(' ');
    const chart = `<svg class="backtest-equity" viewBox="0 0 1000 112" role="img" aria-label="Кривая капитала бэктеста"><line x1="0" y1="96" x2="1000" y2="96" class="equity-baseline"/><path d="${path}" class="equity-line"/></svg>`;
    const finalBalance = result.finalEquity;
    return `
      <div class="backtest-metrics">
        <article class="backtest-metric"><span>Итоговый капитал</span><strong>${numberFormat.format(finalBalance)} <small>USDT</small></strong></article>
        <article class="backtest-metric"><span>Доходность</span><strong class="${result.totalReturnPct >= 0 ? 'positive' : 'negative'}">${result.totalReturnPct >= 0 ? '+' : ''}${result.totalReturnPct.toFixed(2)}%</strong></article>
        <article class="backtest-metric"><span>Макс. просадка</span><strong>${result.maxDrawdownPct.toFixed(2)}%</strong></article>
        <article class="backtest-metric"><span>Сделки · win rate</span><strong>${result.trades.length} <small>· ${result.winRatePct.toFixed(1)}%</small></strong></article>
        <article class="backtest-metric"><span>Комиссии и проскальзывание</span><strong>${numberFormat.format(result.totalCosts)} <small>USDT</small></strong></article>
      </div>
      <div class="backtest-chart-wrap"><div class="panel-heading"><h3>Кривая капитала</h3><span>Старт ${numberFormat.format(result.initialBalance)} USDT</span></div>${chart}</div>
      ${result.openPosition ? `<p class="backtest-open">Открытая позиция в конце периода оценивается по последней цене: ${numberFormat.format(result.openPosition.marketValue)} USDT. Она не закрыта принудительно.</p>` : ''}
      <div class="table-scroll"><table class="backtest-trades"><thead><tr><th>ВХОД</th><th>ЦЕНА</th><th>ВЫХОД</th><th>ЦЕНА</th><th>ЧИСТЫЙ P&amp;L</th><th>ИЗДЕРЖКИ</th></tr></thead><tbody>${trades || '<tr><td colspan="6" class="empty-table">За выбранный период закрытых сделок нет.</td></tr>'}</tbody></table></div>`;
  }

  function render() {
    const saved = readSavedStrategies(state);
    const active = saved.find((strategy) => strategy.id === selectedId) ?? saved[0];
    selectedId = active?.id ?? '';
    const strategyText = active ? exportStrategyJson(active) : exportStrategyJson(defaultStrategy());
    container.innerHTML = `
      <div class="page-heading">
        <div><div class="eyebrow">ЛАБОРАТОРИЯ</div><h1>Стратегии и бэктест</h1><p>Проверяйте правила на истории Binance Spot до запуска симуляции.</p></div>
        <div class="page-heading-actions"><span class="market-source"><i></i> ТОЛЬКО СИМУЛЯЦИЯ</span></div>
      </div>
      <div class="notice notice-info"><span class="notice-icon" aria-hidden="true">i</span><div><strong>Без торговых ключей и реальных ордеров</strong><span>Результаты зависят от исторического окна, комиссии и проскальзывания. Прошлая доходность не предсказывает будущую.</span></div></div>
      <div class="strategy-layout">
        <aside class="panel strategy-saved"><div class="panel-heading"><div><h2>Сохранённые</h2><span class="section-subtitle">Локально на этом компьютере</span></div><button class="button button-secondary" data-action="new" type="button">＋ Новая</button></div>
          ${saved.length ? saved.map((strategy) => `<button class="saved-strategy ${strategy.id === selectedId ? 'is-selected' : ''}" data-load-strategy="${escapeHtml(strategy.id)}" type="button"><strong>${escapeHtml(strategy.name)}</strong><span>${escapeHtml(strategy.symbol)} · ${escapeHtml(strategy.interval)} · ${strategy.positionSizePct}%</span></button>`).join('') : '<p class="empty-table strategy-empty">Сохранённых стратегий пока нет.</p>'}
          ${active ? '<button class="button button-danger strategy-delete" data-action="delete" type="button">Удалить выбранную</button>' : ''}
        </aside>
        <section class="panel strategy-editor"><div class="panel-heading"><div><h2>Редактор JSON</h2><span class="section-subtitle">Только разрешённые индикаторы и операторы</span></div><span class="strategy-schema">SCHEMA V1</span></div>
          <label class="editor-label" for="strategy-json">Стратегия · JSON</label><textarea id="strategy-json" data-strategy-json spellcheck="false" autocapitalize="off" autocomplete="off">${escapeHtml(strategyText)}</textarea>
          <div class="editor-actions"><button class="button button-secondary" data-action="validate" type="button">Проверить</button><button class="button button-secondary" data-action="import" type="button">Импорт JSON</button><button class="button button-secondary" data-action="export" type="button">Экспорт</button><button class="button button-accent" data-action="save" type="button">Сохранить</button><input data-import-file type="file" accept="application/json,.json" hidden/></div>
          <p class="editor-help">Условия внутри группы объединяются через AND. Сигнал считается по закрытию свечи; исполнение — на открытии следующей свечи.</p>
          <div class="strategy-status" data-strategy-status role="status" aria-live="polite"></div>
        </section>
      </div>
      <section class="panel backtest-panel"><div class="panel-heading"><div><h2>Исторический бэктест</h2><span class="section-subtitle">Закрытые свечи · Binance Spot · до 300 точек</span></div><button class="button button-accent" data-action="backtest" type="button" ${running ? 'disabled' : ''}>${running ? 'Считаем…' : 'Запустить бэктест'}</button></div>
        <div class="backtest-config"><label>Начальный баланс, USDT<input data-config="balance" type="number" min="1" step="any" value="10000"/></label><label>Комиссия, %<input data-config="fee" type="number" min="0" max="10" step="0.01" value="0.10"/></label><label>Проскальзывание, %<input data-config="slippage" type="number" min="0" max="99" step="0.01" value="0.05"/></label></div>
        <p class="editor-help">Комиссия и проскальзывание применяются при входе и выходе. Неисполненный сигнал на последней свече не переносится в сделку.</p>
        <div class="backtest-results" data-backtest-results>${lastResult ? renderResult(lastResult) : '<div class="chart-empty small-empty">Выберите стратегию и запустите расчёт.</div>'}</div>
      </section>
      <div class="toast" role="status" aria-live="polite"></div>
    `;

    container.querySelectorAll<HTMLButtonElement>('[data-load-strategy]').forEach((button) => button.addEventListener('click', () => {
      selectedId = button.dataset.loadStrategy ?? '';
      lastResult = undefined;
      render();
    }));
    container.querySelector('[data-action="new"]')?.addEventListener('click', () => {
      selectedId = '';
      lastResult = undefined;
      render();
      const textarea = container.querySelector<HTMLTextAreaElement>('[data-strategy-json]');
      if (textarea) textarea.value = exportStrategyJson({ ...defaultStrategy(), id: crypto.randomUUID().replaceAll('-', '') });
    });
    container.querySelector('[data-action="validate"]')?.addEventListener('click', () => {
      try { showMessage(`Проверка пройдена: ${currentStrategy().name}`); }
      catch (error) { showMessage(error instanceof Error ? error.message : 'Стратегия не прошла проверку.', true); }
    });
    container.querySelector('[data-action="import"]')?.addEventListener('click', () => container.querySelector<HTMLInputElement>('[data-import-file]')?.click());
    container.querySelector<HTMLInputElement>('[data-import-file]')?.addEventListener('change', async (event) => {
      const file = (event.currentTarget as HTMLInputElement).files?.[0];
      if (!file) return;
      try {
        const strategy = parseStrategyJson(await file.text());
        const textarea = container.querySelector<HTMLTextAreaElement>('[data-strategy-json]')!;
        textarea.value = exportStrategyJson(strategy);
        selectedId = strategy.id;
        showMessage(`Импортирована стратегия «${strategy.name}». Нажмите «Сохранить», чтобы записать её локально.`);
      } catch (error) { showMessage(error instanceof Error ? error.message : 'Не удалось прочитать файл.', true); }
      (event.currentTarget as HTMLInputElement).value = '';
    });
    container.querySelector('[data-action="export"]')?.addEventListener('click', () => {
      try {
        const strategy = currentStrategy();
        const url = URL.createObjectURL(new Blob([exportStrategyJson(strategy)], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = `${strategy.id}.json`;
        link.click();
        URL.revokeObjectURL(url);
        showMessage('JSON стратегии подготовлен для скачивания.');
      } catch (error) { showMessage(error instanceof Error ? error.message : 'Стратегия не прошла проверку.', true); }
    });
    container.querySelector('[data-action="save"]')?.addEventListener('click', () => void saveStrategy());
    container.querySelector('[data-action="delete"]')?.addEventListener('click', () => void deleteStrategy());
    container.querySelector('[data-action="backtest"]')?.addEventListener('click', () => void backtest());
  }

  async function saveStrategy() {
    try {
      const strategy = currentStrategy();
      const saved = readSavedStrategies(state).filter((item) => item.id !== strategy.id);
      const next = { ...state, strategies: [...saved, strategy] };
      const response = await fetch('/api/state', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(next) });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? 'Не удалось сохранить стратегию');
      state = await response.json() as AppState;
      await onStateChange(state);
      selectedId = strategy.id;
      showMessage(`Сохранено локально: «${strategy.name}».`);
      render();
      showMessage(`Сохранено локально: «${strategy.name}».`);
    } catch (error) { showMessage(error instanceof Error ? error.message : 'Не удалось сохранить стратегию.', true); }
  }

  async function deleteStrategy() {
    const strategy = readSavedStrategies(state).find((item) => item.id === selectedId);
    if (!strategy) return;
    try {
      const next = { ...state, strategies: readSavedStrategies(state).filter((item) => item.id !== selectedId) };
      const response = await fetch('/api/state', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(next) });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? 'Не удалось удалить стратегию');
      state = await response.json() as AppState;
      await onStateChange(state);
      selectedId = readSavedStrategies(state)[0]?.id ?? '';
      lastResult = undefined;
      render();
    } catch (error) { showMessage(error instanceof Error ? error.message : 'Не удалось удалить стратегию.', true); }
  }

  async function backtest() {
    if (running) return;
    running = true;
    const results = container.querySelector<HTMLElement>('[data-backtest-results]');
    const button = container.querySelector<HTMLButtonElement>('[data-action="backtest"]');
    if (button) { button.disabled = true; button.textContent = 'Считаем…'; }
    if (results) results.innerHTML = '<div class="chart-empty small-empty"><span class="loading-spinner"></span>Загружаем исторические свечи…</div>';
    try {
      const strategy = currentStrategy();
      const balance = Number(container.querySelector<HTMLInputElement>('[data-config="balance"]')?.value);
      const fee = Number(container.querySelector<HTMLInputElement>('[data-config="fee"]')?.value) / 100;
      const slippage = Number(container.querySelector<HTMLInputElement>('[data-config="slippage"]')?.value) / 100;
      if (!Number.isFinite(balance) || balance <= 0) throw new TypeError('Начальный баланс должен быть положительным числом.');
      if (!Number.isFinite(fee) || fee < 0 || fee > 0.1) throw new TypeError('Комиссия должна быть от 0 до 10%.');
      if (!Number.isFinite(slippage) || slippage < 0 || slippage >= 1) throw new TypeError('Проскальзывание должно быть от 0 до 100%.');
      const candles = (await fetchCandles(strategy.symbol, strategy.interval)).filter((candle) => candle.closeTime < Date.now());
      lastResult = runBacktest({ strategy, candles, initialBalance: balance, feeRate: fee, slippageRate: slippage });
      if (results) results.innerHTML = renderResult(lastResult);
      showMessage(`Бэктест завершён: ${candles.length} закрытых свечей.`);
    } catch (error) {
      lastResult = undefined;
      if (results) results.innerHTML = `<div class="chart-error"><strong>Не удалось выполнить бэктест</strong><span>${escapeHtml(error instanceof Error ? error.message : 'Ошибка расчёта')}</span></div>`;
      showMessage(error instanceof Error ? error.message : 'Ошибка расчёта.', true);
    } finally {
      running = false;
      if (button) { button.disabled = false; button.textContent = 'Запустить бэктест'; }
    }
  }

  render();
  return () => {};
}
