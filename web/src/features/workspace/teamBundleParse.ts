import {
  MAX_BUNDLE_AGENTS,
  MAX_BUNDLE_GROUPS,
  MAX_BUNDLE_RULES,
  MAX_TEAM_BUNDLE_BYTES,
  TEAM_BUNDLE_KIND,
  TEAM_BUNDLE_SCHEMA_VERSION,
  type TeamBundle,
  type TeamBundleAgent,
  type TeamBundleGroup,
  type TeamBundleRule,
  type TeamBundleValidationResult,
  type TeamBundleWorkflow,
  type TeamBundleWorkflowStep,
  VALID_BUNDLE_SKILL_SLUG_RE,
} from './teamBundleSchema';

function normalizePermission(mode?: string): 'auto' | 'ask' | 'readonly' {
  if (mode === 'auto' || mode === 'ask' || mode === 'readonly') return mode;
  return 'ask';
}

export function parseAndValidateTeamBundle(rawText: string): TeamBundleValidationResult {
  const trimmed = rawText.trim();
  if (!trimmed) return { ok: false, error: '请粘贴或上传班底 JSON 文件' };
  if (new TextEncoder().encode(trimmed).length > MAX_TEAM_BUNDLE_BYTES) {
    return { ok: false, error: '配置包超过 256 KB 上限，已拒绝解析' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, error: 'JSON 格式有误，请检查是否完整粘贴' };
  }
  if (!parsed || typeof parsed !== 'object') return { ok: false, error: '班底包必须为 JSON 对象' };
  const obj = parsed as Record<string, unknown>;
  if (obj.schemaVersion !== TEAM_BUNDLE_SCHEMA_VERSION || obj.kind !== TEAM_BUNDLE_KIND) {
    return { ok: false, error: '不是有效的 MuseDesk 班底包（需 schemaVersion=1 且 kind=musedesk.team_bundle）' };
  }
  const bundleName = typeof obj.bundleName === 'string' ? obj.bundleName.trim() : '';
  if (!bundleName || bundleName.length > 48) return { ok: false, error: '班底名称需为 1..48 字' };
  if (!Array.isArray(obj.agents) || obj.agents.length < 1 || obj.agents.length > MAX_BUNDLE_AGENTS) {
    return { ok: false, error: `班底成员需在 1..${MAX_BUNDLE_AGENTS} 人之间` };
  }

  const warnings: string[] = [];
  const refSet = new Set<string>();
  const agents: TeamBundleAgent[] = [];
  for (let i = 0; i < obj.agents.length; i++) {
    const a = obj.agents[i] as Record<string, unknown>;
    const localRef = typeof a?.localRef === 'string' ? a.localRef.trim() : '';
    const name = typeof a?.name === 'string' ? a.name.trim() : '';
    if (!localRef || refSet.has(localRef)) return { ok: false, error: `第 ${i + 1} 位成员缺少或重复 localRef` };
    if (!name || name.length > 64) return { ok: false, error: `成员 ${localRef} 名称长度不合法` };
    refSet.add(localRef);
    const rawPerm = typeof a.permissionMode === 'string' ? a.permissionMode : '';
    const perm = normalizePermission(rawPerm);
    if (rawPerm && rawPerm !== perm) warnings.push(`成员「${name}」权限已安全回退为手动审批`);
    const rawProf = a.profile && typeof a.profile === 'object' ? (a.profile as Record<string, unknown>) : undefined;
    const rawSkills = Array.isArray(rawProf?.boundSkills) ? rawProf.boundSkills.filter((s): s is string => typeof s === 'string') : [];
    const safeSkills = rawSkills.map((s) => s.trim().toLowerCase()).filter((s) => VALID_BUNDLE_SKILL_SLUG_RE.test(s));
    if (safeSkills.length < rawSkills.length) warnings.push(`成员「${name}」含非法技能标识，导入时将自动剔除`);
    agents.push({
      localRef,
      name,
      role: typeof a.role === 'string' ? a.role.trim().slice(0, 64) : '',
      ...(typeof a.grad === 'number' ? { grad: a.grad } : {}),
      permissionMode: perm,
      ...(rawProf
        ? {
            profile: {
              ...(typeof rawProf.summary === 'string' ? { summary: rawProf.summary.trim() } : {}),
              ...(typeof rawProf.instructions === 'string' ? { instructions: rawProf.instructions.trim() } : {}),
              ...(Array.isArray(rawProf.strengths) ? { strengths: rawProf.strengths.filter((x): x is string => typeof x === 'string') } : {}),
              ...(Array.isArray(rawProf.examplePrompts) ? { examplePrompts: rawProf.examplePrompts.filter((x): x is string => typeof x === 'string') } : {}),
              ...(safeSkills.length ? { boundSkills: safeSkills } : {}),
              ...(typeof rawProf.presetId === 'string' ? { presetId: rawProf.presetId.trim() } : {}),
            },
          }
        : {}),
    });
  }

  const rawGroups = Array.isArray(obj.groups) ? obj.groups : [];
  if (rawGroups.length > MAX_BUNDLE_GROUPS) return { ok: false, error: `群聊数量不能超过 ${MAX_BUNDLE_GROUPS} 个` };
  const groups: TeamBundleGroup[] = [];
  for (const rawG of rawGroups) {
    const g = rawG as Record<string, unknown>;
    const gName = typeof g?.name === 'string' ? g.name.trim() : '';
    const mRefs = Array.isArray(g?.memberRefs) ? g.memberRefs.filter((r): r is string => typeof r === 'string' && refSet.has(r.trim())).map((r) => r.trim()) : [];
    if (!gName || !Array.isArray(g?.memberRefs) || mRefs.length !== g.memberRefs.length || new Set(mRefs).size < 2) {
      return { ok: false, error: `群聊「${gName || '未命名'}」成员引用无效或不足 2 人` };
    }
    const leadRef = typeof g.leadRef === 'string' && g.leadRef.trim() ? g.leadRef.trim() : mRefs[0];
    if (!mRefs.includes(leadRef)) return { ok: false, error: `群聊「${gName}」组长引用不在成员列表内` };
    let workflow: TeamBundleWorkflow | undefined;
    if (g.workflow && typeof g.workflow === 'object') {
      const wf = g.workflow as Record<string, unknown>;
      const rawSteps = Array.isArray(wf.steps) ? wf.steps : [];
      if (rawSteps.length < 2 || rawSteps.length > 5) return { ok: false, error: `工作流群「${gName}」步骤需为 2..5 步` };
      const steps: TeamBundleWorkflowStep[] = [];
      for (const rs of rawSteps) {
        const s = rs as Record<string, unknown>;
        const ref = typeof s?.memberRef === 'string' ? s.memberRef.trim() : '';
        const title = typeof s?.title === 'string' ? s.title.trim() : '';
        if (!title || !refSet.has(ref)) return { ok: false, error: `工作流群「${gName}」存在无效步骤或成员引用` };
        steps.push({
          title,
          memberRef: ref,
          ...(s.isReviewStep === true ? { isReviewStep: true } : {}),
          ...(typeof s.rejectTargetStepIndex === 'number' ? { rejectTargetStepIndex: s.rejectTargetStepIndex } : {}),
        });
      }
      workflow = {
        gateMode: wf.gateMode === 'auto' ? 'auto' : 'checkpoint',
        ...(typeof wf.maxBounces === 'number' ? { maxBounces: wf.maxBounces } : {}),
        steps,
      };
    }
    groups.push({
      name: gName,
      memberRefs: [...new Set(mRefs)],
      leadRef,
      ...(typeof g.relayMaxTurns === 'number' && g.relayMaxTurns > 0 ? { relayMaxTurns: g.relayMaxTurns } : {}),
      ...(workflow ? { workflow } : {}),
    });
  }

  const rawRules = Array.isArray(obj.workspaceRules) ? obj.workspaceRules : [];
  if (rawRules.length > MAX_BUNDLE_RULES) return { ok: false, error: `附带空间规矩不能超过 ${MAX_BUNDLE_RULES} 条` };
  const workspaceRules: TeamBundleRule[] = [];
  for (const rr of rawRules) {
    const r = rr as Record<string, unknown>;
    const content = typeof r?.content === 'string' ? r.content.trim() : '';
    if (!content || content.length > 300) return { ok: false, error: '附带空间规矩正文需为 1..300 字' };
    workspaceRules.push({ content, locked: r.locked !== false });
  }

  const bundle: TeamBundle = {
    schemaVersion: TEAM_BUNDLE_SCHEMA_VERSION,
    kind: TEAM_BUNDLE_KIND,
    bundleName,
    ...(typeof obj.description === 'string' && obj.description.trim() ? { description: obj.description.trim().slice(0, 240) } : {}),
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
    agents,
    groups,
    ...(workspaceRules.length ? { workspaceRules } : {}),
  };
  return { ok: true, warnings, bundle };
}
