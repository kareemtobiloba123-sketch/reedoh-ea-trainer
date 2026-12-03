import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useStatus } from '../hooks/useStatus';
import { Card, Notice, PageHeader, formatDate } from '../components/ui';
import type { PerformanceReport, Strategy } from '../types';

const SOURCES = [
  { value: '', label: 'All sources' },
  { value: 'backtest', label: 'MT5 backtest' },
  { value: 'demo', label: 'Demo account' },
  { value: 'live', label: 'Live account' },
  { value: 'manual', label: 'Manual entry' },
  { value: 'unknown', label: 'Unlabelled' },
];

function money(value: number | null): string {
  if (value === null || value === undefined) return '—';
  return value.toFixed(2);
}

function factor(value: number | null): string {
  // null means "no losing trades yet", which is not the same as a perfect score.
  if (value === null) return '—';
  return value.toFixed(2);
}

function EquityCurve({ report }: { report: PerformanceReport }) {
  const points = report.totals.curve;
  if (points.length < 2) return null;

  const width = 640;
  const height = 180;
  const pad = 10;
  const values = points.map((point) => point.equity);
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const span = max - min || 1;
  const x = (index: number) => pad + (index * (width - pad * 2)) / (points.length - 1);
  const y = (value: number) => height - pad - ((value - min) / span) * (height - pad * 2);
  const path = points
    .map((point, index) => `${index === 0 ? 'M' : 'L'}${x(index).toFixed(1)},${y(point.equity).toFixed(1)}`)
    .join(' ');
  const last = values[values.length - 1];

  return (
    <svg
      className="equity-curve"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="Equity curve of closed trades"
      style={{ width: '100%', height: 'auto' }}
    >
      <line x1={pad} y1={y(0)} x2={width - pad} y2={y(0)} stroke="#3a4256" strokeDasharray="4 4" />
      <path d={path} fill="none" stroke={last >= 0 ? '#3ddc84' : '#ff6b6b'} strokeWidth="2" />
    </svg>
  );
}

export default function Backtesting() {
  const { status } = useStatus();
  const active = status?.activeStrategy ?? null;

  const [report, setReport] = useState<PerformanceReport | null>(null);
  const [strategies, setStrategies] = useState<Strategy[]>([]);
  const [strategyId, setStrategyId] = useState('');
  const [source, setSource] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const next = await api.getPerformance({ strategyId, source });
      setReport(next);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load performance results.');
    } finally {
      setLoading(false);
    }
  }, [strategyId, source]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    api
      .listStrategies()
      .then((result) => setStrategies(result.strategies))
      .catch(() => setStrategies([]));
  }, []);

  const totals = report?.totals;
  const hasTrades = Boolean(totals && totals.trades > 0);

  return (
    <>
      <PageHeader
        title="Backtesting & Performance"
        subtitle="Results come from trades the EA actually recorded — in the MT5 Strategy Tester, on a demo account, or live."
      />

      <div className="section">
        <Card>
          <div className="filter-row">
            <select
              aria-label="Filter by strategy"
              value={strategyId}
              onChange={(event) => setStrategyId(event.target.value)}
            >
              <option value="">All strategies</option>
              {strategies.map((strategy) => (
                <option key={strategy.id} value={strategy.id}>
                  {strategy.name} (v{strategy.version})
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by result source"
              value={source}
              onChange={(event) => setSource(event.target.value)}
            >
              {SOURCES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
            <button type="button" className="btn small" onClick={() => load()} disabled={loading}>
              Refresh
            </button>
            <div className="spacer" />
            <span className="dim small">
              {totals ? `${totals.entries} journal ${totals.entries === 1 ? 'row' : 'rows'}` : ''}
            </span>
          </div>
        </Card>
      </div>

      {error ? (
        <div className="section">
          <Notice tone="bad">{error}</Notice>
        </div>
      ) : null}

      {loading && !report ? (
        <div className="section">
          <div className="loading">Loading performance…</div>
        </div>
      ) : null}

      {!loading && totals && totals.entries === 0 ? (
        <div className="section">
          <Notice tone="info" title="No results recorded yet.">
            This page stays empty until the EA reports trades, because a performance dashboard that
            shows invented numbers is worse than no dashboard. Run a backtest in the MT5 Strategy
            Tester with the Reedoh EA attached, or trade a demo account, and the results appear here
            automatically.
          </Notice>
        </div>
      ) : null}

      {totals && hasTrades ? (
        <>
          <div className="section">
            <Card title="Closed-trade statistics">
              <div className="kv">
                <div>
                  <span>Closed trades</span>
                  <strong>{totals.trades}</strong>
                </div>
                <div>
                  <span>Win rate</span>
                  <strong>{totals.winRate.toFixed(1)}%</strong>
                </div>
                <div>
                  <span>Net profit</span>
                  <strong className={totals.netProfit < 0 ? 'neg' : 'pos'}>{money(totals.netProfit)}</strong>
                </div>
                <div>
                  <span>Profit factor</span>
                  <strong>{factor(totals.profitFactor)}</strong>
                </div>
                <div>
                  <span>Max drawdown</span>
                  <strong className="neg">{money(totals.maxDrawdown)}</strong>
                </div>
                <div>
                  <span>Expectancy / trade</span>
                  <strong className={totals.expectancy < 0 ? 'neg' : 'pos'}>{money(totals.expectancy)}</strong>
                </div>
                <div>
                  <span>Wins / losses</span>
                  <strong>
                    {totals.wins} / {totals.losses}
                    {totals.breakeven > 0 ? ` · ${totals.breakeven} flat` : ''}
                  </strong>
                </div>
                <div>
                  <span>Gross profit / loss</span>
                  <strong>
                    {money(totals.grossProfit)} / {money(totals.grossLoss)}
                  </strong>
                </div>
                <div>
                  <span>Average win / loss</span>
                  <strong>
                    {money(totals.averageWin)} / {money(totals.averageLoss)}
                  </strong>
                </div>
                <div>
                  <span>Best / worst trade</span>
                  <strong>
                    {money(totals.bestTrade)} / {money(totals.worstTrade)}
                  </strong>
                </div>
                <div>
                  <span>First trade</span>
                  <strong>{formatDate(totals.firstTradeAt)}</strong>
                </div>
                <div>
                  <span>Last trade</span>
                  <strong>{formatDate(totals.lastTradeAt)}</strong>
                </div>
              </div>
            </Card>
          </div>

          <div className="section">
            <Card title="Equity curve (closed trades)">
              {totals.curve.length >= 2 ? (
                <EquityCurve report={report as PerformanceReport} />
              ) : (
                <div className="empty-state">
                  A curve needs at least two closed trades. One closed trade is recorded so far.
                </div>
              )}
            </Card>
          </div>

          <div className="section">
            <Card title="Version comparison">
              {report && report.byVersion.length > 0 ? (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Strategy</th>
                        <th>Version</th>
                        <th>Trades</th>
                        <th>Win rate</th>
                        <th>Net profit</th>
                        <th>Profit factor</th>
                        <th>Max drawdown</th>
                        <th>Expectancy</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.byVersion.map((row) => (
                        <tr key={row.key}>
                          <td>{row.strategyName}</td>
                          <td>v{row.strategyVersion}</td>
                          <td>{row.trades}</td>
                          <td>{row.winRate.toFixed(1)}%</td>
                          <td className={row.netProfit < 0 ? 'neg' : 'pos'}>{money(row.netProfit)}</td>
                          <td>{factor(row.profitFactor)}</td>
                          <td className="neg">{money(row.maxDrawdown)}</td>
                          <td className={row.expectancy < 0 ? 'neg' : 'pos'}>{money(row.expectancy)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="empty-state">No closed trades to compare yet.</div>
              )}
              <p className="dim small" style={{ marginTop: 10 }}>
                Versions are compared separately, so a change in your rules never inherits the older
                version&apos;s results.
              </p>
            </Card>
          </div>

          {report && report.bySource.length > 0 ? (
            <div className="section">
              <Card title="Where the results came from">
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Source</th>
                        <th>Trades</th>
                        <th>Wins</th>
                        <th>Losses</th>
                        <th>Win rate</th>
                        <th>Net profit</th>
                        <th>Max drawdown</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.bySource.map((row) => (
                        <tr key={row.source}>
                          <td>{row.source}</td>
                          <td>{row.trades}</td>
                          <td>{row.wins}</td>
                          <td>{row.losses}</td>
                          <td>{row.winRate.toFixed(1)}%</td>
                          <td className={row.netProfit < 0 ? 'neg' : 'pos'}>{money(row.netProfit)}</td>
                          <td className="neg">{money(row.maxDrawdown)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </div>
          ) : null}

          <div className="section">
            <Card title="Signals and errors">
              <div className="kv">
                <div>
                  <span>Open trades</span>
                  <strong>{totals.open}</strong>
                </div>
                <div>
                  <span>Rejected signals</span>
                  <strong>{totals.rejected}</strong>
                </div>
                <div>
                  <span>Errors</span>
                  <strong>{totals.error}</strong>
                </div>
              </div>
            </Card>
          </div>
        </>
      ) : null}

      <div className="grid grid-2 section">
        <Card title="Run a backtest in MT5">
          <ol className="bullets">
            <li>Copy the EA to your MT5 Experts folder and compile it (see the MT5 setup guide).</li>
            <li>Open Strategy Tester, choose the EA and the Volatility 75 symbol.</li>
            <li>Pick a period you have not tuned your rules on, and run the test.</li>
            <li>The EA reports each trade to the journal with source = backtest.</li>
            <li>Come back to this page and select &quot;MT5 backtest&quot; to see the statistics.</li>
          </ol>
          <div className="btn-row" style={{ marginTop: 12 }}>
            <Link className="btn" to="/journal">
              Open the journal
            </Link>
          </div>
        </Card>

        <Card title="Active strategy">
          {active ? (
            <div className="kv">
              <div>
                <span>Name</span>
                <strong>{active.name}</strong>
              </div>
              <div>
                <span>Version</span>
                <strong>v{active.version}</strong>
              </div>
              <div>
                <span>Symbol</span>
                <strong>{active.symbol}</strong>
              </div>
              <div>
                <span>Approved</span>
                <strong>{active.approved ? 'Yes' : 'Not yet'}</strong>
              </div>
            </div>
          ) : (
            <div className="empty-state">
              No active strategy. Activate one before you plan a test run.
            </div>
          )}
          <div className="btn-row" style={{ marginTop: 12 }}>
            <Link className="btn" to={active ? `/strategies/${active.id}` : '/strategies'}>
              {active ? 'Open the active strategy' : 'Choose a strategy'}
            </Link>
          </div>
        </Card>
      </div>

      <div className="section">
        <Notice tone="warn" title="A profitable backtest never guarantees future profits.">
          Historical results only describe what already happened. Market conditions change, and a
          strategy that looked strong on old data can lose money on new data. Treat every result here
          as evidence about the past, then test on demo before risking real money.
        </Notice>
      </div>
    </>
  );
}
