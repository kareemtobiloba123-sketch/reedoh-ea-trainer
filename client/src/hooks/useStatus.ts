import { useEffect, useState } from 'react';
import { api } from '../api';
import type { AppStatus } from '../types';

/**
 * Polls /api/status so the header always shows the real EA/strategy state.
 * `refresh()` lets a page trigger an immediate re-read after a change.
 */
export function useStatus() {
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const next = await api.status();
        if (!cancelled) {
          setStatus(next);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unknown error');
      }
    };
    load();
    const timer = window.setInterval(load, 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [nonce]);

  return { status, error, refresh: () => setNonce((n) => n + 1) };
}
