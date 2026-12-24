import React, { useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { DocReaderState, SharedDoc } from '@musedesk/core';

export function DocsScreen({
  docs,
  reader,
  onBack,
  onRead,
  onClearReader,
  onPin,
  onSave,
}: {
  docs: SharedDoc[];
  reader: DocReaderState;
  onBack: () => void;
  onRead: (id: string) => void;
  onClearReader: () => void;
  onPin: (id: string, pinned: boolean) => void;
  onSave: (workspaceId: string, title: string, content: string, pinned: boolean) => boolean;
}) {
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');

  if (creating) {
    return (
      <View style={styles.root}>
        <View style={styles.header}>
          <Pressable onPress={() => setCreating(false)}>
            <Text style={styles.link}>取消</Text>
          </Pressable>
          <Text style={styles.title}>新建共享文档</Text>
          <Pressable
            onPress={() => {
              if (!title.trim() || !content.trim()) return;
              if (onSave('ws_shared', title.trim(), content.trim(), true)) {
                setTitle('');
                setContent('');
                setCreating(false);
              }
            }}
          >
            <Text style={styles.link}>保存</Text>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="文档标题（如：接口规范 / 待办列表）"
            placeholderTextColor="#6b7280"
            style={styles.input}
          />
          <TextInput
            value={content}
            onChangeText={setContent}
            placeholder="# Markdown 内容&#10;保存后自动共享给 Claude、Codex 与Antigravity。"
            placeholderTextColor="#6b7280"
            multiline
            style={[styles.input, { minHeight: 220, textAlignVertical: 'top' }]}
          />
        </ScrollView>
      </View>
    );
  }

  if (reader.docId) {
    return (
      <View style={styles.root}>
        <View style={styles.header}>
          <Pressable onPress={onClearReader}>
            <Text style={styles.link}>← 返回</Text>
          </Pressable>
          <Text style={styles.title} numberOfLines={1}>
            {reader.doc?.title || '共享文档'}
          </Text>
          {reader.doc && (
            <Pressable onPress={() => onPin(reader.doc!.id, !reader.doc!.pinned)}>
              <Text style={styles.link}>{reader.doc.pinned ? '已钉选' : '钉选'}</Text>
            </Pressable>
          )}
        </View>
        <ScrollView contentContainerStyle={{ padding: 16 }}>
          <Text style={styles.docBody}>{reader.loading ? '正在加载…' : reader.content}</Text>
        </ScrollView>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Pressable onPress={onBack}>
          <Text style={styles.link}>← 返回</Text>
        </Pressable>
        <Text style={styles.title}>三引擎共享文档</Text>
        <Pressable onPress={() => setCreating(true)}>
          <Text style={styles.link}>+ 新建</Text>
        </Pressable>
      </View>

      <FlatList
        data={docs}
        keyExtractor={(d) => d.id}
        contentContainerStyle={{ padding: 14, gap: 10 }}
        renderItem={({ item }) => (
          <Pressable onPress={() => onRead(item.id)} style={[styles.card, item.pinned && styles.cardPinned]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={styles.cardTitle} numberOfLines={1}>
                {item.title}
              </Text>
              <Pressable onPress={() => onPin(item.id, !item.pinned)} style={styles.pinPill}>
                <Text style={styles.pinText}>{item.pinned ? '已钉选' : '钉选'}</Text>
              </Pressable>
            </View>
            <Text style={styles.muted} numberOfLines={2}>
              {item.summary || item.sourcePath}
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
  card: {
    backgroundColor: '#14161f',
    borderRadius: 18,
    padding: 14,
    gap: 6,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.06)',
  },
  cardPinned: { borderColor: 'rgba(10,132,255,0.5)', backgroundColor: 'rgba(10,132,255,0.12)' },
  cardTitle: { color: '#fff', fontSize: 14.5, fontWeight: '700', flex: 1, marginRight: 8 },
  pinPill: { backgroundColor: '#1f2330', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  pinText: { color: '#38bdf8', fontSize: 11, fontWeight: '700' },
  muted: { color: '#9ca3af', fontSize: 12 },
  docBody: { color: '#e5e7eb', fontSize: 13.5, lineHeight: 21 },
  input: {
    backgroundColor: '#1a1d28',
    color: '#fff',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
  },
});
