import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { Card, Notice, PageHeader, formatDate } from '../components/ui';
import type { JournalEntry, Strategy } from '../types';

const OUTCOMES = ['win', 'loss', 'breakeven', 'open', 'rejected', 'error'];

function money(value: number | null): string {
  if (value === null || value === undefined) return '—';
  return value.toFixed(2);
}

function price(value: number | null): string {
  if (value === null || value === undefined) return '—';
  return value.toFixed(2);
}

export default function Journal() {
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [strategies, setStrategies] = useState<Strategy[]>([]);
  const [q, setQ] = useState('');
  const [direction, setDirection] = useState('');
  const [outcome, setOutcome] = useState('');
  const [strategyId, setStrategyId] = useState('');
  const [source, setSource] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .listJournal({ q, direction, outcome, strategyId, source })
      .then((result) => {
        if (cancelled) return;
        setEntries(result.entries);
        setTotal(result.total);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load the journal.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [q, direction, outcome, strategyId, source]);

  useEffect(() => {
    api
      .listStrategies()
      .then((result) => setStrategies(result.strategies))
      .catch(() => setStrategies([]));
  }, []);

  const filtersActive = useMemo(
    () => Boolean(q || direction || outcome || strategyId || source),
    [q, direction, outcome, strategyId, source],
  );

  return (
    <>
      <PageHeader
        title="Trading Journal"
        subtitle="Every trade, signal and rejected signal, with the reason it happened."
        actions={
          <a className="btn" href={`/api/journal/export.csv${source ? `?source=${source}` : ''}`} download>
            Export CSV
          </a>
        }
      />

      <div className="section">
        <Card>
          <div className="filter-row">
            <input
              placeholder="Search symbol, strategy, reason…"
              aria-label="Search the journal"
              value={q}
              onChange={(event) => setQ(event.target.value)}
            />
            <select aria-label="Filter by direction" value={direction} onChange={(e) => setDirection(e.target.value)}>
              <option value="">All directions</option>
              <option value="buy">Buy</option>
              <option value="sell">Sell</option>
            </select>
            <select aria-label="Filter by outcome" value={outcome} onChange={(e) => setOutcome(e.target.value)}>
              <option value="">All outcomes</option>
              {OUTCOMES.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by strategy"
              value={strategyId}
              onChange={(e) => setStrategyId(e.target.value)}
            >
              <option value="">All strategies</option>
              {strategies.map((strategy) => (
                <option key={strategy.id} value={strategy.id}>
                  {strategy.name} (v{strategy.version})
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by source"
              value={source}
              onChange={(e) => setSource(e.target.value)}
            >
              <option value="">All sources</option>
              <option value="backtest">MT5 backtest</option>
              <option value="demo">Demo account</option>
              <option value="live">Live account</option>
              <option value="manual">Manual entry</option>
              <option value="unknown">Unlabelled</option>
            </select>
            {filtersActive ? (
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  setQ('');
                  setDirection('');
                  setOutcome('');
                  setStrategyId('');
                  setSource('');
                }}
              >
                Clear
              </button>
            ) : null}
            <div className="spacer" />
            <span className="dim small">
              {total} {total === 1 ? 'entry' : 'entries'}
            </span>
          </div>
        </Card>
      </div>

      {error ? (
        <div className="section">
          <Notice tone="bad">{error}</Notice>
        </div>
      ) : null}

      <div className="section">
        <Card>
          {loading ? (
            <div className="loading">Loading journal…</div>
          ) : entries.length === 0 ? (
            <div className="empty-state">
              <strong>No journal entries yet.</strong>
              <p>
                {filtersActive
                  ? 'No entry matches these filters. Try clearing them.'
                  : 'Entries appear here when the EA reports trades and rejected signals (Stage 4), and when demo or backtest sessions run (Stage 5). Nothing on this page is invented or simulated for display.'}
              </p>
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Symbol</th>
                    <th>Dir</th>
                    <th>Entry</th>
                    <th>Exit</th>
                    <th>SL</th>
                    <th>TP</th>
                    <th>Strategy</th>
                    <th>Source</th>
                    <th>Entry conditions met</th>
                    <th>Exit reason</th>
                    <th>P/L</th>
                    <th>Outcome</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((entry) => (
                    <tr key={entry.id}>
                      <td className="nowrap">{formatDate(entry.timestamp)}</td>
                      <td>{entry.symbol}</td>
                      <td>
                        <span className={`badge ${entry.direction === 'buy' ? 'good' : 'bad'}`}>
                          {entry.direction}
                        </span>
                      </td>
                      <td>{price(entry.entryPrice)}</td>
                      <td>{price(entry.exitPrice)}</td>
                      <td>{price(entry.stopLoss)}</td>
                      <td>{price(entry.takeProfit)}</td>
                      <td>
                        {entry.strategyName} <span className="dim">v{entry.strategyVersion}</span>
                      </td>
                      <td className="wrap-cell">{entry.entryConditionsMet.join(' · ') || '—'}</td>                      <td className="wrap-cell">{entry.exitReason || '—'}</td>
                      <td className={entry.profitLoss !== null && entry.profitLoss < 0 ? 'neg' : 'pos'}>
                        {money(entry.profitLoss)}
                      </td>
                      <td>
                        <span className="badge">{entry.outcome}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <div className="section">
        <Notice tone="info" title="Why the journal matters:">
          It is the honest record of what the EA actually did — including signals it refused. Use it
          to check that the EA follows your written rules, not to judge a strategy on a handful of
          trades.
        </Notice>
      </div>
    </>
  );
}
