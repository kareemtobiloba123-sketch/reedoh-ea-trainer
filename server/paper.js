/**
 * Paper-trading simulator.
 *
 * Deliberate design rules:
 *   - It runs on GENERATED practice bars, never on real market history. Every
 *     report says so, so a practice run can never be mistaken for a backtest or
 *     for live results.
 *   - It only executes conditions the interpreter understood. Anything it could
 *     not read is reported as skipped instead of being approximated.
 *   - One position at a time, so one signal cannot open several trades.
 */

import crypto from 'node:crypto';
import { newId, nowIso } from './strategy.js';

/** One point of a Volatility index quote. */
export const POINT_SIZE = 0.01;

const BAR_MINUTES = { M1: 1, M5: 5, M15: 15, M30: 30, H1: 60, H4: 240, D1: 1440, W1: 10080 };

const DATA_SOURCE = 'synthetic_practice_bars';

function hashSeed(text) {
  const digest = crypto.createHash('sha256').update(String(text)).digest();
  return digest.readUInt32BE(0) || 1;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic practice bars: same seed, same bars, every run. */
export function generateBars({ count = 900, seed = 1, startPrice = 1000, timeframe = 'M15', volatility = 0.0016 } = {}) {
  const random = mulberry32(seed);
  const minutes = BAR_MINUTES[timeframe] || 15;
  const start = Date.UTC(2025, 0, 6, 0, 0, 0);
  const bars = [];
  let price = startPrice;
  let drift = 0;

  for (let i = 0; i < count; i += 1) {
    // A slow-moving drift produces trends; the random walk produces noise.
    drift = drift * 0.995 + (random() - 0.5) * volatility * 0.12;
    const open = price;
    const shock = (random() - 0.5) * 2;
    const close = Math.max(1, open * (1 + drift + shock * volatility));
    const wick = Math.abs(random() - 0.5) * 2 * volatility;
    const high = Math.max(open, close) * (1 + wick);
    const low = Math.min(open, close) * (1 - wick);
    bars.push({ i, time: new Date(start + i * minutes * 60000).toISOString(), open, high, low, close });
    price = close;
  }
  return bars;
}

function emaSeries(values, period) {
  const out = new Array(values.length).fill(null);
  const k = 2 / (period + 1);
  let prev = null;
  for (let i = 0; i < values.length; i += 1) {
    if (i + 1 < period) continue;
    if (prev === null) {
      let sum = 0;
      for (let j = i - period + 1; j <= i; j += 1) sum += values[j];
      prev = sum / period;
    } else {
      prev = values[i] * k + prev * (1 - k);
    }
    out[i] = prev;
  }
  return out;
}

function smaSeries(values, period) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i + 1 >= period) out[i] = sum / period;
  }
  return out;
}

function rsiSeries(values, period = 14) {
  const out = new Array(values.length).fill(null);
  let gain = 0;
  let loss = 0;
  for (let i = 1; i < values.length; i += 1) {
    const diff = values[i] - values[i - 1];
    const up = Math.max(diff, 0);
    const down = Math.max(-diff, 0);
    if (i <= period) {
      gain += up;
      loss += down;
      if (i === period) {
        gain /= period;
        loss /= period;
        out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
      }
      continue;
    }
    gain = (gain * (period - 1) + up) / period;
    loss = (loss * (period - 1) + down) / period;
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

function atrSeries(bars, period = 14) {
  const out = new Array(bars.length).fill(null);
  const trs = bars.map((bar, i) => {
    if (i === 0) return bar.high - bar.low;
    const prevClose = bars[i - 1].close;
    return Math.max(bar.high - bar.low, Math.abs(bar.high - prevClose), Math.abs(bar.low - prevClose));
  });
  let prev = null;
  for (let i = 0; i < trs.length; i += 1) {
    if (i + 1 < period) continue;
    if (prev === null) {
      let sum = 0;
      for (let j = i - period + 1; j <= i; j += 1) sum += trs[j];
      prev = sum / period;
    } else {
      prev = (prev * (period - 1) + trs[i]) / period;
    }
    out[i] = prev;
  }
  return out;
}

function bollingerSeries(values, period = 20, mult = 2) {
  const middle = smaSeries(values, period);
  const upper = new Array(values.length).fill(null);
  const lower = new Array(values.length).fill(null);
  for (let i = 0; i < values.length; i += 1) {
    if (middle[i] === null) continue;
    let variance = 0;
    for (let j = i - period + 1; j <= i; j += 1) variance += (values[j] - middle[i]) ** 2;
    const sd = Math.sqrt(variance / period);
    upper[i] = middle[i] + mult * sd;
    lower[i] = middle[i] - mult * sd;
  }
  return { middle, upper, lower };
}

function parseSource(source) {
  const raw = String(source || '').trim();
  const indicator = /^([A-Z]+)\((\d+)\)$/.exec(raw.toUpperCase());
  if (indicator) return { kind: 'indicator', name: indicator[1], period: Number(indicator[2]) };
  const macd = /^MACD\s+(MAIN|SIGNAL)$/i.exec(raw);
  if (macd) return { kind: 'macd', line: macd[1].toLowerCase() };
  const bollinger = /^BOLLINGER\s+(UPPER|MIDDLE|LOWER)$/i.exec(raw);
  if (bollinger) return { kind: 'bollinger', line: bollinger[1].toLowerCase() };
  return { kind: 'price', name: raw.toLowerCase() };
}

function buildResolver(bars) {
  const closes = bars.map((bar) => bar.close);
  const cache = new Map();

  function seriesFor(source) {
    if (cache.has(source)) return cache.get(source);
    let series = null;
    const parsed = parseSource(source);

    if (parsed.kind === 'price') {
      const map = {
        close: closes,
        open: bars.map((bar) => bar.open),
        high: bars.map((bar) => bar.high),
        low: bars.map((bar) => bar.low),
        bid: closes,
        ask: closes,
      };
      series = map[parsed.name] || null;
    } else if (parsed.kind === 'indicator') {
      if (parsed.name === 'EMA') series = emaSeries(closes, parsed.period);
      else if (parsed.name === 'SMA' || parsed.name === 'WMA' || parsed.name === 'SMMA') series = smaSeries(closes, parsed.period);
      else if (parsed.name === 'RSI') series = rsiSeries(closes, parsed.period);
      else if (parsed.name === 'ATR') series = atrSeries(bars, parsed.period);
    } else if (parsed.kind === 'macd') {
      const fast = emaSeries(closes, 12);
      const slow = emaSeries(closes, 26);
      const main = closes.map((_v, i) => (fast[i] !== null && slow[i] !== null ? fast[i] - slow[i] : null));
      if (parsed.line === 'main') {
        series = main;
      } else {
        const compact = main.filter((v) => v !== null);
        const signalCompact = emaSeries(compact, 9);
        const signal = new Array(main.length).fill(null);
        let cursor = 0;
        for (let i = 0; i < main.length; i += 1) {
          if (main[i] === null) continue;
          signal[i] = signalCompact[cursor];
          cursor += 1;
        }
        series = signal;
      }
    } else if (parsed.kind === 'bollinger') {
      const bands = bollingerSeries(closes, 20, 2);
      series = bands[parsed.line] || null;
    }

    cache.set(source, series);
    return series;
  }

  return {
    seriesFor,
    supported(source) {
      return seriesFor(source) !== null;
    },
    value(source, index) {
      if (index < 0) return null;
      const raw = String(source ?? '').trim();
      if (/^-?\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
      const series = seriesFor(raw);
      if (!series) return null;
      const value = series[index];
      return typeof value === 'number' && Number.isFinite(value) ? value : null;
    },
  };
}

const UNSUPPORTED_OPERATORS = new Set(['is_true', 'is_false']);

function evaluate(condition, resolver, index) {
  const left = resolver.value(condition.left, index);
  const right = resolver.value(condition.right, index);
  if (left === null || right === null) return false;

  switch (condition.operator) {
    case 'greater_than':
      return left > right;
    case 'less_than':
      return left < right;
    case 'greater_or_equal':
      return left >= right;
    case 'less_or_equal':
      return left <= right;
    case 'equals':
      return Math.abs(left - right) < 1e-9;
    case 'crosses_above': {
      const prevLeft = resolver.value(condition.left, index - 1);
      const prevRight = resolver.value(condition.right, index - 1);
      return prevLeft !== null && prevRight !== null && prevLeft <= prevRight && left > right;
    }
    case 'crosses_below': {
      const prevLeft = resolver.value(condition.left, index - 1);
      const prevRight = resolver.value(condition.right, index - 1);
      return prevLeft !== null && prevRight !== null && prevLeft >= prevRight && left < right;
    }
    case 'turns_up': {
      const prev = resolver.value(condition.left, index - 1);
      const before = resolver.value(condition.left, index - 2);
      return prev !== null && before !== null && before >= prev && left > prev;
    }
    case 'turns_down': {
      const prev = resolver.value(condition.left, index - 1);
      const before = resolver.value(condition.left, index - 2);
      return prev !== null && before !== null && before <= prev && left < prev;
    }
    default:
      return false;
  }
}

function allMet(conditions, resolver, index) {
  if (!conditions || conditions.length === 0) return false;
  return conditions.every((condition) => evaluate(condition, resolver, index));
}

function limitDistance(limit, entryPrice, side, atrValue) {
  if (!limit || !limit.mode || limit.mode === 'none' || !(limit.value > 0)) return null;
  if (limit.mode === 'points') return limit.value * POINT_SIZE;
  if (limit.mode === 'percent') return entryPrice * (limit.value / 100);
  if (limit.mode === 'atr') {
    if (atrValue === null || !Number.isFinite(atrValue)) return null;
    return atrValue * limit.value;
  }
  return null;
}

function describeCondition(condition) {
  return `${condition.left} ${condition.operator.replace(/_/g, ' ')} ${condition.right}${condition.timeframe ? ` on ${condition.timeframe}` : ''}`;
}

/** Statistics are computed only from trades this run actually closed. */
function summarise(trades) {
  const closed = trades.filter((trade) => trade.outcome !== 'open');
  const wins = closed.filter((trade) => trade.points > 0);
  const losses = closed.filter((trade) => trade.points < 0);
  const breakeven = closed.filter((trade) => trade.points === 0);
  const grossProfit = wins.reduce((sum, trade) => sum + trade.points, 0);
  const grossLoss = Math.abs(losses.reduce((sum, trade) => sum + trade.points, 0));
  const netPoints = grossProfit - grossLoss;

  let equity = 0;
  let peak = 0;
  let maxDrawdown = 0;
  for (const trade of closed) {
    equity += trade.points;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, peak - equity);
  }

  return {
    trades: closed.length,
    wins: wins.length,
    losses: losses.length,
    breakeven: breakeven.length,
    open: trades.filter((trade) => trade.outcome === 'open').length,
    winRate: closed.length > 0 ? (wins.length / closed.length) * 100 : 0,
    grossProfit,
    grossLoss,
    netPoints,
    profitFactor: grossLoss > 0 ? grossProfit / grossLoss : null,
    averageWin: wins.length > 0 ? grossProfit / wins.length : 0,
    averageLoss: losses.length > 0 ? grossLoss / losses.length : 0,
    expectancy: closed.length > 0 ? netPoints / closed.length : 0,
    maxDrawdown,
    bestTrade: closed.length > 0 ? Math.max(...closed.map((trade) => trade.points)) : null,
    worstTrade: closed.length > 0 ? Math.min(...closed.map((trade) => trade.points)) : null,
  };
}

/**
 * Build the executable sets from the rulebook plan, falling back to the
 * structured conditions of strategies that were written in the classic editor.
 */
export function planFor(strategy, analysis) {
  const plan = analysis?.plan || {};
  const rulebookHasRules = ['trend', 'buy', 'sell', 'exit'].some((key) => (plan[key] || []).length > 0);

  if (rulebookHasRules) {
    return {
      source: 'rulebook',
      trend: plan.trend || [],
      buy: plan.buy || [],
      sell: plan.sell || [],
      exit: plan.exit || [],
      stopLoss: plan.stopLoss || null,
      takeProfit: plan.takeProfit || null,
    };
  }

  const entries = strategy.entryConditions || [];
  return {
    source: 'conditions',
    trend: [],
    buy: entries,
    sell: entries,
    exit: strategy.exitConditions || [],
    stopLoss: strategy.stopLoss && strategy.stopLoss.mode !== 'none' ? strategy.stopLoss : null,
    takeProfit: strategy.takeProfit && strategy.takeProfit.mode !== 'none' ? strategy.takeProfit : null,
  };
}

/**
 * Run one practice simulation. Returns a report; never throws on unclear rules,
 * it reports them so the dashboard can explain what is missing.
 */
export function runPaperTest(strategy, analysis, options = {}) {
  const timeframe = (strategy.timeframes && strategy.timeframes[0]) || 'M15';
  const barCount = Math.min(Math.max(Number(options.bars) || 900, 200), 5000);
  const seed = hashSeed(`${strategy.id}:${timeframe}`);
  const bars = generateBars({ count: barCount, seed, timeframe });
  const resolver = buildResolver(bars);
  const plan = planFor(strategy, analysis);

  const skipped = [];
  const allConditions = [...plan.trend, ...plan.buy, ...plan.sell, ...plan.exit];
  for (const condition of allConditions) {
    if (UNSUPPORTED_OPERATORS.has(condition.operator)) {
      skipped.push(`"${describeCondition(condition)}" uses "${condition.operator}", which needs a true/false value the practice run cannot compute.`);
    }
  }
  for (const condition of allConditions) {
    for (const side of [condition.left, condition.right]) {
      if (!resolver.supported(side) && !/^-?\d+(\.\d+)?$/.test(String(side).trim())) {
        skipped.push(`"${side}" is not a value the practice run can compute.`);
      }
    }
  }

  const direction = strategy.direction || 'both';
  const sides = [];
  if (direction !== 'sell' && plan.buy.length > 0) sides.push('buy');
  if (direction !== 'buy' && plan.sell.length > 0) sides.push('sell');

  const notes = [
    'Practice simulation on generated price bars. It checks that your rules execute as written; it is not a forecast and it is not a real backtest.',
    plan.source === 'rulebook'
      ? 'The rules come from the strategy text you wrote in My Strategy.'
      : 'No readable rulebook was found, so the saved structured conditions were used for both directions.',
  ];
  if (plan.trend.length > 0) notes.push('Your market-trend rules are applied as a filter that must also be true before an entry.');

  const blocking = [];
  if (sides.length === 0) {
    blocking.push('No entry rules could be used. Add a buy or sell rule (or check the allowed direction) before testing.');
  }
  if (plan.exit.length === 0 && !plan.stopLoss && !plan.takeProfit) {
    blocking.push('No exit rule, stop-loss or take-profit, so a trade could never be closed. Add at least one.');
  }
  if (skipped.length > 0) {
    blocking.push('Some rules cannot be executed in a practice run. Clarify them first.');
  }

  const report = {
    id: newId('paper'),
    strategyId: strategy.id,
    strategyName: strategy.name,
    strategyVersion: strategy.version,
    createdAt: nowIso(),
    dataSource: DATA_SOURCE,
    timeframe,
    bars: barCount,
    seed,
    direction,
    sides,
    conditions: {
      trend: plan.trend.map(describeCondition),
      buy: plan.buy.map(describeCondition),
      sell: plan.sell.map(describeCondition),
      exit: plan.exit.map(describeCondition),
    },
    stopLoss: plan.stopLoss,
    takeProfit: plan.takeProfit,
    trades: [],
    stats: summarise([]),
    notes,
    skipped: [...new Set(skipped)],
    blocked: blocking.length > 0,
    blocking,
  };

  if (blocking.length > 0) return report;

  const warmup = Math.min(210, Math.max(30, Math.floor(bars.length * 0.25)));
  const trades = [];
  let position = null;
  let lastExitBar = -1;

  const atrAt = (index) => resolver.value('ATR(14)', index);

  for (let i = warmup; i < bars.length; i += 1) {
    const bar = bars[i];

    if (position) {
      const exitRuleMet = allMet(plan.exit, resolver, i);
      let exitPrice = null;
      let exitReason = '';

      const hitStop = position.stopLoss !== null && (position.side === 'buy' ? bar.low <= position.stopLoss : bar.high >= position.stopLoss);
      const hitTarget = position.takeProfit !== null && (position.side === 'buy' ? bar.high >= position.takeProfit : bar.low <= position.takeProfit);

      if (hitStop) {
        exitPrice = position.stopLoss;
        exitReason = 'Stop-loss hit';
      } else if (hitTarget) {
        exitPrice = position.takeProfit;
        exitReason = 'Take-profit hit';
      } else if (exitRuleMet) {
        exitPrice = bar.close;
        exitReason = 'Exit rule met';
      }

      if (exitPrice !== null) {
        const points =
          position.side === 'buy'
            ? (exitPrice - position.entryPrice) / POINT_SIZE
            : (position.entryPrice - exitPrice) / POINT_SIZE;
        trades.push({
          ...position,
          exitBar: i,
          exitTime: bar.time,
          exitPrice: Number(exitPrice.toFixed(4)),
          exitReason,
          points: Number(points.toFixed(2)),
          outcome: points > 0 ? 'win' : points < 0 ? 'loss' : 'breakeven',
        });
        position = null;
        lastExitBar = i;
      }
      continue;
    }

    // A bar is not re-used for a new entry right after an exit, so one signal
    // cannot chain into several trades on the same bar.
    if (i === lastExitBar) continue;

    for (const side of sides) {
      const sideRules = side === 'buy' ? plan.buy : plan.sell;
      const entryConditions = [...plan.trend, ...sideRules];
      if (!allMet(entryConditions, resolver, i)) continue;

      const entryPrice = bar.close;
      const atrValue = atrAt(i);
      const slDistance = limitDistance(plan.stopLoss, entryPrice, side, atrValue);
      const tpDistance = limitDistance(plan.takeProfit, entryPrice, side, atrValue);

      position = {
        id: newId('pt'),
        side,
        entryBar: i,
        entryTime: bar.time,
        entryPrice: Number(entryPrice.toFixed(4)),
        stopLoss: slDistance === null ? null : Number((side === 'buy' ? entryPrice - slDistance : entryPrice + slDistance).toFixed(4)),
        takeProfit: tpDistance === null ? null : Number((side === 'buy' ? entryPrice + tpDistance : entryPrice - tpDistance).toFixed(4)),
        entryConditionsMet: entryConditions.map(describeCondition),
      };
      break;
    }
  }

  if (position) {
    const last = bars[bars.length - 1];
    trades.push({
      ...position,
      exitBar: bars.length - 1,
      exitTime: last.time,
      exitPrice: Number(last.close.toFixed(4)),
      exitReason: 'Still open at the end of the practice run',
      points: 0,
      outcome: 'open',
    });
  }

  report.trades = trades;
  report.stats = summarise(trades);
  return report;
}

/** Compact form stored for the saved-runs list. */
export function summariseReport(report) {
  return {
    id: report.id,
    strategyId: report.strategyId,
    strategyName: report.strategyName,
    strategyVersion: report.strategyVersion,
    createdAt: report.createdAt,
    dataSource: report.dataSource,
    timeframe: report.timeframe,
    bars: report.bars,
    blocked: report.blocked,
    trades: report.stats.trades,
    winRate: report.stats.winRate,
    netPoints: report.stats.netPoints,
    maxDrawdown: report.stats.maxDrawdown,
  };
}
