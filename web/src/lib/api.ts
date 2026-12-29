import {
  getMuseDeskPlugins,
  type ApiHostDTO,
  type DownloadsManifest,
  type HealthResponse,
  type PairCodeResponse,
  type Skill,
} from '@musedesk/core';

export type { ApiHostDTO };

export interface ApiResult<T> {
  ok: boolean;
  status: number;
  data: T & { error?: string; message?: string };
}

export async function request<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
  const res = await fetch(path, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; message?: string };
  return { ok: res.ok, status: res.status, data };
}

export const api = {
  health: () => request<HealthResponse>('/healthz'),
  getDownloadsManifest: () => request<DownloadsManifest>('/downloads/manifest.json'),
  checkSession: () => getMuseDeskPlugins().auth.checkSession(),
  logout: () => getMuseDeskPlugins().auth.signOut(),

  listHosts: () => request<{ hosts: ApiHostDTO[]; sharedHosts?: ApiHostDTO[] }>('/api/hosts'),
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
