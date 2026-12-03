import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import {
  Card,
  EmptyState,
  Notice,
  PageHeader,
  StrategyBadges,
  directionLabel,
  formatDate,
} from '../components/ui';
import type { ApiError, Strategy } from '../types';

export default function Strategies() {
  const navigate = useNavigate();
  const [strategies, setStrategies] = useState<Strategy[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await api.listStrategies();
      setStrategies(result.strategies);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load strategies.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return strategies;
    return strategies.filter((strategy) =>
      `${strategy.name} ${strategy.symbol} ${strategy.description}`.toLowerCase().includes(needle),
    );
  }, [query, strategies]);

  async function toggleActive(strategy: Strategy) {
    setBusyId(strategy.id);
    setMessage(null);
    setError(null);
    try {
      const next = strategy.status === 'active';
      const result = await api.setActivation(strategy.id, !next);
      setMessage(
        next
          ? `"${strategy.name}" is now inactive.`
          : result.note || `"${strategy.name}" is now the active strategy.`,
      );
      await load();
    } catch (err) {
      const apiError = err as ApiError;
      setError(
        apiError.missing && apiError.missing.length > 0
          ? `${apiError.message} Missing: ${apiError.missing.join(' ')}`
          : apiError.message,
      );
    } finally {
      setBusyId(null);
    }
  }

  async function remove(strategy: Strategy) {
    if (!window.confirm(`Delete "${strategy.name}"? This cannot be undone.`)) return;
    setBusyId(strategy.id);
    setMessage(null);
    setError(null);
    try {
      await api.deleteStrategy(strategy.id);
      setMessage(`"${strategy.name}" was deleted.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the strategy.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <PageHeader
        title="My Strategies"
        subtitle="Every strategy keeps its own rules, version history and risk limits."
        actions={
          <Link className="btn primary" to="/strategies/new">
            New strategy
          </Link>
        }
      />

      <div className="section">
        <div className="row">
          <input
            type="search"
            placeholder="Search by name, symbol or description"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            style={{ maxWidth: 380 }}
            aria-label="Search strategies"
          />
          <div className="spacer" />
          <span className="dim small">
            {filtered.length} of {strategies.length} strategies
          </span>
        </div>
      </div>

      {message ? (
        <div className="section">
          <Notice tone="good">{message}</Notice>
        </div>
      ) : null}
      {error ? (
        <div className="section">
          <Notice tone="bad">{error}</Notice>
        </div>
      ) : null}

      {loading ? (
        <div className="loading">Loading strategies…</div>
      ) : filtered.length === 0 ? (
        <Card>
          <EmptyState>
            {strategies.length === 0
              ? 'No strategies yet. Create your first one to start teaching the EA.'
              : 'No strategy matches your search.'}
          </EmptyState>
        </Card>
      ) : (
        <div className="grid grid-2">
          {filtered.map((strategy) => (
            <Card key={strategy.id} className="strategy-card">
              <div className="strategy-top">
                <div>
                  <h3>{strategy.name}</h3>
                  <p className="dim small">
                    {strategy.symbol} · {directionLabel(strategy.direction)}
                  </p>
                </div>
                <div className="strategy-meta">
                  <StrategyBadges strategy={strategy} />
                </div>
              </div>

              {strategy.description ? <p className="strategy-desc">{strategy.description}</p> : null}

              <div className="strategy-meta">
                {strategy.timeframes.length > 0 ? (
                  strategy.timeframes.map((tf) => (
                    <span key={tf} className="badge">
                      {tf}
                    </span>
                  ))
                ) : (
                  <span className="badge warn">No timeframe selected</span>
                )}
                {strategy.indicators.slice(0, 4).map((indicator) => (
                  <span key={indicator} className="badge">
                    {indicator}
                  </span>
                ))}
              </div>

              <div>
                <div className="kv">
                  <span>Conditions</span>
                  <span>
                    {strategy.entryConditions.length} entry · {strategy.exitConditions.length} exit
                  </span>
                </div>
                <div className="kv">
                  <span>Risk per trade</span>
                  <span>{strategy.risk.riskPerTradePercent}%</span>
                </div>
                <div className="kv">
                  <span>Last saved</span>
                  <span>{formatDate(strategy.updatedAt)}</span>
                </div>
              </div>

              <div className="btn-row">
                <button
                  type="button"
                  className="btn small"
                  onClick={() => navigate(`/strategies/${strategy.id}`)}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className={`btn small ${strategy.status === 'active' ? 'ghost' : 'primary'}`}
                  onClick={() => toggleActive(strategy)}
                  disabled={busyId === strategy.id}
                >
                  {strategy.status === 'active' ? 'Deactivate' : 'Activate'}
                </button>
                <button
                  type="button"
                  className="btn small danger"
                  onClick={() => remove(strategy)}
                  disabled={busyId === strategy.id || strategy.status === 'active'}
                  title={strategy.status === 'active' ? 'Deactivate before deleting' : 'Delete strategy'}
                >
                  Delete
                </button>
              </div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
