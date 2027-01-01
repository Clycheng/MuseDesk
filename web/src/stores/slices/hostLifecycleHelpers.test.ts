import { describe, expect, it } from 'vitest';
import type { ApiHostDTO, DownloadsManifest, Host, Skill, Thread } from '@/types/musedesk';
import {
  mapCloudSkills,
  mergeSyncedHosts,
  mergeSyncedSkills,
  pickDefaultThreadForHost,
  resolveNextActiveHostId,
  resolveNextDownloadsManifest,
} from './hostLifecycleHelpers';

describe('hostLifecycleHelpers', () => {
  it('maps cloud skills and preserves local official, agent, and mounted skills on merge', () => {
    expect(mapCloudSkills({ ok: false })).toEqual([]);
    const cloud = mapCloudSkills({
      ok: true,
      data: {
        skills: [
          { name: 'cloud-a', source: 'private', description: '', enabled: true },
          { name: 'cloud-b', source: 'private', description: 'desc', enabled: false },
        ],
      },
    });
    expect(cloud[0]).toMatchObject({ name: 'cloud-a', description: '来自 private', enabled: true });
    expect(cloud[1]).toMatchObject({ name: 'cloud-b', enabled: false });

    const existing: Skill[] = [
      { name: 'off-1', source: 'official', description: 'official', enabled: true },
      { name: 'ag-1', source: 'agent', description: 'agent', enabled: true },
      { name: 'mnt-1', source: 'private', description: 'mounted', enabled: true, mountedEngines: ['claude'] },
      { name: 'stale-cloud', source: 'private', description: 'drop me', enabled: true },
    ];
    const mergedNames = mergeSyncedSkills(cloud, existing).map((s) => s.name);
    expect(mergedNames).toEqual(expect.arrayContaining(['cloud-a', 'cloud-b', 'off-1', 'ag-1', 'mnt-1']));
    expect(mergedNames).not.toContain('stale-cloud');
  });

  it('validates downloads manifest and falls back safely when invalid or offline', () => {
    const prev: DownloadsManifest = { version: '0.6.100', files: [] };
    const next: DownloadsManifest = { version: '0.6.121', files: [] };
    expect(resolveNextDownloadsManifest({ ok: true, data: next }, prev)).toEqual(next);
    expect(resolveNextDownloadsManifest({ ok: false, data: next }, prev)).toEqual(prev);
    expect(resolveNextDownloadsManifest({ ok: true, data: { version: 123 } as unknown as DownloadsManifest }, prev)).toEqual(prev);
  });

  it('merges synced hosts preserving quota usage, tenant isolation, and shared scope metadata', () => {
    const prevHosts: Host[] = [
      {
        id: 'h1', name: 'Old Mac', kind: 'mac', os: 'darwin', arch: 'arm64', status: 'online',
        nodeVersion: '0.6.120', accessRole: 'member', accessMode: 'isolated_tenant',
        tenantId: 'ten_1', sharedScope: { scopeType: 'workspace', scopeId: 'ws_1', scopeName: 'Alpha' },
        ownerName: 'Boss', engines: {},
        usage: { Claude: { plan: 'Pro', used: 40, reset: '2h', today: 5 } },
      },
    ];
    const rawHosts: ApiHostDTO[] = [
      { id: 'h1', name: 'Renamed Mac', kind: 'mac', os: 'darwin', arch: 'arm64', status: 'online', engines: [] },
      { id: 'h2', name: 'Fresh Linux', kind: 'linux', os: 'linux', arch: 'amd64', status: 'offline', engines: [] },
    ];
    const merged = mergeSyncedHosts(rawHosts, prevHosts);
    expect(merged[0]).toMatchObject({
      id: 'h1', name: 'Renamed Mac', nodeVersion: '0.6.120',
      accessRole: 'member', accessMode: 'isolated_tenant', tenantId: 'ten_1', ownerName: 'Boss',
    });
    expect(merged[0].sharedScope?.scopeId).toBe('ws_1');
    expect(merged[0].usage.Claude.used).toBe(40);
    expect(merged[1]).toMatchObject({ id: 'h2', kind: 'linux', accessRole: 'owner' });
    expect(merged[1].usage).toBeDefined();
  });

  it('resolves next active host priority and picks group-first default thread strictly per host', () => {
    const hosts = [{ id: 'h1' }, { id: 'h2' }] as Host[];
    expect(resolveNextActiveHostId(hosts, 'h2', 'h1')).toBe('h2');
    expect(resolveNextActiveHostId(hosts, 'missing', 'h2')).toBe('h2');
    expect(resolveNextActiveHostId(hosts, undefined, 'gone')).toBe('h1');
    expect(resolveNextActiveHostId([], undefined, 'h1')).toBe('');

    const threads = [
      { id: 'h2:grp', hostId: 'h2', type: 'group' },
      { id: 'h1:dm', hostId: 'h1', type: 'dm' },
      { id: 'h1:grp', hostId: 'h1', type: 'group' },
    ] as Thread[];
    expect(pickDefaultThreadForHost(threads, 'h1')?.id).toBe('h1:grp');
    expect(pickDefaultThreadForHost([threads[1]], 'h1')?.id).toBe('h1:dm');
    expect(pickDefaultThreadForHost(threads, 'h3')).toBeNull();
  });
});
