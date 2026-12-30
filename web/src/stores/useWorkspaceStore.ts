import { parseNotifyLevel } from '@musedesk/core';
import { create } from 'zustand';
import { createAgentsSlice } from '@/stores/slices/agents';
import { createGenesisActionsSlice } from '@/stores/slices/genesisActions';
import { createHostLifecycleActionsSlice } from '@/stores/slices/hostLifecycleActions';
import { createLocalFsAndArchiveActionsSlice } from '@/stores/slices/localFsAndArchiveActions';
import { createMaintenanceSlice } from '@/stores/slices/maintenance';
import { createMemoryAndUpgradeActionsSlice } from '@/stores/slices/memoryAndUpgradeActions';
import { createMessagesSlice } from '@/stores/slices/messages';
import { NOTIFY_LEVEL_STORAGE_KEY, safeGetLocalStorage } from '@/stores/slices/storeHelpers';
import { createThreadsSlice } from '@/stores/slices/threads';
import {
  emptyArchiveStats,
  emptyLocalFileViewer,
  emptyLocalFS,
  emptyLocalImageViewer,
  type WorkspaceStore,
} from '@/stores/slices/types';
import { createWorkflowsSlice } from '@/stores/slices/workflows';
import { createWsDispatchSlice } from '@/stores/slices/wsDispatch';
import { createDraftActionsSlice } from '@/stores/slices/wsDispatchDrafts';
import { createMessagesPageSlice } from '@/stores/slices/wsDispatchMessagesPage';

export type {
  GenesisSessionView,
  LocalFSEntry,
  LocalFSShortcut,
  LocalFSState,
  LocalFileViewerState,
  LocalImageCacheItem,
  LocalImageViewerState,
  QueuedMessageItem,
  UploadLocalFileResult,
} from '@/stores/slices/types';

export const useWorkspaceStore = create<WorkspaceStore>((set, get) => ({
  initialized: true,
  booted: false,
  user: null,
  hosts: [],
  activeHostId: '',
  agents: [],
  threads: [],
  activeThreadId: null,
  pendingSelectThreadId: null,
  skills: [],
  downloadsManifest: null,
  nodeUpgrades: {},
  dismissedUpgrades: {},
  genesisByHost: {},
  flashText: null,
  diff: { loading: false, branch: '', changedFiles: [], diffText: '' },
  wsStatus: 'idle',
  probingEngines: false,
  creatingAgent: false,
  creatingGroup: false,
  createGroupError: null,

  workspaces: [],
  selectedWorkspaceId: 'all',
  archiveStats: emptyArchiveStats,
  archiveSessions: [],
  archiveLoading: false,
  archivePreview: { loading: false, sessionId: '', session: null, messages: [] },
  adoptingSessionId: null,
  sharedDocs: [],
  docReader: { loading: false, docId: '', doc: null, content: '' },
  attachmentCache: {},
  attachmentTextCache: {},
  attachmentLoading: {},
  localFS: emptyLocalFS,
  localImageCache: {},
  localImageLoading: {},
  localImageViewer: emptyLocalImageViewer,
  localFileViewer: emptyLocalFileViewer,
  queuedMessages: {},
  threadMemories: {},
  handoffLoading: {},
  readState: {},
  readStateHydratedHostKey: null,
  notifyLevel: parseNotifyLevel(safeGetLocalStorage(NOTIFY_LEVEL_STORAGE_KEY)),
  pendingJump: null,
  hostDiagnosticsByHostId: {},
  hostMaintenanceByHostId: {},
  pendingDraftsByHost: {},
  draftActionBusyById: {},

  ...createHostLifecycleActionsSlice(set, get),
  ...createThreadsSlice(set, get),
  ...createMessagesSlice(set, get),
  ...createAgentsSlice(set, get),
  ...createWorkflowsSlice(set, get),
  ...createDraftActionsSlice(set, get),
  ...createMessagesPageSlice(set, get),
  ...createWsDispatchSlice(set, get),
  ...createLocalFsAndArchiveActionsSlice(set, get),
  ...createMemoryAndUpgradeActionsSlice(set, get),
  ...createMaintenanceSlice(set, get),
  ...createGenesisActionsSlice(set, get),
}));
