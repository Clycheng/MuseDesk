export type BuiltinEngineKey = 'Claude' | 'Codex' | 'Antigravity';
export type EngineKey = BuiltinEngineKey | (string & {});
export type BackendEngineID = 'claude' | 'codex' | 'antigravity' | (string & {});
export type EngineKind = 'builtin_cli' | 'api_openai' | 'api_anthropic' | 'plugin_cli' | 'claude_compat';
export type AuthMode = 'self-hosted' | 'cloud';

export interface EngineCapabilities {
  supportsQuota?: boolean;
  supportsTools?: boolean;
  supportsThinking?: boolean;
  supportsVision?: boolean;
}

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
  displayName?: string;
  kind?: EngineKind;
  provider?: string;
  model?: string;
  availableModels?: string[];
  command?: string;
  accentColor?: string;
  contextWindow?: number;
  enabled?: boolean;
  capabilities?: EngineCapabilities;
  source?: 'local' | 'org_pool' | string;
}

export interface UIEngineState {
  logged: boolean;
  installed?: boolean;
  version?: string;
  account: string;
  displayName?: string;
  kind?: EngineKind;
  provider?: string;
  model?: string;
  availableModels?: string[];
  command?: string;
  accentColor?: string;
  contextWindow?: number;
  enabled?: boolean;
  capabilities?: EngineCapabilities;
  source?: 'local' | 'org_pool' | string;
}

export type PluginCliPromptMode = 'stdin' | 'arg' | 'temp_file';
export type PluginCliOutputMode = 'plain_stream' | 'jsonl';

export interface PluginCliPreset {
  provider: string;
  labelZh: string;
  labelEn: string;
  command: string;
  args: string[];
  promptMode: PluginCliPromptMode;
  outputMode: PluginCliOutputMode;
  jsonlTextField?: string;
  resumeArgs?: string[];
  versionArgs: string[];
  timeoutSec: number;
  defaultContextWindow: number;
  accentColor: string;
  defaultSlug: string;
}

export interface PublicCustomEngineConfig {
  id: string;
  displayName: string;
  kind: 'api_openai' | 'api_anthropic' | 'plugin_cli' | 'claude_compat';
  provider: string;
  baseUrl?: string;
  model?: string;
  contextWindow: number;
  accentColor?: string;
  enabled: boolean;
  enableTools?: boolean;
  source?: 'local' | 'org_pool' | string;
  hasApiKey?: boolean;
  apiKeyPreview?: string;
  envVarMissing?: boolean;
  // plugin_cli read-only sanitized fields (never carries plaintext env values)
  command?: string;
  args?: string[];
  promptMode?: PluginCliPromptMode;
  outputMode?: PluginCliOutputMode;
  jsonlTextField?: string;
  resumeArgs?: string[];
  versionArgs?: string[];
  timeoutSec?: number;
  envKeys?: string[];
  hasEnv?: boolean;
  installed?: boolean;
  version?: string;
  resolvedPath?: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface ClaudeCompatPreset {
  provider: string;
  labelZh: string;
  labelEn: string;
  defaultSlug: string;
  defaultBaseUrl: string;
  defaultModel: string;
  suggestedModels: string[];
  defaultContextWindow: number;
  accentColor: string;
}

export interface ApiEnginePreset {
  provider: string;
  labelZh: string;
  labelEn: string;
  kind: 'api_openai' | 'api_anthropic';
  defaultBaseUrl: string;
  defaultModel: string;
  suggestedModels: string[];
  defaultContextWindow: number;
  accentColor: string;
  allowEmptyKey: boolean;
  defaultSlug: string;
}

export interface UIEngineUsage {
  plan: string;
  used: number;
  reset: string;
  today: number;
  detail?: string;
}

export type TeamAccessRole = 'owner' | 'member';
export type TeamScopeType = 'workspace' | 'group';

export interface SharedHostScope {
  scopeType: TeamScopeType;
  scopeId: string;
  scopeName?: string;
}

export interface Host {
  id: string;
  name: string;
  kind: 'mac' | 'laptop' | 'cloud' | 'linux' | 'windows' | string;
  os: string;
  arch: string;
  status: 'online' | 'offline' | 'sleep' | 'waking';
  latency?: number;
  nodeVersion?: string;
  accessRole?: TeamAccessRole;
  sharedScope?: SharedHostScope;
  ownerName?: string;
  engines: Record<string, UIEngineState>;
  usage: Record<string, UIEngineUsage>;
  engineCatalog?: EngineInfo[];
}

export type SkillSource = 'official' | 'agent' | 'private';

export type SkillCategory = 'office' | 'writing' | 'business' | 'efficiency' | 'engineering';

export interface SkillRef {
  id: string;
  source: SkillSource;
  version?: string;
}

export interface AgentProfile {
  summary?: string;
  instructions?: string;
  strengths?: string[];
  examplePrompts?: string[];
  boundSkills?: string[];
  skillRefs?: SkillRef[];
  presetId?: string;
  grad?: number;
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
  model?: string;
  grad: number;
  workspace: string;
  permissionMode?: 'auto' | 'ask' | 'readonly';
  status: 'idle' | 'working' | 'waiting';
  profile?: AgentProfile;
  trustedRelayTargets?: string[];
  isPlatformAdmin?: boolean;
}

export type RelayMode = 'notify' | 'handoff';

export interface RelayMeta {
  fromAgentId: string;
  fromAgentName: string;
  fromThreadId: string;
  mode: RelayMode;
  hopCount: number;
  correlationId: string;
  artifactPaths?: string[];
}

export interface RelayReceipt {
  id: string;
  targetThreadId: string;
  targetName: string;
  targetType: 'dm' | 'group';
  mode: RelayMode;
  hopCount: number;
  correlationId: string;
  summary: string;
  artifactCount?: number;
  mentionNames?: string[];
  createdAt: number;
}

export interface RelayApprovalPreview {
  targetThreadId: string;
  targetName: string;
  targetType: 'dm' | 'group';
  crossWorkspace?: boolean;
  targetWorkspaceName?: string;
  summary: string;
  fullContent?: string;
  artifactCount?: number;
  senderReadonly?: boolean;
}

export interface AdminPlanAgentPreview {
  name: string;
  role: string;
  engine?: BackendEngineID;
  engineDisplayName?: string;
  permissionMode?: 'auto' | 'ask' | 'readonly';
  workspaceName: string;
  isGeneralWorkspace?: boolean;
  skillNames?: string[];
  summary?: string;
  grad?: number;
}

export interface AdminPlanGroupMemberPreview {
  name: string;
  isNew?: boolean;
  isLead?: boolean;
}

export interface AdminPlanStepPreview {
  title: string;
  agentName: string;
  isNewAgent?: boolean;
  isReviewStep?: boolean;
}

export interface AdminPlanGroupPreview {
  name: string;
  workspaceName?: string;
  isGeneralWorkspace?: boolean;
  hasWorkflow: boolean;
  gateMode?: WorkflowGateMode;
  goal?: string;
  members: AdminPlanGroupMemberPreview[];
  steps?: AdminPlanStepPreview[];
}

export interface AdminPlanUpdateGroupPreview {
  groupId?: string;
  id?: string;
  name: string;
  workspaceId?: string;
  workspaceName?: string;
  workspaceLabel?: string;
  isGeneralWorkspace?: boolean;
  addMembers?: string[];
  addMemberNames?: string[];
  removeMembers?: string[];
  removeMemberNames?: string[];
  leadAgentName?: string;
  leadAgentId?: string;
  summary?: string;
}

export interface AdminPlanDeleteTargetPreview {
  id: string;
  name: string;
  role?: string;
  workspaceId?: string;
  workspaceName?: string;
  workspaceLabel?: string;
  isGeneralWorkspace?: boolean;
  messageCount?: number;
  memoryCount?: number;
  ageMinutes?: number;
  withinFreeWindow?: boolean;
}

export interface AdminPlanUpdateAgentPreview {
  agentId: string;
  currentName: string;
  newName?: string;
  currentRole?: string;
  newRole?: string;
  currentGrad?: number;
  newGrad?: number;
  workspaceId?: string;
  workspaceName?: string;
}

export interface AdminPlanPreview {
  summary: string;
  createAgents?: AdminPlanAgentPreview[];
  updateAgents?: AdminPlanUpdateAgentPreview[];
  createGroups?: AdminPlanGroupPreview[];
  updateGroups?: AdminPlanUpdateGroupPreview[];
  deleteAgents?: AdminPlanDeleteTargetPreview[];
  deleteGroups?: AdminPlanDeleteTargetPreview[];
}

export interface AdminUpdatedAgentRef {
  agentId: string;
  threadId: string;
  oldName?: string;
  name: string;
  oldRole?: string;
  role: string;
  oldGrad?: number;
  grad?: number;
}

export interface AdminCreatedAgentRef {
  clientRef?: string;
  agentId: string;
  threadId: string;
  name: string;
  role: string;
  grad?: number;
}

export interface AdminCreatedGroupRef {
  threadId: string;
  name: string;
  hasWorkflow: boolean;
  memberCount: number;
}

export interface AdminReceipt {
  id: string;
  auditId: string;
  requestId?: string;
  summary: string;
  status: 'applied' | 'partial_failed';
  errorMessage?: string;
  createdAgents?: AdminCreatedAgentRef[];
  updatedAgents?: AdminUpdatedAgentRef[];
  createdGroups?: AdminCreatedGroupRef[];
  createdAt: number;
}

export interface ApprovalRequest {
  reqId?: string;
  kind?: 'command' | 'file_write' | 'relay_handoff' | 'platform_admin_plan';
  cmd: string;
  done: boolean;
  decision?: 'approved' | 'declined' | 'interrupted';
  relayPreview?: RelayApprovalPreview;
  adminPlanPreview?: AdminPlanPreview;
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
  /** Real SQLite autoincrement messages.id when synced via paged_history_v1 or newer nodes. */
  dbId?: number;
  /** Count of tool steps when full steps JSON is lazily omitted in paged responses. */
  stepCount?: number;
  /** True when >64 KiB body was truncated in list page and can be expanded on demand. */
  textTruncated?: boolean;
  senderUserId?: string;
  senderName?: string;
  senderRole?: TeamAccessRole;
  ts?: number;
}

export interface ChatMessage {
  id: string;
  from: 'user' | 'system' | 'relay' | string;
  engine?: EngineKey;
  text: string;
  steps?: string;
  workLog?: WorkLogEntry[];
  thought?: string;
  streaming?: boolean;
  interrupted?: boolean;
  attachments?: MessageAttachment[];
  citations?: MemoryCitation[];
  approval?: ApprovalRequest;
  relayMeta?: RelayMeta;
  relayReceipts?: RelayReceipt[];
  adminReceipts?: AdminReceipt[];
  workflowMeta?: MessageWorkflowMeta;
  errorCode?: string;
  clientMsgId?: string;
  /** Optional node-provided structured signal indicating whether this reply explicitly expects user action. */
  needsUserAction?: boolean;
  /** Real SQLite autoincrement messages.id when synced via paged_history_v1 or newer nodes. */
  dbId?: number;
  /** Count of tool steps when full steps JSON is lazily omitted in paged responses. */
  stepCount?: number;
  /** True when >64 KiB body was truncated in list page and can be expanded on demand. */
  textTruncated?: boolean;
  senderUserId?: string;
  senderName?: string;
  senderRole?: TeamAccessRole;
  ts?: number;
}

export interface RelaySummaryItem {
  agentId: string;
  agentName: string;
  excerpt: string;
}

export interface RelayCheckpoint {
  status: 'paused';
  roundLimit: number;
  executedTurns: number;
  nextContinueBonus: number;
  pendingAgentNames?: string[];
  summaryItems?: RelaySummaryItem[];
  pausedAt: number;
}

export interface DiagnosticsEngineItem {
  id: string;
  displayName: string;
  kind: string;
  installed: boolean;
  ready: boolean;
  enabled: boolean;
  version?: string;
  model?: string;
  apiKeyStatus?: 'configured' | 'none';
  envKeyCount?: number;
}

export interface DiagnosticsRecentError {
  ts: number;
  component: string;
  code?: string;
  message: string;
}

export interface DiagnosticsRuntime {
  agentCount: number;
  threadCount: number;
  activeSessionCount: number;
  evictedIdleSessions: number;
  activeWorkflowCount: number;
  pausedRelayCheckpoints: number;
  sqliteSizeBytes: number;
  sqliteWritable: boolean;
}

export interface DiagnosticsReport {
  schemaVersion: 1;
  generatedAt: string;
  source: 'node_live' | 'cli_doctor';
  nodeVersion: string;
  os: string;
  arch: string;
  goVersion: string;
  uptimeSec: number;
  serverHost?: string;
  engines: DiagnosticsEngineItem[];
  runtime: DiagnosticsRuntime;
  recentErrors: DiagnosticsRecentError[];
}

export interface HostDiagnosticsState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  report?: DiagnosticsReport;
  error?: string;
  updatedAt?: number;
}

export type ThreadRunMode = 'discussion' | 'execution';
export type ThreadRunStatus =
  | 'idle'
  | 'running'
  | 'awaiting_approval'
  | 'stalled'
  | 'user_stopped'
  | 'completed';

export interface RuntimeRecoveryCard {
  threadId: string;
  workspaceId?: string;
  runMode?: ThreadRunMode;
  status?: ThreadRunStatus;
  hasSideEffect?: boolean;
  leadAgentName?: string;
  pausedReason?: string;
  actions?: string[];
}

export type ThreadAutopilotWaveOutcome = 'completed' | 'budget_exhausted' | 'stalled' | 'resource_guard';

export type AutopilotConstitutionErrorCode =
  | 'conflict'
  | 'truncated'
  | 'too_large'
  | 'invalid_path'
  | 'invalid_utf8'
  | 'not_found';

export interface AutopilotConstitutionDoc {
  threadId: string;
  constitutionPath: string;
  found: boolean;
  content: string;
  sha256: string;
  sizeBytes: number;
  truncated: boolean;
  action: 'read' | 'save';
  saved: boolean;
  errorCode?: AutopilotConstitutionErrorCode;
  error?: string;
  updatedAtMs: number;
}

export interface ThreadAutopilotWaveRecord {
  waveIndex: number;
  outcome: ThreadAutopilotWaveOutcome;
  turns: number;
  signalCount: number;
  finishedAtMs: number;
  reason?: string;
}

export interface ThreadAutopilotConfig {
  maxWavesPerDay: number;
  maxTurnsPerWave: number;
  maxConsecutiveFailures: number;
  cooldownSec: number;
  constitutionPath?: string;
}

export interface ThreadAutopilotState {
  enabled: boolean;
  config: ThreadAutopilotConfig;
  waveIndex: number;
  wavesToday: number;
  wavesDayKey?: string;
  waveTurns: number;
  consecutiveFailures: number;
  handoffStreak: number;
  cooldownUntilMs?: number;
  lastStopReason?: string;
  constitutionFound?: boolean;
  lastSignalCount?: number;
  lastSignals?: string[];
  recentWaves?: ThreadAutopilotWaveRecord[];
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
  workflow?: WorkflowState;
  relayMaxTurns?: number;
  relayCheckpoint?: RelayCheckpoint | null;
  runMode?: ThreadRunMode;
  runStatus?: ThreadRunStatus;
  runPausedReason?: string;
  runHasSideEffect?: boolean;
  autopilot?: ThreadAutopilotState;
  pendingDraftCount?: number;
  /** True when host.state delivered metadata-only history (paged_history_v1). */
  historyPaged?: boolean;
  /** Total persisted messages in this thread on the host node. */
  totalMessages?: number;
  /** True when older messages exist before the oldest currently loaded dbId. */
  hasMoreBefore?: boolean;
  /** Real SQLite messages.id of the newest persisted message. */
  lastMessageId?: number;
  /** Sender identifier of the newest persisted message. */
  lastMessageFrom?: string;
  /** Truncated preview text of the newest persisted message. */
  lastMessagePreview?: string;
  /** Timestamp (ms) of the newest persisted message. */
  lastMessageAt?: number;
  messages: ChatMessage[];
}

export interface DraftPlanItem {
  id: string;
  hostId: string;
  workspaceId: string;
  sourceThreadId: string;
  evalRunId?: string;
  title: string;
  payloadJson: string;
  payloadHash: string;
  kickoffPrompt?: string;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  ownerNote?: string;
  kickoffDispatched?: boolean;
  createdGroupId?: string;
  createdAt: number;
  decidedAt?: number;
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
  displayName?: string;
  displayNameEn?: string;
  source?: SkillSource | string;
  category?: SkillCategory | string;
  description: string;
  descriptionEn?: string;
  version?: string;
  readonly?: boolean;
  agentId?: string;
  mountedEngines?: string[];
  enabled: boolean;
}

export interface DownloadsManifestFile {
  os: string;
  arch: string;
  filename: string;
  size: number;
  sha256: string;
  url: string;
}

export interface DownloadsManifest {
  version: string;
  files: DownloadsManifestFile[];
}

export interface WorkspaceInfo {
  id: string;
  name: string;
  rootPath: string;
  gitCommonDir?: string;
  allowedRoots?: string[];
  defaultEngine?: string;
  gitAuthorName?: string;
  gitAuthorEmail?: string;
  accentColor?: string;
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
  windowsCommand?: string;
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
  nodeVersion?: string;
  accessRole?: TeamAccessRole;
  sharedScope?: SharedHostScope;
  ownerName?: string;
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

export type MemoryStatus = 'active' | 'archived';

export type MemorySource =
  | 'user_locked'
  | 'user_explicit'
  | 'tool_verified'
  | 'auto_extracted'
  | 'style_template_copy'
  | 'user_workspace_rule';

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
  status?: MemoryStatus;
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

export interface InjectedDocSummary {
  id: string;
  title: string;
  pinned?: boolean;
  sourceEngine?: string;
  workspaceId?: string;
  summary?: string;
}

export interface ThreadMemoryState {
  threadId: string;
  workspaceId?: string;
  items: MemoryItem[];
  epochs: SessionEpoch[];
  health: ContextHealth;
  injectedDocs?: InjectedDocSummary[];
}

export type GenesisMode = 'create' | 'specialize';

export type GenesisAct = 'act1_identity' | 'act2_skills' | 'act3_rehearsal' | 'act4_ready';

export interface GenesisFileReport {
  fileId: string;
  fileName: string;
  status: 'studied' | 'skipped';
  reason?: string;
  charCount?: number;
}

export interface GenesisIdentity {
  name: string;
  role: string;
  summary: string;
  strengths: string[];
  principles?: string;
  redLines: string[];
  instructions: string;
  greeting: string;
  examplePrompts: string[];
  grad?: number;
}

export interface GenesisCustomSkill {
  skillId: string;
  displayName: string;
  displayNameEn?: string;
  description: string;
  trigger?: string;
  steps?: string[];
  antiPatterns?: string[];
  checklist?: string[];
  markdown: string;
}

export interface GenesisRehearsal {
  challenge: string;
  blindSpot: string;
  reinforcedRule: string;
}

export interface GenesisBasePresetInput {
  presetId: string;
  name: string;
  role: string;
  grad?: number;
  summary: string;
  strengths: string[];
  redLines: string[];
  instructions: string;
  greeting: string;
  examplePrompts: string[];
  skillRefs: SkillRef[];
}

export interface GenesisDraft {
  name: string;
  role: string;
  grad?: number;
  engine?: string;
  presetId?: string;
  summary: string;
  strengths: string[];
  redLines: string[];
  instructions: string;
  greeting: string;
  examplePrompts: string[];
  matchedOfficialSkillIds: string[];
  skillRefs: SkillRef[];
  customSkill?: GenesisCustomSkill;
  files?: GenesisFileReport[];
  rehearsal?: GenesisRehearsal;
  degraded?: boolean;
  degradedReason?: string;
}

export interface GenesisEvent {
  genesisId: string;
  mode: GenesisMode;
  act: GenesisAct;
  status: 'started' | 'completed' | 'skipped' | 'error' | 'cancelled';
  progress: number;
  elapsedMs: number;
  message?: string;
  degraded?: boolean;
  degradedReason?: string;
  errorCode?: string;
  identity?: GenesisIdentity;
  files?: GenesisFileReport[];
  matchedOfficialSkillIds?: string[];
  customSkill?: GenesisCustomSkill;
  rehearsal?: GenesisRehearsal;
  draft?: GenesisDraft;
}

export type WorkflowGateMode = 'checkpoint' | 'auto';

export type WorkflowStatus =
  | 'idle'
  | 'running'
  | 'waiting_approval'
  | 'blocked'
  | 'completed'
  | 'cancelled';

export type WorkflowStepStatus =
  | 'pending'
  | 'running'
  | 'waiting_approval'
  | 'blocked'
  | 'done';

export interface WorkflowDeliverable {
  id: string;
  stepId: string;
  stepIndex: number;
  agentId: string;
  agentName: string;
  title: string;
  summary: string;
  content: string;
  filePath?: string;
  fileName?: string;
  fileSize?: number;
  round: number;
  ts: number;
}

export interface WorkflowStep {
  stepId: string;
  title: string;
  agentId: string;
  presetId?: string;
  isReviewStep: boolean;
  rejectTargetStepIndex?: number;
  status: WorkflowStepStatus;
  bounceCount: number;
  lastRejectReason?: string;
  deliverables: WorkflowDeliverable[];
}

export interface WorkflowState {
  templateId?: string;
  gateMode: WorkflowGateMode;
  status: WorkflowStatus;
  goal?: string;
  currentStepIndex: number;
  maxBounces: number;
  activeRound: number;
  blockedReason?: string;
  blockedDraftSummary?: string;
  steps: WorkflowStep[];
  updatedAt: number;
}

export interface MessageWorkflowMeta {
  runRound: number;
  stepId: string;
  stepIndex: number;
  stepTitle: string;
  kind: 'deliverable' | 'process' | 'steer' | 'review_reject';
  attempt?: number;
  deliverableId?: string;
  targetAgentName?: string;
}

export interface WorkflowStepInput {
  stepId?: string;
  title: string;
  agentId?: string;
  presetId?: string;
  isReviewStep?: boolean;
  rejectTargetStepIndex?: number;
}

export interface GroupWorkflowCreateInput {
  templateId?: string;
  gateMode: WorkflowGateMode;
  maxBounces?: number;
  steps: WorkflowStepInput[];
}

export interface WorkflowAutoHirePreset {
  presetId: string;
  name: string;
  role: string;
  greeting?: string;
  profile?: AgentProfile;
}
