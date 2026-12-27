import React, { useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { ENGINES, type Agent, type EngineKey, type Thread } from '@musedesk/core';

export function ChatScreen({
  thread,
  agent,
  agents,
  onBack,
  onSend,
  onAnswerPermission,
  onTogglePermission,
  onSwitchEngine,
}: {
  thread: Thread;
  agent?: Agent;
  agents: Agent[];
  onBack: () => void;
  onSend: (text: string) => void;
  onAnswerPermission: (threadId: string, msgIndex: number, allow: boolean) => void;
  onTogglePermission: (agentId: string, mode: 'auto' | 'ask') => void;
  onSwitchEngine: (threadId: string, agentId: string, engine: EngineKey) => void;
}) {
  const [input, setInput] = useState('');
  const listRef = useRef<FlatList>(null);
  const isAuto = (agent?.permissionMode ?? 'auto') === 'auto';

  const handleSend = () => {
    if (!input.trim()) return;
    onSend(input);
    setInput('');
  };

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 92 : 0}
    >
      {/* Chat Header */}
      <View style={styles.header}>
        <Pressable onPress={onBack} style={styles.backBtn}>
          <Text style={styles.backText}>← 返回</Text>
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.title} numberOfLines={1}>
            {thread.type === 'group' ? thread.name : agent?.name || 'Agent'}
          </Text>
          <Text style={styles.sub} numberOfLines={1}>
            {thread.workspace}
          </Text>
        </View>
        {agent && (
          <Pressable
            onPress={() => onTogglePermission(agent.id, isAuto ? 'ask' : 'auto')}
            style={[styles.permBtn, isAuto && styles.permBtnAuto]}
          >
            <Text style={[styles.permText, isAuto && { color: '#fbbf24' }]}>{isAuto ? '⚡ 自动' : '🛡 审批'}</Text>
          </Pressable>
        )}
      </View>

      {/* One-Tap Engine Switcher Bar */}
      {agent && (
        <View style={styles.engineBar}>
          {ENGINES.map((e) => {
            const active = agent.engine === e;
            return (
              <Pressable
                key={e}
                onPress={() => onSwitchEngine(thread.id, agent.id, e)}
                style={[styles.engineTab, active && styles.engineTabActive]}
              >
                <Text style={[styles.engineTabText, active && { color: '#fff' }]}>{e}</Text>
              </Pressable>
            );
          })}
        </View>
      )}

      {/* Message Feed */}
      <FlatList
        ref={listRef}
        data={thread.messages}
        keyExtractor={(m) => m.id}
        contentContainerStyle={{ padding: 14, gap: 10 }}
        onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
        renderItem={({ item, index }) => {
          if (item.from === 'system') {
            return (
              <View style={styles.sysPill}>
                <Text style={styles.sysText}>{item.text}</Text>
              </View>
            );
          }
          const isUser = item.from === 'user';
          const sender = !isUser ? agents.find((a) => a.id === item.from) : undefined;
          return (
            <View style={[styles.msgRow, isUser ? { alignItems: 'flex-end' } : { alignItems: 'flex-start' }]}>
              {!isUser && (
                <Text style={styles.senderMeta}>
                  {sender?.name || 'Agent'} · {item.engine || sender?.engine || 'Antigravity'}
                </Text>
              )}
              {item.text ? (
                <View style={[styles.bubble, isUser ? styles.bubbleUser : styles.bubbleBot]}>
                  <Text style={styles.bubbleText}>{item.text}</Text>
                </View>
              ) : null}
              {item.approval && !item.approval.done && (
                <View style={styles.approvalCard}>
                  <Text style={styles.approvalTitle}>需要你确认执行</Text>
                  <Text style={styles.approvalCmd}>{item.approval.cmd}</Text>
                  <View style={styles.approvalActions}>
                    <Pressable
                      onPress={() => onAnswerPermission(thread.id, index, false)}
                      style={styles.denyBtn}
                    >
                      <Text style={styles.denyText}>拒绝</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => onAnswerPermission(thread.id, index, true)}
                      style={styles.allowBtn}
                    >
                      <Text style={styles.allowText}>允许执行</Text>
                    </Pressable>
                  </View>
                </View>
              )}
            </View>
          );
        }}
      />

      {/* Composer */}
      <View style={styles.composer}>
        <TextInput
          value={input}
          onChangeText={setInput}
          placeholder="输入指令，直接远程指挥电脑干活…"
          placeholderTextColor="#6b7280"
          multiline
          style={styles.input}
        />
        <Pressable
          onPress={handleSend}
          disabled={!input.trim()}
          style={[styles.sendBtn, !input.trim() && { opacity: 0.4 }]}
        >
          <Text style={styles.sendText}>发送</Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.1)',
  },
  backBtn: { paddingVertical: 6, paddingRight: 6 },
  backText: { color: '#38bdf8', fontSize: 14, fontWeight: '600' },
  title: { color: '#fff', fontSize: 16, fontWeight: '700' },
  sub: { color: '#9ca3af', fontSize: 11, marginTop: 1 },
  permBtn: {
    backgroundColor: '#1f2330',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  permBtnAuto: { backgroundColor: 'rgba(251,191,36,0.16)' },
  permText: { color: '#cbd5e1', fontSize: 12, fontWeight: '700' },
  engineBar: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: '#0e1017',
  },
  engineTab: {
    flex: 1,
    paddingVertical: 6,
    borderRadius: 10,
    alignItems: 'center',
    backgroundColor: '#181b26',
  },
  engineTabActive: { backgroundColor: '#0a84ff' },
  engineTabText: { color: '#9ca3af', fontSize: 12, fontWeight: '700' },
  sysPill: {
    alignSelf: 'center',
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  sysText: { color: '#9ca3af', fontSize: 11 },
  msgRow: { gap: 4 },
  senderMeta: { color: '#9ca3af', fontSize: 11, marginLeft: 4 },
  bubble: { maxWidth: '86%', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10 },
  bubbleUser: { backgroundColor: '#0a84ff', borderBottomRightRadius: 4 },
  bubbleBot: { backgroundColor: '#1c1f2b', borderBottomLeftRadius: 4 },
  bubbleText: { color: '#fff', fontSize: 14.5, lineHeight: 21 },
  approvalCard: {
    width: '92%',
    backgroundColor: '#191b24',
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: 'rgba(251,191,36,0.45)',
    marginTop: 4,
  },
  approvalTitle: { color: '#fbbf24', fontSize: 12, fontWeight: '700' },
  approvalCmd: { color: '#e5e7eb', fontSize: 12, marginTop: 4, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace' },
  approvalActions: { flexDirection: 'row', gap: 8, marginTop: 10 },
  denyBtn: { flex: 1, backgroundColor: '#272a38', borderRadius: 999, paddingVertical: 8, alignItems: 'center' },
  denyText: { color: '#e5e7eb', fontSize: 12, fontWeight: '600' },
  allowBtn: { flex: 1, backgroundColor: '#0a84ff', borderRadius: 999, paddingVertical: 8, alignItems: 'center' },
  allowText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    padding: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.1)',
    backgroundColor: '#0e1017',
  },
  input: {
    flex: 1,
    maxHeight: 110,
    backgroundColor: '#1a1d28',
    color: '#fff',
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14.5,
  },
  sendBtn: {
    backgroundColor: '#0a84ff',
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  sendText: { color: '#fff', fontSize: 13.5, fontWeight: '700' },
});
