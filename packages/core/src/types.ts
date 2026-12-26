export type EngineKey = 'Claude' | 'Codex' | 'Antigravity';
export type BackendEngineID = 'claude' | 'codex' | 'antigravity';
export type AuthMode = 'self-hosted' | 'cloud';

export interface SessionPlan {
  tier: string;
  maxHosts: number;
}

/**
 * Identity returned by the active AuthAdapter.
 * - In OSS self-hosted mode: represents the local operator session (no multi-tenant user table).
 * - In commercial Cloud mode (musedesk-cloud): populated by the proprietary user & plan service.
 */
export interface SessionIdentity {
  id: string;
  email: string;
  displayName: string;
  mode?: AuthMode;
  plan?: SessionPlan;
  createdAt?: number;
}

export type User = SessionIdentity;

export interface EngineInfo {
  engine: BackendEngineID;
  installed: boolean;
  version?: string;
  loggedIn: boolean;
  accountLabel?: string;
}

export interface UIEngineState {
  logged: boolean;
  installed?: boolean;
  account: string;
}

export interface UIEngineUsage {
  plan: string;
  used: number;
  reset: string;
  today: number;
  detail?: string;
}

export interface Host {
  id: string;
  name: string;
  kind: 'mac' | 'laptop' | 'cloud' | 'linux' | 'windows' | string;
  os: string;
  arch: string;
  status: 'online' | 'offline' | 'sleep' | 'waking';
  latency?: number;
  engines: Record<EngineKey, UIEngineState>;
  usage: Record<EngineKey, UIEngineUsage>;
}

export interface AgentProfile {
  summary?: string;
  strengths?: string[];
  examplePrompts?: string[];
  boundSkills?: string[];
}

export type RolePresetGroup = 'office' | 'engineering';

export interface RolePreset {
  key: string;
  group: RolePresetGroup;
  name: string;
  labelZh: string;
  labelEn: string;
  defZh: string;
  defEn: string;
  defaultProfile: {
    zh: AgentProfile;
    en: AgentProfile;
  };
}

export interface Agent {
  id: string;
  rawId: string;
  hostId: string;
  name: string;
  role: string;
  engine: EngineKey;
  grad: number;
  workspace: string;
  permissionMode?: 'auto' | 'ask';
  status: 'idle' | 'working' | 'waiting';
  profile?: AgentProfile;
}

export interface ApprovalRequest {
  reqId?: string;
  cmd: string;
  done: boolean;
}

export interface MessageAttachment {
  id: string;
  name: string;
  mimeType: string;
  path?: string;
  size?: number;
  previewUrl?: string;
}

export interface PendingAttachment {
  id: string;
  name: string;
  mimeType: string;
  dataBase64: string;
  previewUrl: string;
  size: number;
}

export interface MemoryCitation {
  kind: 'session' | 'doc' | 'skill' | string;
  id: string;
  title: string;
  engine?: string;
  summary?: string;
}

export interface WorkLogEntry {
  id: string;
  name: string;
  summary: string;
  status: 'running' | 'done' | 'failed';
  ts?: number;
}

export interface ChatMessage {
  id: string;
  from: 'user' | 'system' | string;
  engine?: EngineKey;
  text: string;
  steps?: string;
  workLog?: WorkLogEntry[];
  thought?: string;
  streaming?: boolean;
  attachments?: MessageAttachment[];
  citations?: MemoryCitation[];
  approval?: ApprovalRequest;
}

export interface Thread {
  id: string;
  rawId: string;
  hostId: string;
  type: 'dm' | 'group';
  name: string;
  agentId: string;
  members: string[];
  lead: string;
  workspaceId?: string;
  workspace: string;
  isGitRepo?: boolean;
  changes: number;
  writer: string | null;
  typing: string[];
  messages: ChatMessage[];
}

export interface ReferencedLocalFile {
  path: string;
  name: string;
  ext?: string;
  size?: number;
  isImage?: boolean;
}

export interface Skill {
  name: string;
  source?: string;
  description: string;
  enabled: boolean;
}

export interface WorkspaceInfo {
  id: string;
  name: string;
  rootPath: string;
  gitCommonDir?: string;
  sessionCount: number;
  docCount: number;
  lastActiveAt: number;
}

export interface ArchivedSession {
  id: string;
  workspaceId: string;
  workspaceName?: string;
  workspacePath: string;
  sourceEngine: BackendEngineID;
  nativeSessionId: string;
  sourceFile: string;
  title: string;
  preview: string;
  gitBranch?: string;
  messageCount: number;
  lastActiveAt: number;
  adoptedThreadId?: string;
}

export interface ArchiveStats {
  workspaceCount: number;
  sessionCount: number;
  docCount: number;
  adoptedCount: number;
  byEngine: Record<string, number>;
}

export interface ArchivePreviewMessage {
  from: 'user' | 'assistant' | string;
  engine: string;
  text: string;
  steps?: string;
  ts: number;
}

export interface ArchivePreviewState {
  loading: boolean;
  sessionId: string;
  session: ArchivedSession | null;
  messages: ArchivePreviewMessage[];
  error?: string;
}

export interface SharedDoc {
  id: string;
  workspaceId: string;
  workspaceName?: string;
  sourceEngine: string;
  sourceSessionId?: string;
  title: string;
  sourcePath: string;
  mirrorPath: string;
  pinned: boolean;
  summary: string;
  updatedAt: number;
}

export interface DocReaderState {
  loading: boolean;
  docId: string;
  doc: SharedDoc | null;
  content: string;
  error?: string;
}

export interface DiffState {
  loading: boolean;
  threadId?: string;
  branch: string;
  changedFiles: string[];
  diffText: string;
}

export interface HealthResponse {
  status: string;
  version: string;
  edition?: 'oss' | 'cloud';
  authMode?: AuthMode;
  authRequired?: boolean;
  dbDriver?: string;
  onlineHosts: number;
  initialized?: boolean;
  allowSignup?: boolean;
}

export interface PairCodeResponse {
  code: string;
  expiresAt: number;
  command: string;
}

export interface WsEnvelope {
  v: number;
  id?: string;
  type: string;
  hostId?: string;
  threadId?: string;
  agentId?: string;
  ts?: number;
  body?: Record<string, unknown>;
}

export interface ApiHostDTO {
  id: string;
  name: string;
  kind: string;
  os: string;
  arch: string;
  status: 'online' | 'offline';
  engines?: EngineInfo[];
}

export interface RawQuotaPayload {
  engine: string;
  loggedIn?: boolean;
  accountLabel?: string;
  planLabel?: string;
  todayMessages?: number;
  buckets?: Array<{
    window?: string;
    label?: string;
    usedPercent?: number;
    resetsAt?: string;
    estimated?: boolean;
  }>;
}

export type MemorySlot =
  | 'constraint'
  | 'decision'
  | 'dead_end'
  | 'fact'
  | 'working_set'
  | 'cursor';

export type MemorySource =
  | 'user_locked'
  | 'user_explicit'
  | 'tool_verified'
  | 'auto_extracted';

export interface MemoryItem {
  id: string;
  threadId: string;
  workspaceId?: string;
  agentId?: string;
  slot: MemorySlot;
  content: string;
  source: MemorySource;
  locked: boolean;
  stale: boolean;
  filePath?: string;
  fileHash?: string;
  refSeq?: number;
  createdAt: number;
  updatedAt: number;
}

export interface SessionEpoch {
  id: string;
  threadId: string;
  agentId?: string;
  engine: string;
  epochNum: number;
  nativeSessionId?: string;
  reason: string;
  contextPercent: number;
  carriedCount: number;
  summaryText?: string;
  createdAt: number;
}

export interface ContextHealth {
  threadId: string;
  agentId?: string;
  engine?: string;
  contextTokens: number;
  contextWindow: number;
  usedPercent: number;
  estimated: boolean;
  epochNum: number;
  autoHandoff: boolean;
  softThreshold: number;
  hardThreshold: number;
  lockedCount: number;
  totalMemoryCount: number;
  compactionRescues: number;
  updatedAt: number;
}

export interface ThreadMemoryState {
  threadId: string;
  items: MemoryItem[];
  epochs: SessionEpoch[];
  health: ContextHealth;
}
