/**
 * Stage 2 - the strategy interpreter.
 *
 * Turns the plain-English rules a trader wrote into structured, reviewable
 * conditions. Deliberate design rules:
 *   - It never invents a condition: anything it cannot read becomes a question.
 *   - It never silently drops a rule: every line is reported with a status.
 *   - Approval is bound to a fingerprint of the exact rule text, so editing a
 *     rule invalidates the old approval automatically.
 */

import crypto from 'node:crypto';
import { OPERATORS } from './strategy.js';

const OPERATOR_VALUES = new Set(OPERATORS.map((op) => op.value));

function operatorLabel(value) {
  const found = OPERATORS.find((op) => op.value === value);
  return found ? found.label : value;
}

const TIMEFRAME_RE = /\b(M1|M5|M15|M30|H1|H4|D1|W1|MN1|MN)\b/i;

const PRICE_ALIASES = {
  close: 'Close',
  'closing price': 'Close',
  'close price': 'Close',
  'candle close': 'Close',
  open: 'Open',
  high: 'High',
  low: 'Low',
  bid: 'Bid',
  ask: 'Ask',
  price: 'Close',
  'the price': 'Close',
  'market price': 'Close',
  'current price': 'Close',
  candle: 'Close',
};

/** Aliases that must be shown as an explicit assumption in the review. */
const ASSUMED_PRICE_ALIASES = new Set(['price', 'the price', 'market price', 'current price', 'candle']);

/** Phrases are matched longest-first so "is greater than or equal to" wins. */
const PHRASES = [
  ['is greater than or equal to', 'greater_or_equal'],
  ['is less than or equal to', 'less_or_equal'],
  ['greater than or equal to', 'greater_or_equal'],
  ['less than or equal to', 'less_or_equal'],
  ['crosses above', 'crosses_above'],
  ['crosses over', 'crosses_above'],
  ['crosses below', 'crosses_below'],
  ['crosses under', 'crosses_below'],
  ['crossed above', 'crosses_above'],
  ['crossed below', 'crosses_below'],
  ['cross above', 'crosses_above'],
  ['cross below', 'crosses_below'],
  ['is above', 'greater_than'],
  ['is below', 'less_than'],
  ['closes above', 'greater_than'],
  ['closes below', 'less_than'],
  ['close above', 'greater_than'],
  ['close below', 'less_than'],
  ['greater than', 'greater_than'],
  ['higher than', 'greater_than'],
  ['less than', 'less_than'],
  ['lower than', 'less_than'],
  ['equal to', 'equals'],
  ['equals', 'equals'],
  ['above', 'greater_than'],
  ['below', 'less_than'],
]
  .filter(([, op]) => OPERATOR_VALUES.has(op))
  .sort((a, b) => b[0].length - a[0].length);

/** Boilerplate that implies no condition of its own. Reported, never executed. */
const META_PATTERNS = [
  /all (my |the )?(written )?(entry |exit )?conditions are (satisfied|met|true)/i,
  /meets? my written rules/i,
  /respect (the )?stop.?loss/i,
  /respect (the )?take.?profit/i,
  /close the trade when my exit conditions are met/i,
  /only trade when (the )?(market|conditions)/i,
];

/** Concepts that cannot be compiled into fixed MQL5 logic without more detail. */
const UNSUPPORTED = [
  ['fibonacci', 'Fibonacci levels need exact anchors: which swing high/low and which ratios.'],
  ['harmonic', 'Harmonic patterns need a pattern definition and a tolerance value.'],
  ['elliott', 'Elliott wave counts are subjective, so they cannot be compiled into fixed logic.'],
  ['order block', 'An order block needs a precise definition of the zone, e.g. the last down candle before an up move.'],
  ['supply zone', 'A supply zone needs a precise definition, e.g. the highest high of the last 30 bars.'],
  ['demand zone', 'A demand zone needs a precise definition, e.g. the lowest low of the last 30 bars.'],
  ['divergence', 'Divergence needs two indicator pivot points defined precisely (which peaks, how far apart).'],
  ['support', 'Support needs a precise rule, e.g. "Close is below the lowest low of the last 20 bars on H1".'],
  ['resistance', 'Resistance needs a precise rule, e.g. "Close is above the highest high of the last 20 bars on H1".'],
  ['news', 'News filters need an economic calendar feed, which the EA cannot read on its own.'],
  ['sentiment', 'Sentiment data needs an external feed that is not part of MT5.'],
  ['trend line', 'A hand-drawn trend line cannot be read by an EA; describe it as a moving average or a price level instead.'],
];

const FILLERS = [
  'wait for', 'wait until', 'only when', 'only if', 'only', 'and', 'then', 'when', 'if',
  'confirm that', 'confirm', 'check that', 'make sure', 'ensure', 'i want to', 'i will',
  'open a trade', 'open', 'enter a trade', 'enter', 'go long', 'go short', 'buy', 'sell',
  'entry', 'exit', 'signal',
  'the', 'a', 'an', 'my', 'bar',
];

function stripFillers(text) {
  let s = String(text || '').trim();
  s = s.replace(/^[\s\-–•*·>]+/, '');
  s = s.replace(/^(entry|exit|buy|sell|long|short)\s*(rules?)?\s*:\s*/i, '');
  let changed = true;
  while (changed) {
    changed = false;
    for (const filler of FILLERS) {
      const re = new RegExp(`^${filler.replace(/ /g, '\\s+')}\\b\\s*`, 'i');
      if (re.test(s)) {
        s = s.replace(re, '');
        changed = true;
      }
    }
  }
  return s.trim();
}

/** "50 EMA" and "EMA 50" both become "EMA(50)" so conditions compare reliably. */
function normalizeIndicatorText(text) {
  return String(text || '')
    .replace(/\b(\d+(?:\.\d+)?)\s*(ema|sma|wma|smma|rsi|atr|adx|cci)\b/gi, (_m, n, name) => `${name.toUpperCase()}(${n})`)
    .replace(/\b(ema|sma|wma|smma|rsi|atr|adx|cci)\s+(\d+(?:\.\d+)?)\b/gi, (_m, name, n) => `${name.toUpperCase()}(${n})`);
}

function unsupportedHint(text) {
  const lower = String(text || '').toLowerCase();
  const hit = UNSUPPORTED.find(([needle]) => lower.includes(needle));
  return hit ? hit[1] : null;
}

/**
 * Classify one side of a comparison. Returns the executable value when the
 * side is understood, or an explicit reason when it is not.
 */
function classifySide(raw) {
  const cleaned = String(raw || '')
    .replace(/[.,;:!?]+$/g, '')
    .replace(/\s+(on|in|at|the)$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return { type: 'empty' };

  const asPrice = PRICE_ALIASES[cleaned.toLowerCase()];
  if (asPrice) {
    return { type: 'price', value: asPrice, assumed: ASSUMED_PRICE_ALIASES.has(cleaned.toLowerCase()) };
  }

  const stripped = stripFillers(cleaned);
  if (!stripped) return { type: 'empty' };

  const price = PRICE_ALIASES[stripped.toLowerCase()];
  if (price) {
    return { type: 'price', value: price, assumed: ASSUMED_PRICE_ALIASES.has(stripped.toLowerCase()) };
  }

  const indicator = /^([a-z]+)\s*\(\s*([\d.]+)?\s*\)$/i.exec(stripped);
  if (indicator) {
    const name = indicator[1].toUpperCase();
    const period = indicator[2] || '';
    return { type: 'indicator', value: period ? `${name}(${period})` : name };
  }

  if (/^-?\d+(?:\.\d+)?$/.test(stripped)) return { type: 'number', value: stripped };

  const hint = unsupportedHint(stripped);
  if (hint) return { type: 'unsupported', raw: stripped, hint };

  return { type: 'unknown', raw: stripped };
}

function mql5Side(side, timeframe) {
  const period = timeframe ? `PERIOD_${timeframe}` : 'PERIOD_CURRENT';
  if (side.type === 'price') {
    const call = { Close: 'iClose', Open: 'iOpen', High: 'iHigh', Low: 'iLow' }[side.value];
    if (call) return `${call}(_Symbol, ${period}, 0)`;
    return `SymbolInfoDouble(_Symbol, SYMBOL_${side.value.toUpperCase()})`;
  }
  if (side.type === 'number') return side.value;
  if (side.type === 'indicator') {
    const parsed = /^([A-Z]+)\(?([\d.]*)\)?$/.exec(side.value) || [];
    const name = parsed[1];
    const periodArg = parsed[2];
    if (name === 'EMA' || name === 'SMA' || name === 'WMA') {
      return `iMA(_Symbol, ${period}, ${periodArg}, 0, MODE_${name}, PRICE_CLOSE, 0)`;
    }
    if (name === 'RSI') return `iRSI(_Symbol, ${period}, ${periodArg}, PRICE_CLOSE, 0)`;
    if (name === 'ATR') return `iATR(_Symbol, ${period}, ${periodArg})`;
    return `/* ${side.value}: needs a custom MQL5 call */ 0.0`;
  }
  return '0.0';
}

const MQL5_OPERATOR = {
  crosses_above: '>',
  crosses_below: '<',
  greater_than: '>',
  less_than: '<',
  greater_or_equal: '>=',
  less_or_equal: '<=',
  equals: '==',
};

function mql5Preview(condition, left, right) {
  const op = MQL5_OPERATOR[condition.operator] || '>';
  const expr = `${mql5Side(left, condition.timeframe)} ${op} ${mql5Side(right, condition.timeframe)}`;
  if (condition.operator === 'crosses_above' || condition.operator === 'crosses_below') {
    const swap = condition.operator === 'crosses_above' ? '<=' : '>=';
    return `// previous bar: ${mql5Side(left, condition.timeframe)} ${swap} ${mql5Side(right, condition.timeframe)}\n// current bar:  ${expr}`;
  }
  return expr;
}

/** One written line -> one reported rule, with an explicit status. */
export function parseRule(rawText, kind, index) {
  const text = String(rawText || '').trim();
  const rule = {
    index,
    kind,
    text,
    status: 'needs_clarification',
    explanation: '',
    question: '',
    suggestion: '',
    assumptions: [],
    condition: null,
    mql5: '',
  };

  if (META_PATTERNS.some((re) => re.test(text))) {
    rule.status = 'meta';
    rule.explanation = 'Recognised as a summary sentence. It adds no separate condition, so nothing is invented for it.';
    return rule;
  }

  const tfMatch = TIMEFRAME_RE.exec(text);
  const timeframe = tfMatch ? tfMatch[1].toUpperCase().replace('MN1', 'MN') : '';
  let body = normalizeIndicatorText(text).replace(/\b(back|again)\b/gi, ' ');
  if (tfMatch) {
    body = body.replace(new RegExp(`\\b(?:on|in|at)?\\s*(?:the\\s+)?${tfMatch[1]}\\b`, 'i'), ' ');
  }
  body = body.replace(/\b(on|in|at)\s+the\b/gi, ' ').replace(/\s+/g, ' ').trim();

  let hit = null;
  for (const [phrase, operator] of PHRASES) {
    const re = new RegExp(`\\b${phrase.replace(/ /g, '\\s+')}\\b`, 'i');
    const match = re.exec(body);
    if (match) {
      hit = { phrase, operator, index: match.index, length: match[0].length };
      break;
    }
  }

  if (!hit) {
    const hint = unsupportedHint(body);
    if (hint) {
      rule.status = 'unsupported';
      rule.explanation = `This rule uses a concept MQL5 cannot evaluate as written: ${hint}`;
      rule.suggestion = 'Rewrite it with a price, indicator and comparison the EA can compute on every tick.';
      return rule;
    }
    if (/trend/i.test(body)) {
      rule.question = 'Which indicator or price action defines the trend? For example: "Close is above EMA(200) on H1".';
      rule.suggestion = 'Close is above EMA(200) on H1';
      rule.explanation = 'A trend instruction without a measurable definition cannot be executed.';
      return rule;
    }
    rule.question = 'I could not find a comparison in this rule. What exactly should be compared, and to what?';
    rule.suggestion = 'Close is above EMA(50) on M15';
    rule.explanation = 'No measurable comparison (above, below, crosses, greater than) was found in this line.';
    return rule;
  }

  const leftRaw = body.slice(0, hit.index);
  const rightRaw = body.slice(hit.index + hit.length);
  const left = classifySide(leftRaw);
  const right = classifySide(rightRaw);

  if (right.type === 'empty') {
    rule.question = `"${hit.phrase}" needs something on the right side. Compared with what?`;
    rule.suggestion = `${text.trim()} EMA(50)`.replace(/\s+/g, ' ');
    rule.explanation = 'The comparison target is missing, so the rule cannot be executed.';
    return rule;
  }

  if (left.type === 'unsupported' || right.type === 'unsupported') {
    const side = left.type === 'unsupported' ? left : right;
    rule.status = 'unsupported';
    rule.explanation = `This rule uses a concept MQL5 cannot evaluate as written: ${side.hint}`;
    rule.suggestion = 'Rewrite it with a price, indicator and comparison the EA can compute on every tick.';
    return rule;
  }

  if (left.type === 'unknown' || right.type === 'unknown') {
    const side = left.type === 'unknown' ? left : right;
    rule.question = `"${side.raw}" is not a price, number or indicator I can evaluate. Which should it be?`;
    rule.suggestion = 'Use Close, Open, High, Low, Bid, Ask, a number, or an indicator such as EMA(50).';
    rule.explanation = 'I understood the comparison but not one of the values being compared.';
    return rule;
  }

  if (left.type === 'empty') {
    rule.assumptions.push('The missing subject is read as the candle Close. Change it if you meant Open, High or Low.');
    left.type = 'price';
    left.value = 'Close';
  }
  if (left.assumed || right.assumed) {
    rule.assumptions.push('"Price" is read as the candle Close. Say Open, High or Low if you meant something else.');
  }

  const condition = {
    left: left.value,
    operator: hit.operator,
    right: right.value,
    timeframe,
  };

  rule.status = 'interpreted';
  rule.condition = condition;
  rule.explanation = `${kind === 'entry' ? 'Entry' : 'Exit'} when ${condition.left} ${operatorLabel(condition.operator)} ${condition.right}${timeframe ? ` on ${timeframe}` : ''}.`;
  if (!timeframe) {
    rule.assumptions.push('No timeframe was written in this rule; it will use the strategy timeframe unless you add one.');
  }
  rule.mql5 = mql5Preview(condition, left, right);
  return rule;
}

function splitRuleLines(text) {
  return String(text || '')
    .split(/\r?\n|(?<=[.!?])\s+/)
    .map((line) => line.trim())
    .filter(Boolean);
}

/** "Close is above EMA(50) and RSI(14) is above 55" becomes two rules. */
function splitCompound(line) {
  const parts = line.split(/\s+and\s+/i);
  if (parts.length < 2) return [line];
  const looksLikeComparison = (part) =>
    PHRASES.some(([phrase]) => new RegExp(`\\b${phrase.replace(/ /g, '\\s+')}\\b`, 'i').test(part));
  if (parts.every(looksLikeComparison)) return parts.map((p) => p.trim());
  return [line];
}

function canonCondition(condition) {
  return {
    left: String(condition.left || '').trim().toLowerCase(),
    operator: String(condition.operator || ''),
    right: String(condition.right || '').trim().toLowerCase(),
    timeframe: String(condition.timeframe || '').trim().toUpperCase(),
  };
}

function sameCondition(a, b) {
  const ca = canonCondition(a);
  const cb = canonCondition(b);
  return (
    ca.left === cb.left &&
    ca.operator === cb.operator &&
    ca.right === cb.right &&
    (!ca.timeframe || !cb.timeframe || ca.timeframe === cb.timeframe)
  );
}

const OPPOSITE_PAIRS = [
  ['crosses_above', 'crosses_below'],
  ['greater_than', 'less_than'],
  ['greater_or_equal', 'less_or_equal'],
];

function areOpposites(a, b) {
  return OPPOSITE_PAIRS.some(([x, y]) => (a === x && b === y) || (a === y && b === x));
}

function normalizeText(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/\s+/g, ' '))
    .filter(Boolean)
    .join('\n');
}

/**
 * A fingerprint of everything that changes trading behaviour. Approval is
 * stored against this value, so any edit silently revokes it.
 */
export function fingerprintOf(strategy) {
  const s = strategy || {};
  const canonical = {
    name: String(s.name || ''),
    symbol: String(s.symbol || ''),
    direction: String(s.direction || ''),
    timeframes: [...(s.timeframes || [])].map(String).sort(),
    indicators: [...(s.indicators || [])].map((i) => String(i).trim().toUpperCase()).sort(),
    entryRulesText: normalizeText(s.entryRulesText),
    exitRulesText: normalizeText(s.exitRulesText),
    // The free-text rulebook is part of the strategy, so editing it revokes approval too.
    rulebookText: normalizeText(s.rulebookText),
    entryConditions: (s.entryConditions || []).map(canonCondition),
    exitConditions: (s.exitConditions || []).map(canonCondition),
    stopLoss: { mode: s.stopLoss?.mode || '', value: s.stopLoss?.value ?? '' },
    takeProfit: { mode: s.takeProfit?.mode || '', value: s.takeProfit?.value ?? '' },
  };
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export function isApproved(strategy) {
  const approval = strategy?.approval;
  return Boolean(approval?.approved && approval.fingerprint && approval.fingerprint === fingerprintOf(strategy));
}

/** Interpret every written rule and cross-check it against the structured conditions. */
export function interpretStrategy(strategy) {
  const s = strategy || {};
  const rules = [];

  for (const kind of ['entry', 'exit']) {
    const field = kind === 'entry' ? 'entryRulesText' : 'exitRulesText';
    for (const line of splitRuleLines(s[field])) {
      for (const part of splitCompound(line)) {
        rules.push(parseRule(part, kind, rules.length));
      }
    }
  }

  const conditions = [
    ...(s.entryConditions || []).map((c, i) => ({ ...c, kind: 'entry', index: i })),
    ...(s.exitConditions || []).map((c, i) => ({ ...c, kind: 'exit', index: i })),
  ];

  const issues = [];
  const interpreted = rules.filter((rule) => rule.status === 'interpreted');
  const matchedConditions = new Set();

  for (const rule of interpreted) {
    const match = conditions.find((condition) => condition.kind === rule.kind && sameCondition(condition, rule.condition));
    if (match) {
      matchedConditions.add(`${match.kind}:${match.index}`);
      rule.conditionRef = { kind: match.kind, index: match.index };
    } else {
      rule.conditionRef = null;
      issues.push({
        severity: 'warning',
        code: 'rule_not_in_conditions',
        ruleIndex: rule.index,
        message: `Rule ${rule.index + 1} is understood but is not one of your structured ${rule.kind} conditions, so the EA will not execute it yet. Add it in section ${rule.kind === 'entry' ? '4' : '5'}.`,
      });
    }
  }

  for (const condition of conditions) {
    if (!matchedConditions.has(`${condition.kind}:${condition.index}`)) {
      issues.push({
        severity: 'warning',
        code: 'condition_without_rule',
        kind: condition.kind,
        conditionIndex: condition.index,
        message: `Your ${condition.kind} condition "${condition.left} ${condition.operator} ${condition.right}" has no matching written rule. Either describe it in your rules or remove it.`,
      });
    }
  }

  for (let i = 0; i < interpreted.length; i += 1) {
    for (let j = i + 1; j < interpreted.length; j += 1) {
      const a = interpreted[i];
      const b = interpreted[j];
      if (a.kind !== b.kind) continue;
      const same = sameCondition(a.condition, b.condition);
      const sameSubject =
        canonCondition(a.condition).left === canonCondition(b.condition).left &&
        canonCondition(a.condition).right === canonCondition(b.condition).right;
      if (sameSubject && areOpposites(a.condition.operator, b.condition.operator)) {
        issues.push({
          severity: 'blocking',
          code: 'contradiction',
          ruleIndex: b.index,
          message: `Rule ${a.index + 1} and rule ${b.index + 1} contradict each other: the same comparison points both ways. Decide which one is correct.`,
        });
      } else if (same) {
        issues.push({
          severity: 'warning',
          code: 'duplicate_rule',
          ruleIndex: b.index,
          message: `Rule ${b.index + 1} repeats rule ${a.index + 1}. Remove one to keep the strategy clear.`,
        });
      }
    }
  }

  const knownIndicators = new Set((s.indicators || []).map((i) => String(i).trim().toUpperCase()));
  for (const rule of interpreted) {
    for (const side of [rule.condition.left, rule.condition.right]) {
      const upper = String(side).toUpperCase();
      if (/^[A-Z]+\(\d+\)$/.test(upper) && !knownIndicators.has(upper)) {
        issues.push({
          severity: 'warning',
          code: 'indicator_not_listed',
          ruleIndex: rule.index,
          message: `Rule ${rule.index + 1} uses ${side}, which is not in your indicator list. Add it in section 2 so the EA has its parameters.`,
        });
      }
    }
  }

  for (const rule of rules) {
    if (rule.status === 'needs_clarification') {
      issues.push({
        severity: 'blocking',
        code: 'needs_clarification',
        ruleIndex: rule.index,
        message: `Rule ${rule.index + 1} needs your clarification: ${rule.question}`,
      });
    } else if (rule.status === 'unsupported') {
      issues.push({
        severity: 'blocking',
        code: 'unsupported_rule',
        ruleIndex: rule.index,
        message: `Rule ${rule.index + 1} cannot be converted to MQL5 logic: ${rule.explanation}`,
      });
    }
  }

  const blocking = issues.filter((issue) => issue.severity === 'blocking').length;
  const counts = {
    total: rules.length,
    interpreted: interpreted.length,
    meta: rules.filter((rule) => rule.status === 'meta').length,
    needsClarification: rules.filter((rule) => rule.status === 'needs_clarification').length,
    unsupported: rules.filter((rule) => rule.status === 'unsupported').length,
    warnings: issues.filter((issue) => issue.severity === 'warning').length,
    blocking,
  };

  const readyForApproval = blocking === 0 && interpreted.length > 0;

  let summary;
  if (!rules.length) {
    summary = 'No written rules yet. Describe your entry and exit rules in plain English, then interpret them.';
  } else if (blocking > 0) {
    summary = `${interpreted.length} of ${rules.length} rules understood. ${blocking} need your clarification before this strategy can be approved.`;
  } else if (interpreted.length === 0) {
    summary = 'No rule could be turned into an executable condition yet.';
  } else {
    summary = `All ${interpreted.length} executable rules were understood and can be reviewed for approval.`;
  }

  return {
    fingerprint: fingerprintOf(s),
    generatedAt: new Date().toISOString(),
    rules,
    issues,
    counts,
    readyForApproval,
    summary,
  };
}
