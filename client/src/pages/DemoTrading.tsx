import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { Card, Notice, PageHeader, Toggle, formatDate } from '../components/ui';
import type { ApiError, AppSettings, Direction } from '../types';

const MODES: { value: 'demo' | 'live'; title: string; text: string }[] = [
  {
    value: 'demo',
    title: 'Demo account',
    text: 'Default. The EA may only send orders to a demo account.',
  },
  {
    value: 'live',
    title: 'Live account',
    text: 'Real money. Requires an explicit confirmation and a live account configured in MT5.',
  },
];

export default function DemoTrading() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'good' | 'bad' | 'warn' | 'info'; text: string } | null>(
    null,
  );

  const load = useCallback(async () => {
    try {
      const next = await api.getSettings();
      setSettings(next);
    } catch (err) {
      setNotice({ tone: 'bad', text: err instanceof Error ? err.message : 'Could not load settings.' });
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function save(patch: Record<string, unknown>) {
    setSaving(true);
    setNotice(null);
    try {
      const result = await api.updateSettings(patch);
      setSettings(result.settings);
      setNotice({ tone: 'good', text: 'Settings saved. The EA picks them up on its next heartbeat.' });
    } catch (err) {
      const apiError = err as ApiError;
      setNotice({ tone: 'bad', text: apiError.message });
    } finally {
      setSaving(false);
    }
  }

  function chooseMode(mode: 'demo' | 'live') {
    if (mode === 'live') {
      const confirmed = window.confirm(
        'Live mode lets the EA place orders on a real-money account. Type OK only if you have tested this strategy on demo first.\n\nContinue?',
      );
      if (!confirmed) return;
      save({ tradingMode: 'live', acknowledgeLiveRisk: true });
      return;
    }
    save({ tradingMode: 'demo' });
  }

  if (!settings) {
    return (
      <>
        <PageHeader title="Demo Trading" />
        {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : <div className="loading">Loading…</div>}
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Demo Trading"
        subtitle="Choose where the EA is allowed to send orders, and whether it may trade without asking."
      />

      {notice ? (
        <div className="section">
          <Notice tone={notice.tone}>{notice.text}</Notice>
        </div>
      ) : null}

      <div className="section">
        <Notice tone={settings.tradingMode === 'live' ? 'bad' : 'info'} title="Account mode:">
          {settings.tradingMode === 'live'
            ? 'Live mode is enabled. Orders would go to your real account once auto trading is on and an approved strategy is active.'
            : 'Demo mode is enabled. This is the safe default; the dashboard has no access to your MT5 password at any time.'}
        </Notice>
      </div>

      <div className="grid grid-2 section">
        <Card title="Account mode">
          <div className="mode-list">
            {MODES.map((mode) => (
              <button
                key={mode.value}
                type="button"
                className={`mode${settings.tradingMode === mode.value ? ' selected' : ''}`}
                onClick={() => chooseMode(mode.value)}
                disabled={saving}
              >
                <strong>{mode.title}</strong>
                <span>{mode.text}</span>
              </button>
            ))}
          </div>
        </Card>

        <Card title="Automatic trading">
          <div className="stack">
            <Toggle
              checked={settings.autoTradingEnabled}
              disabled={saving}
              onChange={(next) => save({ autoTradingEnabled: next })}
              label={settings.autoTradingEnabled ? 'Auto trading is ON' : 'Auto trading is OFF'}
              hint="Off by default. When off, the EA analyses the market and shows signals but never opens a trade."
            />
            <div>
              <label className="dim small" htmlFor="directions">
                Allowed directions
              </label>
              <select
                id="directions"
                value={settings.allowedDirections}
                disabled={saving}
                onChange={(event) => save({ allowedDirections: event.target.value as Direction })}
              >
                <option value="both">Both directions</option>
                <option value="buy">Buy only</option>
                <option value="sell">Sell only</option>
              </select>
            </div>
          </div>
        </Card>
      </div>

      <div className="section">
        <Card title="EA connection">
          <div className="kv">
            <div>
              <span>Status</span>
              <strong>{settings.eaConnected ? 'Connected' : 'Not connected'}</strong>
            </div>
            <div>
              <span>Last heartbeat</span>
              <strong>{formatDate(settings.eaConnection?.lastHeartbeat)}</strong>
            </div>
            <div>
              <span>Terminal</span>
              <strong>{settings.eaConnection?.terminal || '—'}</strong>
            </div>
            <div>
              <span>Account</span>
              <strong>{settings.eaConnection?.account || '—'}</strong>
            </div>
            <div>
              <span>Account type</span>
              <strong>{settings.eaConnection?.accountType || '—'}</strong>
            </div>
            <div>
              <span>Symbol</span>
              <strong>{settings.eaConnection?.symbol || '—'}</strong>
            </div>
          </div>
          <div className="btn-row" style={{ marginTop: 14 }}>
            <a className="btn" href="/ea-settings">
              Open EA settings
            </a>
          </div>
        </Card>
      </div>
    </>
  );
}
