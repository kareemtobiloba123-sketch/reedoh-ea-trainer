import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Fresh data directory so the EA tests never touch the developer's real store.
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'reedoh-ea-'));

const { createApp } = await import('./index.js');
const { getState } = await import('./store.js');

const app = createApp();
const server = app.listen(0, '0.0.0.0');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => server.close());

// The store keeps state in memory and only writes store.json on the first
// mutation, so read the token from the module rather than from disk.
function eaToken() {
  return getState().settings.eaToken;
}

function strategyInput(overrides = {}) {
  return {
    name: 'Reedoh Volatility Strategy',
    description: 'Trend continuation on V75.',
    symbol: 'Volatility 75 Index',
    direction: 'both',
    timeframes: ['M15'],
    indicators: ['EMA(50)', 'RSI(14)'],
    entryRulesText: 'Buy when price closes above the EMA(50) and RSI(14) is above 55.',
    exitRulesText: 'Exit when price closes back below the EMA(50).',
    entryConditions: [
      { left: 'Close', operator: 'crosses_above', right: 'EMA(50)', timeframe: 'M15', note: '' },
    ],
    exitConditions: [
      { left: 'Close', operator: 'crosses_below', right: 'EMA(50)', timeframe: 'M15', note: '' },
    ],
    stopLoss: { mode: 'atr', value: 1.5, note: 'Below the swing low.' },
    takeProfit: { mode: 'points', value: 500, note: '' },
    risk: { riskPerTradePercent: 1, maxDailyLossPercent: 3, maxTradesPerDay: 3, maxOpenPositions: 1 },
    ...overrides,
  };
}

async function createApprovedActiveStrategy() {
  const created = await fetch(`${base}/api/strategies`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(strategyInput()),
  });
  assert.equal(created.status, 201);
  const { strategy } = await created.json();

  const approval = await fetch(`${base}/api/strategies/${strategy.id}/approval`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ approve: true }),
  });
  assert.equal(approval.status, 200);

  const activation = await fetch(`${base}/api/strategies/${strategy.id}/activation`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ active: true }),
  });
  assert.equal(activation.status, 200);
  return strategy;
}

test('EA plan endpoint rejects requests without a valid token', async () => {
  const anonymous = await fetch(`${base}/api/ea/plan`);
  assert.equal(anonymous.status, 401);

  const wrong = await fetch(`${base}/api/ea/plan`, { headers: { 'x-ea-token': 'not-the-token' } });
  assert.equal(wrong.status, 401);

  const journal = await fetch(`${base}/api/ea/journal`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ direction: 'buy' }),
  });
  assert.equal(journal.status, 401);
});

test('EA plan only exposes an active AND approved strategy', async () => {
  const token = eaToken();
  const headers = { 'x-ea-token': token };

  // Nothing active yet.
  const empty = await (await fetch(`${base}/api/ea/plan`, { headers })).json();
  assert.equal(empty.strategy, null);
  assert.equal(empty.reason, 'no_active_strategy');
  assert.equal(empty.tradingMode, 'demo');
  assert.equal(empty.autoTradingEnabled, false);

  const strategy = await createApprovedActiveStrategy();

  const plan = await (await fetch(`${base}/api/ea/plan`, { headers })).json();
  assert.equal(plan.strategy.id, strategy.id);
  assert.equal(plan.strategy.approved, true);
  assert.equal(plan.strategy.symbol, 'Volatility 75 Index');
  assert.equal(plan.strategy.entryConditions.length, 1);
  assert.equal(plan.strategy.entryConditions[0].left, 'Close');
  assert.equal(plan.strategy.entryConditions[0].operator, 'crosses_above');
  assert.equal(plan.strategy.entryConditions[0].right, 'EMA(50)');
  assert.equal(plan.strategy.entryConditions[0].timeframe, 'M15');
  assert.equal(plan.strategy.exitConditions[0].operator, 'crosses_below');
  assert.equal(plan.strategy.stopLoss.mode, 'atr');
  assert.equal(plan.strategy.stopLoss.value, 1.5);
  assert.equal(plan.strategy.risk.riskPerTradePercent, 1);
  assert.equal(plan.reason, null);

  // Editing the rules invalidates the approval, so the EA must stop trading them.
  const edited = await fetch(`${base}/api/strategies/${strategy.id}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(strategyInput({ takeProfit: { mode: 'points', value: 650 } })),
  });
  assert.equal(edited.status, 200);

  const unapproved = await (await fetch(`${base}/api/ea/plan`, { headers })).json();
  assert.equal(unapproved.strategy, null);
  // Either the edit deactivated the strategy or it stayed active but unapproved.
  // Both are safe: the EA must not receive a plan in either case.
  assert.ok(
    ['strategy_not_approved', 'no_active_strategy'].includes(unapproved.reason),
    `unexpected reason: ${unapproved.reason}`,
  );

  // Deactivating removes the plan entirely.
  await fetch(`${base}/api/strategies/${strategy.id}/approval`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ approve: true }),
  });
  await fetch(`${base}/api/strategies/${strategy.id}/activation`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ active: false }),
  });

  const inactive = await (await fetch(`${base}/api/ea/plan`, { headers })).json();
  assert.equal(inactive.strategy, null);
  assert.equal(inactive.reason, 'no_active_strategy');
});

test('EA journal accepts validated trade rows and rejects bad ones', async () => {
  const token = eaToken();
  const headers = { 'content-type': 'application/json', 'x-ea-token': token };

  const badDirection = await fetch(`${base}/api/ea/journal`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ direction: 'sideways' }),
  });
  assert.equal(badDirection.status, 400);

  const opened = await fetch(`${base}/api/ea/journal`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      timestamp: '2026-12-03 10:15:00',
      symbol: 'Volatility 75 Index',
      direction: 'buy',
      entryPrice: 1234.56,
      stopLoss: 1200.1,
      takeProfit: 1300.2,
      strategyId: 'str_x',
      strategyName: 'Reedoh Volatility Strategy',
      strategyVersion: 2,
      entryConditionsMet: ['Close crosses above EMA(50) (M15)'],
      exitReason: 'Trade opened',
      profitLoss: 0,
      outcome: 'open',
      note: 'All entry conditions met',
    }),
  });
  assert.equal(opened.status, 201);
  const openedBody = await opened.json();
  assert.equal(openedBody.entry.outcome, 'open');
  assert.equal(openedBody.entry.direction, 'buy');
  assert.equal(openedBody.entry.entryPrice, 1234.56);

  const closed = await fetch(`${base}/api/ea/journal`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      symbol: 'Volatility 75 Index',
      direction: 'buy',
      entryPrice: 1234.56,
      exitPrice: 1290.4,
      stopLoss: 1200.1,
      takeProfit: 1300.2,
      strategyName: 'Reedoh Volatility Strategy',
      strategyVersion: 2,
      exitReason: 'Take profit hit',
      profitLoss: 55.84,
      outcome: 'win',
    }),
  });
  assert.equal(closed.status, 201);
  const closedBody = await closed.json();
  assert.equal(closedBody.entry.outcome, 'win');
  assert.equal(closedBody.entry.profitLoss, 55.84);

  const journal = await (await fetch(`${base}/api/journal`)).text();
  assert.ok(journal.includes(openedBody.entry.id));
  assert.ok(journal.includes(closedBody.entry.id));
});
