import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getState, mutate, newEaToken } from './store.js';
import {
  DIRECTIONS,
  LIMIT_MODES,
  OPERATORS,
  PRICE_SOURCES,
  RISK_BOUNDS,
  SYMBOLS,
  TIMEFRAMES,
  checkActivationReadiness,
  newId,
  normalizeStrategyInput,
  nowIso,
  validateStrategyInput,
} from './strategy.js';
import { interpretStrategy, isApproved } from './interpreter.js';
import { buildPerformance } from './performance.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const APP_VERSION = '0.1.0';

/** Fields that make up a strategy version (timestamps and flags excluded). */
function substantive(strategy) {
  return {
    name: strategy.name,
    description: strategy.description,
    symbol: strategy.symbol,
    direction: strategy.direction,
    timeframes: strategy.timeframes,
    indicators: strategy.indicators,
    entryRulesText: strategy.entryRulesText,
    exitRulesText: strategy.exitRulesText,
    entryConditions: strategy.entryConditions,
    exitConditions: strategy.exitConditions,
    stopLoss: strategy.stopLoss,
    takeProfit: strategy.takeProfit,
    risk: strategy.risk,
  };
}

function publicStrategy(strategy) {
  const { versions, ...rest } = strategy;
  // Approval is bound to a fingerprint of the exact rule text, so any edit revokes it.
  const approved = isApproved(strategy);
  return {
    ...rest,
    approved,
    approvedAt: approved ? strategy.approval.approvedAt : null,
    versionCount: Array.isArray(versions) ? versions.length : 1,
  };
}

function findStrategy(id) {
  return getState().strategies.find((s) => s.id === id) || null;
}

function activeStrategy() {
  return getState().strategies.find((s) => s.status === 'active') || null;
}

function strategySummary(strategy) {
  if (!strategy) return null;
  return {
    id: strategy.id,
    name: strategy.name,
    version: strategy.version,
    approved: isApproved(strategy),
    status: strategy.status,
    symbol: strategy.symbol,
    direction: strategy.direction,
  };
}

function heartbeatAge(settings) {
  const last = settings.eaConnection?.lastHeartbeat;
  if (!last) return null;
  const ms = Date.now() - Date.parse(last);
  return Number.isFinite(ms) ? ms : null;
}

/** An EA is considered connected if it reported in during the last 2 minutes. */
function eaConnected(settings) {
  const age = heartbeatAge(settings);
  return age !== null && age >= 0 && age < 120_000;
}

function requireEaToken(req, res) {
  const settings = getState().settings;
  const token = req.get('x-ea-token') || '';
  if (!token || token !== settings.eaToken) {
    res.status(401).json({ error: 'Invalid or missing X-EA-Token header.' });
    return false;
  }
  return true;
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '512kb' }));

  // Simple request log so errors are traceable in the server console.
  app.use((req, res, next) => {
    const started = Date.now();
    res.on('finish', () => {
      const ms = Date.now() - started;
      console.log(`${req.method} ${req.originalUrl} -> ${res.statusCode} (${ms}ms)`);
    });
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, name: 'reedoh-ea-trainer', version: APP_VERSION, uptimeSeconds: Math.round(process.uptime()) });
  });

  app.get('/api/meta', (_req, res) => {
    res.json({
      operators: OPERATORS,
      timeframes: TIMEFRAMES,
      directions: DIRECTIONS,
      limitModes: LIMIT_MODES,
      symbols: SYMBOLS,
      priceSources: PRICE_SOURCES,
      riskBounds: RISK_BOUNDS,
      defaults: { symbol: 'Volatility 75 Index', direction: 'both' },
    });
  });

  app.get('/api/status', (_req, res) => {
    const state = getState();
    const active = activeStrategy();
    res.json({
      serverTime: nowIso(),
      version: APP_VERSION,
      ea: {
        connected: eaConnected(state.settings),
        lastHeartbeat: state.settings.eaConnection?.lastHeartbeat ?? null,
        terminal: state.settings.eaConnection?.terminal ?? null,
        account: state.settings.eaConnection?.account ?? null,
        accountType: state.settings.eaConnection?.accountType ?? null,
        symbol: state.settings.eaConnection?.symbol ?? null,
      },
      activeStrategy: strategySummary(active),
      autoTradingEnabled: Boolean(state.settings.autoTradingEnabled),
      tradingMode: state.settings.tradingMode,
      risk: state.settings.risk,
      counts: {
        strategies: state.strategies.length,
        active: state.strategies.filter((s) => s.status === 'active').length,
        drafts: state.strategies.filter((s) => s.status !== 'active').length,
        journalEntries: state.journal.length,
      },
    });
  });

  // ---------------------------------------------------------------- strategies
  app.get('/api/strategies', (_req, res) => {
    const list = [...getState().strategies]
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
      .map(publicStrategy);
    res.json({ strategies: list });
  });

  app.get('/api/strategies/:id', (req, res) => {
    const strategy = findStrategy(req.params.id);
    if (!strategy) return res.status(404).json({ error: 'Strategy not found.' });
    const readiness = checkActivationReadiness(strategy);
    res.json({ strategy: publicStrategy(strategy), readiness, interpretation: interpretStrategy(strategy) });
  });

  app.post('/api/strategies', async (req, res, next) => {
    try {
      const normalized = normalizeStrategyInput(req.body);
      const { errors, warnings } = validateStrategyInput(normalized);
      if (errors.length > 0) {
        return res.status(400).json({ error: 'Please fix the highlighted fields before saving.', errors, warnings });
      }
      const ts = nowIso();
      const strategy = {
        id: newId('str'),
        ...normalized,
        status: 'draft',
        approved: false,
        isExample: false,
        version: 1,
        versions: [{ version: 1, savedAt: ts, snapshot: null }],
        createdAt: ts,
        updatedAt: ts,
      };
      await mutate((state) => {
        state.strategies.unshift(strategy);
      });
      res.status(201).json({ strategy: publicStrategy(strategy), warnings, readiness: checkActivationReadiness(strategy) });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/strategies/:id', async (req, res, next) => {
    try {
      const existing = findStrategy(req.params.id);
      if (!existing) return res.status(404).json({ error: 'Strategy not found.' });

      const normalized = normalizeStrategyInput(req.body);
      const { errors, warnings } = validateStrategyInput(normalized);
      if (errors.length > 0) {
        return res.status(400).json({ error: 'Please fix the highlighted fields before saving.', errors, warnings });
      }

      const changed = JSON.stringify(substantive(existing)) !== JSON.stringify(substantive(normalized));
      const ts = nowIso();
      await mutate((state) => {
        const target = state.strategies.find((s) => s.id === req.params.id);
        if (!changed) {
          target.updatedAt = ts;
          return;
        }
        // Keep the previous version so versions can be compared later.
        target.versions = Array.isArray(target.versions) ? target.versions : [];
        target.versions.push({ version: target.version, savedAt: target.updatedAt, snapshot: substantive(target) });
        if (target.versions.length > 10) target.versions.shift();
        target.version = target.version + 1;
        // Changed rules must be reviewed again before the EA may trade them.
        target.approved = false;
        target.approval = null;
        target.isExample = false;
        Object.assign(target, normalized, { updatedAt: ts });
      });
      const updated = findStrategy(req.params.id);
      res.json({
        strategy: publicStrategy(updated),
        warnings,
        readiness: checkActivationReadiness(updated),
        versionBumped: changed,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/strategies/:id/interpretation', (req, res) => {
    const strategy = findStrategy(req.params.id);
    if (!strategy) return res.status(404).json({ error: 'Strategy not found.' });
    res.json({ interpretation: interpretStrategy(strategy), approved: isApproved(strategy) });
  });

  app.post('/api/strategies/:id/approval', async (req, res, next) => {
    try {
      const strategy = findStrategy(req.params.id);
      if (!strategy) return res.status(404).json({ error: 'Strategy not found.' });

      if (!req.body?.approve) {
        await mutate((state) => {
          const target = state.strategies.find((s) => s.id === req.params.id);
          target.approval = null;
          target.approved = false;
          target.updatedAt = nowIso();
        });
        return res.json({
          strategy: publicStrategy(findStrategy(req.params.id)),
          note: 'Approval withdrawn. The EA may not trade this strategy.',
        });
      }

      const interpretation = interpretStrategy(strategy);
      if (!interpretation.readyForApproval) {
        return res.status(409).json({
          error: `Resolve the blocking items first. ${interpretation.summary}`,
          interpretation,
        });
      }
      if (req.body?.fingerprint && req.body.fingerprint !== interpretation.fingerprint) {
        return res.status(409).json({
          error: 'These rules changed since you reviewed them. Interpret them again, then approve.',
          interpretation,
        });
      }

      await mutate((state) => {
        const target = state.strategies.find((s) => s.id === req.params.id);
        target.approval = {
          approved: true,
          approvedAt: nowIso(),
          fingerprint: interpretation.fingerprint,
          approvedVersion: target.version,
          interpretedRules: interpretation.counts.interpreted,
        };
        target.approved = true;
        target.updatedAt = nowIso();
      });
      res.json({
        strategy: publicStrategy(findStrategy(req.params.id)),
        interpretation,
        note: 'Rules approved. The EA may trade this strategy while it is active.',
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/strategies/:id/activation', async (req, res, next) => {
    try {
      const strategy = findStrategy(req.params.id);
      if (!strategy) return res.status(404).json({ error: 'Strategy not found.' });
      const wanted = Boolean(req.body?.active);

      if (!wanted) {
        await mutate((state) => {
          const target = state.strategies.find((s) => s.id === req.params.id);
          target.status = 'inactive';
          target.updatedAt = nowIso();
        });
        return res.json({ strategy: publicStrategy(findStrategy(req.params.id)) });
      }

      const { errors } = validateStrategyInput(strategy);
      const readiness = checkActivationReadiness(strategy);
      if (errors.length > 0 || !readiness.ready) {
        return res.status(409).json({
          error: 'This strategy is not complete enough to activate. The EA must never trade unclear rules.',
          errors,
          missing: readiness.missing,
        });
      }

      // Activation additionally requires an approved interpretation of the rules.
      if (!isApproved(strategy)) {
        return res.status(409).json({
          error: 'Review and approve the interpreted rules before activating this strategy.',
          errors: [],
          missing: ['Interpreter approval: open the review section, interpret your rules and approve them.'],
        });
      }

      await mutate((state) => {
        for (const item of state.strategies) {
          if (item.id !== strategy.id && item.status === 'active') item.status = 'inactive';
        }
        const target = state.strategies.find((s) => s.id === strategy.id);
        target.status = 'active';
        target.updatedAt = nowIso();
      });
      res.json({
        strategy: publicStrategy(findStrategy(req.params.id)),
        note: 'Only one strategy can be active at a time. Activating this one deactivated the previous one.',
      });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/strategies/:id', async (req, res, next) => {
    try {
      const strategy = findStrategy(req.params.id);
      if (!strategy) return res.status(404).json({ error: 'Strategy not found.' });
      if (strategy.status === 'active') {
        return res.status(409).json({ error: 'Deactivate the strategy before deleting it.' });
      }
      await mutate((state) => {
        state.strategies = state.strategies.filter((s) => s.id !== req.params.id);
      });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // ------------------------------------------------------------------ settings
  app.get('/api/settings', (_req, res) => {
    const { settings } = getState();
    res.json({
      ...settings,
      // Never send the full EA token to the browser; it is shown masked.
      eaToken: undefined,
      eaTokenMasked: `${settings.eaToken.slice(0, 7)}...${settings.eaToken.slice(-4)}`,
      eaConnected: eaConnected(settings),
    });
  });

  app.put('/api/settings', async (req, res, next) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const state = getState();
      const nextSettings = { ...state.settings };

      if (body.tradingMode !== undefined) {
        if (!['demo', 'live'].includes(body.tradingMode)) {
          return res.status(400).json({ error: 'tradingMode must be "demo" or "live".' });
        }
        if (body.tradingMode === 'live' && body.acknowledgeLiveRisk !== true) {
          return res.status(400).json({
            error:
              'Live trading stays disabled until you explicitly confirm it. Send acknowledgeLiveRisk: true after reading the risk warning.',
          });
        }
        nextSettings.tradingMode = body.tradingMode;
        if (body.tradingMode === 'demo') nextSettings.autoTradingEnabled = false;
      }
      if (body.autoTradingEnabled !== undefined) {
        if (body.autoTradingEnabled && nextSettings.tradingMode === 'live' && body.acknowledgeLiveRisk !== true) {
          return res.status(400).json({ error: 'Automatic trading on a live account requires explicit confirmation.' });
        }
        nextSettings.autoTradingEnabled = Boolean(body.autoTradingEnabled);
      }
      if (body.allowedDirections !== undefined) {
        if (!DIRECTIONS.some((d) => d.value === body.allowedDirections)) {
          return res.status(400).json({ error: 'allowedDirections must be "both", "buy" or "sell".' });
        }
        nextSettings.allowedDirections = body.allowedDirections;
      }
      if (body.risk !== undefined) {
        const risk = body.risk && typeof body.risk === 'object' ? body.risk : {};
        for (const [key, bounds] of Object.entries(RISK_BOUNDS)) {
          if (risk[key] === undefined) continue;
          const value = Number(risk[key]);
          if (!Number.isFinite(value) || value < bounds.min || value > bounds.max) {
            return res.status(400).json({ error: `${key} must be between ${bounds.min} and ${bounds.max}.` });
          }
          nextSettings.risk[key] = value;
        }
        nextSettings.risk.maxTradesPerDay = Math.round(nextSettings.risk.maxTradesPerDay);
        nextSettings.risk.maxOpenPositions = Math.round(nextSettings.risk.maxOpenPositions);
      }
      if (body.rotateEaToken === true) {
        nextSettings.eaToken = newEaToken();
      }

      await mutate((s) => {
        s.settings = nextSettings;
      });
      res.json({
        ok: true,
        // The new token is shown exactly once, at rotation time, so it can be
        // pasted into the EA inputs. It is never returned on later reads.
        ...(body.rotateEaToken === true ? { eaTokenOnce: nextSettings.eaToken } : {}),
        settings: {
          ...nextSettings,
          eaToken: undefined,
          eaTokenMasked: `${nextSettings.eaToken.slice(0, 7)}...${nextSettings.eaToken.slice(-4)}`,
          eaConnected: eaConnected(nextSettings),
        },
      });
    } catch (err) {
      next(err);
    }
  });

  // --------------------------------------------------------------- journal
  // Empty until the EA starts reporting trades (Stage 4/5). Nothing is ever
  // fabricated here: an empty journal means no trades were recorded.
  app.get('/api/journal', (req, res) => {
    const state = getState();
    const q = String(req.query.q || '').trim().toLowerCase();
    const direction = String(req.query.direction || '');
    const outcome = String(req.query.outcome || '');
    const strategyId = String(req.query.strategyId || '');
    const source = String(req.query.source || '');
    const limit = Math.min(Math.max(Number(req.query.limit) || 200, 1), 1000);

    let entries = [...state.journal].sort((a, b) =>
      String(b.timestamp).localeCompare(String(a.timestamp)),
    );
    if (direction) entries = entries.filter((entry) => entry.direction === direction);
    if (outcome) entries = entries.filter((entry) => entry.outcome === outcome);
    if (strategyId) entries = entries.filter((entry) => entry.strategyId === strategyId);
    if (source) entries = entries.filter((entry) => (entry.source || 'unknown') === source);
    if (q) {
      entries = entries.filter((entry) =>
        JSON.stringify(entry).toLowerCase().includes(q),
      );
    }
    res.json({ entries: entries.slice(0, limit), total: entries.length });
  });

  app.get('/api/journal/export.csv', (req, res) => {
    const columns = [
      'timestamp',
      'symbol',
      'direction',
      'entryPrice',
      'exitPrice',
      'stopLoss',
      'takeProfit',
      'strategyName',
      'strategyVersion',
      'entryConditionsMet',
      'exitReason',
      'profitLoss',
      'outcome',
      'source',
      'note',
    ];
    const escape = (value) => {
      const text = value === null || value === undefined ? '' : String(value);
      return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const rows = [...getState().journal]
      .filter((entry) => {
        const strategyId = String(req.query.strategyId || '');
        const source = String(req.query.source || '');
        const direction = String(req.query.direction || '');
        const outcome = String(req.query.outcome || '');
        if (strategyId && entry.strategyId !== strategyId) return false;
        if (source && (entry.source || 'unknown') !== source) return false;
        if (direction && entry.direction !== direction) return false;
        if (outcome && entry.outcome !== outcome) return false;
        return true;
      })
      .sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)))
      .map((entry) =>
        columns
          .map((column) => {
            const value = entry[column];
            return escape(Array.isArray(value) ? value.join(' | ') : value);
          })
          .join(','),
      );
    res.type('text/csv');
    res.setHeader('content-disposition', 'attachment; filename="reedoh-journal.csv"');
    res.send([columns.join(','), ...rows].join('\n'));
  });

  // --------------------------------------------------------- EA bridge (stub)
  // Implemented now so the dashboard status is real; the MQL5 EA in Stage 3/4
  // calls this endpoint with the token from EA Settings.
  app.post('/api/ea/heartbeat', async (req, res, next) => {
    try {
      if (!requireEaToken(req, res)) return;
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const active = activeStrategy();
      await mutate((state) => {
        state.settings.eaConnection = {
          lastHeartbeat: nowIso(),
          terminal: typeof body.terminal === 'string' ? body.terminal.slice(0, 120) : null,
          account: typeof body.account === 'string' ? body.account.slice(0, 40) : null,
          accountType: typeof body.accountType === 'string' ? body.accountType.slice(0, 20) : null,
          symbol: typeof body.symbol === 'string' ? body.symbol.slice(0, 60) : null,
          strategyId: active ? active.id : null,
        };
      });
      const settings = getState().settings;
      res.json({
        ok: true,
        serverTime: nowIso(),
        autoTradingEnabled: settings.autoTradingEnabled,
        tradingMode: settings.tradingMode,
        allowedDirections: settings.allowedDirections,
        risk: settings.risk,
        // The EA may only trade a strategy that is active AND approved.
        strategy: active && isApproved(active) ? strategySummary(active) : null,
      });
    } catch (err) {
      next(err);
    }
  });

  // The EA pulls the executable plan here. It only ever receives a strategy
  // that is ACTIVE and APPROVED, so an unapproved draft can never trade.
  app.get('/api/ea/plan', (req, res) => {
    if (!requireEaToken(req, res)) return;
    const state = getState();
    const active = activeStrategy();

    let reason = null;
    let plan = null;

    if (!active) {
      reason = 'no_active_strategy';
    } else if (!isApproved(active)) {
      reason = 'strategy_not_approved';
    } else {
      plan = {
        id: active.id,
        name: active.name,
        version: active.version,
        symbol: active.symbol,
        direction: active.direction,
        approved: true,
        approvedAt: active.approvedAt ?? null,
        timeframes: active.timeframes,
        indicators: active.indicators,
        entryConditions: active.entryConditions,
        exitConditions: active.exitConditions,
        stopLoss: active.stopLoss,
        takeProfit: active.takeProfit,
        risk: active.risk,
      };
    }

    res.json({
      ok: true,
      serverTime: nowIso(),
      autoTradingEnabled: Boolean(state.settings.autoTradingEnabled),
      tradingMode: state.settings.tradingMode,
      allowedDirections: state.settings.allowedDirections,
      risk: state.settings.risk,
      strategy: plan,
      reason,
    });
  });

  // The EA records every open, close and rejected signal here.
  app.post('/api/ea/journal', async (req, res, next) => {
    try {
      if (!requireEaToken(req, res)) return;
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const allowedOutcomes = ['win', 'loss', 'breakeven', 'open', 'rejected', 'error'];
      const direction = body.direction === 'sell' ? 'sell' : body.direction === 'buy' ? 'buy' : null;

      if (!direction) {
        res.status(400).json({ error: 'direction must be "buy" or "sell".' });
        return;
      }

      const num = (value) => {
        const n = typeof value === 'number' ? value : Number.parseFloat(String(value ?? ''));
        return Number.isFinite(n) ? n : null;
      };

      // Where the trade came from. Demo and backtest rows stay separate from live
      // results so the dashboard can never present a tester result as live profit.
      const allowedSources = ['demo', 'backtest', 'live', 'manual', 'unknown'];

      const entry = {
        id: newId('jnl'),
        timestamp: typeof body.timestamp === 'string' && body.timestamp ? body.timestamp.slice(0, 40) : nowIso(),
        symbol: typeof body.symbol === 'string' && body.symbol ? body.symbol.slice(0, 60) : 'Unknown',
        direction,
        entryPrice: num(body.entryPrice),
        exitPrice: num(body.exitPrice),
        stopLoss: num(body.stopLoss),
        takeProfit: num(body.takeProfit),
        strategyId: typeof body.strategyId === 'string' ? body.strategyId.slice(0, 60) : null,
        strategyName: typeof body.strategyName === 'string' ? body.strategyName.slice(0, 120) : 'Unknown strategy',
        strategyVersion: Number.isFinite(Number(body.strategyVersion)) ? Number(body.strategyVersion) : 0,
        entryConditionsMet: Array.isArray(body.entryConditionsMet)
          ? body.entryConditionsMet.filter((c) => typeof c === 'string').slice(0, 20).map((c) => c.slice(0, 200))
          : [],
        exitReason: typeof body.exitReason === 'string' ? body.exitReason.slice(0, 300) : '',
        profitLoss: num(body.profitLoss),
        outcome: allowedOutcomes.includes(body.outcome) ? body.outcome : 'open',
        source: allowedSources.includes(body.source) ? body.source : 'unknown',
        note: typeof body.note === 'string' ? body.note.slice(0, 500) : '',
      };

      await mutate((state) => {
        state.journal.unshift(entry);
        if (state.journal.length > 5000) state.journal.length = 5000;
      });

      res.status(201).json({ ok: true, entry });
    } catch (err) {
      next(err);
    }
  });

  // ------------------------------------------------------------ performance
  // Statistics are computed from journal rows the EA reported. An empty journal
  // returns zeros, never a sample curve or an invented win rate.
  app.get('/api/performance', (req, res) => {
    res.json(
      buildPerformance(getState().journal, {
        strategyId: String(req.query.strategyId || ''),
        source: String(req.query.source || ''),
      }),
    );
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Unknown API endpoint.' });
  });

  // ------------------------------------------------------- static dashboard
  const dist = path.join(ROOT, 'dist');
  if (fs.existsSync(dist)) {
    app.use(express.static(dist, { index: false }));
    app.use((req, res, next) => {
      if (req.method !== 'GET') return next();
      res.sendFile(path.join(dist, 'index.html'), (err) => {
        if (err) next(err);
      });
    });
  } else {
    app.get('/', (_req, res) => {
      res
        .status(200)
        .type('text/plain')
        .send('Reedoh EA Trainer API is running. Run "npm run build" to build the dashboard, or use "npm run dev".');
    });
  }

  // ------------------------------------------------------------ error handler
  app.use((err, _req, res, _next) => {
    console.error('[api] unhandled error:', err);
    res.status(500).json({ error: 'Unexpected server error. Check the server log for details.' });
  });

  return app;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '0.0.0.0';
  createApp().listen(port, host, () => {
    console.log(`Reedoh EA Trainer listening on http://${host}:${port}`);
    console.log(`Data file: ${path.join(process.env.DATA_DIR || path.join(ROOT, 'data'), 'store.json')}`);
  });
}
