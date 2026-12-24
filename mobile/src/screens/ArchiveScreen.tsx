import React, { useEffect, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  ENG_TO_UI,
  ENGINES,
  type ArchivedSession,
  type ArchivePreviewState,
  type EngineKey,
  type Host,
} from '@musedesk/core';

export function ArchiveScreen({
  host,
  sessions,
  loading,
  preview,
  adoptingSessionId,
  onBack,
  onList,
  onScan,
  onPreview,
  onAdopt,
}: {
  host: Host | null;
  sessions: ArchivedSession[];
  loading: boolean;
  preview: ArchivePreviewState;
  adoptingSessionId: string | null;
  onBack: () => void;
  onList: (wsId: string, engine: string, query: string) => void;
  onScan: () => void;
  onPreview: (sessionId: string) => void;
  onAdopt: (sessionId: string, targetEngine: EngineKey, mode: 'native' | 'handoff') => boolean;
}) {
  const [query, setQuery] = useState('');
  const [eng, setEng] = useState<'all' | 'claude' | 'codex' | 'antigravity'>('all');
  const [picked, setPicked] = useState<ArchivedSession | null>(null);

  useEffect(() => {
    onList('all', eng, query.trim());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eng, query]);

  const openPreview = (s: ArchivedSession) => {
    setPicked(s);
    onPreview(s.id);
  };

  if (picked) {
    const sourceUI: EngineKey = ENG_TO_UI[picked.sourceEngine] || 'Antigravity';
    const sourceLogged = Boolean(host?.engines[sourceUI]?.logged);
    const others = ENGINES.filter((e) => e !== sourceUI && host?.engines[e]?.logged);
    const busy = adoptingSessionId === picked.id;

    return (
      <View style={styles.root}>
        <View style={styles.header}>
          <Pressable onPress={() => setPicked(null)}>
            <Text style={styles.link}>← 返回列表</Text>
          </Pressable>
          <Text style={styles.title} numberOfLines={1}>
            {picked.title}
          </Text>
        </View>
        <ScrollView contentContainerStyle={{ padding: 14, gap: 10 }}>
          {preview.loading ? (
            <Text style={styles.muted}>正在读取原会话记录…</Text>
          ) : (
            preview.messages.map((m, idx) => (
              <View
                key={idx}
                style={[styles.previewBubble, m.from === 'user' ? styles.previewUser : styles.previewBot]}
              >
                <Text style={styles.previewText}>{m.text.slice(0, 600)}</Text>
              </View>
            ))
          )}
        </ScrollView>
        <View style={styles.adoptBar}>
          <Pressable
            disabled={!sourceLogged || busy}
            onPress={() => onAdopt(picked.id, sourceUI, 'native')}
            style={[styles.primaryBtn, (!sourceLogged || busy) && { opacity: 0.4 }]}
          >
            <Text style={styles.primaryBtnText}>
              {busy ? '接管中…' : sourceLogged ? `原引擎续聊（${sourceUI}）` : `${sourceUI} 未登录`}
            </Text>
          </Pressable>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {others.map((e) => (
              <Pressable
                key={e}
                disabled={busy}
                onPress={() => onAdopt(picked.id, e, 'handoff')}
                style={styles.handoffBtn}
              >
                <Text style={styles.handoffText}>用 {e} 跨引擎接手</Text>
              </Pressable>
            ))}
          </View>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Pressable onPress={onBack}>
          <Text style={styles.link}>← 返回</Text>
        </Pressable>
        <Text style={styles.title}>本机历史会话汇总</Text>
        <Pressable onPress={onScan}>
          <Text style={styles.link}>{loading ? '扫描中…' : '重扫'}</Text>
        </Pressable>
      </View>

      <View style={styles.searchWrap}>
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="搜索历史标题、项目或内容…"
          placeholderTextColor="#6b7280"
          style={styles.searchInput}
        />
      </View>

      <View style={styles.filterRow}>
        {(['all', 'claude', 'codex', 'antigravity'] as const).map((k) => (
          <Pressable key={k} onPress={() => setEng(k)} style={[styles.chip, eng === k && styles.chipActive]}>
            <Text style={[styles.chipText, eng === k && { color: '#fff' }]}>
              {k === 'all' ? '全部' : k === 'antigravity' ? 'Antigravity' : k}
            </Text>
          </Pressable>
        ))}
      </View>

      <FlatList
        data={sessions}
        keyExtractor={(s) => s.id}
        contentContainerStyle={{ padding: 14, gap: 10 }}
        renderItem={({ item }) => (
          <Pressable onPress={() => openPreview(item)} style={styles.card}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Text style={styles.engBadge}>{ENG_TO_UI[item.sourceEngine] || item.sourceEngine}</Text>
              <Text style={styles.muted}>
                {item.workspaceName || ''} · {item.messageCount} 条
              </Text>
            </View>
            <Text style={styles.cardTitle} numberOfLines={1}>
              {item.title}
            </Text>
            <Text style={styles.muted} numberOfLines={2}>
              {item.preview}
            </Text>
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.1)',
  },
  link: { color: '#38bdf8', fontSize: 14, fontWeight: '600' },
  title: { color: '#fff', fontSize: 16, fontWeight: '700', flex: 1, textAlign: 'center' },
  searchWrap: { paddingHorizontal: 14, paddingTop: 10 },
  searchInput: {
    backgroundColor: '#1a1d28',
    color: '#fff',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 13.5,
  },
  filterRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 14, paddingTop: 10 },
  chip: { backgroundColor: '#1a1d28', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  chipActive: { backgroundColor: '#0a84ff' },
  chipText: { color: '#9ca3af', fontSize: 12, fontWeight: '600' },
  card: {
    backgroundColor: '#14161f',
    borderRadius: 18,
    padding: 14,
    gap: 4,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.06)',
  },
  engBadge: { color: '#38bdf8', fontSize: 11, fontWeight: '700' },
  cardTitle: { color: '#fff', fontSize: 14.5, fontWeight: '700', marginTop: 2 },
  muted: { color: '#9ca3af', fontSize: 12 },
  previewBubble: { borderRadius: 16, padding: 12, maxWidth: '88%' },
  previewUser: { alignSelf: 'flex-end', backgroundColor: '#0a84ff' },
  previewBot: { alignSelf: 'flex-start', backgroundColor: '#1b1e2b' },
  previewText: { color: '#fff', fontSize: 13, lineHeight: 19 },
  adoptBar: {
    padding: 14,
    gap: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.1)',
    backgroundColor: '#0e1017',
  },
  primaryBtn: { backgroundColor: '#0a84ff', borderRadius: 999, paddingVertical: 12, alignItems: 'center' },
  primaryBtnText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  handoffBtn: {
    flex: 1,
    backgroundColor: '#1f2330',
    borderRadius: 999,
    paddingVertical: 10,
    alignItems: 'center',
  },
  handoffText: { color: '#e5e7eb', fontSize: 12.5, fontWeight: '600' },
});
