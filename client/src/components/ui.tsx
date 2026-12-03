import type { ReactNode } from 'react';
import type { Strategy } from '../types';

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="page-head">
      <div className="page-head-text">
        <h1>{title}</h1>
        {subtitle ? <p>{subtitle}</p> : null}
      </div>
      {actions ? <div className="btn-row">{actions}</div> : null}
    </div>
  );
}

export function Card({
  title,
  actions,
  children,
  className = '',
}: {
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`card ${className}`.trim()}>
      {title || actions ? (
        <div className="card-title">
          {title ? <h2>{title}</h2> : <span />}
          {actions ? <div className="btn-row">{actions}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function Field({
  label,
  hint,
  error,
  htmlFor,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {error ? <span className="field-error">{error}</span> : null}
      {hint && !error ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

export function Notice({
  tone = 'info',
  title,
  children,
}: {
  tone?: 'info' | 'warn' | 'bad' | 'good';
  title?: string;
  children: ReactNode;
}) {
  return (
    <div className={`notice ${tone}`}>
      <div>
        {title ? <strong>{title} </strong> : null}
        {children}
      </div>
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  disabled,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label: string;
  hint?: string;
}) {
  return (
    <div className="stack" style={{ gap: 4 }}>
      <label className="toggle">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span className="toggle-track" />
        <span>{label}</span>
      </label>
      {hint ? <span className="hint dim small">{hint}</span> : null}
    </div>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="empty-state">{children}</div>;
}

export function StrategyBadges({ strategy }: { strategy: Strategy }) {
  return (
    <>
      {strategy.status === 'active' ? (
        <span className="badge good">
          <span className="badge-dot" />
          Active
        </span>
      ) : (
        <span className="badge">
          <span className="badge-dot" />
          {strategy.status === 'inactive' ? 'Inactive' : 'Draft'}
        </span>
      )}
      {strategy.approved ? (
        <span className="badge info">Approved</span>
      ) : (
        <span className="badge warn">Not approved</span>
      )}
      {strategy.isExample ? <span className="badge">Example</span> : null}
      <span className="badge">v{strategy.version}</span>
    </>
  );
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function directionLabel(direction: string): string {
  if (direction === 'buy') return 'Buy only';
  if (direction === 'sell') return 'Sell only';
  return 'Both directions';
}
