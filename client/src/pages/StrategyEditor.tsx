import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import {
  Card,
  Field,
  Notice,
  PageHeader,
  StrategyBadges,
  Toggle,
  directionLabel,
  formatDate,
} from '../components/ui';
import type {
  ApiError,
  Condition,
  Direction,
  Interpretation,
  LimitMode,
  LimitRule,
  Meta,
  Readiness,
  RiskSettings,
  RuleStatus,
  Strategy,
  ValidationIssue,
} from '../types';

interface Draft {
  name: string;
  description: string;
  symbol: string;
  direction: Direction;
  timeframes: string[];
  indicators: string[];
  entryRulesText: string;
  exitRulesText: string;
  entryConditions: Condition[];
  exitConditions: Condition[];
  stopLoss: LimitRule;
  takeProfit: LimitRule;
  risk: RiskSettings;
}

function uid(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

const RULE_STATUS: Record<RuleStatus, string> = {
  interpreted: 'Understood',
  needs_clarification: 'Needs your answer',
  unsupported: 'Cannot compile',
  meta: 'Note only',
};

function newCondition(): Condition {
  return { id: uid('cond'), left: '', operator: '', right: '', timeframe: '', note: '' };
}

function emptyDraft(meta: Meta | null): Draft {
  return {
    name: '',
    description: '',
    symbol: meta?.defaults.symbol ?? 'Volatility 75 Index',
    direction: meta?.defaults.direction ?? 'both',
    timeframes: [],
    indicators: [],
    entryRulesText: '',
    exitRulesText: '',
    entryConditions: [],
    exitConditions: [],
    stopLoss: { mode: 'none', value: 0, note: '' },
    takeProfit: { mode: 'none', value: 0, note: '' },
    risk: { riskPerTradePercent: 1, maxDailyLossPercent: 3, maxTradesPerDay: 3, maxOpenPositions: 1 },
  };
}

function toDraft(strategy: Strategy): Draft {
  return {
    name: strategy.name,
    description: strategy.description,
    symbol: strategy.symbol,
    direction: strategy.direction,
    timeframes: [...strategy.timeframes],
    indicators: [...strategy.indicators],
    entryRulesText: strategy.entryRulesText,
    exitRulesText: strategy.exitRulesText,
    entryConditions: strategy.entryConditions.map((c) => ({ ...c })),
    exitConditions: strategy.exitConditions.map((c) => ({ ...c })),
    stopLoss: { ...strategy.stopLoss },
    takeProfit: { ...strategy.takeProfit },
    risk: { ...strategy.risk },
  };
}

function localChecklist(draft: Draft) {
  return [
    { label: 'Strategy has a name', done: draft.name.trim().length >= 2 },
    { label: 'Trading symbol selected', done: draft.symbol.trim().length > 0 },
    { label: 'At least one timeframe selected', done: draft.timeframes.length > 0 },
    { label: 'Indicators listed', done: draft.indicators.length > 0 },
    { label: 'Entry rules written in plain English', done: draft.entryRulesText.trim().length > 0 },
    {
      label: 'At least one structured entry condition',
      done: draft.entryConditions.some((c) => c.left && c.operator),
    },
    {
      label: 'Exit defined (condition, stop-loss or take-profit)',
      done:
        draft.exitConditions.some((c) => c.left && c.operator) ||
        draft.stopLoss.mode !== 'none' ||
        draft.takeProfit.mode !== 'none',
    },
  ];
}

function ConditionRows({
  kind,
  conditions,
  meta,
  onChange,
}: {
  kind: 'entry' | 'exit';
  conditions: Condition[];
  meta: Meta;
  onChange: (next: Condition[]) => void;
}) {
  const sources = useMemo(
    () => [
      ...new Set([
        ...meta.priceSources,
        'EMA(50)',
        'EMA(200)',
        'SMA(20)',
        'RSI(14)',
        'ATR(14)',
        'MACD line',
        'Signal line',
      ]),
    ],
    [meta],
  );

  function update(index: number, patch: Partial<Condition>) {
    onChange(conditions.map((condition, i) => (i === index ? { ...condition, ...patch } : condition)));
  }

  return (
    <div className="condition-list">
      {conditions.length === 0 ? (
        <div className="empty-state">
          No {kind} conditions yet. Add one for every rule the EA must check.
        </div>
      ) : null}
      {conditions.map((condition, index) => {
        const operator = meta.operators.find((op) => op.value === condition.operator);
        const needsValue = operator?.needsValue ?? true;
        return (
          <div className="condition" key={condition.id}>
            <input
              list={`sources-${kind}`}
              placeholder={kind === 'entry' ? 'Close / EMA(50) / RSI(14)' : 'Close / EMA(50)'}
              aria-label={`${kind} condition ${index + 1} left side`}
              value={condition.left}
              onChange={(event) => update(index, { left: event.target.value })}
            />
            <select
              aria-label={`${kind} condition ${index + 1} comparison`}
              value={condition.operator}
              onChange={(event) => update(index, { operator: event.target.value })}
            >
              <option value="">Choose comparison…</option>
              {meta.operators.map((op) => (
                <option key={op.value} value={op.value}>
                  {op.label}
                </option>
              ))}
            </select>
            <input
              placeholder={needsValue ? 'Value or indicator' : 'not needed'}
              aria-label={`${kind} condition ${index + 1} right side`}
              value={condition.right}
              disabled={!needsValue}
              onChange={(event) => update(index, { right: event.target.value })}
            />
            <select
              aria-label={`${kind} condition ${index + 1} timeframe`}
              value={condition.timeframe}
              onChange={(event) => update(index, { timeframe: event.target.value })}
            >
              <option value="">TF</option>
              {meta.timeframes.map((tf) => (
                <option key={tf} value={tf}>
                  {tf}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn small danger condition-remove"
              aria-label={`Remove ${kind} condition ${index + 1}`}
              onClick={() => onChange(conditions.filter((_, i) => i !== index))}
            >
              ✕
            </button>
            <input
              className="condition-note"
              placeholder="Optional note for yourself (not sent to the EA)"
              aria-label={`${kind} condition ${index + 1} note`}
              value={condition.note}
              onChange={(event) => update(index, { note: event.target.value })}
            />
          </div>
        );
      })}
      <datalist id={`sources-${kind}`}>
        {sources.map((source) => (
          <option key={source} value={source} />
        ))}
      </datalist>
      <div className="btn-row">
        <button
          type="button"
          className="btn small"
          onClick={() => onChange([...conditions, newCondition()])}
        >
          + Add {kind} condition
        </button>
      </div>
    </div>
  );
}

export default function StrategyEditor() {
  const { id } = useParams<{ id: string }>();
  const isNew = !id;
  const navigate = useNavigate();
  const location = useLocation();
  const initialNotice = (location.state as { notice?: string } | null)?.notice ?? null;

  const [meta, setMeta] = useState<Meta | null>(null);
  const [strategy, setStrategy] = useState<Strategy | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft(null));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [activating, setActivating] = useState(false);
  const [errors, setErrors] = useState<ValidationIssue[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [interpretation, setInterpretation] = useState<Interpretation | null>(null);
  const [interpreting, setInterpreting] = useState(false);
  const [approving, setApproving] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'good' | 'bad' | 'warn' | 'info'; text: string } | null>(
    initialNotice ? { tone: 'good', text: initialNotice } : null,
  );
  const [indicatorInput, setIndicatorInput] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const metaResult = await api.meta();
      setMeta(metaResult);
      if (id) {
        const result = await api.getStrategy(id);
        setStrategy(result.strategy);
        setDraft(toDraft(result.strategy));
        setReadiness(result.readiness);
      } else {
        setStrategy(null);
        setDraft(emptyDraft(metaResult));
        setReadiness(null);
      }
      setErrors([]);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load the strategy.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const dirty = useMemo(() => {
    if (!strategy) return false;
    return JSON.stringify(toDraft(strategy)) !== JSON.stringify(draft);
  }, [draft, strategy]);

  const checklist = useMemo(() => localChecklist(draft), [draft]);
  const complete = checklist.every((item) => item.done);

  function set<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function errorFor(field: string): string | undefined {
    return errors.find((issue) => issue.field === field)?.message;
  }

  function addIndicator() {
    const value = indicatorInput.trim();
    if (!value) return;
    if (!draft.indicators.includes(value)) {
      set('indicators', [...draft.indicators, value]);
    }
    setIndicatorInput('');
  }

  async function save() {
    if (!meta) return;
    setSaving(true);
    setErrors([]);
    setWarnings([]);
    setNotice(null);
    try {
      if (isNew) {
        const result = await api.createStrategy(draft);
        navigate(`/strategies/${result.strategy.id}`, {
          replace: true,
          state: { notice: `"${result.strategy.name}" was created as a draft.` },
        });
      } else if (id) {
        const result = await api.updateStrategy(id, draft);
        setStrategy(result.strategy);
        setDraft(toDraft(result.strategy));
        setWarnings(result.warnings ?? []);
        setReadiness(result.readiness ?? null);
        setNotice({
          tone: 'good',
          text: result.versionBumped
            ? `Saved as version ${result.strategy.version}. Approval was reset because the rules changed.`
            : 'Saved. Nothing changed, so the version stayed the same.',
        });
      }
    } catch (err) {
      const apiError = err as ApiError;
      setErrors(apiError.errors ?? []);
      setNotice({ tone: 'bad', text: apiError.message });
    } finally {
      setSaving(false);
    }
  }

  const operatorLabel = (value: string) =>
    meta?.operators.find((option) => option.value === value)?.label ?? value;

  async function interpretRules() {
    if (!strategy) {
      setNotice({ tone: 'warn', text: 'Save the strategy before interpreting its rules.' });
      return;
    }
    setInterpreting(true);
    setNotice(null);
    try {
      const result = await api.interpretStrategy(strategy.id);
      setInterpretation(result.interpretation);
      setNotice({
        tone: result.interpretation.readyForApproval ? 'good' : 'warn',
        text: result.interpretation.summary,
      });
    } catch (error) {
      const apiError = error as ApiError;
      setNotice({ tone: 'bad', text: apiError.message });
    } finally {
      setInterpreting(false);
    }
  }

  async function setApproval(approve: boolean) {
    if (!strategy) return;
    setApproving(true);
    setNotice(null);
    try {
      const result = await api.approveStrategy(strategy.id, approve, interpretation?.fingerprint);
      setStrategy(result.strategy);
      if (result.interpretation) setInterpretation(result.interpretation);
      setNotice({
        tone: approve ? 'good' : 'warn',
        text: result.note ?? (approve ? 'Rules approved.' : 'Approval withdrawn.'),
      });
    } catch (error) {
      const apiError = error as ApiError;
      setNotice({ tone: 'bad', text: apiError.message });
    } finally {
      setApproving(false);
    }
  }

  async function toggleActivation() {
    if (!strategy) {
      setNotice({ tone: 'warn', text: 'Save the strategy before activating it.' });
      return;
    }
    setActivating(true);
    setErrors([]);
    setNotice(null);
    try {
      const next = strategy.status !== 'active';
      const result = await api.setActivation(strategy.id, next);
      setStrategy({ ...strategy, status: result.strategy.status });
      setNotice({
        tone: next ? 'good' : 'info',
        text: next
          ? result.note || 'Strategy activated. The EA still needs interpreter approval before trading it.'
          : 'Strategy deactivated. The EA will not receive any new signals from it.',
      });
    } catch (err) {
      const apiError = err as ApiError;
      setErrors(apiError.errors ?? []);
      setReadiness((current) => ({
        ready: false,
        missing: apiError.missing ?? current?.missing ?? [],
      }));
      setNotice({ tone: 'bad', text: apiError.message });
    } finally {
      setActivating(false);
    }
  }

  async function remove() {
    if (!strategy) return;
    if (!window.confirm(`Delete "${strategy.name}"? This cannot be undone.`)) return;
    try {
      await api.deleteStrategy(strategy.id);
      navigate('/strategies', { state: { notice: `"${strategy.name}" was deleted.` } });
    } catch (err) {
      setNotice({ tone: 'bad', text: err instanceof Error ? err.message : 'Could not delete the strategy.' });
    }
  }

  if (loading) return <div className="loading">Loading strategy editor…</div>;

  if (loadError || !meta) {
    return (
      <>
        <PageHeader title="Strategy Editor" />
        <Notice tone="bad" title="Could not open the editor.">
          {loadError} {!meta ? 'The API is not reachable. Run npm start and reload.' : null}
        </Notice>
        <div className="btn-row" style={{ marginTop: 14 }}>
          <Link className="btn" to="/strategies">
            Back to My Strategies
          </Link>
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={isNew ? 'New strategy' : draft.name || 'Untitled strategy'}
        subtitle={
          isNew
            ? 'Describe your rules, add the conditions the EA must check, then save.'
            : `Version ${strategy?.version ?? 1} · last saved ${formatDate(strategy?.updatedAt)}`
        }
        actions={
          <>
            <Link className="btn ghost" to="/strategies">
              Back
            </Link>
            <button type="button" className="btn primary" onClick={save} disabled={saving}>
              {saving ? 'Saving…' : isNew ? 'Create strategy' : 'Save changes'}
            </button>
            <button
              type="button"
              className="btn"
              onClick={toggleActivation}
              disabled={activating || isNew}
              title={isNew ? 'Save the strategy first' : undefined}
            >
              {strategy?.status === 'active' ? 'Deactivate' : 'Activate'}
            </button>
          </>
        }
      />

      {notice ? (
        <div className="section">
          <Notice tone={notice.tone}>{notice.text}</Notice>
        </div>
      ) : null}

      {errors.length > 0 ? (
        <div className="section">
          <Notice tone="bad" title="Please fix these before saving:">
            <ul>
              {errors.map((issue, index) => (
                <li key={`${issue.field}-${index}`}>{issue.message}</li>
              ))}
            </ul>
          </Notice>
        </div>
      ) : null}

      {warnings.length > 0 ? (
        <div className="section">
          <Notice tone="warn" title="Worth a look:">
            <ul>
              {warnings.map((warning, index) => (
                <li key={index}>{warning}</li>
              ))}
            </ul>
          </Notice>
        </div>
      ) : null}

      {!isNew && strategy ? (
        <div className="section">
          <div className="row">
            <StrategyBadges strategy={{ ...strategy, ...draft }} />
            {dirty ? <span className="badge warn">Unsaved changes</span> : null}
            <div className="spacer" />
            <span className="dim small">
              {directionLabel(draft.direction)} · {draft.symbol}
            </span>
          </div>
        </div>
      ) : null}

      <div className="section stack">
        <Card title="1 · Strategy identity">
          <div className="form-grid">
            <Field label="Strategy name" htmlFor="name" error={errorFor('name')} hint="For example: Reedoh Volatility Strategy">
              <input
                id="name"
                value={draft.name}
                aria-invalid={Boolean(errorFor('name'))}
                placeholder="Reedoh Volatility Strategy"
                onChange={(event) => set('name', event.target.value)}
              />
            </Field>
            <Field label="Trading symbol" htmlFor="symbol" error={errorFor('symbol')}>
              <input
                id="symbol"
                list="symbols"
                value={draft.symbol}
                aria-invalid={Boolean(errorFor('symbol'))}
                onChange={(event) => set('symbol', event.target.value)}
              />
              <datalist id="symbols">
                {meta.symbols.map((symbol) => (
                  <option key={symbol} value={symbol} />
                ))}
              </datalist>
            </Field>
            <Field label="Trade direction" htmlFor="direction">
              <select
                id="direction"
                value={draft.direction}
                onChange={(event) => set('direction', event.target.value as Direction)}
              >
                {meta.directions.map((direction) => (
                  <option key={direction.value} value={direction.value}>
                    {direction.label}
                  </option>
                ))}
              </select>
            </Field>
            <div className="span-2">
              <Field label="Description (optional)" htmlFor="description">
                <textarea
                  id="description"
                  value={draft.description}
                  placeholder="What this strategy tries to do, and when you would not trade it."
                  onChange={(event) => set('description', event.target.value)}
                />
              </Field>
            </div>
          </div>
        </Card>

        <Card title="2 · Timeframes and indicators">
          <div className="stack">
            <div>
              <div className="dim small" style={{ marginBottom: 8 }}>
                Timeframes you use
              </div>
              <div className="chip-row">
                {meta.timeframes.map((tf) => {
                  const on = draft.timeframes.includes(tf);
                  return (
                    <button
                      key={tf}
                      type="button"
                      className={`chip${on ? ' on' : ''}`}
                      aria-pressed={on}
                      onClick={() =>
                        set(
                          'timeframes',
                          on
                            ? draft.timeframes.filter((item) => item !== tf)
                            : [...draft.timeframes, tf],
                        )
                      }
                    >
                      {tf}
                    </button>
                  );
                })}
              </div>
            </div>
            <div>
              <div className="dim small" style={{ marginBottom: 8 }}>
                Indicators you use
              </div>
              <div className="chip-row" style={{ marginBottom: 10 }}>
                {draft.indicators.length === 0 ? (
                  <span className="dim small">No indicators added yet.</span>
                ) : (
                  draft.indicators.map((indicator) => (
                    <span key={indicator} className="chip on">
                      {indicator}
                      <button
                        type="button"
                        className="x"
                        aria-label={`Remove ${indicator}`}
                        onClick={() =>
                          set(
                            'indicators',
                            draft.indicators.filter((item) => item !== indicator),
                          )
                        }
                      >
                        ✕
                      </button>
                    </span>
                  ))
                )}
              </div>
              <div className="row">
                <input
                  list="indicator-suggestions"
                  placeholder="EMA(50), RSI(14), MACD…"
                  value={indicatorInput}
                  onChange={(event) => setIndicatorInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      addIndicator();
                    }
                  }}
                  style={{ maxWidth: 280 }}
                  aria-label="Add indicator"
                />
                <datalist id="indicator-suggestions">
                  {meta.priceSources.map((source) => (
                    <option key={source} value={source} />
                  ))}
                </datalist>
                <button type="button" className="btn small" onClick={addIndicator}>
                  Add indicator
                </button>
              </div>
            </div>
          </div>
        </Card>

        <Card title="3 · Entry rules">
          <div className="stack">
            <Field
              label="Entry rules in plain English"
              htmlFor="entryRules"
              hint="Write one rule per line. The Stage 2 interpreter will map each line to a structured condition and ask you to clarify anything unclear."
            >
              <textarea
                id="entryRules"
                value={draft.entryRulesText}
                placeholder={'Identify the market trend.\nWait for my specified entry conditions.\nConfirm that the signal meets my written rules.'}
                onChange={(event) => set('entryRulesText', event.target.value)}
                style={{ minHeight: 130 }}
              />
            </Field>
            <div>
              <div className="dim small" style={{ marginBottom: 8 }}>
                Structured entry conditions — all of these must be true
              </div>
              <ConditionRows
                kind="entry"
                conditions={draft.entryConditions}
                meta={meta}
                onChange={(next) => set('entryConditions', next)}
              />
            </div>
          </div>
        </Card>

        <Card title="4 · Exit rules">
          <div className="stack">
            <Field label="Exit rules in plain English" htmlFor="exitRules">
              <textarea
                id="exitRules"
                value={draft.exitRulesText}
                placeholder={'Close the trade when my exit conditions are met.\nRespect the stop-loss and take-profit settings.'}
                onChange={(event) => set('exitRulesText', event.target.value)}
                style={{ minHeight: 110 }}
              />
            </Field>
            <div>
              <div className="dim small" style={{ marginBottom: 8 }}>
                Structured exit conditions
              </div>
              <ConditionRows
                kind="exit"
                conditions={draft.exitConditions}
                meta={meta}
                onChange={(next) => set('exitConditions', next)}
              />
            </div>
          </div>
        </Card>

        <Card title="5 · Stop-loss and take-profit">
          <div className="form-grid">
            <Field label="Stop-loss mode" htmlFor="slMode" error={errorFor('stopLoss')}>
              <select
                id="slMode"
                value={draft.stopLoss.mode}
                onChange={(event) =>
                  set('stopLoss', { ...draft.stopLoss, mode: event.target.value as LimitMode })
                }
              >
                {meta.limitModes.map((mode) => (
                  <option key={mode.value} value={mode.value}>
                    {mode.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Stop-loss value" htmlFor="slValue" hint="Points, ATR multiple or percent, depending on the mode.">
              <input
                id="slValue"
                type="number"
                min={0}
                step="0.1"
                value={draft.stopLoss.value}
                disabled={draft.stopLoss.mode === 'none'}
                onChange={(event) =>
                  set('stopLoss', { ...draft.stopLoss, value: Number(event.target.value) })
                }
              />
            </Field>
            <Field label="Take-profit mode" htmlFor="tpMode" error={errorFor('takeProfit')}>
              <select
                id="tpMode"
                value={draft.takeProfit.mode}
                onChange={(event) =>
                  set('takeProfit', { ...draft.takeProfit, mode: event.target.value as LimitMode })
                }
              >
                {meta.limitModes.map((mode) => (
                  <option key={mode.value} value={mode.value}>
                    {mode.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Take-profit value" htmlFor="tpValue">
              <input
                id="tpValue"
                type="number"
                min={0}
                step="0.1"
                value={draft.takeProfit.value}
                disabled={draft.takeProfit.mode === 'none'}
                onChange={(event) =>
                  set('takeProfit', { ...draft.takeProfit, value: Number(event.target.value) })
                }
              />
            </Field>
            <div className="span-2">
              <Field label="Notes on your stop-loss / take-profit" htmlFor="slNote">
                <input
                  id="slNote"
                  value={draft.stopLoss.note}
                  placeholder="For example: below the last swing low on M15"
                  onChange={(event) => set('stopLoss', { ...draft.stopLoss, note: event.target.value })}
                />
              </Field>
            </div>
          </div>
        </Card>

        <Card title="6 · Risk limits for this strategy">
          <div className="form-grid">
            <Field label="Risk per trade (%)" htmlFor="riskPerTrade" error={errorFor('risk.riskPerTradePercent')}>
              <input
                id="riskPerTrade"
                type="number"
                min={meta.riskBounds.riskPerTradePercent.min}
                max={meta.riskBounds.riskPerTradePercent.max}
                step="0.05"
                value={draft.risk.riskPerTradePercent}
                onChange={(event) =>
                  set('risk', { ...draft.risk, riskPerTradePercent: Number(event.target.value) })
                }
              />
            </Field>
            <Field label="Max daily loss (%)" htmlFor="maxDailyLoss" error={errorFor('risk.maxDailyLossPercent')}>
              <input
                id="maxDailyLoss"
                type="number"
                min={meta.riskBounds.maxDailyLossPercent.min}
                max={meta.riskBounds.maxDailyLossPercent.max}
                step="0.5"
                value={draft.risk.maxDailyLossPercent}
                onChange={(event) =>
                  set('risk', { ...draft.risk, maxDailyLossPercent: Number(event.target.value) })
                }
              />
            </Field>
            <Field label="Max trades per day" htmlFor="maxTrades" error={errorFor('risk.maxTradesPerDay')}>
              <input
                id="maxTrades"
                type="number"
                min={meta.riskBounds.maxTradesPerDay.min}
                max={meta.riskBounds.maxTradesPerDay.max}
                step="1"
                value={draft.risk.maxTradesPerDay}
                onChange={(event) => set('risk', { ...draft.risk, maxTradesPerDay: Number(event.target.value) })}
              />
            </Field>
            <Field label="Max open positions" htmlFor="maxOpen" error={errorFor('risk.maxOpenPositions')}>
              <input
                id="maxOpen"
                type="number"
                min={meta.riskBounds.maxOpenPositions.min}
                max={meta.riskBounds.maxOpenPositions.max}
                step="1"
                value={draft.risk.maxOpenPositions}
                onChange={(event) =>
                  set('risk', { ...draft.risk, maxOpenPositions: Number(event.target.value) })
                }
              />
            </Field>
          </div>
        </Card>

        <Card title="7 · Review and activate">
          <div className="stack">
            <div>
              <div className="dim small" style={{ marginBottom: 8 }}>
                Completeness check (an incomplete strategy cannot be activated)
              </div>
              <ul className="checklist">
                {checklist.map((item) => (
                  <li key={item.label} className={item.done ? 'done' : ''}>
                    {item.label}
                  </li>
                ))}
              </ul>
            </div>

            {readiness && !readiness.ready ? (
              <Notice tone="warn" title="Still missing:">
                <ul>
                  {readiness.missing.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </Notice>
            ) : null}

            <div className="interp">
              <div className="row">
                <button
                  type="button"
                  className="btn"
                  onClick={interpretRules}
                  disabled={isNew || interpreting}
                >
                  {interpreting ? 'Interpreting…' : interpretation ? 'Interpret again' : 'Interpret my rules'}
                </button>
                <div className="spacer" />
                {interpretation ? (
                  <span className="dim small">Read {formatDate(interpretation.generatedAt)}</span>
                ) : null}
              </div>

              {isNew ? (
                <Notice tone="info" title="Interpreter review">
                  Save the strategy first, then the interpreter will read your written rules into structured
                  conditions you can check and approve.
                </Notice>
              ) : null}

              {interpretation ? (
                <>
                  <Notice
                    tone={
                      interpretation.counts.blocking > 0
                        ? 'warn'
                        : interpretation.readyForApproval
                          ? 'good'
                          : 'info'
                    }
                    title="How your rules were read"
                  >
                    {interpretation.summary}
                  </Notice>

                  {interpretation.issues.length ? (
                    <ul className="issue-list">
                      {interpretation.issues.map((issue, index) => (
                        <li key={`${issue.code}-${index}`} className={issue.severity}>
                          <span className="tag">{issue.severity === 'blocking' ? 'Must fix' : 'Worth a look'}</span>{' '}
                          {issue.message}
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  <ul className="rule-list">
                    {interpretation.rules.map((rule) => (
                      <li key={`${rule.kind}-${rule.index}`} className={`rule-row ${rule.status}`}>
                        <div className="rule-head">
                          <span className={`rule-status ${rule.status}`}>{RULE_STATUS[rule.status]}</span>
                          <span className="rule-kind">{rule.kind === 'entry' ? 'Entry' : 'Exit'}</span>
                          <span className="rule-text">{rule.text}</span>
                        </div>
                        {rule.condition ? (
                          <div className="rule-body">
                            <code>
                              {rule.condition.left} {operatorLabel(rule.condition.operator)} {rule.condition.right}
                              {rule.condition.timeframe ? ` · ${rule.condition.timeframe}` : ''}
                            </code>
                            {rule.mql5 ? <pre className="code">{rule.mql5}</pre> : null}
                          </div>
                        ) : null}
                        {rule.explanation ? <div className="rule-body dim small">{rule.explanation}</div> : null}
                        {rule.question ? (
                          <div className="rule-body">
                            <strong>Question for you:</strong> {rule.question}
                          </div>
                        ) : null}
                        {rule.suggestion ? (
                          <div className="rule-body">
                            <strong>Try instead:</strong> {rule.suggestion}
                          </div>
                        ) : null}
                        {rule.assumptions?.length ? (
                          <div className="rule-body dim small">
                            {rule.assumptions.map((note) => (
                              <div key={note}>Assumption: {note}</div>
                            ))}
                          </div>
                        ) : null}
                      </li>
                    ))}
                  </ul>

                  <div className="btn-row">
                    {strategy?.approved ? (
                      <button
                        type="button"
                        className="btn danger small"
                        onClick={() => setApproval(false)}
                        disabled={approving}
                      >
                        Withdraw approval
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn primary"
                        onClick={() => setApproval(true)}
                        disabled={approving || !interpretation.readyForApproval}
                      >
                        {approving ? 'Approving…' : 'Approve these rules'}
                      </button>
                    )}
                    {strategy?.approvedAt ? (
                      <span className="dim small">Approved {formatDate(strategy.approvedAt)}</span>
                    ) : null}
                  </div>
                </>
              ) : (
                <Notice tone={strategy?.approved ? 'good' : 'info'} title="Interpreter approval">
                  {strategy?.approved
                    ? 'This strategy is approved for execution.'
                    : 'Not reviewed yet. Until the interpreter review is approved, the EA will not trade this strategy even when it is active.'}
                </Notice>
              )}
            </div>

            <div className="row">
              <Toggle
                checked={strategy?.status === 'active'}
                onChange={toggleActivation}
                disabled={isNew || activating || !complete}
                label={strategy?.status === 'active' ? 'Strategy is active' : 'Strategy is not active'}
                hint={
                  isNew
                    ? 'Save the strategy first.'
                    : 'Only one strategy can be active at a time; the EA reads only the active strategy.'
                }
              />
              <div className="spacer" />
              {!isNew ? (
                <button
                  type="button"
                  className="btn danger small"
                  onClick={remove}
                  disabled={strategy?.status === 'active'}
                  title={strategy?.status === 'active' ? 'Deactivate before deleting' : 'Delete strategy'}
                >
                  Delete strategy
                </button>
              ) : null}
            </div>

            <div className="btn-row">
              <button type="button" className="btn primary" onClick={save} disabled={saving}>
                {saving ? 'Saving…' : isNew ? 'Create strategy' : 'Save changes'}
              </button>
              {dirty ? <span className="dim small">You have unsaved changes.</span> : null}
            </div>
          </div>
        </Card>
      </div>
    </>
  );
}
