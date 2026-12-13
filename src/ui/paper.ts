import { fetchCandles } from '../domain/market';
import type { AppState, StateChange } from '../domain/state';
import { advancePaperAccount, createPaperAccount, paperEquity, validatePaperAccount } from '../domain/paper';
import type { PaperAccount } from '../domain/paper';
import { validateStrategy } from '../domain/strategy';
import type { Strategy } from '../domain/strategy';

const MAX_ACCOUNTS = 2;
const MAX_CATCHUP_PAGES = 10;
const REFRESH_MS = 60_000;
const numberFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const dateFormat = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' });

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);
}

function savedStrategies(state: AppState): Strategy[] {
  return state.strategies.flatMap((candidate) => {
    try { return [validateStrategy(candidate)]; } catch { return []; }
  });
}

function savedAccounts(state: AppState): PaperAccount[] {
  return state.paperAccounts.flatMap((candidate) => {
    try { return [validatePaperAccount(candidate as PaperAccount)]; } catch { return []; }
  });
}

function renderAccount(account: PaperAccount) {
  const equity = paperEquity(account);
  const unrealized = account.position ? account.position.quantity * account.lastClose - account.position.entryCost : 0;
  const winRate = account.closedTradeCount ? ((account.winCount / account.closedTradeCount) * 100).toFixed(1) : '0.0';
  const statusLabel = account.status === 'running' ? 'РАБОТАЕТ' : 'ПРИОСТАНОВЛЕН';
  const open = account.position
    ? `<div class="paper-position"><strong>Открытая позиция</strong><span>${numberFormat.format(account.position.quantity)} ${escapeHtml(account.strategy.symbol.slice(0, -4))} · вход ${numberFormat.format(account.position.entryPrice)} USDT</span><span class="${unrealized >= 0 ? 'positive' : 'negative'}">Нереализованный P&amp;L ${unrealized >= 0 ? '+' : ''}${numberFormat.format(unrealized)} USDT</span></div>`
    : '<div class="paper-position"><strong>Открытая позиция</strong><span>Нет</span></div>';
  const ledger = account.ledger.slice(-10).reverse().map((trade) => `<tr><td>${dateFormat.format(trade.entryTime)}</td><td>${dateFormat.format(trade.exitTime)}</td><td class="${trade.netPnl >= 0 ? 'positive' : 'negative'}">${trade.netPnl >= 0 ? '+' : ''}${numberFormat.format(trade.netPnl)} USDT</td><td>${numberFormat.format(trade.fees + trade.slippageCost)} USDT</td></tr>`).join('');
  return `<article class="panel paper-account" data-account="${escapeHtml(account.id)}">
    <div class="panel-heading paper-account-heading"><div><div class="eyebrow">${statusLabel}</div><h2>${escapeHtml(account.name)}</h2><span class="section-subtitle">${escapeHtml(account.strategy.name)} · ${escapeHtml(account.strategy.symbol)} · ${escapeHtml(account.strategy.interval)}</span></div>
      <div class="paper-account-actions"><button class="button button-secondary" data-account-action="${account.status === 'running' ? 'pause' : 'resume'}" data-account-id="${escapeHtml(account.id)}" type="button">${account.status === 'running' ? 'Приостановить' : 'Продолжить'}</button><button class="button button-danger" data-account-action="delete" data-account-id="${escapeHtml(account.id)}" type="button" aria-label="Удалить paper-счёт ${escapeHtml(account.name)}">Удалить</button></div>
    </div>
    ${account.pauseReason ? `<div class="paper-warning">${escapeHtml(account.pauseReason)}</div>` : ''}
    <div class="paper-metrics"><div><span>Оценка счёта</span><strong>${numberFormat.format(equity)} <small>USDT</small></strong></div><div><span>Свободный баланс</span><strong>${numberFormat.format(account.quoteBalance)} <small>USDT</small></strong></div><div><span>Закрытые сделки</span><strong>${account.closedTradeCount} <small>· ${winRate}% выигрышных</small></strong></div><div><span>Издержки</span><strong>${numberFormat.format(account.totalCosts)} <small>USDT</small></strong></div></div>
    ${open}<div class="paper-checkpoint">Контрольная точка: ${dateFormat.format(account.lastProcessedCloseTime)} · обновление раз в минуту · комиссия ${(account.feeRate * 100).toFixed(2)}% · проскальзывание ${(account.slippageRate * 100).toFixed(2)}%</div>
    <div class="table-scroll"><table class="paper-ledger"><thead><tr><th>ВХОД</th><th>ВЫХОД</th><th>ЧИСТЫЙ P&amp;L</th><th>ИЗДЕРЖКИ</th></tr></thead><tbody>${ledger || '<tr><td colspan="4" class="empty-table">Закрытых сделок пока нет.</td></tr>'}</tbody></table></div>
  </article>`;
}

export function createPaperView(
  container: HTMLElement,
  initialState: AppState,
  onStateChange: (change: StateChange) => Promise<AppState>,
) {
  let state = initialState;
  let disposed = false;
  let createBusy = false;
  let syncBusy = false;
  let syncMessage = '';
  let syncError = false;

  function showSyncStatus() {
    const element = container.querySelector<HTMLElement>('[data-paper-sync]');
    if (!element) return;
    element.textContent = syncMessage;
    element.classList.toggle('is-error', syncError);
    element.classList.toggle('is-success', Boolean(syncMessage) && !syncError);
  }

  function showFormError(message: string) {
    const element = container.querySelector<HTMLElement>('[data-paper-form-status]');
    if (element) {
      element.textContent = message;
      element.classList.add('is-error');
    }
  }

  function render() {
    const strategies = savedStrategies(state);
    const accounts = savedAccounts(state);
    container.innerHTML = `
      <div class="page-heading"><div><div class="eyebrow">PAPER TRADING</div><h1>Симуляция сделок</h1><p>Изолированные виртуальные счета на закрытых свечах.</p></div><span class="market-source"><i></i> БЕЗ РЕАЛЬНЫХ ОРДЕРОВ</span></div>
      <div class="notice notice-info"><span class="notice-icon" aria-hidden="true">i</span><div><strong>Только симуляция</strong><span>Счета используют публичную историю Binance Spot и сохраняют виртуальный баланс на этом компьютере. API-ключи не используются.</span></div></div>
      <section class="panel paper-create"><div class="panel-heading"><div><h2>Новый paper-счёт</h2><span class="section-subtitle">Начинает с текущей закрытой свечи; старые сигналы не исполняются</span></div><span class="strategy-schema">${accounts.length}/${MAX_ACCOUNTS} СЧЁТА</span></div>
        ${strategies.length ? `<form class="paper-form" data-paper-form><label>Стратегия<select name="strategy" required>${strategies.map((strategy) => `<option value="${escapeHtml(strategy.id)}">${escapeHtml(strategy.name)} · ${escapeHtml(strategy.symbol)} · ${escapeHtml(strategy.interval)}</option>`).join('')}</select></label><label>Название счёта<input name="name" maxlength="80" value="Paper ${accounts.length + 1}" required/></label><label>Виртуальный баланс, USDT<input name="balance" type="number" min="1" step="any" value="10000" required/></label><label>Комиссия, %<input name="fee" type="number" min="0" max="10" step="0.01" value="0.10" required/></label><label>Проскальзывание, %<input name="slippage" type="number" min="0" max="99" step="0.01" value="0.05" required/></label><button class="button button-accent" type="submit" ${accounts.length >= MAX_ACCOUNTS ? 'disabled' : ''}>＋ Создать счёт</button></form>` : '<div class="paper-no-strategy"><span>Сначала сохраните стратегию в лаборатории.</span><a class="button button-secondary" href="#strategies">Открыть стратегии</a></div>'}
        <div class="strategy-status" data-paper-form-status role="status" aria-live="polite"></div>
      </section>
      <section class="paper-accounts-section"><div class="section-title-row"><div><h2>Paper-счета</h2><span class="section-subtitle">Каждый счёт имеет отдельный баланс и журнал</span></div><button class="button button-secondary" data-action="refresh-paper" type="button">↻ Обновить</button></div>
        <div class="strategy-status" data-paper-sync role="status" aria-live="polite"></div>
        <div class="paper-account-list">${accounts.map(renderAccount).join('') || '<div class="panel paper-empty"><strong>Счетов пока нет</strong><span>Создайте счёт из сохранённой стратегии. Симуляция начнётся с текущей закрытой свечи.</span></div>'}</div>
      </section>
      <div class="toast" role="status" aria-live="polite"></div>
    `;
    container.querySelector('[data-paper-form]')?.addEventListener('submit', (event) => {
      event.preventDefault();
      if (createBusy) return;
      const form = event.currentTarget as HTMLFormElement;
      const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');
      createBusy = true;
      if (submit) submit.disabled = true;
      void createAccount(form).finally(() => {
        createBusy = false;
        if (form.isConnected && submit) submit.disabled = savedAccounts(state).length >= MAX_ACCOUNTS;
      });
    });
    container.querySelector('[data-action="refresh-paper"]')?.addEventListener('click', () => void syncRunningAccounts());
    container.querySelectorAll<HTMLButtonElement>('[data-account-action]').forEach((button) => button.addEventListener('click', () => {
      void handleAccountAction(button.dataset.accountId ?? '', button.dataset.accountAction ?? '');
    }));
    showSyncStatus();
  }

  async function persistAccounts(change: (accounts: PaperAccount[]) => PaperAccount[]) {
    state = await onStateChange((current) => ({ ...current, paperAccounts: change(savedAccounts(current)) }));
  }

  async function createAccount(form: HTMLFormElement) {
    if (savedAccounts(state).length >= MAX_ACCOUNTS) return showFormError(`Можно одновременно вести не более ${MAX_ACCOUNTS} счетов в локальном хранилище.`);
    const data = new FormData(form);
    const strategy = savedStrategies(state).find((item) => item.id === data.get('strategy'));
    const name = String(data.get('name') ?? '').trim();
    const balance = Number(data.get('balance'));
    const feeRate = Number(data.get('fee')) / 100;
    const slippageRate = Number(data.get('slippage')) / 100;
    if (!strategy) return showFormError('Выберите сохранённую стратегию.');
    if (!name || name.length > 80) return showFormError('Введите название счёта длиной до 80 символов.');
    if (!Number.isFinite(balance) || balance <= 0) return showFormError('Виртуальный баланс должен быть положительным числом.');
    if (!Number.isFinite(feeRate) || feeRate < 0 || feeRate > 0.1) return showFormError('Комиссия должна быть от 0 до 10%.');
    if (!Number.isFinite(slippageRate) || slippageRate < 0 || slippageRate >= 1) return showFormError('Проскальзывание должно быть от 0 до 100%.');
    try {
      const candles = (await fetchCandles(strategy.symbol, strategy.interval)).filter((candle) => candle.closeTime < Date.now());
      if (disposed) return;
      const paperAccount = createPaperAccount({
        id: crypto.randomUUID().replaceAll('-', ''), name, strategy, initialBalance: balance, seedCandles: candles, feeRate, slippageRate,
      });
      await persistAccounts((accounts) => {
        if (accounts.length >= MAX_ACCOUNTS) throw new Error(`Можно одновременно вести не более ${MAX_ACCOUNTS} счетов.`);
        return [...accounts, paperAccount];
      });
      if (disposed) return;
      render();
      syncMessage = `Счёт «${paperAccount.name}» создан. История сохранена до ${dateFormat.format(paperAccount.lastProcessedCloseTime)}.`;
      syncError = false;
      showSyncStatus();
      void syncRunningAccounts();
    } catch (error) {
      showFormError(error instanceof Error ? error.message : 'Не удалось создать paper-счёт.');
    }
  }

  async function handleAccountAction(id: string, action: string) {
    const accounts = savedAccounts(state);
    const account = accounts.find((item) => item.id === id);
    if (!account) return;
    if (action === 'delete' && !window.confirm(`Удалить paper-счёт «${account.name}» и его локальный журнал?`)) return;
    if (!['pause', 'resume', 'delete'].includes(action)) return;
    try {
      await persistAccounts((latest) => action === 'delete'
        ? latest.filter((item) => item.id !== id)
        : latest.map((item) => item.id !== id ? item : {
          ...item,
          status: action === 'pause' ? 'paused' as const : 'running' as const,
          pauseReason: action === 'pause' ? 'Счёт приостановлен пользователем.' : null,
        }));
      if (disposed) return;
      render();
      if (action === 'resume') void syncRunningAccounts();
    } catch (error) {
      syncMessage = error instanceof Error ? error.message : 'Не удалось обновить paper-счёт.';
      syncError = true;
      showSyncStatus();
    }
  }

  async function loadCandlesAfter(account: PaperAccount) {
    const collected = [];
    let startTime = account.lastProcessedCloseTime + 1;
    for (let page = 0; page < MAX_CATCHUP_PAGES; page += 1) {
      const rows = await fetchCandles(account.strategy.symbol, account.strategy.interval, fetch, startTime);
      const closed = rows.filter((candle) => candle.closeTime < Date.now() && candle.openTime >= startTime);
      if (!closed.length) break;
      collected.push(...closed);
      const last = closed.at(-1)!;
      if (rows.length < 300) break;
      startTime = last.closeTime + 1;
      if (last.closeTime >= Date.now() - 60_000) break;
    }
    return collected;
  }

  async function syncRunningAccounts() {
    if (syncBusy || disposed) return;
    syncBusy = true;
    let changed = false;
    try {
      for (const original of savedAccounts(state).filter((account) => account.status === 'running')) {
        if (disposed) break;
        const candles = await loadCandlesAfter(original);
        if (!candles.length) continue;
        const current = savedAccounts(state).find((account) => account.id === original.id);
        if (!current || current.status !== 'running' || current.lastProcessedCloseTime !== original.lastProcessedCloseTime) continue;
        const advanced = advancePaperAccount(current, candles);
        if (advanced === current) continue;
        let applied = false;
        await persistAccounts((accounts) => accounts.map((account) => {
          if (account.id !== current.id || account.status !== 'running' ||
              account.lastProcessedCloseTime !== current.lastProcessedCloseTime) return account;
          applied = true;
          return advanced;
        }));
        changed ||= applied;
      }
      if (!disposed) {
        syncMessage = changed ? 'Контрольные точки обновлены по закрытым свечам.' : 'Счета синхронизированы; новых закрытых свечей нет.';
        syncError = false;
      }
    } catch (error) {
      syncMessage = error instanceof Error ? error.message : 'Не удалось получить историю Binance.';
      syncError = true;
    } finally {
      syncBusy = false;
      if (!disposed) {
        if (changed) render();
        showSyncStatus();
      }
    }
  }

  render();
  void syncRunningAccounts();
  const timer = window.setInterval(() => void syncRunningAccounts(), REFRESH_MS);
  return () => {
    disposed = true;
    window.clearInterval(timer);
  };
}
