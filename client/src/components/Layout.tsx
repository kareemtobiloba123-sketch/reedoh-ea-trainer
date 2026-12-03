import type { ReactNode } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useStatus } from '../hooks/useStatus';

const NAV = [
  { to: '/', label: 'Home', icon: '⌂', end: true },
  { to: '/strategies', label: 'My Strategies', icon: '≡' },
  { to: '/strategies/new', label: 'Strategy Editor', icon: '✎' },
  { to: '/backtesting', label: 'Backtesting', icon: '▤' },
  { to: '/demo', label: 'Demo Trading', icon: '◈' },
  { to: '/journal', label: 'Trading Journal', icon: '☰' },
  { to: '/ea-settings', label: 'EA Settings', icon: '⚙' },
  { to: '/risk', label: 'Risk Management', icon: '⚠' },
];

function Pill({ tone, children }: { tone: 'good' | 'warn' | 'bad' | 'info'; children: ReactNode }) {
  return (
    <span className={`badge ${tone}`}>
      <span className="badge-dot" />
      {children}
    </span>
  );
}

export default function Layout() {
  const { status, error } = useStatus();

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">RE</div>
          <div>
            <div className="brand-name">Reedoh EA Trainer</div>
            <div className="brand-sub">MT5 strategy lab</div>
          </div>
        </div>

        <div>
          <div className="nav-group-label">Workspace</div>
          <nav className="nav">
            {NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
              >
                <span className="nav-icon" aria-hidden="true">
                  {item.icon}
                </span>
                {item.label}
              </NavLink>
            ))}
          </nav>
        </div>

        <div className="sidebar-foot">
          <span>Stage 1 · Dashboard &amp; strategy editor</span>
          <span className="mono">v0.1.0</span>
          <span>Demo trading only by default.</span>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          {error ? (
            <Pill tone="bad">Server unreachable</Pill>
          ) : (
            <Pill tone={status?.ea.connected ? 'good' : 'warn'}>
              {status?.ea.connected ? 'EA connected to MT5' : 'EA not connected'}
            </Pill>
          )}
          <Pill tone={status?.activeStrategy ? 'info' : 'warn'}>
            {status?.activeStrategy
              ? `Active: ${status.activeStrategy.name} v${status.activeStrategy.version}`
              : 'No active strategy'}
          </Pill>
          <Pill tone={status?.autoTradingEnabled ? 'good' : 'warn'}>
            {status?.autoTradingEnabled ? 'Auto trading ON' : 'Auto trading OFF'}
          </Pill>
          <Pill tone={status?.tradingMode === 'live' ? 'bad' : 'info'}>
            {status?.tradingMode === 'live' ? 'LIVE account mode' : 'Demo account mode'}
          </Pill>
          <div className="topbar-spacer" />
          <span className="dim small">{status ? `Server ${status.version}` : 'Connecting…'}</span>
        </header>
        <main className="page">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
