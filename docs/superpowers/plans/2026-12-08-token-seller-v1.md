# TokenSeller V1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans` to implement this plan task-by-task.

**Goal:** Build a local Russian-language crypto terminal with live market data, portfolio tracking, strategy backtests, and isolated paper accounts.

**Architecture:** TypeScript + Vite serves a responsive browser UI. A local Node API owns Binance public data access and SQLite persistence. Shared domain modules calculate indicators, validate declarative strategies, run deterministic backtests, and advance paper accounts. Native DOM/CSS/SVG keep the UI dependency-light.

**Tech Stack:** Node.js 22.11, TypeScript, Vite 6.4.6, Vitest 4.1.12, `better-sqlite3`, browser `fetch`/WebSocket/SVG.

**Spec:** `docs/superpowers/specs/2026-12-08-token-seller-trading-terminal-design.md`

## Global Constraints

- Local single-user app; Russian UI; light/dark theme.
- Spot crypto pairs quoted in USDT; long-only simulation.
- Binance Spot public market data only; no API key or trading endpoint.
- No live orders, wallet secrets, arbitrary imported code, or news/ML claims.
- Closed-candle signals fill no earlier than the next candle open; fees and slippage reduce simulated balances.
- Persist times in UTC; display local time; surface stale data and candle gaps.

## Review Focus

- HTTP 429 or provider outage: back off, show last successful update, never relabel stale quotes as live. Test in market-adapter error handling.
- Malformed/out-of-order candle payloads: reject invalid prices and normalize chronological order. Test in Binance normalization.
- Invalid strategy JSON or executable-looking fields: reject against an allowlisted schema without evaluating code. Test in strategy import.
- Signal on candle close: fill only at the next candle open and charge configured costs. Test in backtest engine.
- Restart/data gap: replay from the saved checkpoint without duplicate fills; pause when history is discontinuous. Test in paper engine.

---

### Task 1: Local app shell and persistence

**Files:**
- Create: `package.json`, `package-lock.json`, `tsconfig.json`, `vite.config.ts`, `index.html`
- Create: `server/server.mjs`, `server/store.mjs`, `src/main.ts`, `src/styles.css`
- Create: `tests/server/store.test.mjs`

**Interfaces:**
- `AppState` is a versioned singleton: `schemaVersion`, `watchlist`, manual `holdings`, `settings`, saved `strategies`, and isolated `paperAccounts`.
- `openStore(path)` returns `getState()`, `saveState(state)`, and `close()` over a SQLite singleton row; writes are transactional.
- `GET /api/state` returns persisted user state; `PUT /api/state` validates the envelope and caps the JSON body at 256 KiB before saving.
- Vite development middleware mounts the local API in the same process; production server serves `dist/` and the same API.

- [x] Write `store.test.mjs` for default state, round-trip persistence, and invalid state rejection.
- [x] Run the store test and confirm it fails because `openStore` is missing.
- [x] Implement the minimal SQLite store and validated state endpoints.
- [x] Run the store test and production build; both must pass.

### Task 2: Market data, chart, indicators, and portfolio

**Files:**
- Create: `src/domain/market.ts`, `src/domain/indicators.ts`, `src/ui/market.ts`, `src/ui/chart.ts`, `server/binance.mjs`
- Create: `tests/domain/indicators.test.ts`, `tests/server/binance.test.mjs`
- Modify: `src/main.ts`, `src/styles.css`, `server/server.mjs`

**Interfaces:**
- `fetchTicker(symbol, fetchImpl)` returns a validated ticker or a typed provider error.
- `fetchCandles(symbol, interval, startTime, endTime, fetchImpl)` returns chronological OHLCV candles.
- Local routes: `GET /api/market/ticker?symbol=BTCUSDT` and `GET /api/market/klines?symbol=BTCUSDT&interval=1h&startTime=...&endTime=...`.
- `sma(values, period)`, `ema(values, period)`, `rsi(values, period)`, `macd(values, fast, slow, signal)`, and `bollinger(values, period, deviations)` return aligned series with `null` until warm-up completes. EMA seeds with the first period SMA; RSI uses Wilder smoothing; Bollinger uses population standard deviation.
- Invalid, non-positive periods throw `RangeError`; non-finite input values are rejected rather than silently plotted.
- Market view supports USDT pairs, watchlist actions, freshness/error status, SVG candle/volume chart, and live ticker updates.
- Manual portfolio positions persist through `/api/state`; quantity and average entry must be positive, valuation and P&L use current quotes.

- [x] Add failing indicator tests for exact values, warm-up, and invalid periods; add Binance tests for valid, malformed, and rate-limited responses.
- [x] Run tests and confirm the missing functions/normalizer fail as expected.
- [x] Implement validated REST mapping, retry-after backoff, WebSocket reconnect status, indicator calculations, SVG chart, watchlist, and manual portfolio.
- [x] Run focused tests/build; verify live data and narrow layout in a local browser, and provider errors in adapter/API tests.

### Task 3: Strategy schema and deterministic backtests

**Files:**
- Create: `src/domain/strategy.ts`, `src/domain/backtest.ts`, `src/ui/strategies.ts`
- Create: `tests/domain/strategy.test.ts`, `tests/domain/backtest.test.ts`
- Modify: `src/main.ts`, `src/styles.css`

**Interfaces:**
- `validateStrategy(input)` returns a typed declarative strategy or validation errors; accepted conditions use allowlisted indicator/price operators only.
- `runBacktest({strategy, candles, initialBalance, feeRate, slippageRate})` returns trades, equity points, total return, max drawdown, win rate, and total costs.
- Strategy conditions use `{left: price|indicator, operator: lt|gt|crossAbove|crossBelow, right: price|indicator|number}`; all conditions within entry/exit groups are ANDed. `positionSizePct` is 1–100, default 10.
- Entry/exit signals are evaluated on a closed candle; fills use the next candle open. One long-only position per paper account; no pyramiding or shorting. Orders cannot spend more quote balance than available.
- Backtest fee default is 0.1% and slippage default is 0.05%; both remain visible and editable simulation assumptions.
- Strategy editor supports save, validated JSON import/export, and backtest configuration/results.

- [x] Add failing tests `rejects_unknown_strategy_fields`, `fills_signal_at_next_bar_open`, `rejects_spend_above_balance`, and `subtracts_fee_and_slippage_from_equity`.
- [x] Run tests and confirm expected failures before implementation.
- [x] Implement the allowlisted schema and deterministic backtest engine; connect editor and report UI.
- [x] Run focused tests/build; verify backtest output with historical candles.

### Task 4: Paper accounts, catch-up, and release checks

**Files:**
- Create: `src/domain/paper.ts`, `tests/domain/paper.test.ts`, `README.md`
- Modify: `server/store.mjs`, `server/server.mjs`, `src/main.ts`, `src/styles.css`

**Interfaces:**
- Each running strategy owns an isolated paper balance and ledger; multiple accounts may run concurrently.
- `advancePaperAccount(account, closedCandles)` persists fills and checkpoint atomically; replay is idempotent by strategy instance and candle timestamp.
- Keep the latest 50 closed trades per account while preserving all-time closed-trade and win counters; accept legacy ledgers up to 250 rows and migrate them safely.
- Bound persisted app state to 256 KiB so two maximum-history accounts fit without unbounded ledger growth.
- Startup catches up from the checkpoint using historical candles; discontinuous history pauses the account and surfaces the gap.
- UI exposes market, portfolio, strategy lab, paper accounts, settings/theme, and local launch instructions.

- [x] Add failing tests `keeps_strategy_balances_isolated`, `replays_missed_closed_candles`, `does_not_duplicate_checkpoint_fill`, and `pauses_on_missing_history`.
- [x] Run paper tests and confirm expected failures.
- [x] Implement transactional ledger/checkpoint updates and connect paper accounts to closed-candle updates.
- [x] Run the full test suite and build; start the app and verify market → strategy → backtest → paper-account flow plus narrow-screen/theme behavior in the browser.

## Execution Choice

Native implementation in this session. Keep changes on local branch `codex/v1-market-terminal`; do not push or deploy.
