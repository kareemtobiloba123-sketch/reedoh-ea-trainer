// Performance statistics for the Reedoh dashboard.
//
// Every number here is derived from journal rows that the EA actually reported.
// Nothing is simulated: if the journal is empty, every statistic is zero and the
// dashboard says so instead of showing a placeholder equity curve.

const CLOSED_OUTCOMES = new Set(['win', 'loss', 'breakeven']);
export const SOURCES = ['demo', 'backtest', 'live', 'manual', 'unknown'];

function round2(value) {
  return Math.round(value * 100) / 100;
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/** A trade counts towards statistics only when it is closed with a known result. */
export function isClosedTrade(entry) {
  return Boolean(entry) && CLOSED_OUTCOMES.has(entry.outcome) && finiteNumber(entry.profitLoss);
}

/**
 * Core statistics for a set of journal entries.
 * Drawdown is measured on the closed-trade equity curve, which starts at zero,
 * so it is reported in account currency rather than as a fake percentage.
 */
export function computeStats(entries) {
  const closed = entries
    .filter(isClosedTrade)
    .sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));

  let wins = 0;
  let losses = 0;
  let breakeven = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let equity = 0;
  let peak = 0;
  let maxDrawdown = 0;
  let bestTrade = null;
  let worstTrade = null;
  const curve = [];

  for (const entry of closed) {
    const pnl = entry.profitLoss;
    if (pnl > 0) {
      wins += 1;
      grossProfit += pnl;
    } else if (pnl < 0) {
      losses += 1;
      grossLoss += Math.abs(pnl);
    } else {
      breakeven += 1;
    }

    equity += pnl;
    if (equity > peak) peak = equity;
    const drawdown = peak - equity;
    if (drawdown > maxDrawdown) maxDrawdown = drawdown;
    if (bestTrade === null || pnl > bestTrade) bestTrade = pnl;
    if (worstTrade === null || pnl < worstTrade) worstTrade = pnl;

    curve.push({
      timestamp: entry.timestamp,
      equity: round2(equity),
      profitLoss: round2(pnl),
      id: entry.id,
    });
  }

  const trades = closed.length;
  const netProfit = round2(grossProfit - grossLoss);

  return {
    trades,
    wins,
    losses,
    breakeven,
    // Win rate is wins / closed trades, so breakeven trades lower it honestly.
    winRate: trades ? round2((wins / trades) * 100) : 0,
    grossProfit: round2(grossProfit),
    grossLoss: round2(grossLoss),
    netProfit,
    // null means "no losing trades yet", which is not the same as a perfect ratio.
    profitFactor: grossLoss > 0 ? round2(grossProfit / grossLoss) : null,
    averageWin: wins ? round2(grossProfit / wins) : 0,
    averageLoss: losses ? round2(grossLoss / losses) : 0,
    expectancy: trades ? round2(netProfit / trades) : 0,
    maxDrawdown: round2(maxDrawdown),
    bestTrade: bestTrade === null ? null : round2(bestTrade),
    worstTrade: worstTrade === null ? null : round2(worstTrade),
    firstTradeAt: closed.length ? closed[0].timestamp : null,
    lastTradeAt: closed.length ? closed[closed.length - 1].timestamp : null,
    curve,
  };
}

function countOutcomes(entries) {
  const counts = { open: 0, rejected: 0, error: 0 };
  for (const entry of entries) {
    if (entry.outcome in counts) counts[entry.outcome] += 1;
  }
  return counts;
}

/**
 * Full performance report used by /api/performance and the Backtesting page.
 * Groups by strategy version so two versions of the same strategy can be compared.
 */
export function buildPerformance(journal, { strategyId = '', source = '' } = {}) {
  const entries = (Array.isArray(journal) ? journal : []).filter((entry) => {
    if (strategyId && entry.strategyId !== strategyId) return false;
    if (source && (entry.source || 'unknown') !== source) return false;
    return true;
  });

  const totals = { ...computeStats(entries), ...countOutcomes(entries), entries: entries.length };

  const versionMap = new Map();
  for (const entry of entries) {
    if (!isClosedTrade(entry)) continue;
    const key = `${entry.strategyId || 'unknown'}:${entry.strategyVersion || 0}`;
    if (!versionMap.has(key)) versionMap.set(key, []);
    versionMap.get(key).push(entry);
  }
  const byVersion = [...versionMap.entries()]
    .map(([key, rows]) => {
      const first = rows[0];
      const stats = computeStats(rows);
      return {
        key,
        strategyId: first.strategyId || null,
        strategyName: first.strategyName || 'Unknown strategy',
        strategyVersion: first.strategyVersion || 0,
        trades: stats.trades,
        wins: stats.wins,
        losses: stats.losses,
        breakeven: stats.breakeven,
        winRate: stats.winRate,
        netProfit: stats.netProfit,
        profitFactor: stats.profitFactor,
        maxDrawdown: stats.maxDrawdown,
        expectancy: stats.expectancy,
      };
    })
    .sort((a, b) => b.trades - a.trades);

  const sourceMap = new Map();
  for (const entry of entries) {
    if (!isClosedTrade(entry)) continue;
    const key = entry.source || 'unknown';
    if (!sourceMap.has(key)) sourceMap.set(key, []);
    sourceMap.get(key).push(entry);
  }
  const bySource = [...sourceMap.entries()]
    .map(([key, rows]) => {
      const stats = computeStats(rows);
      return {
        source: key,
        trades: stats.trades,
        wins: stats.wins,
        losses: stats.losses,
        winRate: stats.winRate,
        netProfit: stats.netProfit,
        profitFactor: stats.profitFactor,
        maxDrawdown: stats.maxDrawdown,
      };
    })
    .sort((a, b) => b.trades - a.trades);

  return {
    generatedAt: new Date().toISOString(),
    filters: { strategyId: strategyId || null, source: source || null },
    totals,
    byVersion,
    bySource,
  };
}
