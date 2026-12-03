import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { Card, Notice, PageHeader, formatDate } from '../components/ui';
import type { ApiError, AppSettings } from '../types';

export default function EaSettings() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [newToken, setNewToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'good' | 'bad' | 'warn' | 'info'; text: string } | null>(
    null,
  );
  const endpoint = `${window.location.origin}/api/ea/heartbeat`;

  const load = useCallback(async () => {
    try {
      setSettings(await api.getSettings());
    } catch (err) {
      setNotice({ tone: 'bad', text: err instanceof Error ? err.message : 'Could not load settings.' });
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function rotate() {
    const confirmed = window.confirm(
      'Generate a new EA token? The EA will stop working until you paste the new token into its inputs.',
    );
    if (!confirmed) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await api.updateSettings({ rotateEaToken: true });
      setSettings(result.settings);
      setNewToken(result.eaTokenOnce ?? null);
      setNotice({ tone: 'good', text: 'New token generated. Copy it now — it will not be shown again.' });
    } catch (err) {
      const apiError = err as ApiError;
      setNotice({ tone: 'bad', text: apiError.message });
    } finally {
      setBusy(false);
    }
  }

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setNotice({ tone: 'good', text: 'Copied to clipboard.' });
    } catch {
      setNotice({ tone: 'warn', text: 'Your browser blocked the clipboard. Select the text and copy it manually.' });
    }
  }

  return (
    <>
      <PageHeader
        title="EA Settings"
        subtitle="How the dashboard and the MetaTrader 5 Expert Advisor identify each other."
      />

      {notice ? (
        <div className="section">
          <Notice tone={notice.tone}>{notice.text}</Notice>
        </div>
      ) : null}

      <div className="grid grid-2 section">
        <Card title="Connection">
          {settings ? (
            <div className="kv">
              <div>
                <span>Status</span>
                <strong>{settings.eaConnected ? 'EA connected' : 'EA not connected'}</strong>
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
          ) : (
            <div className="loading">Loading…</div>
          )}
          <p className="hint" style={{ marginTop: 12 }}>
            A heartbeat is considered current for 2 minutes. The EA sends one every polling cycle.
          </p>
        </Card>

        <Card title="EA token">
          <div className="stack">
            <div className="kv">
              <div>
                <span>Current token</span>
                <strong className="mono">{settings?.eaTokenMasked ?? '—'}</strong>
              </div>
            </div>

            {newToken ? (
              <div className="token-box">
                <div className="dim small">New token — copy it into the EA now:</div>
                <code className="mono">{newToken}</code>
                <div className="btn-row">
                  <button type="button" className="btn small" onClick={() => copy(newToken)}>
                    Copy token
                  </button>
                  <button type="button" className="btn small ghost" onClick={() => setNewToken(null)}>
                    I saved it
                  </button>
                </div>
              </div>
            ) : null}

            <button type="button" className="btn" onClick={rotate} disabled={busy}>
              {busy ? 'Working…' : 'Generate new token'}
            </button>

            <p className="hint">
              The token is stored on the server only and is never sent to the browser except once,
              right after you generate it. Your MT5 password is never stored or requested here.
            </p>
          </div>
        </Card>
      </div>

      <div className="section">
        <Card title="What the EA calls">
          <div className="stack">
            <div className="kv">
              <div>
                <span>Heartbeat endpoint</span>
                <strong className="mono">{endpoint}</strong>
              </div>
              <div>
                <span>Header</span>
                <strong className="mono">X-EA-Token: &lt;your token&gt;</strong>
              </div>
            </div>
            <div className="btn-row">
              <button type="button" className="btn small" onClick={() => copy(endpoint)}>
                Copy endpoint
              </button>
            </div>
            <p className="hint">
              The EA sends its terminal, account, account type and symbol, and receives the active
              strategy, the risk limits and whether automatic trading is enabled. A strategy is only
              sent when it is active <em>and</em> approved by the interpreter.
            </p>
          </div>
        </Card>
      </div>

      <div className="section">
        <Card title="Installation (Stage 3)">
          <ol className="bullets numbered">
            <li>Open MetaTrader 5 → File → Open Data Folder.</li>
            <li>Copy the EA source into MQL5/Experts/ReedohEA/.</li>
            <li>Open MetaEditor, press F7 to compile, and confirm 0 errors.</li>
            <li>Attach the EA to a Volatility 75 Index chart and allow WebRequest for this domain.</li>
            <li>Paste the endpoint and token above into the EA inputs, then enable AutoTrading.</li>
          </ol>
          <p className="hint" style={{ marginTop: 10 }}>
            The EA source is delivered in Stage 3. Until then, the connection panel will correctly
            show “EA not connected”.
          </p>
        </Card>
      </div>
    </>
  );
}
