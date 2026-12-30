export * from '@musedesk/core';
export * from './maintenance';

export type TeamAccessMode = 'shared_scope' | 'isolated_tenant';

declare module '@musedesk/core' {
  interface Host {
    accessMode?: TeamAccessMode;
    tenantId?: string;
  }

  interface ApiHostDTO {
    accessMode?: TeamAccessMode;
    tenantId?: string;
  }
}
