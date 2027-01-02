export type WorkLogPickFn = (zh: string, en: string) => string;

export type WorkLogHeaderTone = 'running' | 'interrupted' | 'warn' | 'neutral' | 'done';

export interface WorkLogHeaderState {
  tone: WorkLogHeaderTone;
  headerText: string;
}

export function shouldAutoCollapseWorkLog(params: {
  isSimple: boolean;
  userToggled: boolean;
  hasRunning: boolean;
  hasFinalText: boolean;
}): 'expand' | 'collapse' | 'keep' {
  const { isSimple, userToggled, hasRunning, hasFinalText } = params;
  if (isSimple || userToggled) return 'keep';
  if (hasRunning && !hasFinalText) return 'expand';
  if (!hasRunning) return 'collapse';
  return 'keep';
}

export function resolveWorkLogHeaderState(params: {
  entriesCount: number;
  failedCount: number;
  hasRunning: boolean;
  hasFinalText: boolean;
  interrupted: boolean;
  pick: WorkLogPickFn;
}): WorkLogHeaderState {
  const { entriesCount, failedCount, hasRunning, hasFinalText, interrupted, pick } = params;
  if (hasRunning) {
    return {
      tone: 'running',
      headerText:
        entriesCount > 0
          ? pick(`正在执行 · 第 ${entriesCount} 步`, `Running · Step ${entriesCount}`)
          : pick('正在思考…', 'Thinking…'),
    };
  }
  if (interrupted && !hasFinalText) {
    return {
      tone: 'interrupted',
      headerText:
        entriesCount > 0
          ? pick(`已中断 · 已执行 ${entriesCount} 步`, `Interrupted · ${entriesCount} steps`)
          : pick('回合已中断', 'Turn interrupted'),
    };
  }
  if (failedCount > 0) {
    return {
      tone: 'warn',
      headerText: pick(`已执行 ${entriesCount} 步（${failedCount} 步异常）`, `Ran ${entriesCount} steps (${failedCount} failed)`),
    };
  }
  if (entriesCount > 0 && !hasFinalText) {
    return {
      tone: 'neutral',
      headerText: pick(`已执行 ${entriesCount} 步`, `Ran ${entriesCount} steps`),
    };
  }
  if (entriesCount > 0) {
    return {
      tone: 'done',
      headerText: pick(`已完成 ${entriesCount} 个步骤`, `Completed ${entriesCount} steps`),
    };
  }
  return {
    tone: 'neutral',
    headerText: pick('思考过程', 'Thought'),
  };
}
