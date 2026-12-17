import type { AssetType } from './state';
import type { PortfolioRow } from './portfolio';

export interface PricePoint { date: string; close: number }
export interface NewsItem { title: string; url: string; source: string; publishedAt: string }
export interface NewsDigest {
  symbol: string;
  fetchedAt: string;
  stale?: boolean;
  articles: NewsItem[];
  macro: NewsItem[];
  coverage: { company: boolean; macro: boolean };
}
export interface AssetForecast {
  expectedChange: number;
  lowerChange: number;
  upperChange: number;
  momentum20: number;
  volatility: number;
  latestDate: string;
  observations: number;
  eventRisk: boolean;
  eligibleForProposal: boolean;
  limitations: string[];
}

const eventPattern = /банкрот|санкц|дефолт|взлом|мошеннич|расследован|приостанов|отзыв лицензи|bankrupt|sanction|default|hack|fraud|investigat|suspend|delist|lawsuit/i;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function analyzeHistory(points: PricePoint[], type: AssetType, weeks: 1 | 2 | 4,
  news?: NewsDigest, now = Date.now()): AssetForecast | undefined {
  const valid = points.filter((point) => /^\d{4}-\d{2}-\d{2}$/.test(point.date) &&
    Number.isFinite(point.close) && point.close > 0).sort((a, b) => a.date.localeCompare(b.date));
  if (valid.length < 61) return undefined;
  const latest = valid.at(-1)!;
  const date = Date.parse(`${latest.date}T00:00:00Z`);
  if (!Number.isFinite(date) || date > now + 24 * 60 * 60_000) return undefined;
  const recent = valid.slice(-31);
  const returns = recent.slice(1).map((point, index) => Math.log(point.close / recent[index].close));
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const volatility = Math.sqrt(returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / returns.length);
  const momentum20 = latest.close / valid.at(-21)!.close - 1;
  const momentum60 = latest.close / valid.at(-61)!.close - 1;
  const expectedChange = clamp((momentum20 * 0.7 + momentum60 / 3 * 0.3) * weeks / 4, -0.2, 0.2);
  const days = weeks * (type === 'crypto' ? 7 : 5);
  const width = Math.min(0.65, 1.65 * volatility * Math.sqrt(days));
  const eventRisk = news?.articles.some((item) => eventPattern.test(item.title)) ?? false;
  const limitations: string[] = [];
  const stalePrice = now - date > (type === 'crypto' ? 3 : 7) * 24 * 60 * 60_000;
  if (stalePrice) limitations.push('История цен устарела');
  if (!news || news.stale || !news.coverage.company || !news.coverage.macro) limitations.push('Новости покрыты не полностью');
  if (eventRisk) limitations.push('Найдены заголовки о возможном событии');
  if (volatility > 0.08) limitations.push('Высокая дневная волатильность');
  return {
    expectedChange, lowerChange: expectedChange - width, upperChange: expectedChange + width,
    momentum20, volatility, latestDate: latest.date, observations: valid.length, eventRisk,
    eligibleForProposal: limitations.length === 0, limitations,
  };
}

export interface TargetRow { id: string; name: string; currentPct: number; targetPct: number }
export interface TargetProposal { rows: TargetRow[]; from: string; to: string; shiftPct: number }

export function buildTargetProposal(rows: PortfolioRow[], forecasts: Map<string, AssetForecast>): TargetProposal | undefined {
  if (rows.length < 2 || rows.some((row) => row.baseValue === undefined || row.baseValue <= 0)) return undefined;
  const total = rows.reduce((sum, row) => sum + row.baseValue!, 0);
  if (!Number.isFinite(total) || total <= 0) return undefined;
  const eligible = rows.filter((row) => forecasts.get(row.id)?.eligibleForProposal);
  if (eligible.length < 2) return undefined;
  const ordered = [...eligible].sort((a, b) => forecasts.get(a.id)!.expectedChange - forecasts.get(b.id)!.expectedChange);
  const worst = ordered[0];
  const best = ordered.at(-1)!;
  const gap = forecasts.get(best.id)!.expectedChange - forecasts.get(worst.id)!.expectedChange;
  if (gap < 0.02) return undefined;
  const worstPct = worst.baseValue! / total * 100;
  const shiftPct = Math.min(2, gap * 50, worstPct);
  if (shiftPct < 0.1) return undefined;
  return {
    rows: rows.map((row) => {
      const currentPct = row.baseValue! / total * 100;
      return { id: row.id, name: row.name, currentPct,
        targetPct: currentPct + (row.id === best.id ? shiftPct : row.id === worst.id ? -shiftPct : 0) };
    }),
    from: worst.id, to: best.id, shiftPct,
  };
}
