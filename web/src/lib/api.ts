import type { EngineInfo, HealthResponse, PairCodeResponse, Skill, User } from '@/types/musedesk';

export interface ApiResult<T> {
  ok: boolean;
  status: number;
  data: T & { error?: string; message?: string };
}

async function request<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
  const res = await fetch(path, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; message?: string };
  return { ok: res.ok, status: res.status, data };
}

export interface ApiHostDTO {
  id: string;
  name: string;
  kind: string;
  os: string;
  arch: string;
  status: 'online' | 'offline';
  engines?: EngineInfo[];
}

export const api = {
  health: () => request<HealthResponse>('/healthz'),
  me: () => request<{ user: User }>('/api/auth/me'),
  login: (email: string, password: string) =>
    request<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  register: (email: string, password: string, displayName?: string) =>
    request<{ token: string; user: User }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password, displayName }),
    }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST', body: '{}' }),

  listHosts: () => request<{ hosts: ApiHostDTO[] }>('/api/hosts'),
  createPairCode: () => request<PairCodeResponse>('/api/hosts/pair-code', { method: 'POST', body: '{}' }),
  deleteHost: (hostId: string) =>
    request<{ ok: boolean }>(`/api/hosts/${encodeURIComponent(hostId)}`, { method: 'DELETE' }),

  listSkills: () => request<{ skills: Skill[] }>('/api/skills'),
  installSkill: (source: string, description: string) =>
    request<{ skill: Skill }>('/api/skills', {
      method: 'POST',
      body: JSON.stringify({ source, description }),
    }),
  toggleSkill: (name: string, enabled: boolean) =>
    request<{ skill: Skill }>(`/api/skills/${encodeURIComponent(name)}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    }),
  deleteSkill: (name: string) =>
    request<{ ok: boolean }>(`/api/skills/${encodeURIComponent(name)}`, { method: 'DELETE' }),
};
