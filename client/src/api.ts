import type {
  ApiError,
  AppSettings,
  AppStatus,
  Direction,
  Interpretation,
  JournalEntry,
  Meta,
  PerformanceReport,
  Readiness,
  RiskSettings,
  Strategy,
  StrategyResponse,
} from './types';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers: {
        ...(init?.body ? { 'content-type': 'application/json' } : {}),
        ...(init?.headers || {}),
      },
    });
  } catch {
    throw Object.assign(new Error('Cannot reach the Reedoh server. Is it running?'), {
      status: 0,
    }) as ApiError;
  }

  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const body = (payload || {}) as { error?: string; errors?: ApiError['errors']; missing?: string[] };
    const error = Object.assign(new Error(body.error || `Request failed (${response.status})`), {
      status: response.status,
      errors: body.errors,
      missing: body.missing,
    }) as ApiError;
    throw error;
  }

  return payload as T;
}

export const api = {
  status: () => request<AppStatus>('/api/status'),
  meta: () => request<Meta>('/api/meta'),

  listStrategies: () => request<{ strategies: Strategy[] }>('/api/strategies'),
  getStrategy: (id: string) => request<{ strategy: Strategy; readiness: Readiness }>(`/api/strategies/${id}`),
  createStrategy: (body: unknown) =>
    request<StrategyResponse>('/api/strategies', { method: 'POST', body: JSON.stringify(body) }),
  updateStrategy: (id: string, body: unknown) =>
    request<StrategyResponse>(`/api/strategies/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  setActivation: (id: string, active: boolean) =>
    request<{ strategy: Strategy; note?: string }>(`/api/strategies/${id}/activation`, {
      method: 'POST',
      body: JSON.stringify({ active }),
    }),
  deleteStrategy: (id: string) => request<{ ok: true }>(`/api/strategies/${id}`, { method: 'DELETE' }),
  interpretStrategy: (id: string) =>
    request<{ interpretation: Interpretation; approved: boolean }>(`/api/strategies/${id}/interpretation`, {
      method: 'POST',
    }),
  approveStrategy: (id: string, approve: boolean, fingerprint?: string) =>
    request<{ strategy: Strategy; interpretation?: Interpretation; note?: string }>(
      `/api/strategies/${id}/approval`,
      { method: 'POST', body: JSON.stringify({ approve, fingerprint }) },
    ),

  listJournal: (params: Record<string, string> = {}) => {
    const query = new URLSearchParams(
      Object.entries(params).filter(([, value]) => value !== ''),
    ).toString();
    return request<{ entries: JournalEntry[]; total: number }>(
      `/api/journal${query ? `?${query}` : ''}`,
    );
  },

  getPerformance: (params: Record<string, string> = {}) => {
    const query = new URLSearchParams(
      Object.entries(params).filter(([, value]) => value !== ''),
    ).toString();
    return request<PerformanceReport>(`/api/performance${query ? `?${query}` : ''}`);
  },

  getSettings: () => request<AppSettings>('/api/settings'),  updateSettings: (body: Record<string, unknown>) =>
    request<{ ok: true; settings: AppSettings; eaTokenOnce?: string }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
};

export type { Direction, RiskSettings };
