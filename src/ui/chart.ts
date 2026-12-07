import { bollinger, ema, rsi, sma } from '../domain/indicators';
import type { Candle } from '../domain/market';

const fmt = (value: number) => value.toLocaleString('ru-RU', { maximumFractionDigits: value < 1 ? 6 : 2 });

function pathFor(series: Array<number | null>, x: (index: number) => number, y: (value: number) => number) {
  let drawing = false;
  return series.map((value, index) => {
    if (value === null || !Number.isFinite(value)) {
      drawing = false;
      return '';
    }
    const command = drawing ? 'L' : 'M';
    drawing = true;
    return `${command}${x(index).toFixed(2)},${y(value).toFixed(2)}`;
  }).filter(Boolean).join(' ');
}

export function renderCandleChart(
  candles: Candle[],
  options: { symbol: string; showSma?: boolean; showEma?: boolean; showBollinger?: boolean },
): string {
  if (!candles.length) return '<div class="chart-empty">Нет свечей для выбранного периода.</div>';
  const width = 920;
  const height = 300;
  const left = 64;
  const right = 18;
  const top = 14;
  const priceBottom = 207;
  const volumeTop = 220;
  const volumeBottom = 270;
  const plotWidth = width - left - right;
  const high = Math.max(...candles.map((candle) => candle.high));
  const low = Math.min(...candles.map((candle) => candle.low));
  const padding = (high - low || high * 0.02) * 0.08;
  const minPrice = low - padding;
  const maxPrice = high + padding;
  const y = (price: number) => top + (maxPrice - price) / (maxPrice - minPrice) * (priceBottom - top);
  const x = (index: number) => left + (index + 0.5) * plotWidth / candles.length;
  const candleWidth = Math.max(1.2, Math.min(7, plotWidth / candles.length * 0.58));
  const maxVolume = Math.max(...candles.map((candle) => candle.volume), 1);
  const closes = candles.map((candle) => candle.close);
  const sma20 = options.showSma ? sma(closes, 20) : [];
  const ema20 = options.showEma ? ema(closes, 20) : [];
  const bands = options.showBollinger ? bollinger(closes, 20, 2) : undefined;
  const grid = Array.from({ length: 5 }, (_, index) => {
    const ratio = index / 4;
    const price = maxPrice - ratio * (maxPrice - minPrice);
    const py = top + ratio * (priceBottom - top);
    return `<line x1="${left}" x2="${width - right}" y1="${py}" y2="${py}" class="chart-grid"/><text x="${left - 8}" y="${py + 3}" text-anchor="end" class="chart-axis-label">${fmt(price)}</text>`;
  }).join('');
  const candlesSvg = candles.map((candle, index) => {
    const cx = x(index);
    const up = candle.close >= candle.open;
    const color = up ? 'var(--green)' : 'var(--red)';
    const bodyTop = y(Math.max(candle.open, candle.close));
    const bodyHeight = Math.max(1, Math.abs(y(candle.open) - y(candle.close)));
    const volumeHeight = candle.volume / maxVolume * (volumeBottom - volumeTop);
    return `<g><line x1="${cx}" x2="${cx}" y1="${y(candle.high)}" y2="${y(candle.low)}" stroke="${color}" stroke-width="1"/><rect x="${cx - candleWidth / 2}" y="${bodyTop}" width="${candleWidth}" height="${bodyHeight}" fill="${color}" rx=".5"/><rect x="${cx - candleWidth / 2}" y="${volumeBottom - volumeHeight}" width="${candleWidth}" height="${volumeHeight}" fill="${color}" opacity=".55"/></g>`;
  }).join('');
  const labelIndices = [...new Set([0, Math.floor((candles.length - 1) / 3), Math.floor(2 * (candles.length - 1) / 3), candles.length - 1])];
  const xLabels = labelIndices
    .map((index) => `<text x="${x(index)}" y="${height - 7}" text-anchor="middle" class="chart-axis-label">${new Date(candles[index].openTime).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</text>`).join('');
  const bandIndices = bands ? bands.upper.map((value, index) => value === null ? -1 : index).filter((index) => index >= 0) : [];
  const bandPath = bands && bandIndices.length
    ? `M${bandIndices.map((index) => `${x(index).toFixed(2)},${y(bands.upper[index]!).toFixed(2)}`).join(' L')} L${[...bandIndices].reverse().map((index) => `${x(index).toFixed(2)},${y(bands.lower[index]!).toFixed(2)}`).join(' L')} Z`
    : '';
  const bandSvg = bands ? `<path d="${bandPath}" class="bollinger-fill"/><path d="${pathFor(bands.upper, x, y)}" class="bollinger-line"/><path d="${pathFor(bands.lower, x, y)}" class="bollinger-line"/>` : '';
  const smaSvg = options.showSma ? `<path d="${pathFor(sma20, x, y)}" class="sma-line"/>` : '';
  const emaSvg = options.showEma ? `<path d="${pathFor(ema20, x, y)}" class="ema-line"/>` : '';

  return `<svg class="market-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Свечной график ${options.symbol}">
    ${grid}<line x1="${left}" x2="${width - right}" y1="${volumeTop - 5}" y2="${volumeTop - 5}" class="chart-grid"/>
    ${bandSvg}${candlesSvg}${smaSvg}${emaSvg}${xLabels}
  </svg>`;
}

export function renderRsiChart(candles: Candle[]): string {
  const values = rsi(candles.map((candle) => candle.close), 14);
  const width = 460;
  const left = 8;
  const right = width - 8;
  const top = 8;
  const bottom = 78;
  const x = (index: number) => left + index * (right - left) / Math.max(1, candles.length - 1);
  const y = (value: number) => bottom - value / 100 * (bottom - top);
  const path = pathFor(values, x, y);
  return `<svg class="indicator-svg" viewBox="0 0 ${width} 88" role="img" aria-label="Индикатор RSI за 14 свечей">
    <line x1="${left}" x2="${right}" y1="${y(70)}" y2="${y(70)}" class="indicator-guide"/>
    <line x1="${left}" x2="${right}" y1="${y(30)}" y2="${y(30)}" class="indicator-guide"/>
    <text x="${right}" y="${y(70) - 3}" text-anchor="end" class="chart-axis-label">70</text><text x="${right}" y="${y(30) - 3}" text-anchor="end" class="chart-axis-label">30</text>
    <path d="${path}" class="rsi-line"/>
  </svg>`;
}

export function renderMacdChart(candles: Candle[]): string {
  const closes = candles.map((candle) => candle.close);
  const fast = ema(closes, 12);
  const slow = ema(closes, 26);
  const line = closes.map((_, index) => fast[index] === null || slow[index] === null ? null : fast[index]! - slow[index]!);
  const macd = line.filter((value): value is number => value !== null);
  if (!macd.length) return '<div class="chart-empty small-empty">Нужно не менее 26 свечей для MACD.</div>';
  let signalValues: Array<number | null> = Array(macd.length).fill(null);
  if (macd.length >= 9) signalValues = ema(macd, 9);
  const start = candles.length - macd.length;
  const histogram = line.map((value, index) => value === null || signalValues[index - start] === null ? null : value - signalValues[index - start]!);
  const allValues = [...macd, ...signalValues.filter((value): value is number => value !== null), ...histogram.filter((value): value is number => value !== null)];
  const max = Math.max(...allValues.map(Math.abs), 1e-8);
  const zero = 44;
  const scaleY = (value: number) => zero - value / max * 32;
  const x = (index: number) => 8 + index * 444 / Math.max(1, candles.length - 1);
  const hist = histogram.map((value, index) => value === null ? '' : `<rect x="${x(index) - 1}" y="${Math.min(zero, scaleY(value))}" width="2" height="${Math.max(1, Math.abs(scaleY(value) - zero))}" class="macd-histogram" opacity=".7"/>`).join('');
  const signalAligned = line.map((_, index) => index < start ? null : signalValues[index - start] ?? null);
  return `<svg class="indicator-svg" viewBox="0 0 460 88" role="img" aria-label="Индикатор MACD 12, 26, 9">
    <line x1="8" x2="452" y1="${zero}" y2="${zero}" class="indicator-guide"/>${hist}
    <path d="${pathFor(line, x, scaleY)}" class="macd-line"/><path d="${pathFor(signalAligned, x, scaleY)}" class="macd-signal"/>
  </svg>`;
}
