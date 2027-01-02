import type { SecretFinding, TeamBundle } from './teamBundleTypes';

export const SECRET_PATTERNS: Array<{ kind: SecretFinding['kind']; re: RegExp }> = [
  { kind: 'api_key', re: /\bsk-[A-Za-z0-9_-]{8,}\b/g },
  { kind: 'api_key', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { kind: 'token', re: /\bghp_[A-Za-z0-9]{10,}\b/g },
  { kind: 'token', re: /\bBearer\s+[A-Za-z0-9._-]{8,}\b/gi },
  { kind: 'email', re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
  { kind: 'local_path', re: /(?:\/Users\/[^\s"',)]+|\/home\/[^\s"',)]+|[A-Za-z]:\\Users\\[^\s"',)]+)/g },
];

export function walkBundleTextFields(bundle: TeamBundle, visit: (field: string, val: string) => string): TeamBundle {
  return {
    ...bundle,
    bundleName: visit('bundleName', bundle.bundleName),
    ...(bundle.description ? { description: visit('description', bundle.description) } : {}),
    agents: bundle.agents.map((a, idx) => ({
      ...a,
      name: visit(`agents[${idx}].name`, a.name),
      role: visit(`agents[${idx}].role`, a.role),
      ...(a.profile
        ? {
            profile: {
              ...a.profile,
              ...(a.profile.summary ? { summary: visit(`agents[${idx}].profile.summary`, a.profile.summary) } : {}),
              ...(a.profile.instructions ? { instructions: visit(`agents[${idx}].profile.instructions`, a.profile.instructions) } : {}),
              ...(a.profile.strengths ? { strengths: a.profile.strengths.map((s, si) => visit(`agents[${idx}].profile.strengths[${si}]`, s)) } : {}),
              ...(a.profile.examplePrompts
                ? { examplePrompts: a.profile.examplePrompts.map((s, si) => visit(`agents[${idx}].profile.examplePrompts[${si}]`, s)) }
                : {}),
            },
          }
        : {}),
    })),
    groups: bundle.groups.map((g, gi) => ({
      ...g,
      name: visit(`groups[${gi}].name`, g.name),
      ...(g.workflow
        ? {
            workflow: {
              ...g.workflow,
              steps: g.workflow.steps.map((s, si) => ({ ...s, title: visit(`groups[${gi}].workflow.steps[${si}].title`, s.title) })),
            },
          }
        : {}),
    })),
    ...(bundle.workspaceRules
      ? { workspaceRules: bundle.workspaceRules.map((r, ri) => ({ ...r, content: visit(`workspaceRules[${ri}].content`, r.content) })) }
      : {}),
  };
}

export function scanBundleSecrets(bundle: TeamBundle): SecretFinding[] {
  const findings: SecretFinding[] = [];
  walkBundleTextFields(bundle, (field, val) => {
    for (const pat of SECRET_PATTERNS) {
      pat.re.lastIndex = 0;
      for (const m of val.match(pat.re) ?? []) {
        findings.push({ field, kind: pat.kind, sample: m.length > 24 ? `${m.slice(0, 12)}…${m.slice(-6)}` : m });
      }
    }
    return val;
  });
  return findings;
}

export function redactBundleSecrets(bundle: TeamBundle): TeamBundle {
  return walkBundleTextFields(bundle, (_field, val) => {
    let clean = val;
    for (const pat of SECRET_PATTERNS) {
      pat.re.lastIndex = 0;
      clean = clean.replace(pat.re, '[REDACTED]');
    }
    return clean;
  });
}
