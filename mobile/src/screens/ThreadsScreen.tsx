import React, { useMemo } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { Agent, ArchiveStats, Host, Thread, WorkspaceInfo } from '@musedesk/core';

export function ThreadsScreen({
  host,
  agents,
  threads,
  workspaces,
  selectedWorkspaceId,
  archiveStats,
  onSelectWorkspace,
  onSelectThread,
  onOpenArchive,
  onOpenDocs,
  onQuickCreateAgent,
  onDisconnect,
}: {
  host: Host | null;
  agents: Agent[];
  threads: Thread[];
  workspaces: WorkspaceInfo[];
  selectedWorkspaceId: string;
  archiveStats: ArchiveStats;
  onSelectWorkspace: (id: string) => void;
  onSelectThread: (threadId: string) => void;
  onOpenArchive: () => void;
  onOpenDocs: () => void;
  onQuickCreateAgent: () => void;
  onDisconnect: () => void;
}) {
  const realWorkspaces = useMemo(() => workspaces.filter((w) => w.id !== 'ws_shared'), [workspaces]);
  const activeWs = useMemo(() => workspaces.find((w) => w.id === selectedWorkspaceId), [workspaces, selectedWorkspaceId]);

  const hostThreads = useMemo(() => {
    if (!host) return [];
    return threads.filter((t) => {
      if (t.hostId !== host.id) return false;
      if (!activeWs) return true;
      return t.workspaceId === activeWs.id || (Boolean(activeWs.rootPath) && t.workspace.startsWith(activeWs.rootPath));
    });
  }, [host, threads, activeWs]);

  const agentById = (id: string) => agents.find((a) => a.id === id);

  return (
    <View style={styles.root}>
      {/* Workspace Filter Pills */}
      {realWorkspaces.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.wsRow}>
          <Pressable
            onPress={() => onSelectWorkspace('all')}
            style={[styles.wsPill, selectedWorkspaceId === 'all' && styles.wsPillActive]}
          >
            <Text style={[styles.wsPillText, selectedWorkspaceId === 'all' && styles.wsPillTextActive]}>
              全部项目 ({realWorkspaces.length})
            </Text>
          </Pressable>
          {realWorkspaces.map((w) => {
            const active = selectedWorkspaceId === w.id;
            return (
              <Pressable
                key={w.id}
                onPress={() => onSelectWorkspace(w.id)}
                style={[styles.wsPill, active && styles.wsPillActive]}
              >
                <Text style={[styles.wsPillText, active && styles.wsPillTextActive]}>{w.name}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      {/* Quick Action Cards: Archive Takeover + Shared Docs */}
      <View style={styles.quickRow}>
        <Pressable onPress={onOpenArchive} style={[styles.quickCard, { backgroundColor: 'rgba(10,132,255,0.16)' }]}>
          <Text style={styles.quickTitle}>历史会话汇总</Text>
          <Text style={styles.quickSub}>{archiveStats.sessionCount} 条会话 · 一键接管</Text>
        </Pressable>
        <Pressable onPress={onOpenDocs} style={[styles.quickCard, { backgroundColor: 'rgba(125,122,255,0.16)' }]}>
          <Text style={[styles.quickTitle, { color: '#a5a3ff' }]}>共享文档</Text>
          <Text style={styles.quickSub}>{archiveStats.docCount} 份 · 三引擎共享</Text>
        </Pressable>
      </View>

      {/* Threads List */}
      <FlatList
        data={hostThreads}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 96 }}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>{host ? `${host.name} 已就绪` : '尚未检测到在线主机'}</Text>
            <Text style={styles.emptySub}>
              点击上方「历史会话汇总」接管电脑上的老会话，或新建一个 Agent 立刻远程干活。
            </Text>
            <Pressable onPress={onQuickCreateAgent} style={styles.createBtn}>
              <Text style={styles.createBtnText}>+ 新建 Agent</Text>
            </Pressable>
          </View>
        }
        renderItem={({ item }) => {
          const agent = item.type === 'dm' ? agentById(item.agentId) : undefined;
          const title = item.type === 'group' ? item.name : agent?.name || item.name || 'Agent';
          const badge = item.type === 'group' ? `${item.members.length} 人群聊` : agent?.engine || 'Antigravity';
          const last = [...item.messages].reverse().find((m) => m.from !== 'system');
          return (
            <Pressable onPress={() => onSelectThread(item.id)} style={styles.threadCard}>
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>{title.slice(0, 1).toUpperCase()}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <View style={styles.threadTop}>
                  <Text style={styles.threadTitle} numberOfLines={1}>
                    {title}
                  </Text>
                  <Text style={styles.threadBadge}>{badge}</Text>
                </View>
                <Text style={styles.threadPreview} numberOfLines={1}>
                  {item.typing.length > 0 ? '正在输出…' : last?.text || '点击开始对话'}
                </Text>
              </View>
            </Pressable>
          );
        }}
      />

      {/* Footer Actions */}
      <View style={styles.footerBar}>
        <Pressable onPress={onQuickCreateAgent} style={styles.footerPrimary}>
          <Text style={styles.footerPrimaryText}>+ 新建 Agent</Text>
        </Pressable>
        <Pressable onPress={onDisconnect} style={styles.footerSecondary}>
          <Text style={styles.footerSecondaryText}>断开连接</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  wsRow: { paddingHorizontal: 16, paddingVertical: 10, gap: 8 },
  wsPill: {
    backgroundColor: '#1b1d28',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
  },
  wsPillActive: { backgroundColor: '#0a84ff' },
  wsPillText: { color: '#9ca3af', fontSize: 12, fontWeight: '600' },
  wsPillTextActive: { color: '#fff' },
  quickRow: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, marginBottom: 12 },
  quickCard: { flex: 1, borderRadius: 18, padding: 13 },
  quickTitle: { color: '#38bdf8', fontSize: 14, fontWeight: '700' },
  quickSub: { color: '#cbd5e1', fontSize: 11, marginTop: 3 },
  threadCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#14161f',
    borderRadius: 20,
    padding: 13,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.06)',
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#2563eb',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: '#fff', fontSize: 17, fontWeight: '700' },
  threadTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  threadTitle: { color: '#fff', fontSize: 15, fontWeight: '700', flex: 1 },
  threadBadge: { color: '#9ca3af', fontSize: 11, fontWeight: '600' },
  threadPreview: { color: '#9ca3af', fontSize: 12.5, marginTop: 3 },
  emptyBox: { alignItems: 'center', paddingVertical: 40, paddingHorizontal: 20 },
  emptyTitle: { color: '#fff', fontSize: 18, fontWeight: '700' },
  emptySub: { color: '#9ca3af', fontSize: 13, textAlign: 'center', marginTop: 8, lineHeight: 20 },
  createBtn: {
    marginTop: 18,
    backgroundColor: '#0a84ff',
    paddingHorizontal: 20,
    paddingVertical: 11,
    borderRadius: 999,
  },
  createBtnText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  footerBar: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 12,
    flexDirection: 'row',
    gap: 10,
  },
  footerPrimary: {
    flex: 1,
    backgroundColor: '#0a84ff',
    borderRadius: 999,
    paddingVertical: 12,
    alignItems: 'center',
  },
  footerPrimaryText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  footerSecondary: {
    backgroundColor: '#1f2330',
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 12,
    alignItems: 'center',
  },
  footerSecondaryText: { color: '#9ca3af', fontSize: 13, fontWeight: '600' },
});
