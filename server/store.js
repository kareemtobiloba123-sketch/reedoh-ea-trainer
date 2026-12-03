import path from 'node:path';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { newId, nowIso } from './strategy.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const STORE_VERSION = 1;

let resolvedDir = null;
let state = null;
let writeQueue = Promise.resolve();

/** Data directory. Override with DATA_DIR (used by tests and by hosts with a disk). */
export function dataDir() {
  if (!resolvedDir) {
    resolvedDir = process.env.DATA_DIR
      ? path.resolve(process.env.DATA_DIR)
      : path.join(ROOT, 'data');
  }
  return resolvedDir;
}

function storeFile() {
  return path.join(dataDir(), 'store.json');
}

export function newEaToken() {
  return 'ea_' + crypto.randomBytes(24).toString('hex');
}

function defaultSettings() {
  return {
    autoTradingEnabled: false,
    // Safety default: demo. Live trading must be enabled explicitly.
    tradingMode: 'demo',
    allowedDirections: 'both',
    risk: {
      riskPerTradePercent: 1,
      maxDailyLossPercent: 3,
      maxTradesPerDay: 3,
      maxOpenPositions: 1,
    },
    eaToken: newEaToken(),
    eaConnection: {
      lastHeartbeat: null,
      terminal: null,
      account: null,
      accountType: null,
      symbol: null,
      strategyId: null,
    },
  };
}

/**
 * First-run seed: the placeholder strategy from the brief, saved as a DRAFT.
 * It is deliberately incomplete so it can never trade until it is edited,
 * completed and approved.
 */
function exampleStrategy() {
  const ts = nowIso();
  return {
    id: newId('str'),
    name: 'Reedoh Volatility Strategy',
    description:
      'Example placeholder from the setup brief. Replace these rules with your real strategy.',
    symbol: 'Volatility 75 Index',
    direction: 'both',
    status: 'draft',
    approved: false,
    isExample: true,
    version: 1,
    timeframes: [],
    indicators: [],
    entryRulesText:
      'Identify the market trend.\nWait for my specified entry conditions.\nConfirm that the signal meets my written rules.\nOpen a trade only when all conditions are satisfied.',
    exitRulesText:
      'Close the trade when my exit conditions are met.\nRespect the stop-loss and take-profit settings.',
    entryConditions: [],
    exitConditions: [],
    stopLoss: { mode: 'none', value: 0, note: '' },
    takeProfit: { mode: 'none', value: 0, note: '' },
    risk: {
      riskPerTradePercent: 1,
      maxDailyLossPercent: 3,
      maxTradesPerDay: 3,
      maxOpenPositions: 1,
    },
    versions: [{ version: 1, savedAt: ts, snapshot: null }],
    createdAt: ts,
    updatedAt: ts,
  };
}

function defaultState() {
  return {
    version: STORE_VERSION,
    settings: defaultSettings(),
    strategies: [exampleStrategy()],
    journal: [],
    paperRuns: [],
  };
}

function migrate(raw) {
  const base = defaultState();
  if (!raw || typeof raw !== 'object') return base;
  return {
    version: STORE_VERSION,
    settings: {
      ...base.settings,
      ...(raw.settings && typeof raw.settings === 'object' ? raw.settings : {}),
      risk: {
        ...base.settings.risk,
        ...(raw.settings?.risk && typeof raw.settings.risk === 'object' ? raw.settings.risk : {}),
      },
      eaConnection: {
        ...base.settings.eaConnection,
        ...(raw.settings?.eaConnection && typeof raw.settings.eaConnection === 'object'
          ? raw.settings.eaConnection
          : {}),
      },
      eaToken: raw.settings?.eaToken || base.settings.eaToken,
    },
    strategies: Array.isArray(raw.strategies)
      ? raw.strategies.map((strategy) => ({
          ...strategy,
          rulebookText: typeof strategy.rulebookText === 'string' ? strategy.rulebookText : '',
        }))
      : base.strategies,
    journal: Array.isArray(raw.journal) ? raw.journal : [],
    // Practice simulations are kept apart from the journal so a synthetic run
    // can never be counted as a demo or live result.
    paperRuns: Array.isArray(raw.paperRuns) ? raw.paperRuns : [],
  };
}

function load() {
  if (state) return state;
  const file = storeFile();
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    state = migrate(raw);
  } catch (err) {
    if (err && err.code !== 'ENOENT') {
      // Keep the damaged file for inspection instead of silently deleting it.
      const backup = `${file}.corrupt-${Date.now()}`;
      try {
        fs.copyFileSync(file, backup);
        console.error(`[store] ${file} could not be read (${err.message}); backup written to ${backup}`);
      } catch {
        console.error(`[store] ${file} could not be read: ${err.message}`);
      }
    }
    state = defaultState();
  }
  return state;
}

/** Current in-memory state. Mutate through `save()` or `mutate()`. */
export function getState() {
  return load();
}

/** Write the state to disk atomically (temp file + rename), serialised. */
export function save() {
  const snapshot = JSON.stringify(getState(), null, 2);
  const file = storeFile();
  writeQueue = writeQueue.then(async () => {
    await fsp.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await fsp.writeFile(tmp, snapshot, 'utf8');
    await fsp.rename(tmp, file);
  });
  return writeQueue;
}

/** Apply a change and persist it. `fn` must be synchronous. */
export async function mutate(fn) {
  const result = fn(getState());
  await save();
  return result;
}
