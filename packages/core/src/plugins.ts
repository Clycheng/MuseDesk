import type { AuthMode, SessionIdentity } from './types';

export interface AuthActionResult {
  ok: boolean;
  error?: string;
  identity?: SessionIdentity;
  token?: string;
}

/**
 * Open-Core Auth Plugin Contract.
 * - Public OSS repo (Clycheng/musedesk) ships ONLY SelfHostedAuthAdapter (single access token / QR, no user DB).
 * - Private commercial repo (musedesk-cloud) injects CloudAuthAdapter (multi-tenant accounts, OAuth, sessions).
 */
export interface AuthAdapter {
  readonly mode: AuthMode;
  checkSession(baseUrl?: string, token?: string): Promise<SessionIdentity | null>;
  signInWithToken?(accessToken: string, baseUrl?: string): Promise<AuthActionResult>;
  login?(email: string, password: string, baseUrl?: string): Promise<AuthActionResult>;
  register?(email: string, password: string, displayName?: string, baseUrl?: string): Promise<AuthActionResult>;
  signOut(baseUrl?: string): Promise<void>;
}

/**
 * Open-Core Billing Plugin Contract.
 * - Public OSS repo ships ONLY NoopBillingAdapter (zero paywall, zero payment code).
 * - Private commercial repo injects CloudBillingAdapter (Stripe / WeChat / Alipay / Apple IAP).
 */
export interface BillingAdapter {
  readonly enabled: boolean;
  planTitle(identity?: SessionIdentity | null): string;
  planSubtitle(identity?: SessionIdentity | null): string;
  canAddHost(currentCount: number, identity?: SessionIdentity | null): boolean;
  openUpgrade?: () => void;
}

export interface MuseDeskPlugins {
  auth: AuthAdapter;
  billing: BillingAdapter;
}

function buildUrl(path: string, baseUrl?: string): string {
  if (!baseUrl) return path;
  return baseUrl.replace(/\/+$/, '') + path;
}

export function createSelfHostedAuthAdapter(): AuthAdapter {
  return {
    mode: 'self-hosted',
    async checkSession(baseUrl, token) {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(buildUrl('/api/session', baseUrl), {
        credentials: baseUrl ? 'omit' : 'same-origin',
        headers,
      });
      if (!res.ok) return null;
      const data = (await res.json().catch(() => ({}))) as { user?: SessionIdentity; authorized?: boolean };
      if (data.user) return { ...data.user, mode: 'self-hosted' };
      if (data.authorized) {
        return {
          id: 'local-owner',
          email: 'self-hosted',
          displayName: '自托管工作台',
          mode: 'self-hosted',
        };
      }
      return null;
    },
    async signInWithToken(accessToken, baseUrl) {
      const res = await fetch(buildUrl('/api/access-token', baseUrl), {
        method: 'POST',
        credentials: baseUrl ? 'omit' : 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: accessToken.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        user?: SessionIdentity;
        message?: string;
      };
      if (!res.ok) {
        return { ok: false, error: data.message || '访问令牌无效，请检查自托管中继终端输出' };
      }
      return {
        ok: true,
        token: accessToken.trim(),
        identity: data.user ?? {
          id: 'local-owner',
          email: 'self-hosted',
          displayName: '自托管工作台',
          mode: 'self-hosted',
        },
      };
    },
    async signOut(baseUrl) {
      await fetch(buildUrl('/api/session/logout', baseUrl), {
        method: 'POST',
        credentials: baseUrl ? 'omit' : 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      }).catch(() => {});
    },
  };
}

export const noopBillingAdapter: BillingAdapter = {
  enabled: false,
  planTitle: () => '开源自托管版',
  planSubtitle: () => '无账号与主机数限制，数据完全保留在你的本机与自建服务器',
  canAddHost: () => true,
};

let activePlugins: MuseDeskPlugins = {
  auth: createSelfHostedAuthAdapter(),
  billing: noopBillingAdapter,
};

export function registerMuseDeskPlugins(partial: Partial<MuseDeskPlugins>) {
  activePlugins = {
    auth: partial.auth ?? activePlugins.auth,
    billing: partial.billing ?? activePlugins.billing,
  };
}

export function getMuseDeskPlugins(): MuseDeskPlugins {
  return activePlugins;
}
