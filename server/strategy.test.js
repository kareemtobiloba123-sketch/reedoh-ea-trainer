import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Fresh data directory so tests never touch the developer's real store.
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'reedoh-test-'));

const {
  normalizeStrategyInput,
  validateStrategyInput,
  checkActivationReadiness,
} = await import('./strategy.js');
const { createApp } = await import('./index.js');

const app = createApp();
const server = app.listen(0, '0.0.0.0');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => server.close());

function validStrategy(overrides = {}) {
  return {
    name: 'Reedoh Volatility Strategy',
    description: 'Trend continuation on V75.',
    symbol: 'Volatility 75 Index',
    direction: 'both',
    timeframes: ['M5', 'M15'],
    indicators: ['EMA(50)', 'RSI(14)'],
    entryRulesText: 'Only buy when price closes above the EMA(50) and RSI(14) is above 55.',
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

test('validation rejects a strategy without a name or symbol', () => {
  const normalized = normalizeStrategyInput(validStrategy({ name: '', symbol: '' }));
  const { errors } = validateStrategyInput(normalized);
  const fields = errors.map((e) => e.field);
  assert.ok(fields.includes('name'));
  assert.ok(fields.includes('symbol'));
});

test('validation flags an incomplete condition instead of guessing it', () => {
  const normalized = normalizeStrategyInput(
    validStrategy({ entryConditions: [{ left: 'RSI(14)', operator: 'greater_than', right: '', timeframe: 'M15' }] }),
  );
  const { errors } = validateStrategyInput(normalized);
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /needs a value/i);
});

test('validation rejects contradictory entry conditions', () => {
  const normalized = normalizeStrategyInput(
    validStrategy({
      entryConditions: [
        { left: 'Close', operator: 'crosses_above', right: 'EMA(50)', timeframe: 'M15' },
        { left: 'Close', operator: 'crosses_below', right: 'EMA(50)', timeframe: 'M15' },
      ],
    }),
  );
  const { errors } = validateStrategyInput(normalized);
  assert.ok(errors.some((e) => /contradicts/i.test(e.message)));
});

test('validation rejects a stop-loss mode without a value', () => {
  const normalized = normalizeStrategyInput(validStrategy({ stopLoss: { mode: 'points', value: 0 } }));
  const { errors } = validateStrategyInput(normalized);
  assert.ok(errors.some((e) => e.field === 'stopLoss'));
});

test('activation readiness lists everything that is missing', () => {
  const normalized = normalizeStrategyInput(
    validStrategy({ timeframes: [], entryConditions: [], entryRulesText: '', stopLoss: { mode: 'none' }, takeProfit: { mode: 'none' } }),
  );
  const readiness = checkActivationReadiness({ ...normalized, indicators: [] });
  assert.equal(readiness.ready, false);
  assert.ok(readiness.missing.length >= 3);
});

test('API: create, edit, activate and gate an incomplete strategy', async () => {
  const created = await fetch(`${base}/api/strategies`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(validStrategy()),
  });
  assert.equal(created.status, 201);
  const { strategy } = await created.json();
  assert.equal(strategy.status, 'draft');
  assert.equal(strategy.version, 1);
  assert.equal(strategy.approved, false);

  const list = await (await fetch(`${base}/api/strategies`)).json();
  assert.ok(list.strategies.some((s) => s.id === strategy.id));

  // Editing changes the version and clears approval.
  const edited = await fetch(`${base}/api/strategies/${strategy.id}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(validStrategy({ name: 'Reedoh Volatility Strategy v2' })),
  });
  assert.equal(edited.status, 200);
  const editedBody = await edited.json();
  assert.equal(editedBody.strategy.version, 2);
  assert.equal(editedBody.versionBumped, true);

  // Activation now also requires an approved interpretation of the written rules.
  const approval = await fetch(`${base}/api/strategies/${strategy.id}/approval`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ approve: true }),
  });
  assert.equal(approval.status, 200);
  assert.equal((await approval.json()).strategy.approved, true);

  // Activation succeeds because the strategy is complete and approved.
  const activated = await fetch(`${base}/api/strategies/${strategy.id}/activation`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ active: true }),
  });
  assert.equal(activated.status, 200);
  assert.equal((await activated.json()).strategy.status, 'active');

  // An incomplete strategy cannot be activated.
  const incomplete = await fetch(`${base}/api/strategies`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(validStrategy({ name: 'Incomplete draft', entryConditions: [], timeframes: [] })),
  });
  assert.equal(incomplete.status, 201);
  const incompleteId = (await incomplete.json()).strategy.id;
  const refused = await fetch(`${base}/api/strategies/${incompleteId}/activation`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ active: true }),
  });
  assert.equal(refused.status, 409);
  const refusedBody = await refused.json();
  assert.ok(refusedBody.missing.length > 0);
});

test('API: live trading needs explicit confirmation and EA heartbeat requires a token', async () => {
  const live = await fetch(`${base}/api/settings`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tradingMode: 'live' }),
  });
  assert.equal(live.status, 400);

  const noToken = await fetch(`${base}/api/ea/heartbeat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ terminal: 'MT5' }),
  });
  assert.equal(noToken.status, 401);

  const settings = await (await fetch(`${base}/api/settings`)).json();
  assert.equal(settings.tradingMode, 'demo');
  assert.equal(settings.autoTradingEnabled, false);
  assert.ok(settings.eaTokenMasked.includes('...'));

  const status = await (await fetch(`${base}/api/status`)).json();
  assert.equal(status.ea.connected, false);
  assert.equal(status.tradingMode, 'demo');
});
