import React, { useEffect, useState, type ComponentType } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import {
  ENGINES,
  registerMuseDeskPlugins,
  type MuseDeskPlugins,
  type SessionIdentity,
} from '@musedesk/core';
import { useMobileStore } from './src/store/useMobileStore';
import { DynamicIslandBar } from './src/components/DynamicIslandBar';
import { ConnectScreen } from './src/screens/ConnectScreen';
import { ThreadsScreen } from './src/screens/ThreadsScreen';
import { ChatScreen } from './src/screens/ChatScreen';
import { ArchiveScreen } from './src/screens/ArchiveScreen';
import { DocsScreen } from './src/screens/DocsScreen';
import { requestNotificationPermission } from './src/lib/notifications';

export interface ExternalAuthGateProps {
  initialServerUrl?: string;
  onAuthenticated: (serverUrl: string, token: string, identity: SessionIdentity) => Promise<void>;
}

export interface MuseDeskMobileAppProps {
  /** Commercial builds (musedesk-cloud/mobile-pro) inject proprietary Auth & Billing adapters here. */
  plugins?: Partial<MuseDeskPlugins>;
  /** Optional replacement auth gate screen (e.g. Cloud Email/Apple Sign-In). */
  AuthGateComponent?: ComponentType<ExternalAuthGateProps>;
}

type ScreenView = 'threads' | 'archive' | 'docs';

export function MuseDeskMobileApp({ plugins, AuthGateComponent }: MuseDeskMobileAppProps) {
  const [view, setView] = useState<ScreenView>('threads');
  const {
    booted,
    serverUrl,
    identity,
    hosts,
    activeHostId,
    agents,
    threads,
    activeThreadId,
    workspaces,
    selectedWorkspaceId,
    archiveStats,
    archiveSessions,
    archiveLoading,
    archivePreview,
    adoptingSessionId,
    sharedDocs,
    docReader,
    wsStatus,
    probingEngines,
    toast,
    boot,
    connectSelfHosted,
    completeExternalAuth,
    disconnect,
    selectThread,
    selectWorkspace,
    sendMessage,
    answerPermission,
    setAgentPermission,
    switchAgentEngine,
    createAgent,
    refreshQuotas,
    listArchive,
    scanArchive,
    previewSession,
    adoptSession,
    readDoc,
    clearDocReader,
    pinDoc,
    saveDoc,
  } = useMobileStore();

  useEffect(() => {
    if (plugins) registerMuseDeskPlugins(plugins);
    void boot();
    void requestNotificationPermission();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeHost = hosts.find((h) => h.id === activeHostId) ?? null;
  const activeThread = threads.find((t) => t.id === activeThreadId) ?? null;
  const activeAgent = activeThread?.agentId ? agents.find((a) => a.id === activeThread.agentId) : undefined;

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        <StatusBar style="light" />
        {!booted ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color="#0a84ff" />
          </View>
        ) : !identity ? (
          AuthGateComponent ? (
            <AuthGateComponent initialServerUrl={serverUrl} onAuthenticated={completeExternalAuth} />
          ) : (
            <ConnectScreen initialServerUrl={serverUrl} onConnect={connectSelfHosted} />
          )
        ) : (
          <View style={styles.root}>
            <View style={{ paddingTop: 6, paddingBottom: 6 }}>
              <DynamicIslandBar
                host={activeHost}
                agents={agents}
                wsStatus={wsStatus}
                probing={probingEngines}
                toast={toast}
                onRefresh={refreshQuotas}
              />
            </View>

            {activeThread ? (
              <ChatScreen
                thread={activeThread}
                agent={activeAgent}
                agents={agents}
                onBack={() => selectThread(null)}
                onSend={sendMessage}
                onAnswerPermission={answerPermission}
                onTogglePermission={setAgentPermission}
                onSwitchEngine={switchAgentEngine}
              />
            ) : view === 'archive' ? (
              <ArchiveScreen
                host={activeHost}
                sessions={archiveSessions}
                loading={archiveLoading}
                preview={archivePreview}
                adoptingSessionId={adoptingSessionId}
                onBack={() => setView('threads')}
                onList={listArchive}
                onScan={scanArchive}
                onPreview={previewSession}
                onAdopt={(sid, eng, mode) => {
                  const ok = adoptSession(sid, eng, mode);
                  if (ok) setView('threads');
                  return ok;
                }}
              />
            ) : view === 'docs' ? (
              <DocsScreen
                docs={sharedDocs}
                reader={docReader}
                onBack={() => setView('threads')}
                onRead={readDoc}
                onClearReader={clearDocReader}
                onPin={pinDoc}
                onSave={saveDoc}
              />
            ) : (
              <ThreadsScreen
                host={activeHost}
                agents={agents}
                threads={threads}
                workspaces={workspaces}
                selectedWorkspaceId={selectedWorkspaceId}
                archiveStats={archiveStats}
                onSelectWorkspace={selectWorkspace}
                onSelectThread={(tid) => selectThread(tid)}
                onOpenArchive={() => setView('archive')}
                onOpenDocs={() => setView('docs')}
                onQuickCreateAgent={() => {
                  const eng = (activeHost && ENGINES.find((e) => activeHost.engines[e]?.logged)) || 'Antigravity';
                  const ws = workspaces.find((w) => w.id === selectedWorkspaceId)?.rootPath;
                  createAgent(`移动助手 ${agents.length + 1}`, '全栈开发', eng, ws);
                }}
                onDisconnect={() => void disconnect()}
              />
            )}
          </View>
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

export default function App() {
  return <MuseDeskMobileApp />;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#07080c' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
