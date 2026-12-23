export type EngineKey = 'Claude' | 'Codex' | '反重力';
export type BackendEngineID = 'claude' | 'codex' | 'antigravity';

export interface UserPlan {
  tier: string;
  maxHosts: number;
}

export interface User {
  id: string;
  email: string;
  displayName: string;
  plan: UserPlan;
  createdAt: number;
}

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

export interface Agent {
  id: string;
  rawId: string;
  hostId: string;
  name: string;
  role: string;
  engine: EngineKey;
  grad: number;
  workspace: string;
  status: 'idle' | 'working' | 'waiting';
}

export interface ApprovalRequest {
  reqId?: string;
  cmd: string;
  done: boolean;
}

export interface ChatMessage {
  id: string;
  from: 'user' | 'system' | string;
  engine?: EngineKey;
  text: string;
  steps?: string;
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
  workspace: string;
  changes: number;
  writer: string | null;
  typing: string[];
  messages: ChatMessage[];
}

export interface Skill {
  name: string;
  source?: string;
  description: string;
  enabled: boolean;
}

export interface DiffState {
  loading: boolean;
  branch: string;
  changedFiles: string[];
  diffText: string;
}

export interface HealthResponse {
  status: string;
  version: string;
  dbDriver?: string;
  onlineHosts: number;
  initialized: boolean;
  allowSignup: boolean;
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
