import { Link } from 'react-router-dom';
import { useStatus } from '../hooks/useStatus';
import { Card, Notice, PageHeader, formatDate } from '../components/ui';

export default function Backtesting() {
  const { status } = useStatus();
  const active = status?.activeStrategy ?? null;

  return (
    <>
      <PageHeader
        title="Backtesting"
        subtitle="Test a strategy on historical data before it is allowed near a live market."
      />

      <div className="section">
        <Notice tone="info" title="Stage 5 — not built yet.">
          This page does not show results, because no backtest has been run and no result
          would be real. The runner arrives in Stage 5, after the interpreter and the EA.
        </Notice>
      </div>

      <div className="grid grid-2 section">
        <Card title="What Stage 5 will add">
          <ul className="bullets">
            <li>Historical backtesting through the MT5 Strategy Tester.</li>
            <li>Demo-account trading driven by the same strategy rules.</li>
            <li>Performance dashboard: win rate, total trades, profit, loss and drawdown.</li>
            <li>A record of every trade with the reason it was opened and closed.</li>
            <li>Side-by-side comparison of strategy versions.</li>
          </ul>
        </Card>

        <Card title="Before a strategy can be tested">
          <ul className="checklist">
            <li className={active ? 'done' : ''}>A strategy is saved and active</li>
            <li className={active ? 'done' : ''}>Entry conditions are written and complete</li>
            <li className={active ? 'done' : ''}>An exit is defined (condition, SL or TP)</li>
            <li>Interpretation reviewed and approved (Stage 2)</li>
            <li>EA compiled and connected to MT5 (Stage 3)</li>
          </ul>
          <div className="btn-row" style={{ marginTop: 12 }}>
            <Link className="btn" to={active ? `/strategies/${active.id}` : '/strategies'}>
              {active ? 'Open the active strategy' : 'Choose a strategy'}
            </Link>
          </div>
        </Card>
      </div>

      <div className="section">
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
              <div>
                <span>Server time</span>
                <strong>{formatDate(status?.serverTime)}</strong>
              </div>
            </div>
          ) : (
            <div className="empty-state">
              No active strategy. Activate one before you plan a test run.
            </div>
          )}
        </Card>
      </div>

      <div className="section">
        <Notice tone="warn" title="A profitable backtest never guarantees future profits.">
          Historical results only describe what already happened. Market conditions change, and
          a strategy that looked strong on old data can lose money on new data. Start on demo.
        </Notice>
      </div>
    </>
  );
}
