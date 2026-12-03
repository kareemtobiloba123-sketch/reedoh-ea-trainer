import { Link } from 'react-router-dom';
import { useStatus } from '../hooks/useStatus';
import { Card, Notice, PageHeader, directionLabel, formatDate } from '../components/ui';

const STAGES = [
  { n: 1, title: 'Stage 1 · Dashboard & strategy editor', text: 'Write, save, edit and activate your strategies.', now: true },
  { n: 2, title: 'Stage 2 · Strategy interpreter', text: 'Plain English rules become reviewed, executable logic.' },
  { n: 3, title: 'Stage 3 · MT5 Expert Advisor', text: 'MQL5 EA for Volatility 75 Index with risk limits.' },
  { n: 4, title: 'Stage 4 · Dashboard ↔ EA link', text: 'Secure token bridge, heartbeat and trade journal sync.' },
  { n: 5, title: 'Stage 5 · Backtesting & demo', text: 'MT5 tester results, demo account, performance stats.' },
  { n: 6, title: 'Stage 6 · Full test & documentation', text: 'End-to-end checks and a beginner walkthrough.' },
];

export default function Home() {
  const { status, error } = useStatus();

  return (
    <>
      <PageHeader
        title="Reedoh EA Trainer"
        subtitle="Teach your Volatility 75 Index strategy to the EA, one written rule at a time."
        actions={
          <>
            <Link className="btn" to="/strategies">
              My Strategies
            </Link>
            <Link className="btn primary" to="/strategies/new">
              New strategy
            </Link>
          </>
        }
      />

      {error ? (
        <div className="section">
          <Notice tone="bad" title="Dashboard cannot reach the API.">
            {error} Start the server with <code>npm start</code> and reload this page.
          </Notice>
        </div>
      ) : null}

      <div className="section grid grid-4">
        <Card className="tight">
          <div className="stat">
            <span className="stat-label">EA connection</span>
            <span className="stat-value">{status?.ea.connected ? 'Connected' : 'Not connected'}</span>
            <span className="stat-hint">
              {status?.ea.connected
                ? `Last heartbeat ${formatDate(status.ea.lastHeartbeat)}`
                : 'The MT5 EA arrives in Stage 3. Nothing can trade yet.'}
            </span>
          </div>
        </Card>
        <Card className="tight">
          <div className="stat">
            <span className="stat-label">Active strategy</span>
            <span className="stat-value">{status?.activeStrategy?.name ?? 'None'}</span>
            <span className="stat-hint">
              {status?.activeStrategy
                ? `v${status.activeStrategy.version} · ${directionLabel(status.activeStrategy.direction)} · ${status.activeStrategy.symbol}`
                : 'Activate a complete strategy to give the EA its instructions.'}
            </span>
          </div>
        </Card>
        <Card className="tight">
          <div className="stat">
            <span className="stat-label">Automatic trading</span>
            <span className="stat-value">{status?.autoTradingEnabled ? 'Enabled' : 'Disabled'}</span>
            <span className="stat-hint">Off until you switch it on in EA Settings.</span>
          </div>
        </Card>
        <Card className="tight">
          <div className="stat">
            <span className="stat-label">Account mode</span>
            <span className="stat-value">{status?.tradingMode === 'live' ? 'Live' : 'Demo'}</span>
            <span className="stat-hint">Demo is the default and the only mode until you confirm otherwise.</span>
          </div>
        </Card>
      </div>

      <div className="section grid grid-2">
        <Card title="Get started">
          <ul className="checklist">
            <li className={status && status.counts.strategies > 0 ? 'done' : ''}>
              Create your first strategy in the Strategy Editor.
            </li>
            <li>Write your entry and exit rules in plain English.</li>
            <li>Add structured entry and exit conditions the EA can check.</li>
            <li>Define stop-loss, take-profit and risk limits.</li>
            <li>Save, then activate the strategy.</li>
            <li>Review and approve the interpretation (Stage 2) before any trade.</li>
          </ul>
          <div className="btn-row" style={{ marginTop: 14 }}>
            <Link className="btn" to="/strategies">
              Open My Strategies
            </Link>
            <Link className="btn ghost" to="/risk">
              Review risk limits
            </Link>
          </div>
        </Card>

        <Card title="Safety defaults">
          <div className="stack">
            <Notice tone="warn" title="Demo only.">
              Reedoh starts in demo mode with automatic trading off. Live trading stays disabled until you
              explicitly confirm it in EA Settings.
            </Notice>
            <Notice tone="info" title="No unclear trades.">
              The EA refuses to open a trade when a strategy is incomplete, contradictory or not approved by the
              interpreter.
            </Notice>
            <Notice tone="info" title="Your MT5 password stays in MetaTrader.">
              The dashboard never stores broker credentials. Only a local API token is used to talk to the EA.
            </Notice>
          </div>
        </Card>
      </div>

      <div className="section">
        <div className="section-head">
          <h2>Build roadmap</h2>
          <p>You are here: Stage 1.</p>
        </div>
        <div className="stage-list">
          {STAGES.map((stage) => (
            <div key={stage.n} className={`stage${stage.now ? ' now' : ''}`}>
              <strong>{stage.title}</strong>
              <span className="muted">{stage.text}</span>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
