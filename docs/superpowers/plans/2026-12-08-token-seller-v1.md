# TokenSeller V1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans` to implement this plan task-by-task.

**Goal:** Build a local Russian-language crypto terminal with live market data, portfolio tracking, strategy backtests, and isolated paper accounts.

**Architecture:** TypeScript + Vite serves a responsive browser UI. A local Node API owns Binance public data access and SQLite persistence. Shared domain modules calculate indicators, validate declarative strategies, run deterministic backtests, and advance paper accounts. Native DOM/CSS/SVG keep the UI dependency-light.

**Tech Stack:** Node.js 22.11, TypeScript, Vite 6.4.1, Vitest 2.1, `better-sqlite3`, browser `fetch`/WebSocket/SVG.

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
- `openStore(path)` returns `getState()`, `saveState(state)`, and `close()` over a SQLite database.
- `GET /api/state` returns persisted user state; `PUT /api/state` validates and saves it.
- Vite development server proxies `/api` to the local Node server; production server serves `dist/` and the same API.

- [ ] Write `store.test.mjs` for default state, round-trip persistence, and invalid state rejection.
- [ ] Run the store test and confirm it fails because `openStore` is missing.
- [ ] Implement the minimal SQLite store and validated state endpoints.
- [ ] Run the store test and production build; both must pass.

### Task 2: Market data, chart, indicators, and portfolio

**Files:**
- Create: `src/domain/market.ts`, `src/domain/indicators.ts`, `src/ui/market.ts`, `src/ui/chart.ts`, `server/binance.mjs`
- Create: `tests/domain/indicators.test.ts`, `tests/server/binance.test.mjs`
- Modify: `src/main.ts`, `src/styles.css`, `server/server.mjs`

**Interfaces:**
- `fetchTicker(symbol, fetchImpl)` returns a validated ticker or a typed provider error.
- `fetchCandles(symbol, interval, startTime, endTime, fetchImpl)` returns chronological OHLCV candles.
- `sma(values, period)`, `ema(values, period)`, `rsi(values, period)`, `macd(values, fast, slow, signal)`, and `bollinger(values, period, deviations)` return aligned series with `null` until warm-up completes.
- Market view supports USDT pairs, watchlist actions, freshness/error status, SVG candle/volume chart, and live ticker updates.
- Manual portfolio positions persist through `/api/state`; valuation and P&L use current quotes.

- [ ] Add failing indicator tests for exact values, warm-up, and invalid periods; add Binance tests for valid, malformed, and rate-limited responses.
- [ ] Run tests and confirm the missing functions/normalizer fail as expected.
- [ ] Implement validated REST mapping, retry-after backoff, WebSocket reconnect status, indicator calculations, SVG chart, watchlist, and manual portfolio.
- [ ] Run focused tests and build; inspect quote failure and mobile layout in a local browser.

### Task 3: Strategy schema and deterministic backtests

**Files:**
- Create: `src/domain/strategy.ts`, `src/domain/backtest.ts`, `src/ui/strategies.ts`
- Create: `tests/domain/strategy.test.ts`, `tests/domain/backtest.test.ts`
- Modify: `src/main.ts`, `src/styles.css`

**Interfaces:**
- `validateStrategy(input)` returns a typed declarative strategy or validation errors; accepted conditions use allowlisted indicator/price operators only.
- `runBacktest({strategy, candles, initialBalance, feeRate, slippageRate})` returns trades, equity points, total return, max drawdown, win rate, and total costs.
- Entry/exit signals are evaluated on a closed candle; fills use the next candle open. Long-only spot positions cannot spend more quote balance than available.
- Strategy editor supports save, validated JSON import/export, and backtest configuration/results.

- [ ] Add failing tests for schema validation, arbitrary-code rejection, next-bar fills, insufficient balance, and fees/slippage.
- [ ] Run tests and confirm expected failures before implementation.
- [ ] Implement the allowlisted schema and deterministic backtest engine; connect editor and report UI.
- [ ] Run focused tests and build; compare repeat runs for identical trades and metrics.

### Task 4: Paper accounts, catch-up, and release checks

**Files:**
- Create: `src/domain/paper.ts`, `src/ui/portfolio.ts`, `tests/domain/paper.test.ts`, `README.md`
- Modify: `server/store.mjs`, `server/server.mjs`, `src/main.ts`, `src/styles.css`

**Interfaces:**
- Each running strategy owns an isolated paper balance and ledger; multiple accounts may run concurrently.
- `advancePaperAccount(account, closedCandles)` persists fills and checkpoint atomically; replay is idempotent by strategy instance and candle timestamp.
- Startup catches up from the checkpoint using historical candles; discontinuous history pauses the account and surfaces the gap.
- UI exposes market, portfolio, strategy lab, paper accounts, settings/theme, and local launch instructions.

- [ ] Add failing tests for isolated balances, checkpoint replay, duplicate prevention, and pausing on data gaps.
- [ ] Run paper tests and confirm expected failures.
- [ ] Implement transactional ledger/checkpoint updates and connect paper accounts to closed-candle updates.
- [ ] Run the full test suite and build; start the app and verify market → strategy → backtest → paper-account flow plus narrow-screen/theme behavior in the browser.

## Execution Choice

Native implementation in this session. Keep changes on local branch `codex/v1-market-terminal`; do not push or deploy.
