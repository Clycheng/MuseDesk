import { DrawerShell } from '@/components/DrawerShell';
import type { DiffState } from '@/types/musedesk';

export function DiffDrawer({
  open,
  onClose,
  diff,
  onCommit,
}: {
  open: boolean;
  onClose: () => void;
  diff: DiffState;
  onCommit: () => void;
}) {
  return (
    <DrawerShell
      open={open}
      onClose={onClose}
      title="代码改动"
      footer={
        <>
          <button type="button" onClick={onClose} className="h-9.5 rounded-full bg-[var(--fill)] px-4 text-sm font-semibold">
            关闭
          </button>
          <button
            type="button"
            onClick={() => {
              onCommit();
              onClose();
            }}
            className="h-9.5 rounded-full bg-[var(--accent)] px-4.5 text-sm font-semibold text-white"
          >
            提交代码
          </button>
        </>
      }
    >
      <p className="mb-3 text-xs text-[var(--ink-2)]">
        {diff.loading
          ? '正在向主机获取 Git 状态…'
          : diff.changedFiles.length > 0
            ? `分支 ${diff.branch}，共 ${diff.changedFiles.length} 个改动文件。`
            : `分支 ${diff.branch || 'HEAD'} 干净，暂无未提交改动。`}
      </p>

      <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
        {diff.changedFiles.length === 0 ? (
          <div className="px-4 py-3 text-xs text-[var(--ink-3)]">{diff.loading ? '读取中…' : '暂无未提交改动'}</div>
        ) : (
          diff.changedFiles.map((f) => (
            <div key={f} className="flex items-center justify-between gap-2 px-4 py-2.5">
              <span className="truncate font-mono text-xs font-medium">{f}</span>
              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-bold text-amber-500">变更</span>
            </div>
          ))
        )}
      </div>

      <div className="mt-3.5 overflow-x-auto rounded-2xl bg-[#14161f] py-3 font-mono text-xs leading-6 text-zinc-200">
        {diff.diffText ? (
          diff.diffText
            .split('\n')
            .slice(0, 140)
            .map((line, i) => (
              <div
                key={i}
                className={`px-4 whitespace-pre ${
                  line.startsWith('+') && !line.startsWith('+++')
                    ? 'bg-emerald-500/15 text-emerald-400'
                    : line.startsWith('@@')
                      ? 'text-zinc-500'
                      : ''
                }`}
              >
                {line || ' '}
              </div>
            ))
        ) : (
          <div className="px-4 text-zinc-500">{diff.loading ? '等待主机返回 diff…' : '工作区干净'}</div>
        )}
      </div>
    </DrawerShell>
  );
}
