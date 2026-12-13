import './styles.css';
import { createMarketView } from './ui/market';
import { createStrategyView } from './ui/strategies';
import { createPaperView } from './ui/paper';
import { createStateWriter } from './domain/state';
import type { AppState, StateChange } from './domain/state';

const root = document.querySelector<HTMLDivElement>('#app');
if (!root) throw new Error('Application root is missing');

type Route = 'market' | 'portfolio' | 'strategies' | 'paper';
let state: AppState | undefined;
let writeState: ReturnType<typeof createStateWriter> | undefined;
let disposePage = () => {};
let savingTheme = false;

function currentRoute(): Route {
  const route = window.location.hash.slice(1);
  return ['market', 'portfolio', 'strategies', 'paper'].includes(route) ? route as Route : 'market';
}

function renderShell(route: Route) {
  document.documentElement.dataset.theme = state?.settings.theme ?? 'dark';
  root!.innerHTML = `
    <div class="app-shell">
      <aside class="sidebar" aria-label="Главная навигация">
        <a class="brand" href="#market" aria-label="TokenSeller — рынок"><span class="brand-mark" aria-hidden="true">T</span><span>token<span class="brand-light">seller</span></span></a>
        <div class="nav-caption">РАБОЧЕЕ ПРОСТРАНСТВО</div>
        <nav class="primary-nav" aria-label="Разделы терминала">
          <a class="nav-link ${route === 'market' ? 'is-active' : ''}" href="#market" ${route === 'market' ? 'aria-current="page"' : ''}><span class="nav-icon" aria-hidden="true">◫</span>Обзор рынка</a>
          <a class="nav-link ${route === 'portfolio' ? 'is-active' : ''}" href="#portfolio" ${route === 'portfolio' ? 'aria-current="page"' : ''}><span class="nav-icon" aria-hidden="true">▥</span>Портфель</a>
          <a class="nav-link ${route === 'strategies' ? 'is-active' : ''}" href="#strategies" ${route === 'strategies' ? 'aria-current="page"' : ''}><span class="nav-icon" aria-hidden="true">⌘</span>Стратегии</a>
          <a class="nav-link ${route === 'paper' ? 'is-active' : ''}" href="#paper" ${route === 'paper' ? 'aria-current="page"' : ''}><span class="nav-icon" aria-hidden="true">◷</span>Симуляция</a>
        </nav>
        <div class="sidebar-bottom">
          <div class="connection-card"><span class="connection-dot" aria-hidden="true"></span><div><strong>Локальный режим</strong><small>Без торговых ключей</small></div></div>
          <button class="theme-button" type="button" data-action="theme" aria-label="Переключить тему"><span aria-hidden="true">${state?.settings.theme === 'light' ? '☾' : '☼'}</span><span>Тема: ${state?.settings.theme === 'light' ? 'светлая' : 'тёмная'}</span><span class="theme-state">●</span></button>
          <div class="sidebar-footnote">TokenSeller <span>Локальный терминал · v0.1</span></div>
        </div>
      </aside>
      <main class="main-area">
        <header class="topbar"><div class="breadcrumb"><span>Рабочее пространство</span><span class="breadcrumb-sep">/</span><strong>${routeLabels[route]}</strong></div><div class="topbar-actions"><span class="data-source"><span class="source-dot"></span>BINANCE SPOT</span><span class="topbar-divider"></span><span class="local-label">Локально</span><span class="avatar" aria-label="Локальный пользователь">TS</span></div></header>
        <div id="market-root" class="page-content"><div class="loading-screen"><span class="loading-spinner"></span><span>Открываем локальный терминал…</span></div></div>
      </main>
    </div>
  `;
  root!.querySelector('[data-action="theme"]')?.addEventListener('click', () => void toggleTheme());
}

const routeLabels: Record<Route, string> = {
  market: 'Рынок',
  portfolio: 'Портфель',
  strategies: 'Стратегии',
  paper: 'Симуляция',
};

function mountRoute() {
  if (!state) return;
  disposePage();
  const route = currentRoute();
  renderShell(route);
  const page = root!.querySelector<HTMLElement>('#market-root')!;
  const onStateChange = async (change: StateChange) => {
    if (!writeState) throw new Error('Локальное хранилище недоступно');
    state = await writeState(change);
    if (!page.isConnected) mountRoute();
    return state;
  };
  if (route === 'strategies') {
    disposePage = createStrategyView(page, state, onStateChange);
  } else if (route === 'paper') {
    disposePage = createPaperView(page, state, onStateChange);
  } else {
    disposePage = createMarketView(page, state, onStateChange);
    if (route === 'portfolio') {
      window.requestAnimationFrame(() => page.querySelector('#portfolio')?.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
        block: 'start',
      }));
    }
  }
}

function showShellToast(message: string) {
  let toast = root!.querySelector<HTMLElement>('.toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.className = 'toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    root!.append(toast);
  }
  toast.textContent = message;
  toast.classList.add('is-visible');
  window.setTimeout(() => toast?.classList.remove('is-visible'), 3000);
}

async function toggleTheme() {
  if (!state || savingTheme) return;
  savingTheme = true;
  try {
    if (!writeState) throw new Error('Локальное хранилище недоступно');
    state = await writeState((current) => ({
      ...current,
      settings: { ...current.settings, theme: current.settings.theme === 'dark' ? 'light' : 'dark' },
    }));
    mountRoute();
  } catch (error) {
    showShellToast(error instanceof Error ? error.message : 'Не удалось сохранить тему.');
  } finally {
    savingTheme = false;
  }
}

async function start() {
  renderShell(currentRoute());
  try {
    const response = await fetch('/api/state');
    if (!response.ok) throw new Error('Не удалось открыть локальное хранилище');
    state = await response.json() as AppState;
    writeState = createStateWriter(state, async (next) => {
      const saved = await fetch('/api/state', {
        method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(next),
      });
      if (!saved.ok) {
        const body = await saved.json().catch(() => ({})) as { error?: string };
        throw new Error(body.error ?? 'Не удалось сохранить изменения');
      }
      return saved.json() as Promise<AppState>;
    });
    mountRoute();
  } catch {
    const area = root!.querySelector<HTMLElement>('#market-root')!;
    area.innerHTML = `<section class="startup-error"><span class="startup-error-mark">!</span><h1>Не удалось открыть терминал</h1><p>Проверьте локальный API и перезапустите приложение через <code>npm run dev</code>.</p><button class="button button-secondary" data-retry type="button">Повторить подключение</button></section>`;
    area.querySelector('[data-retry]')?.addEventListener('click', () => void start());
  }
}

window.addEventListener('hashchange', mountRoute);
window.addEventListener('pagehide', () => disposePage());
void start();
