import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

/**
 * Default Open-Source Self-Hosted Connection Screen.
 * Contains ZERO user registration, ZERO multi-tenant accounts, and ZERO payment/IAP code.
 * Commercial builds (musedesk-cloud/mobile-pro) pass a custom AuthGateComponent into MuseDeskMobileApp.
 */
export function ConnectScreen({
  initialServerUrl,
  onConnect,
}: {
  initialServerUrl?: string;
  onConnect: (serverUrl: string, accessToken: string) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [serverUrl, setServerUrl] = useState(initialServerUrl || '');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    const res = await onConnect(serverUrl, token);
    setBusy(false);
    if (!res.ok) setError(res.error || '连接失败，请检查地址与访问令牌');
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.root}>
      <View style={styles.card}>
        <View style={styles.logoBox}>
          <Text style={styles.logoText}>M</Text>
        </View>
        <Text style={styles.title}>连接自托管 MuseDesk</Text>
        <Text style={styles.sub}>
          开源版手机客户端无需注册账号，直接连接你自建的 MuseDesk Relay，统一指挥本机 Claude Code、Codex 与Antigravity。
        </Text>

        <Text style={styles.label}>自托管中继地址</Text>
        <TextInput
          value={serverUrl}
          onChangeText={setServerUrl}
          placeholder="https://relay.your-domain.com"
          placeholderTextColor="#7a7f8c"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          style={styles.input}
        />

        <Text style={[styles.label, { marginTop: 14 }]}>访问令牌（MUSEDESK_ACCESS_TOKEN）</Text>
        <TextInput
          value={token}
          onChangeText={setToken}
          placeholder="粘贴中继终端输出的访问令牌"
          placeholderTextColor="#7a7f8c"
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.input}
        />

        {error ? <Text style={styles.err}>{error}</Text> : null}

        <Pressable onPress={handleSubmit} disabled={busy} style={[styles.btn, busy && { opacity: 0.6 }]}>
          <Text style={styles.btnText}>{busy ? '正在连接…' : '连接工作台'}</Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#07080c', justifyContent: 'center', padding: 20 },
  card: {
    backgroundColor: '#14161f',
    borderRadius: 28,
    padding: 24,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  logoBox: {
    width: 60,
    height: 60,
    borderRadius: 18,
    backgroundColor: '#0a84ff',
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoText: { color: '#fff', fontSize: 30, fontWeight: '800' },
  title: { color: '#fff', fontSize: 22, fontWeight: '700', textAlign: 'center', marginTop: 16 },
  sub: { color: '#9ca3af', fontSize: 13, lineHeight: 20, textAlign: 'center', marginTop: 6, marginBottom: 20 },
  label: { color: '#d1d5db', fontSize: 12, fontWeight: '600', marginBottom: 6 },
  input: {
    backgroundColor: '#1f2330',
    color: '#fff',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
  },
  err: { color: '#ff453a', fontSize: 12, marginTop: 10 },
  btn: {
    marginTop: 22,
    backgroundColor: '#0a84ff',
    borderRadius: 999,
    paddingVertical: 14,
    alignItems: 'center',
  },
  btnText: { color: '#fff', fontSize: 15, fontWeight: '700' },
});
