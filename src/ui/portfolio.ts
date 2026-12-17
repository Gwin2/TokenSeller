import { buildPortfolioSnapshot } from '../domain/portfolio';
import type { PortfolioFx, PortfolioQuote } from '../domain/portfolio';
import type { AppState, AssetCurrency, AssetType, PortfolioAsset, QuoteSource, StateChange } from '../domain/state';

const typeLabels: Record<AssetType, string> = {
  crypto: 'Криптовалюта', stock: 'Акция', etf: 'ETF', bond: 'Облигация',
  cash: 'Наличные', 'real-estate': 'Недвижимость', other: 'Прочее',
};
const sourceLabels: Record<QuoteSource, string> = {
  manual: 'Ручная цена', binance: 'Binance Spot', moex: 'MOEX ISS', 'twelve-data': 'Twelve Data',
};
const currencies: AssetCurrency[] = ['RUB', 'USD', 'EUR', 'USDT'];
const amountFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const quantityFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 8 });

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
}

function money(value: number | undefined, currency: string) {
  return value === undefined ? '—' : `${amountFormat.format(value)} ${currency}`;
}

function sourcesFor(type: AssetType): QuoteSource[] {
  if (type === 'crypto') return ['binance', 'manual'];
  if (['stock', 'etf', 'bond'].includes(type)) return ['moex', 'twelve-data', 'manual'];
  return ['manual'];
}

export function createPortfolioView(
  container: HTMLElement,
  initialState: AppState,
  onStateChange: (change: StateChange) => Promise<AppState>,
) {
  let state = initialState;
  let filter: AssetType | 'all' = 'all';
  let editingId: string | null = null;
  let fx: PortfolioFx | undefined;
  const quotes = new Map<string, PortfolioQuote>();
  const errors = new Map<string, string>();
  const controller = new AbortController();
  let refreshId = 0;

  function renderForm(asset?: PortfolioAsset) {
    const form = container.querySelector<HTMLFormElement>('[data-form="asset"]');
    if (!form) return;
    const type = asset?.type ?? 'stock';
    form.innerHTML = `
      <div class="portfolio-form-grid">
        <label>Класс<select name="type">${(Object.keys(typeLabels) as AssetType[]).map((value) => `<option value="${value}" ${value === type ? 'selected' : ''}>${typeLabels[value]}</option>`).join('')}</select></label>
        <label>Источник<select name="quoteSource">${sourcesFor(type).map((value) => `<option value="${value}" ${value === (asset?.quoteSource ?? 'moex') ? 'selected' : ''}>${sourceLabels[value]}</option>`).join('')}</select></label>
        <label>Название<input name="name" maxlength="100" autocomplete="off" value="${escapeHtml(asset?.name ?? '')}" required></label>
        <label data-symbol-label>Тикер<input name="symbol" maxlength="32" autocomplete="off" value="${escapeHtml(asset?.symbol ?? '')}"></label>
        <label>Валюта<select name="currency">${currencies.map((value) => `<option value="${value}" ${value === (asset?.currency ?? 'RUB') ? 'selected' : ''}>${value}</option>`).join('')}</select></label>
        <label data-quantity-label>Количество<input name="quantity" type="number" min="0.00000001" step="any" value="${asset?.quantity ?? ''}" required></label>
        <label data-entry-label>Средняя цена<input name="averageEntry" type="number" min="0.00000001" step="any" value="${asset?.averageEntry ?? ''}" required></label>
        <label data-price-label>Текущая цена<input name="currentPrice" type="number" min="0.00000001" step="any" value="${asset?.currentPrice ?? ''}"></label>
      </div>
      <div class="portfolio-form-actions"><button class="button button-accent" type="submit">${asset ? 'Сохранить' : '＋ Добавить актив'}</button>${asset ? '<button class="button button-secondary" type="button" data-action="cancel-edit">Отмена</button>' : ''}</div>`;
    const typeInput = form.elements.namedItem('type') as HTMLSelectElement;
    const sourceInput = form.elements.namedItem('quoteSource') as HTMLSelectElement;
    const currencyInput = form.elements.namedItem('currency') as HTMLSelectElement;
    const symbolInput = form.elements.namedItem('symbol') as HTMLInputElement;
    const priceInput = form.elements.namedItem('currentPrice') as HTMLInputElement;
    const entryInput = form.elements.namedItem('averageEntry') as HTMLInputElement;
    const quantityInput = form.elements.namedItem('quantity') as HTMLInputElement;
    const configure = (resetSource = false) => {
      const selectedType = typeInput.value as AssetType;
      const options = sourcesFor(selectedType);
      const selectedSource = resetSource || !options.includes(sourceInput.value as QuoteSource) ? options[0] : sourceInput.value as QuoteSource;
      sourceInput.innerHTML = options.map((value) => `<option value="${value}">${sourceLabels[value]}</option>`).join('');
      sourceInput.value = selectedSource;
      if (selectedSource === 'moex') currencyInput.value = 'RUB';
      if (selectedSource === 'binance') currencyInput.value = 'USDT';
      currencyInput.disabled = selectedSource === 'moex' || selectedSource === 'binance';
      const cash = selectedType === 'cash';
      if (cash) {
        entryInput.value = '1';
        priceInput.value = '1';
        if (!quantityInput.value) quantityInput.value = '1';
      }
      form.querySelector<HTMLElement>('[data-symbol-label]')!.hidden = cash || selectedType === 'real-estate' || selectedType === 'other';
      form.querySelector<HTMLElement>('[data-entry-label]')!.hidden = cash;
      form.querySelector<HTMLElement>('[data-price-label]')!.hidden = cash;
      form.querySelector<HTMLElement>('[data-quantity-label]')!.firstChild!.textContent = cash ? 'Сумма' : 'Количество';
      form.querySelector<HTMLElement>('[data-price-label]')!.firstChild!.textContent = selectedSource === 'manual' ? 'Текущая цена' : 'Резервная цена';
      symbolInput.required = selectedSource !== 'manual';
      priceInput.required = selectedSource === 'manual' && !cash;
    };
    typeInput.addEventListener('change', () => configure(true));
    sourceInput.addEventListener('change', () => configure());
    configure();
  }

  function renderValuation() {
    if (!container.isConnected) return;
    const snapshot = buildPortfolioSnapshot(state, quotes, fx);
    const summary = container.querySelector<HTMLElement>('[data-portfolio-summary]')!;
    const total = snapshot.totalBase;
    const pnl = snapshot.rows.length ? snapshot.pnlBase : undefined;
    summary.innerHTML = `
      <div class="summary-card"><span>Стоимость</span><strong>${money(total, snapshot.base)}</strong></div>
      <div class="summary-card"><span>Изменение цены</span><strong class="${pnl === undefined ? '' : pnl >= 0 ? 'positive' : 'negative'}">${pnl === undefined ? '—' : `${pnl >= 0 ? '+' : ''}${money(pnl, snapshot.base)}`}</strong></div>
      <div class="summary-card"><span>Позиций</span><strong>${snapshot.rows.length}</strong></div>`;
    const filtered = snapshot.rows.filter((row) => filter === 'all' || row.type === filter);
    const body = container.querySelector<HTMLElement>('[data-portfolio-rows]')!;
    body.innerHTML = filtered.length ? filtered.map((row) => {
      const share = total && row.baseValue !== undefined ? `${amountFormat.format(row.baseValue / total * 100)}%` : '—';
      const source = row.priceStatus === 'stale' ? `${row.source} · устарела` : row.source;
      const priceNote = errors.get(row.id) ?? row.asOf;
      return `<tr>
        <th scope="row"><strong>${escapeHtml(row.name)}</strong>${row.symbol ? `<small>${escapeHtml(row.symbol)}</small>` : ''}</th>
        <td>${typeLabels[row.type]}</td><td>${quantityFormat.format(row.quantity)}</td>
        <td>${money(row.averageEntry, row.currency)}</td>
        <td title="${escapeHtml(priceNote)}">${money(row.price, row.currency)}<small>${escapeHtml(source)}</small></td>
        <td>${money(row.value, row.currency)}</td>
        <td class="${row.pnl === undefined ? 'muted' : row.pnl >= 0 ? 'positive' : 'negative'}">${row.pnl === undefined ? '—' : `${row.pnl >= 0 ? '+' : ''}${money(row.pnl, row.currency)}`}</td>
        <td>${share}</td>
        <td class="portfolio-actions">${row.legacyIndex === undefined ? `<button type="button" data-edit="${escapeHtml(row.id)}">Изменить</button>` : ''}<button type="button" data-remove="${escapeHtml(row.id)}" aria-label="Удалить ${escapeHtml(row.name)}">Удалить</button></td>
      </tr>`;
    }).join('') : '<tr><td colspan="9" class="empty-table">Позиций нет.</td></tr>';
    const currencyTotals = [...snapshot.byCurrency].map(([currency, value]) => `${money(value, currency)}`).join(' · ');
    const status = container.querySelector<HTMLElement>('[data-portfolio-status]')!;
    status.textContent = snapshot.complete
      ? `${currencyTotals || 'Добавьте первый актив'}${fx?.stale ? ' · Курсы валют устарели' : ''}`
      : `Итог в ${snapshot.base} пока недоступен: не хватает котировки или курса. ${currencyTotals}`;
  }

  function render() {
    container.innerHTML = `
      <div class="page-heading"><div><div class="eyebrow">АКТИВЫ</div><h1>Портфель</h1></div><div class="page-heading-actions"><button class="button button-secondary" type="button" data-action="refresh-prices">↻ Обновить цены</button><button class="button button-secondary" type="button" data-action="export-csv">Экспорт CSV</button></div></div>
      <div class="portfolio-summary" data-portfolio-summary></div>
      <section class="panel portfolio-workspace"><div class="panel-heading"><h2 data-editor-title>${editingId ? 'Изменить актив' : 'Добавить актив'}</h2></div><form data-form="asset"></form></section>
      <section class="panel portfolio-workspace"><div class="panel-heading"><h2>Позиции</h2><div class="portfolio-controls"><label>Итог в <select data-base-currency>${(['RUB', 'USD', 'EUR'] as const).map((currency) => `<option value="${currency}" ${currency === (state.portfolio?.baseCurrency ?? 'RUB') ? 'selected' : ''}>${currency}</option>`).join('')}</select></label><label>Класс <select data-filter><option value="all">Все</option>${(Object.keys(typeLabels) as AssetType[]).map((type) => `<option value="${type}" ${filter === type ? 'selected' : ''}>${typeLabels[type]}</option>`).join('')}</select></label></div></div>
        <div class="table-scroll portfolio-table-scroll" tabindex="0" role="region" aria-label="Позиции портфеля"><table class="holdings-table portfolio-table"><thead><tr><th scope="col">Актив</th><th scope="col">Класс</th><th scope="col">Количество</th><th scope="col">Цена входа</th><th scope="col">Цена сейчас</th><th scope="col">Стоимость</th><th scope="col">Результат</th><th scope="col">Доля</th><th scope="col">Действия</th></tr></thead><tbody data-portfolio-rows></tbody></table></div>
        <div class="portfolio-status" data-portfolio-status role="status" aria-live="polite"></div>
      </section><div class="toast" role="status" aria-live="polite"></div>`;
    renderForm(editingId ? state.portfolio?.assets.find((asset) => asset.id === editingId) : undefined);
    renderValuation();
    bindEvents();
  }

  async function refresh() {
    const requestId = ++refreshId;
    const assets = [
      ...state.holdings.map((holding, index) => ({ id: `legacy:${index}`, symbol: holding.symbol, type: 'crypto' as AssetType, quoteSource: 'binance' as QuoteSource })),
      ...(state.portfolio?.assets ?? []).filter((asset) => asset.quoteSource !== 'manual'),
    ];
    const tasks = assets.map(async (asset) => {
      const url = `/api/portfolio/quote?source=${asset.quoteSource}&symbol=${encodeURIComponent(asset.symbol)}&type=${asset.type}`;
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error((await response.json()).error ?? 'Котировка недоступна');
        const quote = await response.json() as PortfolioQuote;
        if (requestId === refreshId) { quotes.set(asset.id, quote); errors.delete(asset.id); }
      } catch (error) {
        if (requestId === refreshId && !controller.signal.aborted) {
          const previous = quotes.get(asset.id);
          if (previous) quotes.set(asset.id, { ...previous, stale: true });
          errors.set(asset.id, error instanceof Error ? error.message : 'Котировка недоступна');
        }
      }
    });
    tasks.push((async () => {
      try {
        const response = await fetch(`/api/portfolio/fx?base=${state.portfolio?.baseCurrency ?? 'RUB'}`, { signal: controller.signal });
        if (!response.ok) throw new Error('Валютные курсы недоступны');
        const result = await response.json() as PortfolioFx;
        if (requestId === refreshId) fx = result;
      } catch {
        if (requestId === refreshId && fx) fx = { ...fx, stale: true };
      }
    })());
    await Promise.all(tasks);
    if (requestId === refreshId && !controller.signal.aborted) renderValuation();
  }

  async function save(change: StateChange) {
    try {
      state = await onStateChange(change);
      if (!container.isConnected) return;
      editingId = null;
      render();
      void refresh();
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Не удалось сохранить портфель.');
    }
  }

  function showToast(message: string) {
    const toast = container.querySelector<HTMLElement>('.toast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('is-visible');
    window.setTimeout(() => toast.classList.remove('is-visible'), 4000);
  }

  function exportCsv() {
    const snapshot = buildPortfolioSnapshot(state, quotes, fx);
    const fields = ['Класс', 'Название', 'Тикер', 'Валюта', 'Количество', 'Цена входа', 'Цена сейчас', 'Стоимость', 'Результат', 'Источник'];
    const escape = (value: string | number | undefined) => `"${String(value ?? '').replaceAll('"', '""')}"`;
    const rows = snapshot.rows.map((row) => [typeLabels[row.type], row.name, row.symbol, row.currency, row.quantity, row.averageEntry, row.price, row.value, row.pnl, row.source].map(escape).join(';'));
    const blob = new Blob([`\uFEFF${[fields.map(escape).join(';'), ...rows].join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `tokenseller-portfolio-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function bindEvents() {
    container.querySelector('[data-action="refresh-prices"]')?.addEventListener('click', () => void refresh());
    container.querySelector('[data-action="export-csv"]')?.addEventListener('click', exportCsv);
    container.querySelector<HTMLSelectElement>('[data-filter]')?.addEventListener('change', (event) => {
      filter = (event.currentTarget as HTMLSelectElement).value as AssetType | 'all';
      renderValuation();
    });
    container.querySelector<HTMLSelectElement>('[data-base-currency]')?.addEventListener('change', (event) => {
      const baseCurrency = (event.currentTarget as HTMLSelectElement).value as 'RUB' | 'USD' | 'EUR';
      fx = undefined;
      void save((current) => ({ ...current, portfolio: { ...(current.portfolio ?? { assets: [] }), baseCurrency } }));
    });
    container.querySelector('[data-form="asset"]')?.addEventListener('click', (event) => {
      if (!(event.target as HTMLElement).closest('[data-action="cancel-edit"]')) return;
      editingId = null;
      render();
    });
    container.querySelector<HTMLFormElement>('[data-form="asset"]')?.addEventListener('submit', (event) => {
      event.preventDefault();
      const form = event.currentTarget as HTMLFormElement;
      const input = (name: string) => (form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement).value;
      const type = input('type') as AssetType;
      const quoteSource = input('quoteSource') as QuoteSource;
      const quantity = Number(input('quantity'));
      const averageEntry = type === 'cash' ? 1 : Number(input('averageEntry'));
      const currentPrice = type === 'cash' ? 1 : Number(input('currentPrice') || (quoteSource === 'manual' ? '' : averageEntry));
      if (![quantity, averageEntry, currentPrice].every((value) => Number.isFinite(value) && value > 0)) {
        showToast('Количество и цены должны быть положительными числами.');
        return;
      }
      const asset: PortfolioAsset = {
        id: editingId ?? crypto.randomUUID(), type, quoteSource,
        name: input('name').trim(), symbol: input('symbol').trim().toUpperCase(),
        currency: input('currency') as AssetCurrency, quantity, averageEntry, currentPrice,
      };
      const targetId = editingId;
      void save((current) => {
        const portfolio = current.portfolio ?? { baseCurrency: 'RUB', assets: [] };
        if (targetId && !portfolio.assets.some((item) => item.id === targetId)) throw new Error('Позиция уже изменена. Повторите действие.');
        return { ...current, portfolio: { ...portfolio, assets: targetId
          ? portfolio.assets.map((item) => item.id === targetId ? asset : item)
          : [...portfolio.assets, asset] } };
      });
    });
    container.querySelector('[data-portfolio-rows]')?.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      const edit = target.closest<HTMLButtonElement>('[data-edit]');
      if (edit) {
        editingId = edit.dataset.edit ?? null;
        renderForm(state.portfolio?.assets.find((asset) => asset.id === editingId));
        container.querySelector('[data-editor-title]')!.textContent = 'Изменить актив';
        container.querySelector('[data-form="asset"]')?.scrollIntoView({ block: 'nearest' });
        return;
      }
      const remove = target.closest<HTMLButtonElement>('[data-remove]');
      if (!remove) return;
      const id = remove.dataset.remove ?? '';
      const snapshot = buildPortfolioSnapshot(state, quotes, fx);
      const row = snapshot.rows.find((item) => item.id === id);
      if (!row || !window.confirm(`Удалить позицию «${row.name}»?`)) return;
      if (row.legacyIndex !== undefined) {
        const original = state.holdings[row.legacyIndex];
        void save((current) => {
          const latest = current.holdings[row.legacyIndex!];
          if (!latest || latest.symbol !== original.symbol || latest.quantity !== original.quantity || latest.averageEntry !== original.averageEntry) {
            throw new Error('Позиция изменилась. Повторите удаление.');
          }
          return { ...current, holdings: current.holdings.filter((_, index) => index !== row.legacyIndex) };
        });
      } else {
        const original = state.portfolio?.assets.find((asset) => asset.id === id);
        if (!original) return;
        void save((current) => {
          const portfolio = current.portfolio;
          if (!portfolio) throw new Error('Портфель изменился. Повторите удаление.');
          const latest = portfolio.assets.find((asset) => asset.id === id);
          if (!latest || JSON.stringify(latest) !== JSON.stringify(original)) throw new Error('Позиция изменилась. Повторите удаление.');
          return { ...current, portfolio: { ...portfolio, assets: portfolio.assets.filter((asset) => asset.id !== id) } };
        });
      }
    });
  }

  render();
  void refresh();
  return () => { refreshId += 1; controller.abort(); };
}
