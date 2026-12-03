/**
 * "My Strategy" - the free-text rulebook.
 *
 * The trader writes the whole strategy in their own words, in one box. This
 * module reads it section by section and reports how each line was understood.
 *
 * Deliberate rules, matching the interpreter:
 *   - Nothing is invented. A line without a measurable comparison becomes a
 *     question, never a guess.
 *   - Nothing is silently dropped. Every written line is reported.
 *   - A comparison written outside a section is reported as unassigned, because
 *     guessing whether it is a buy or a sell rule would change behaviour.
 */

import { PRICE_SOURCES, TIMEFRAMES } from './strategy.js';
import { parseRule } from './interpreter.js';

const SECTION_DEFS = [
  {
    key: 'trend',
    label: 'Market trend',
    patterns: [/^(market\s+)?trend\b/i, /^direction\b/i, /^bias\b/i, /^market\s+(structure|condition)s?\b/i],
  },
  { key: 'buy', label: 'Buy entry', patterns: [/^buy\b/i, /^long\b/i] },
  { key: 'sell', label: 'Sell entry', patterns: [/^sell\b/i, /^short\b/i] },
  {
    key: 'exit',
    label: 'Exit',
    patterns: [/^exit\b/i, /^close\s+(the\s+)?(trade|position)\b/i, /^close\s*:/i, /^take\s+profit\s+when\b/i],
  },
  { key: 'indicators', label: 'Indicators', patterns: [/^indicators?\b/i, /^tools?\b/i, /^studies\b/i] },
  {
    key: 'timeframes',
    label: 'Timeframes',
    patterns: [/^time\s*frames?\b/i, /^timeframe\b/i, /^periods?\b/i, /^charts?\b/i],
  },
  { key: 'stopLoss', label: 'Stop-loss', patterns: [/^stop[\s-]*loss\b/i, /^sl\b/i] },
  { key: 'takeProfit', label: 'Take-profit', patterns: [/^take[\s-]*profit\b/i, /^tp\b/i] },
];

const CONDITION_SECTIONS = ['trend', 'buy', 'sell', 'exit'];

const TF_WORDS = [
  [/\b(?:1|one)\s*(?:minute|min)s?\b/i, 'M1'],
  [/\b(?:5|five)\s*(?:minute|min)s?\b/i, 'M5'],
  [/\b(?:15|fifteen)\s*(?:minute|min)s?\b/i, 'M15'],
  [/\b(?:30|thirty)\s*(?:minute|min)s?\b/i, 'M30'],
  [/\b(?:1|one)\s*hour\b|\bhourly\b/i, 'H1'],
  [/\b(?:4|four)\s*hours?\b/i, 'H4'],
  [/\bdaily\b|\bper day\b/i, 'D1'],
  [/\bweekly\b/i, 'W1'],
];

const INDICATOR_WORDS = [
  [/\bmacd\b/i, 'MACD'],
  [/\bbollinger\b/i, 'Bollinger Bands'],
  [/\bstochastic\b/i, 'Stochastic'],
  [/\badx\b/i, 'ADX'],
  [/\bcci\b/i, 'CCI'],
  [/\bvolume\b/i, 'Volume'],
  [/\bmoving average\b/i, 'Moving average'],
  [/\bsupport\b/i, 'Support'],
  [/\bresistance\b/i, 'Resistance'],
];

/** "50 EMA" and "EMA 50" both become "EMA(50)" so detection is stable. */
function normalizeIndicatorText(text) {
  return String(text || '')
    .replace(/\b(\d+(?:\.\d+)?)\s*(ema|sma|wma|smma|rsi|atr|adx|cci)\b/gi, (_m, n, name) => `${name.toUpperCase()}(${n})`)
    .replace(/\b(ema|sma|wma|smma|rsi|atr|adx|cci)\s+(\d+(?:\.\d+)?)\b/gi, (_m, name, n) => `${name.toUpperCase()}(${n})`);
}

function matchSection(heading) {
  const cleaned = String(heading || '').trim().replace(/[:\-–]+$/, '').trim();
  for (const section of SECTION_DEFS) {
    if (section.patterns.some((re) => re.test(cleaned))) return section.key;
  }
  return null;
}

/** "Buy entry: close above EMA(50)" -> { key: 'buy', rest: 'close above EMA(50)' }. */
function splitHeading(line) {
  const explicit = /^([A-Za-z][A-Za-z\s/-]{0,28}?)\s*:\s*(.*)$/.exec(line);
  if (explicit) {
    const key = matchSection(explicit[1]);
    if (key) return { key, rest: explicit[2].trim() };
  }

  for (const section of SECTION_DEFS) {
    for (const pattern of section.patterns) {
      const match = pattern.exec(line);
      if (!match) continue;
      let rest = line.slice(match[0].length);
      // "Buy entry conditions: ..." -> drop the label words, keep the rule.
      let changed = true;
      while (changed) {
        changed = false;
        const stripped = rest.replace(/^\s*:?\s*(rules?|conditions?|entry|entries|setup|signal|when|if|only)\b\s*:?\s*/i, '');
        if (stripped !== rest) {
          rest = stripped;
          changed = true;
        }
      }
      return { key: section.key, rest: rest.trim() };
    }
  }
  return null;
}

function extractIndicators(text) {
  const found = [];
  const normalized = normalizeIndicatorText(text);
  const re = /\b([A-Z]{2,5})\((\d+)\)/g;
  let match;
  while ((match = re.exec(normalized)) !== null) {
    found.push(`${match[1]}(${match[2]})`);
  }
  for (const [pattern, label] of INDICATOR_WORDS) {
    if (pattern.test(text)) found.push(label);
  }
  return [...new Set(found)];
}

function extractTimeframes(text) {
  const found = [];
  const re = /\b(M1|M5|M15|M30|H1|H4|D1|W1)\b/g;
  let match;
  while ((match = re.exec(text)) !== null) found.push(match[1].toUpperCase());
  for (const [pattern, label] of TF_WORDS) {
    if (pattern.test(text)) found.push(label);
  }
  return [...new Set(found.filter((tf) => TIMEFRAMES.includes(tf)))];
}

/** Stop-loss / take-profit line -> a limit rule, or an explicit question. */
function parseLimitLine(text, kind) {
  const label = kind === 'stopLoss' ? 'stop-loss' : 'take-profit';
  const example = kind === 'stopLoss' ? 'Stop loss: 300 points' : 'Take profit: 600 points';

  if (/\b\d+\s*:\s*\d+\b/.test(text)) {
    return {
      status: 'needs_clarification',
      text,
      explanation: `A risk:reward ratio cannot be turned into a ${label} price without a stop-loss distance.`,
      question: `Which price distance should the ${label} use? A ratio alone is not executable.`,
      suggestion: example,
      limit: null,
    };
  }

  const numberMatch = /(-?\d+(?:[.,]\d+)?)/.exec(text);
  if (!numberMatch) {
    return {
      status: 'needs_clarification',
      text,
      explanation: `No ${label} size was written.`,
      question: `How far from entry is your ${label}? Give points, an ATR multiple or a percentage.`,
      suggestion: example,
      limit: null,
    };
  }

  const value = Number(numberMatch[1].replace(',', '.'));
  if (!(value > 0)) {
    return {
      status: 'needs_clarification',
      text,
      explanation: `The ${label} size must be greater than zero.`,
      question: `What is the ${label} size?`,
      suggestion: example,
      limit: null,
    };
  }

  if (/\batr\b/i.test(text)) {
    return {
      status: 'interpreted',
      text,
      explanation: `${kind === 'stopLoss' ? 'Stop-loss' : 'Take-profit'} at ${value} x ATR(14) from entry.`,
      question: '',
      suggestion: '',
      limit: { mode: 'atr', value },
    };
  }
  if (/%|percent/i.test(text)) {
    return {
      status: 'interpreted',
      text,
      explanation: `${kind === 'stopLoss' ? 'Stop-loss' : 'Take-profit'} at ${value}% of the entry price.`,
      question: '',
      suggestion: '',
      limit: { mode: 'percent', value },
    };
  }
  if (/\bpoints?\b|\bpips?\b/i.test(text)) {
    return {
      status: 'interpreted',
      text,
      explanation: `${kind === 'stopLoss' ? 'Stop-loss' : 'Take-profit'} ${value} points from entry.`,
      question: '',
      suggestion: '',
      limit: { mode: 'points', value },
    };
  }
  return {
    status: 'needs_clarification',
    text,
    explanation: `I read the number ${value} but not the unit.`,
    question: `Is ${value} points, an ATR multiple or a percentage?`,
    suggestion: example,
    limit: null,
  };
}

function conditionKey(condition) {
  return [condition.left, condition.operator, condition.right, condition.timeframe].join('|').toLowerCase();
}

function dedupe(conditions) {
  const seen = new Set();
  const out = [];
  for (const condition of conditions) {
    const key = conditionKey(condition);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(condition);
  }
  return out;
}

/**
 * Read a written strategy and explain how each line is understood.
 *
 * @param {string} text the whole strategy, written in the trader's own words
 * @param {object} strategy the saved strategy, used only for context
 */
export function analyzeRulebook(text, strategy = {}) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^[\s\-–•*·>]+/, '').trim())
    .filter(Boolean);

  const sections = {};
  for (const section of SECTION_DEFS) sections[section.key] = [];

  const rules = [];
  const indicators = new Set();
  const timeframes = new Set();
  let stopLoss = null;
  let takeProfit = null;
  let currentSection = null;

  const pushRule = (rule) => {
    rules.push(rule);
    if (rule.section && sections[rule.section]) sections[rule.section].push(rule);
    else if (rule.section === 'unassigned') sections.unassigned = sections.unassigned || [];
  };

  const handleContent = (sectionKey, content) => {
    const ruleText = String(content || '').trim();
    if (!ruleText) return;

    if (sectionKey === 'indicators') {
      for (const indicator of extractIndicators(ruleText)) indicators.add(indicator);
      return;
    }
    if (sectionKey === 'timeframes') {
      for (const tf of extractTimeframes(ruleText)) timeframes.add(tf);
      return;
    }
    if (sectionKey === 'stopLoss' || sectionKey === 'takeProfit') {
      const parsed = parseLimitLine(ruleText, sectionKey);
      if (sectionKey === 'stopLoss') stopLoss = parsed;
      else takeProfit = parsed;
      pushRule({
        index: rules.length,
        kind: sectionKey,
        section: sectionKey,
        text: ruleText,
        status: parsed.status,
        explanation: parsed.explanation,
        question: parsed.question,
        suggestion: parsed.suggestion,
        assumptions: [],
        condition: null,
        mql5: '',
      });
      return;
    }

    const kind = sectionKey === 'exit' ? 'exit' : 'entry';
    const parsed = parseRule(ruleText, kind, rules.length);
    const rule = { ...parsed, section: sectionKey || 'unassigned' };

    if (!sectionKey && parsed.status === 'interpreted') {
      // A measurable rule with no heading: do not guess which section it is.
      rule.status = 'needs_clarification';
      rule.condition = null;
      rule.mql5 = '';
      rule.explanation = 'I understood the comparison but not which section it belongs to.';
      rule.question = 'Which section does this rule belong to: trend, buy, sell or exit?';
      rule.suggestion = `Put it under a heading, for example "Buy when ${ruleText.toLowerCase()}".`;
    } else if (!sectionKey && parsed.status !== 'meta') {
      rule.question = rule.question || 'Which section does this rule belong to: trend, buy, sell or exit?';
    }
    pushRule(rule);
  };

  for (const line of lines) {
    const metaProbe = parseRule(line, 'entry', rules.length);
    if (metaProbe.status === 'meta') {
      pushRule({ ...metaProbe, section: currentSection || 'general' });
      continue;
    }

    const heading = splitHeading(line);
    if (heading) {
      currentSection = heading.key;
      if (heading.rest) handleContent(heading.key, heading.rest);
      continue;
    }

    handleContent(currentSection, line);
  }

  const understood = rules.filter((rule) => rule.status === 'interpreted' && rule.condition);
  const needsClarification = rules.filter((rule) => rule.status === 'needs_clarification');
  const unsupported = rules.filter((rule) => rule.status === 'unsupported');

  const plan = {
    trend: dedupe(understood.filter((r) => r.section === 'trend').map((r) => r.condition)),
    buy: dedupe(understood.filter((r) => r.section === 'buy').map((r) => r.condition)),
    sell: dedupe(understood.filter((r) => r.section === 'sell').map((r) => r.condition)),
    exit: dedupe(understood.filter((r) => r.section === 'exit').map((r) => r.condition)),
    stopLoss: stopLoss?.limit ?? null,
    takeProfit: takeProfit?.limit ?? null,
    timeframes: [...timeframes],
  };

  const supportedIndicators = [];
  const unsupportedIndicators = [];
  for (const indicator of indicators) {
    const upper = indicator.toUpperCase();
    const known = PRICE_SOURCES.some((source) => source.toUpperCase() === upper);
    if (known) supportedIndicators.push(indicator);
    else unsupportedIndicators.push(indicator);
  }

  const missing = [];
  const hasSection = (key) => (sections[key] || []).some((rule) => rule.status === 'interpreted');

  if (!hasSection('trend')) {
    missing.push('No market-trend condition. Add a line such as "Trend: Close is above EMA(200) on H1".');
  }
  if (!hasSection('buy')) {
    missing.push('No buy entry rule. Add a line such as "Buy when Close crosses above EMA(50) on M15".');
  }
  if (!hasSection('sell')) {
    missing.push('No sell entry rule. If you only ever buy, set the direction to "Buy only" so the EA never sells.');
  }
  if (!hasSection('exit') && !plan.stopLoss && !plan.takeProfit) {
    missing.push('No exit rule, stop-loss or take-profit. The EA would not know when to close a trade.');
  }
  if (!plan.stopLoss) {
    missing.push('No stop-loss written. Add "Stop loss: 300 points", "Stop loss: 1.5 ATR" or "Stop loss: 1%".');
  }
  if (!plan.takeProfit) {
    missing.push('No take-profit written. Add "Take profit: 600 points" or leave it out on purpose and rely on your exit rule.');
  }
  if (timeframes.size === 0) {
    missing.push('No timeframe written. Add "Timeframes: M15 and H1" so the EA knows which charts to read.');
  }
  if (indicators.size === 0) {
    missing.push('No indicators listed. Add "Indicators: EMA(50), RSI(14)".');
  }
  for (const indicator of unsupportedIndicators) {
    missing.push(`"${indicator}" is not one of the EA's supported indicators. Rewrite that rule with a price, EMA, SMA, RSI, ATR, MACD or Bollinger value.`);
  }

  const blockingInEntries = needsClarification.filter((rule) =>
    ['trend', 'buy', 'sell', 'unassigned', undefined, null].includes(rule.section),
  );
  const hasEntrySide = plan.buy.length > 0 || plan.sell.length > 0;
  const hasExit = plan.exit.length > 0 || Boolean(plan.stopLoss) || Boolean(plan.takeProfit);
  const readyForPaperTest =
    hasEntrySide &&
    hasExit &&
    timeframes.size > 0 &&
    blockingInEntries.length === 0 &&
    unsupported.length === 0 &&
    unsupportedIndicators.length === 0;

  const counts = {
    total: rules.length,
    understood: understood.length,
    needsClarification: needsClarification.length,
    unsupported: unsupported.length,
    meta: rules.filter((rule) => rule.status === 'meta').length,
  };

  let summary;
  if (rules.length === 0) {
    summary = 'Nothing written yet. Describe your trend, buy, sell and exit rules, then press "Analyze my rules".';
  } else if (counts.needsClarification > 0 || counts.unsupported > 0) {
    summary = `${counts.understood} of ${counts.total} lines understood. ${counts.needsClarification + counts.unsupported} need your input before this strategy can be tested.`;
  } else if (counts.understood === 0) {
    summary = 'I could not turn any line into an executable condition yet.';
  } else {
    summary = `All ${counts.understood} executable rules were understood. Review them below before you test.`;
  }

  const questions = needsClarification.map((rule) => ({
    section: rule.section,
    text: rule.text,
    question: rule.question,
    suggestion: rule.suggestion,
  }));

  return {
    generatedAt: new Date().toISOString(),
    strategyName: strategy?.name || '',
    summary,
    counts,
    sections: SECTION_DEFS.map((section) => ({
      key: section.key,
      label: section.label,
      present: (sections[section.key] || []).length > 0,
      rules: sections[section.key] || [],
    })),
    rules,
    plan,
    indicators: { detected: [...indicators], supported: supportedIndicators, unsupported: unsupportedIndicators },
    timeframes: { detected: [...timeframes] },
    limits: { stopLoss, takeProfit },
    missing,
    questions,
    readyForPaperTest,
    disclaimers: [
      'Only lines you wrote are used. Nothing is added for you.',
      'A practice run checks that your rules execute as written; it is not a forecast of future profit.',
    ],
  };
}

/** Structured conditions that are safe to copy into the strategy. */
export function understoodConditions(analysis) {
  const plan = analysis?.plan || {};
  return {
    entry: dedupe([...(plan.trend || []), ...(plan.buy || []), ...(plan.sell || [])]),
    exit: dedupe(plan.exit || []),
    timeframes: plan.timeframes || [],
    stopLoss: plan.stopLoss || null,
    takeProfit: plan.takeProfit || null,
  };
}
