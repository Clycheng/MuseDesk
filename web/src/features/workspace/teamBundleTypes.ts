export const TEAM_BUNDLE_SCHEMA_VERSION = 1 as const;
export const TEAM_BUNDLE_KIND = 'musedesk.team_bundle' as const;
export const MAX_TEAM_BUNDLE_BYTES = 256 * 1024;
export const MAX_BUNDLE_AGENTS = 12;
export const MAX_BUNDLE_GROUPS = 5;
export const MAX_BUNDLE_RULES = 30;
export const VALID_BUNDLE_SKILL_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export interface TeamBundleProfile {
  summary?: string;
  instructions?: string;
  strengths?: string[];
  examplePrompts?: string[];
  boundSkills?: string[];
  presetId?: string;
}

export interface TeamBundleAgent {
  localRef: string;
  name: string;
  role: string;
  grad?: number;
  permissionMode: 'auto' | 'ask' | 'readonly';
  profile?: TeamBundleProfile;
}

export interface TeamBundleWorkflowStep {
  title: string;
  memberRef: string;
  isReviewStep?: boolean;
  rejectTargetStepIndex?: number;
}

export interface TeamBundleWorkflow {
  gateMode: 'checkpoint' | 'auto';
  maxBounces?: number;
  steps: TeamBundleWorkflowStep[];
}

export interface TeamBundleGroup {
  name: string;
  memberRefs: string[];
  leadRef?: string;
  relayMaxTurns?: number;
  workflow?: TeamBundleWorkflow;
}

export interface TeamBundleRule {
  content: string;
  locked: boolean;
}

export interface TeamBundle {
  schemaVersion: 1;
  kind: 'musedesk.team_bundle';
  bundleName: string;
  description?: string;
  exportedAt: string;
  agents: TeamBundleAgent[];
  groups: TeamBundleGroup[];
  workspaceRules?: TeamBundleRule[];
}

export interface SecretFinding {
  field: string;
  kind: 'api_key' | 'token' | 'email' | 'local_path';
  sample: string;
}

export type TeamBundleValidationResult =
  | { ok: true; bundle: TeamBundle; warnings: string[] }
  | { ok: false; error: string };
