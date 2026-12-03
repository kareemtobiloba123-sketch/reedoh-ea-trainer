import crypto from 'node:crypto';

/** Trading vocabulary shared by the API and the dashboard (served at /api/meta). */
export const OPERATORS = [
  { value: 'crosses_above', label: 'crosses above', needsValue: true },
  { value: 'crosses_below', label: 'crosses below', needsValue: true },
  { value: 'greater_than', label: 'is greater than', needsValue: true },
  { value: 'less_than', label: 'is less than', needsValue: true },
  { value: 'equals', label: 'equals', needsValue: true },
  { value: 'is_true', label: 'is true', needsValue: false },
  { value: 'is_false', label: 'is false', needsValue: false },
  { value: 'turns_up', label: 'turns up', needsValue: false },
  { value: 'turns_down', label: 'turns down', needsValue: false },
];

export const TIMEFRAMES = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1'];

export const DIRECTIONS = [
  { value: 'both', label: 'Both directions' },
  { value: 'buy', label: 'Buy only' },
  { value: 'sell', label: 'Sell only' },
];

export const LIMIT_MODES = [
  { value: 'points', label: 'Fixed points' },
  { value: 'atr', label: 'ATR multiple' },
  { value: 'percent', label: 'Percent of price' },
  { value: 'none', label: 'Not set yet' },
];

export const SYMBOLS = [
  'Volatility 75 Index',
  'Volatility 75 (1s) Index',
  'Volatility 100 Index',
  'Volatility 50 Index',
  'Volatility 25 Index',
  'Step Index',
];

export const PRICE_SOURCES = [
  'Close',
  'Open',
  'High',
  'Low',
  'EMA(20)',
  'EMA(50)',
  'EMA(200)',
  'SMA(20)',
  'SMA(50)',
  'RSI(14)',
  'MACD main',
  'MACD signal',
  'ATR(14)',
  'Bollinger upper',
  'Bollinger middle',
  'Bollinger lower',
];

export const RISK_BOUNDS = {
  riskPerTradePercent: { min: 0.05, max: 10 },
  maxDailyLossPercent: { min: 0.5, max: 50 },
  maxTradesPerDay: { min: 1, max: 50 },
  maxOpenPositions: { min: 1, max: 10 },
};

const OPPOSITES = {
  crosses_above: 'crosses_below',
  crosses_below: 'crosses_above',
  greater_than: 'less_than',
  less_than: 'greater_than',
  turns_up: 'turns_down',
  turns_down: 'turns_up',
};

export function newId(prefix = 'id') {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export function nowIso() {
  return new Date().toISOString();
}

function text(value, max = 5000) {
  return typeof value === 'string' ? value.slice(0, max).trim() : '';
}

function num(value, fallback = 0) {
  const n = typeof value === 'number' ? value : Number.parseFloat(String(value ?? ''));
  return Number.isFinite(n) ? n : fallback;
}

function operatorMeta(value) {
  return OPERATORS.find((op) => op.value === value) || null;
}

function normalizeCondition(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    id: text(source.id, 60) || newId('cond'),
    left: text(source.left, 120),
    operator: text(source.operator, 40),
    right: text(source.right, 120),
    timeframe: text(source.timeframe, 10),
    note: text(source.note, 300),
  };
}

function normalizeLimit(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const mode = LIMIT_MODES.some((m) => m.value === source.mode) ? source.mode : 'none';
  return {
    mode,
    value: mode === 'none' ? 0 : num(source.value, 0),
    note: text(source.note, 300),
  };
}

function normalizeRisk(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    riskPerTradePercent: num(source.riskPerTradePercent, 1),
    maxDailyLossPercent: num(source.maxDailyLossPercent, 3),
    maxTradesPerDay: Math.round(num(source.maxTradesPerDay, 3)),
    maxOpenPositions: Math.round(num(source.maxOpenPositions, 1)),
  };
}

/**
 * Normalise user input into the stored strategy shape. Never invents rules:
 * empty or unknown values stay empty so validation can report them.
 */
export function normalizeStrategyInput(input) {
  const source = input && typeof input === 'object' ? input : {};
  const timeframes = Array.isArray(source.timeframes)
    ? [...new Set(source.timeframes.map((t) => text(t, 10).toUpperCase()).filter((t) => TIMEFRAMES.includes(t)))]
    : [];
  const indicators = Array.isArray(source.indicators)
    ? [...new Set(source.indicators.map((i) => text(i, 60)).filter(Boolean))]
    : [];
  return {
    name: text(source.name, 80),
    description: text(source.description, 2000),
    symbol: text(source.symbol, 60),
    direction: DIRECTIONS.some((d) => d.value === source.direction) ? source.direction : 'both',
    timeframes,
    indicators,
    entryRulesText: text(source.entryRulesText, 8000),
    exitRulesText: text(source.exitRulesText, 8000),
    // The whole strategy written in the trader's own words ("My Strategy").
    rulebookText: text(source.rulebookText, 20000),
    entryConditions: Array.isArray(source.entryConditions)
      ? source.entryConditions.map(normalizeCondition)
      : [],
    exitConditions: Array.isArray(source.exitConditions)
      ? source.exitConditions.map(normalizeCondition)
      : [],
    stopLoss: normalizeLimit(source.stopLoss),
    takeProfit: normalizeLimit(source.takeProfit),
    risk: normalizeRisk(source.risk),
  };
}

function validateConditions(conditions, kind, errors, warnings) {
  const seen = new Map();
  conditions.forEach((cond, index) => {
    const label = `${kind} condition ${index + 1}`;
    if (!cond.left) {
      errors.push({ field: `${kind}Conditions.${index}.left`, message: `${label}: choose what should be checked (for example EMA(50) or Close).` });
    }
    const meta = operatorMeta(cond.operator);
    if (!meta) {
      errors.push({ field: `${kind}Conditions.${index}.operator`, message: `${label}: choose a comparison from the list.` });
    } else if (meta.needsValue && !cond.right) {
      errors.push({ field: `${kind}Conditions.${index}.right`, message: `${label}: "${meta.label}" needs a value to compare with.` });
    }
    if (cond.timeframe && !TIMEFRAMES.includes(cond.timeframe)) {
      errors.push({ field: `${kind}Conditions.${index}.timeframe`, message: `${label}: "${cond.timeframe}" is not a supported timeframe.` });
    }
    const key = `${cond.left}|${cond.operator}|${cond.right}|${cond.timeframe}`;
    if (cond.left && meta) {
      if (seen.has(key)) {
        warnings.push(`${label} is identical to ${kind} condition ${seen.get(key) + 1}; it will be treated as one condition.`);
      } else {
        seen.set(key, index);
      }
      const opposite = OPPOSITES[cond.operator];
      const oppositeKey = `${cond.left}|${opposite}|${cond.right}|${cond.timeframe}`;
      if (opposite && seen.has(oppositeKey)) {
        errors.push({
          field: `${kind}Conditions.${index}.operator`,
          message: `${label} contradicts ${kind} condition ${seen.get(oppositeKey) + 1}: ${cond.left} cannot ${meta.label} and ${operatorMeta(opposite).label} ${cond.right || ''} at the same time. Remove or clarify one of them.`.replace(/\s+/g, ' '),
        });
      }
    }
  });
}

function validateLimit(limit, name, errors) {
  if (limit.mode === 'none') return;
  if (!(limit.value > 0)) {
    errors.push({ field: name, message: `${name === 'stopLoss' ? 'Stop-loss' : 'Take-profit'} is set to "${limit.mode}" but has no value.` });
  }
  if (limit.mode === 'percent' && limit.value > 100) {
    errors.push({ field: name, message: `${name === 'stopLoss' ? 'Stop-loss' : 'Take-profit'} percent must be 100 or less.` });
  }
}

/** Hard validation. A strategy with errors is never saved. */
export function validateStrategyInput(strategy) {
  const errors = [];
  const warnings = [];

  if (strategy.name.length < 2) {
    errors.push({ field: 'name', message: 'Give the strategy a name (at least 2 characters).' });
  }
  if (!strategy.symbol) {
    errors.push({ field: 'symbol', message: 'Choose the trading symbol (Volatility 75 Index by default).' });
  }
  if (strategy.entryRulesText.length > 0 && strategy.entryRulesText.replace(/\s+/g, ' ').length < 15) {
    warnings.push('Your entry rules are very short. Write them as full sentences so the interpreter can check them.');
  }
  validateConditions(strategy.entryConditions, 'entry', errors, warnings);
  validateConditions(strategy.exitConditions, 'exit', errors, warnings);
  validateLimit(strategy.stopLoss, 'stopLoss', errors);
  validateLimit(strategy.takeProfit, 'takeProfit', errors);

  for (const [key, bounds] of Object.entries(RISK_BOUNDS)) {
    const value = strategy.risk[key];
    if (!Number.isFinite(value) || value < bounds.min || value > bounds.max) {
      errors.push({ field: `risk.${key}`, message: `${key} must be between ${bounds.min} and ${bounds.max}.` });
    }
  }
  if (strategy.risk.maxOpenPositions > strategy.risk.maxTradesPerDay) {
    warnings.push('Max open positions is higher than max trades per day; the daily limit will be hit first.');
  }
  return { errors, warnings };
}

/**
 * Completeness gate. An incomplete strategy can be saved as a draft but can
 * never be activated, so the EA can never trade unclear rules.
 */
export function checkActivationReadiness(strategy) {
  const missing = [];
  if (!strategy.name) missing.push('The strategy needs a name.');
  if (!strategy.symbol) missing.push('Choose the trading symbol.');
  if (strategy.timeframes.length === 0) missing.push('Select at least one timeframe you use.');
  if (strategy.entryConditions.length === 0) missing.push('Add at least one entry condition.');
  if (!strategy.entryRulesText) missing.push('Write your entry rules in plain English.');
  const hasExitCondition = strategy.exitConditions.length > 0;
  const hasExitLimit = strategy.stopLoss.mode !== 'none' || strategy.takeProfit.mode !== 'none';
  if (!hasExitCondition && !hasExitLimit) {
    missing.push('Define how trades end: an exit condition, a stop-loss, a take-profit, or all of them.');
  }
  if (strategy.indicators.length === 0 && strategy.entryConditions.every((c) => !c.left)) {
    missing.push('List the indicators you use.');
  }
  return { ready: missing.length === 0, missing };
}
