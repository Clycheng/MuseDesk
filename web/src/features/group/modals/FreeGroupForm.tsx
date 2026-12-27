import { AlertCircle, Check, Loader2 } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { WsConnectionStatus } from '@/lib/ws';
import { AIBadge } from '@/components/AIBadge';
import { AgentAvatar } from '@/components/Avatar';
import type { Agent } from '@/types/musedesk';

export function FreeGroupForm({
  agents,
  isSimple,
  name,
  setName,
  picked,
  toggleFreeMember,
  err,
  createError,
  creating,
  wsStatus,
  canCreateFree,
  clearErrors,
  onClose,
  onSubmit,
}: {
  agents: Agent[];
  isSimple: boolean;
  name: string;
  setName: (v: string) => void;
  picked: string[];
  toggleFreeMember: (rawId: string) => void;
  err: string;
  createError: string | null;
  creating: boolean;
  wsStatus: WsConnectionStatus;
  canCreateFree: boolean;
  clearErrors: () => void;
  onClose: () => void;
  onSubmit: () => void;
}) {
  const { pick } = useT();

  return (
    <>
      <div className="mt-5 space-y-4">
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-[var(--ink-2)]">{pick('群名', 'Group Name')}</label>
          <input
            value={name}
            onChange={(e) => {
              clearErrors();
              setName(e.target.value);
            }}
            placeholder={pick('例如：核心功能协同群', 'e.g. Launch Content Team')}
            className="h-11 w-full rounded-xl bg-[var(--fill-2)] px-3.5 text-[15px] outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
          />
        </div>

        <div>
          <div className="mb-1.5 text-xs font-semibold text-[var(--ink-2)]">{pick('选择成员', 'Select Members')}</div>
          <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
            {agents.length === 0 ? (
              <div className="p-4 text-sm text-[var(--ink-3)]">
                {isSimple
                  ? pick('当前电脑还没有团队成员，请先雇佣至少 2 位 AI 员工。', 'No team members yet. Hire at least 2 AI employees first.')
                  : pick('当前主机还没有 Agent，请先创建至少 2 个 Agent。', 'No Agents on this host yet. Create at least 2 Agents first.')}
              </div>
            ) : (
              agents.map((a) => {
                const idx = picked.indexOf(a.rawId);
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => toggleFreeMember(a.rawId)}
                    className="flex w-full cursor-pointer items-center gap-3 px-3.5 py-2.5 text-left transition hover:bg-[var(--fill)]"
                  >
                    <AgentAvatar name={a.name} grad={a.grad} size={34} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-sm font-semibold">
                        <span className="truncate">{a.name}</span>
                        {isSimple && <AIBadge />}
                        {idx === 0 && (
                          <span className="rounded-full bg-[var(--fill-strong)] px-2 py-0.5 text-[10.5px] font-semibold">
                            {pick('组长', 'Lead')}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[var(--ink-2)]">{isSimple ? a.role : `${a.role} · ${a.engine}`}</div>
                    </div>
                    <span
                      className={`inline-flex h-6 w-6 items-center justify-center rounded-full border transition ${
                        idx >= 0 ? 'border-[var(--accent)] bg-[var(--accent)] text-white dark:bg-[#0068d6]' : 'border-[var(--ink-3)]'
                      }`}
                    >
                      {idx >= 0 && <Check size={14} strokeWidth={3} />}
                    </span>
                  </button>
                );
              })
            )}
          </div>
          <p className="mt-2 text-xs text-[var(--ink-2)]">
            {pick('第一个选中的成员担任组长，负责拆解任务并分配给其他人。', 'The first selected member acts as lead to coordinate tasks.')}
          </p>
        </div>
      </div>

      {(createError || err) && (
        <div
          data-testid="create-group-error"
          role="alert"
          className="mt-4 flex items-start gap-2 rounded-2xl border border-red-500/30 bg-[#fef2f2] px-3.5 py-2.5 text-left text-xs leading-relaxed text-[#991b1b] dark:border-red-500/30 dark:bg-[#2f1517] dark:text-[#fca5a5]"
        >
          <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">{createError || err}</span>
        </div>
      )}

      <div className="mt-5 flex gap-2.5">
        <button
          type="button"
          disabled={creating}
          onClick={onClose}
          className="h-10.5 flex-1 cursor-pointer rounded-full bg-[var(--fill)] text-sm font-semibold disabled:opacity-45"
        >
          {pick('取消', 'Cancel')}
        </button>
        <button
          type="button"
          disabled={!canCreateFree}
          onClick={onSubmit}
          className="inline-flex h-10.5 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] text-sm font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-45 dark:bg-[#0068d6]"
        >
          {creating && <Loader2 size={15} className="animate-spin" />}
          {creating
            ? pick('创建中…', 'Creating…')
            : wsStatus !== 'connected'
              ? isSimple
                ? pick('连接电脑中…', 'Connecting…')
                : pick('连接主机中…', 'Connecting…')
              : picked.length < 2
                ? pick('至少选 2 位成员', 'Select 2+ members')
                : pick('创建群聊', 'Create Group')}
        </button>
      </div>
    </>
  );
}
