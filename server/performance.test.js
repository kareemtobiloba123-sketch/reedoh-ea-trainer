import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Fresh data directory so performance tests never touch the developer's store.
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'reedoh-perf-'));

const { computeStats, buildPerformance, isClosedTrade } = await import('./performance.js');
const { createApp } = await import('./index.js');
const { getState } = await import('./store.js');

function row(overrides = {}) {
  return {
    id: overrides.id || `jnl_${Math.random().toString(16).slice(2, 10)}`,
    timestamp: overrides.timestamp || '2026-01-01T10:00:00.000Z',
    symbol: 'Volatility 75 Index',
    direction: 'buy',
    entryPrice: 100,
    exitPrice: 110,
    stopLoss: 95,
    takeProfit: 115,
    strategyId: 'str_1',
    strategyName: 'Reedoh Volatility Strategy',
    strategyVersion: 1,
    entryConditionsMet: ['Close crosses above EMA(50) (M15)'],
    exitReason: 'Take profit',
    profitLoss: 0,
    outcome: 'open',
    source: 'backtest',
    note: '',
    ...overrides,
  };
}

test('only closed trades with a known result count towards statistics', () => {
  assert.equal(isClosedTrade(row({ outcome: 'win', profitLoss: 10 })), true);
  assert.equal(isClosedTrade(row({ outcome: 'loss', profitLoss: -10 })), true);
  assert.equal(isClosedTrade(row({ outcome: 'open', profitLoss: 0 })), false);
  assert.equal(isClosedTrade(row({ outcome: 'rejected', profitLoss: null })), false);
  assert.equal(isClosedTrade(row({ outcome: 'error', profitLoss: null })), false);
});

test('statistics are computed from the closed-trade sequence', () => {
  const entries = [
    row({ outcome: 'win', profitLoss: 100 }),
    row({ outcome: 'loss', profitLoss: -50 }),
    row({ outcome: 'win', profitLoss: 200 }),
    row({ outcome: 'loss', profitLoss: -100 }),
    row({ outcome: 'breakeven', profitLoss: 0 }),
    row({ outcome: 'open', profitLoss: 0 }),
    row({ outcome: 'rejected', profitLoss: null }),
  ];
  const stats = computeStats(entries);

  assert.equal(stats.trades, 5);
  assert.equal(stats.wins, 2);
  assert.equal(stats.losses, 2);
  assert.equal(stats.breakeven, 1);
  assert.equal(stats.winRate, 40);
  assert.equal(stats.grossProfit, 300);
  assert.equal(stats.grossLoss, 150);
  assert.equal(stats.netProfit, 150);
  assert.equal(stats.profitFactor, 2);
  assert.equal(stats.expectancy, 30);
  assert.equal(stats.averageWin, 150);
  assert.equal(stats.averageLoss, 75);
  assert.equal(stats.maxDrawdown, 100);
  assert.equal(stats.bestTrade, 200);
  assert.equal(stats.worstTrade, -100);
  assert.equal(stats.curve.length, 5);
  assert.equal(stats.curve[stats.curve.length - 1].equity, 150);
});

test('profit factor stays null until there is a losing trade', () => {
  const stats = computeStats([row({ outcome: 'win', profitLoss: 50 })]);
  assert.equal(stats.trades, 1);
  assert.equal(stats.profitFactor, null);
  assert.equal(stats.maxDrawdown, 0);
});

test('an empty journal produces zeros instead of invented results', () => {
  const report = buildPerformance([]);
  assert.equal(report.totals.trades, 0);
  assert.equal(report.totals.winRate, 0);
  assert.equal(report.totals.netProfit, 0);
  assert.equal(report.totals.curve.length, 0);
  assert.deepEqual(report.byVersion, []);
  assert.deepEqual(report.bySource, []);
});

test('versions and sources are reported separately so results are never mixed', () => {
  const report = buildPerformance([
    row({ outcome: 'win', profitLoss: 100, strategyVersion: 1, source: 'backtest' }),
    row({ outcome: 'loss', profitLoss: -40, strategyVersion: 1, source: 'backtest' }),
    row({ outcome: 'win', profitLoss: 60, strategyVersion: 2, source: 'demo' }),
  ]);

  assert.equal(report.totals.trades, 3);
  assert.equal(report.byVersion.length, 2);
  const v1 = report.byVersion.find((item) => item.strategyVersion === 1);
  const v2 = report.byVersion.find((item) => item.strategyVersion === 2);
  assert.equal(v1.trades, 2);
  assert.equal(v1.netProfit, 60);
  assert.equal(v2.trades, 1);
  assert.equal(v2.netProfit, 60);

  const backtest = report.bySource.find((item) => item.source === 'backtest');
  const demo = report.bySource.find((item) => item.source === 'demo');
  assert.equal(backtest.trades, 2);
  assert.equal(demo.trades, 1);
});

test('API: performance reflects ingested journal rows and honours filters', async () => {
  const app = createApp();
  const server = app.listen(0);
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const token = getState().settings.eaToken;

  try {
    const empty = await (await fetch(`${base}/api/performance`)).json();
    assert.equal(empty.totals.trades, 0);

    const post = (body) =>
      fetch(`${base}/api/ea/journal`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-ea-token': token },
        body: JSON.stringify(body),
      });

    const first = await post({
      direction: 'buy',
      symbol: 'Volatility 75 Index',
      strategyId: 'str_api',
      strategyName: 'API strategy',
      strategyVersion: 1,
      entryConditionsMet: ['RSI(14) below 30 (M5)'],
      exitReason: 'Take profit',
      profitLoss: 25.5,
      outcome: 'win',
      source: 'backtest',
    });
    assert.equal(first.status, 201);

    const second = await post({
      direction: 'sell',
      symbol: 'Volatility 75 Index',
      strategyId: 'str_api',
      strategyName: 'API strategy',
      strategyVersion: 1,
      exitReason: 'Stop loss',
      profitLoss: -10,
      outcome: 'loss',
      source: 'demo',
    });
    assert.equal(second.status, 201);

    const all = await (await fetch(`${base}/api/performance?strategyId=str_api`)).json();
    assert.equal(all.totals.trades, 2);
    assert.equal(all.totals.netProfit, 15.5);
    assert.equal(all.totals.winRate, 50);

    const backtest = await (await fetch(`${base}/api/performance?source=backtest`)).json();
    assert.equal(backtest.totals.trades, 1);
    assert.equal(backtest.totals.netProfit, 25.5);

    const demo = await (await fetch(`${base}/api/performance?source=demo`)).json();
    assert.equal(demo.totals.trades, 1);
    assert.equal(demo.totals.netProfit, -10);

    const journal = await (await fetch(`${base}/api/journal?source=demo`)).json();
    assert.equal(journal.total, 1);
    assert.equal(journal.entries[0].source, 'demo');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
