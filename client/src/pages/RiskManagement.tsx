import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { Card, Notice, PageHeader } from '../components/ui';
import type { ApiError, AppSettings, Meta, RiskSettings } from '../types';

const LABELS: Record<keyof RiskSettings, { label: string; hint: string; step: string }> = {
  riskPerTradePercent: {
    label: 'Risk per trade (% of balance)',
    hint: 'How much of the account balance the EA may risk on a single trade.',
    step: '0.05',
  },
  maxDailyLossPercent: {
    label: 'Maximum daily loss (%)',
    hint: 'The EA stops opening new trades for the day when this loss is reached.',
    step: '0.5',
  },
  maxTradesPerDay: {
    label: 'Maximum trades per day',
    hint: 'A hard cap on new positions per trading day.',
    step: '1',
  },
  maxOpenPositions: {
    label: 'Maximum open positions',
    hint: 'Keeps the EA from stacking several trades from the same signal.',
    step: '1',
  },
};

export default function RiskManagement() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [bounds, setBounds] = useState<Meta['riskBounds'] | null>(null);
  const [risk, setRisk] = useState<RiskSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'good' | 'bad' | 'warn' | 'info'; text: string } | null>(
    null,
  );

  const load = useCallback(async () => {
    try {
      const [settingsResult, metaResult] = await Promise.all([api.getSettings(), api.meta()]);
      setSettings(settingsResult);
      setRisk({ ...settingsResult.risk });
      setBounds(metaResult.riskBounds);
    } catch (err) {
      setNotice({ tone: 'bad', text: err instanceof Error ? err.message : 'Could not load risk settings.' });
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function save() {
    if (!risk) return;
    setSaving(true);
    setNotice(null);
    try {
      const result = await api.updateSettings({ risk });
      setSettings(result.settings);
      setRisk({ ...result.settings.risk });
      setNotice({ tone: 'good', text: 'Risk limits saved. The EA applies them on its next cycle.' });
    } catch (err) {
      const apiError = err as ApiError;
      setNotice({ tone: 'bad', text: apiError.message });
    } finally {
      setSaving(false);
    }
  }

  const dirty = Boolean(settings && risk && JSON.stringify(settings.risk) !== JSON.stringify(risk));

  return (
    <>
      <PageHeader
        title="Risk Management"
        subtitle="Account-level limits. Each strategy also carries its own limits, and the stricter one wins."
        actions={
          <button type="button" className="btn primary" onClick={save} disabled={saving || !dirty}>
            {saving ? 'Saving…' : 'Save limits'}
          </button>
        }
      />

      {notice ? (
        <div className="section">
          <Notice tone={notice.tone}>{notice.text}</Notice>
        </div>
      ) : null}

      <div className="section">
        <Notice tone="warn" title="These limits protect the account, not the strategy.">
          They cannot make a losing strategy profitable. They stop the EA from opening new trades once
          a limit is hit — they never invent trades, and they never override broker rules.
        </Notice>
      </div>

      <div className="section">
        <Card title="Account limits">
          {risk && bounds ? (
            <div className="form-grid">
              {(Object.keys(LABELS) as (keyof RiskSettings)[]).map((key) => (
                <div className="field" key={key}>
                  <label htmlFor={key}>{LABELS[key].label}</label>
                  <input
                    id={key}
                    type="number"
                    min={bounds[key].min}
                    max={bounds[key].max}
                    step={LABELS[key].step}
                    value={risk[key]}
                    onChange={(event) =>
                      setRisk({ ...risk, [key]: Number(event.target.value) })
                    }
                  />
                  <span className="hint">
                    {LABELS[key].hint} Allowed range: {bounds[key].min}–{bounds[key].max}.
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="loading">Loading…</div>
          )}
        </Card>
      </div>

      <div className="section">
        <Card title="How the EA enforces these">
          <ul className="bullets">
            <li>Before every order it checks the daily loss and the trades-per-day counter.</li>
            <li>When a limit is reached, new entries stop for the rest of the day; open trades keep their SL/TP.</li>
            <li>One position per signal — the EA records the signal so the same setup is not re-entered.</li>
            <li>Every rejection is written to the journal with the reason, so you can audit it.</li>
          </ul>
        </Card>
      </div>
    </>
  );
}
