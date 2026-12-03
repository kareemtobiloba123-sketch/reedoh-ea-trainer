import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Fresh data directory so tests never touch the developer's real store.
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'reedoh-interp-'));

const { interpretStrategy, fingerprintOf, isApproved } = await import('./interpreter.js');
const { normalizeStrategyInput } = await import('./strategy.js');
const { createApp } = await import('./index.js');

function sample(overrides = {}) {
  return normalizeStrategyInput({
    name: 'Reedoh Volatility Strategy',
    description: 'Trend continuation on V75.',
    symbol: 'Volatility 75 Index',
    direction: 'both',
    timeframes: ['M15'],
    indicators: ['EMA(50)'],
    entryRulesText: 'Close crosses above EMA(50) on M15.',
    exitRulesText: 'Close crosses below EMA(50) on M15.',
    entryConditions: [{ left: 'Close', operator: 'crosses_above', right: 'EMA(50)', timeframe: 'M15' }],
    exitConditions: [{ left: 'Close', operator: 'crosses_below', right: 'EMA(50)', timeframe: 'M15' }],
    stopLoss: { mode: 'atr', value: 1.5 },
    takeProfit: { mode: 'points', value: 500 },
    risk: { riskPerTradePercent: 1, maxDailyLossPercent: 3, maxTradesPerDay: 3, maxOpenPositions: 1 },
    ...overrides,
  });
}

test('interprets a precise rule into an executable condition', () => {
  const result = interpretStrategy(sample());
  const entry = result.rules.find((rule) => rule.kind === 'entry');
  assert.equal(entry.status, 'interpreted');
  assert.deepEqual(entry.condition, {
    left: 'Close',
    operator: 'crosses_above',
    right: 'EMA(50)',
    timeframe: 'M15',
  });
  assert.match(entry.mql5, /iMA\(_Symbol, PERIOD_M15, 50, 0, MODE_EMA/);
  assert.equal(result.readyForApproval, true);
  assert.equal(result.counts.blocking, 0);
});

test('asks for clarification instead of guessing a vague rule', () => {
  const result = interpretStrategy(sample({ entryRulesText: 'Identify the market trend.' }));
  const rule = result.rules[0];
  assert.equal(rule.status, 'needs_clarification');
  assert.match(rule.question, /defines the trend/i);
  assert.equal(rule.condition, null);
  assert.equal(result.readyForApproval, false);
  assert.ok(result.issues.some((issue) => issue.severity === 'blocking'));
});

test('flags contradictory rules as blocking', () => {
  const result = interpretStrategy(
    sample({
      entryConditions: [],
      entryRulesText: 'Close is above EMA(50) on M15.\nClose is below EMA(50) on M15.',
    }),
  );
  assert.equal(result.counts.interpreted, 3);
  const entryRules = result.rules.filter((rule) => rule.kind === 'entry');
  assert.equal(entryRules.length, 2);
  assert.ok(entryRules.every((rule) => rule.status === 'interpreted'));
  assert.ok(result.issues.some((issue) => issue.code === 'contradiction'));
  assert.equal(result.readyForApproval, false);
});

test('reports boilerplate lines without inventing conditions', () => {
  const result = interpretStrategy(
    sample({
      entryRulesText: 'Open a trade only when all conditions are satisfied.',
      exitRulesText: 'Respect the stop-loss and take-profit settings.',
    }),
  );
  assert.ok(result.rules.every((rule) => rule.status === 'meta'));
  assert.equal(result.counts.interpreted, 0);
  assert.equal(result.readyForApproval, false);
});

test('explains why an unsupported concept cannot be compiled', () => {
  const result = interpretStrategy(sample({ entryRulesText: 'Buy when price bounces off a Fibonacci level on M15.' }));
  const rule = result.rules[0];
  assert.equal(rule.status, 'unsupported');
  assert.match(rule.explanation, /Fibonacci/i);
  assert.match(rule.suggestion, /price, indicator and comparison/i);
  assert.equal(result.readyForApproval, false);
});

test('splits a compound rule and records assumptions instead of hiding them', () => {
  const result = interpretStrategy(
    sample({
      entryRulesText: 'Buy when price closes above the 50 EMA and RSI(14) is above 55.',
      indicators: ['EMA(50)', 'RSI(14)'],
    }),
  );
  const entryRules = result.rules.filter((rule) => rule.kind === 'entry');
  assert.equal(entryRules.length, 2);
  const [first, second] = entryRules;
  assert.equal(first.condition.left, 'Close');
  assert.equal(first.condition.right, 'EMA(50)');
  assert.ok(first.assumptions.some((note) => /read as the candle Close/i.test(note)));
  assert.equal(second.condition.left, 'RSI(14)');
  assert.equal(second.condition.right, '55');
});

test('approval is bound to the exact rule text', () => {
  const strategy = sample();
  const before = fingerprintOf(strategy);
  const after = fingerprintOf({ ...strategy, entryRulesText: `${strategy.entryRulesText}\nRSI(14) is above 55.` });
  assert.notEqual(before, after);
  assert.equal(isApproved({ ...strategy, approval: { approved: true, fingerprint: before } }), true);
  assert.equal(isApproved({ ...strategy, approval: { approved: true, fingerprint: after } }), false);
});

test('API: trading needs interpretation and approval, and an edit revokes approval', async () => {
  const app = createApp();
  const server = app.listen(0, '0.0.0.0');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const payload = {
      name: 'Approval flow strategy',
      description: '',
      symbol: 'Volatility 75 Index',
      direction: 'both',
      timeframes: ['M15'],
      indicators: ['EMA(50)'],
      entryRulesText: 'Close crosses above EMA(50) on M15.',
      exitRulesText: 'Close crosses below EMA(50) on M15.',
      entryConditions: [{ left: 'Close', operator: 'crosses_above', right: 'EMA(50)', timeframe: 'M15' }],
      exitConditions: [{ left: 'Close', operator: 'crosses_below', right: 'EMA(50)', timeframe: 'M15' }],
      stopLoss: { mode: 'atr', value: 1.5 },
      takeProfit: { mode: 'points', value: 500 },
      risk: { riskPerTradePercent: 1, maxDailyLossPercent: 3, maxTradesPerDay: 3, maxOpenPositions: 1 },
    };

    const created = await fetch(`${base}/api/strategies`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(created.status, 201);
    const { strategy } = await created.json();

    // An unapproved strategy cannot be activated.
    const early = await fetch(`${base}/api/strategies/${strategy.id}/activation`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ active: true }),
    });
    assert.equal(early.status, 409);
    assert.ok((await early.json()).missing.some((item) => /approval/i.test(item)));

    const interpreted = await (
      await fetch(`${base}/api/strategies/${strategy.id}/interpretation`, { method: 'POST' })
    ).json();
    assert.equal(interpreted.interpretation.readyForApproval, true);

    const approved = await fetch(`${base}/api/strategies/${strategy.id}/approval`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ approve: true, fingerprint: interpreted.interpretation.fingerprint }),
    });
    assert.equal(approved.status, 200);
    assert.equal((await approved.json()).strategy.approved, true);

    const activated = await fetch(`${base}/api/strategies/${strategy.id}/activation`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ active: true }),
    });
    assert.equal(activated.status, 200);

    // Editing the rules revokes approval, so trading stops until review again.
    const edited = await fetch(`${base}/api/strategies/${strategy.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...payload, entryRulesText: 'Close is above EMA(50) on M15.' }),
    });
    assert.equal(edited.status, 200);
    assert.equal((await edited.json()).strategy.approved, false);

    const blocked = await fetch(`${base}/api/strategies/${strategy.id}/activation`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ active: true }),
    });
    assert.equal(blocked.status, 409);

    // A vague rule can never be approved.
    const vague = await fetch(`${base}/api/strategies`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...payload, name: 'Vague strategy', entryRulesText: 'Identify the market trend.' }),
    });
    const vagueId = (await vague.json()).strategy.id;
    const refused = await fetch(`${base}/api/strategies/${vagueId}/approval`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ approve: true }),
    });
    assert.equal(refused.status, 409);
  } finally {
    server.close();
  }
});
