import { Bell, Check, Clock, Database, HardDrive, Lock, MessageSquare, ShieldCheck, Smartphone, Trash2, Users } from 'lucide-react';

export function MultiDeviceCanvas({ step, isZh }: { step: number; isZh: boolean }) {
  return (
    <div className="grid h-full grid-cols-1 gap-3 p-4 sm:grid-cols-[0.9fr_1.1fr] sm:p-5">
      <div className="flex flex-col justify-between rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] p-3.5 text-xs">
        <div className="flex items-center gap-1.5 font-bold text-[var(--ink)]">
          <Smartphone size={13} className="text-[#0055E5]" />
          <span>{isZh ? '手机 App · 微信' : 'Phone · Web / WeChat'}</span>
        </div>
        <div className={`my-2 rounded-xl px-2.5 py-2 text-[11.5px] transition ${step === 0 ? 'bg-[#0055E5] text-white font-medium' : 'bg-[var(--fill-2)] text-[var(--ink-2)]'}`}>
          <div className="flex items-center gap-1.5">
            <MessageSquare size={12} className="shrink-0" />
            <span>{isZh ? '语音：整理本周进展成 3 行，发群前让我确认' : 'Voice: Draft 3 weekly highlights and ask before posting'}</span>
          </div>
        </div>
        <div className={`inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-[11.5px] font-semibold transition ${step === 2 ? 'bg-emerald-600 text-white' : 'border border-[var(--sep)] bg-[var(--fill-2)] text-[var(--ink)]'}`}>
          <Check size={12} />
          <span>{step === 2 ? (isZh ? '已确认发送' : 'Approved') : (isZh ? '点一下确认' : 'Tap Approve')}</span>
        </div>
      </div>

      <div className="flex flex-col justify-between rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] p-3.5 text-xs">
        <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--ink-2)]">
          <span>{isZh ? '3 行重点结论' : '3-Line Summary'}</span>
          <span className="text-emerald-600 dark:text-emerald-400">{isZh ? '多端实时同步' : 'Synced live'}</span>
        </div>
        <ul className={`my-2 space-y-1.5 rounded-xl border p-2.5 text-[11.5px] transition ${step === 1 ? 'border-[#0055E5]/55 bg-[#0055E5]/8 text-[var(--ink)] font-medium' : 'border-[var(--sep)] bg-[var(--bg)] text-[var(--ink-2)]'}`}>
          <li>{isZh ? '1. 5 家竞品定价对比已完成' : '1. 5 competitor pricing sheets checked'}</li>
          <li>{isZh ? '2. 登录报错修复并通过回归测试' : '2. Login fix verified with unit tests'}</li>
          <li>{isZh ? '3. 周报草稿就绪，等你拍板发送' : '3. Weekly summary ready for sign-off'}</li>
        </ul>
        <div className={`text-[11px] ${step === 2 ? 'font-semibold text-emerald-700 dark:text-emerald-300' : 'text-[var(--ink-3)]'}`}>
          {step === 2 ? (isZh ? '✓ 电脑端已发送，手机与桌面已读同步' : '✓ Desktop sent & synced across devices') : (isZh ? '等待手机确认…' : 'Waiting for mobile sign-off…')}
        </div>
      </div>
    </div>
  );
}

export function TeamSpacesCanvas({ step, isZh }: { step: number; isZh: boolean }) {
  return (
    <div className="flex h-full flex-col justify-between gap-3 p-4 sm:p-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className={`rounded-xl border p-3 transition ${step === 0 ? 'border-[#0055E5] bg-[#0055E5]/8' : 'border-[var(--sep)] bg-[var(--surface-solid)]'}`}>
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[var(--ink)]">{isZh ? '客户项目空间' : 'Client Space'}</span>
            <span className="h-2 w-2 rounded-full bg-[#0055E5]" />
          </div>
          <div className="mt-2 flex items-center gap-1.5 font-mono text-[11px] text-[var(--ink-2)]">
            <Database size={11} />
            <span>client-a.sqlite</span>
          </div>
          <div className="mt-1 text-[10.5px] text-[var(--ink-3)]">{isZh ? '独立记忆 · 独立目录' : 'Isolated DB & folder'}</div>
        </div>

        <div className={`rounded-xl border p-3 transition ${step === 0 ? 'border-teal-600 bg-teal-500/8' : 'border-[var(--sep)] bg-[var(--surface-solid)]'}`}>
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[var(--ink)]">{isZh ? '内部研发空间' : 'Internal Space'}</span>
            <span className="h-2 w-2 rounded-full bg-teal-600" />
          </div>
          <div className="mt-2 flex items-center gap-1.5 font-mono text-[11px] text-[var(--ink-2)]">
            <Database size={11} />
            <span>internal.sqlite</span>
          </div>
          <div className="mt-1 text-[10.5px] text-[var(--ink-3)]">{isZh ? '资料互不可见' : 'Zero cross-space bleed'}</div>
        </div>
      </div>

      <div className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs transition ${step === 1 ? 'border-[#0055E5]/55 bg-[#0055E5]/10 font-semibold text-[var(--ink)]' : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink-2)]'}`}>
        <span className="inline-flex items-center gap-1.5">
          <Users size={13} className="text-[#0055E5]" />
          {isZh ? '限时邀请码：仅加入「客户上线群」' : 'Expiring invite: scoped to Client Launch Group'}
        </span>
        <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 text-[10.5px]">{isZh ? '2 位同事' : '2 guests'}</span>
      </div>

      <div className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs transition ${step === 2 ? 'border-emerald-500/55 bg-emerald-500/10 font-semibold text-emerald-800 dark:text-emerald-300' : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink-2)]'}`}>
        <Lock size={13} />
        <span>{isZh ? '高危写入与发布审批：仅管理员可放行' : 'High-impact approvals remain locked to workspace admins'}</span>
      </div>
    </div>
  );
}

export function SchedulesCanvas({ step, isZh }: { step: number; isZh: boolean }) {
  const jobs = [
    {
      time: isZh ? '每天 09:00' : 'Daily 09:00',
      name: isZh ? '巡检 5 家竞品官网动态' : 'Scan 5 competitor pricing pages',
      state: step === 2 ? (isZh ? '发现调价 · 已推送提醒' : 'Price change alert sent') : (isZh ? '正常静默完成' : 'Quietly passed'),
      alert: step === 2,
    },
    {
      time: isZh ? '每周五 17:00' : 'Fri 17:00',
      name: isZh ? '整理本周进展周报草稿' : 'Draft weekly progress brief',
      state: isZh ? '草稿已放进项目群' : 'Draft posted in group',
      alert: false,
    },
    {
      time: isZh ? '每晚 22:00' : 'Nightly 22:00',
      name: isZh ? '检查关键任务与待办超时' : 'Check stalled tasks & health',
      state: isZh ? '无异常，不打扰' : 'All green, silent',
      alert: false,
    },
  ];

  return (
    <div className="flex h-full flex-col justify-between gap-2.5 p-4 sm:p-5">
      {jobs.map((job, idx) => (
        <div
          key={job.name}
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs transition ${
            job.alert
              ? 'border-amber-500/60 bg-amber-500/10 text-amber-900 dark:text-amber-200'
              : step === 0 && idx === 0
                ? 'border-[#0055E5]/55 bg-[#0055E5]/8 text-[var(--ink)]'
                : step === 1 && idx === 1
                  ? 'border-emerald-500/55 bg-emerald-500/10 text-[var(--ink)]'
                  : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink)]'
          }`}
        >
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--fill)] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[#0055E5]">
              <Clock size={10} />
              {job.time}
            </span>
            <span className="font-semibold">{job.name}</span>
          </div>
          <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${job.alert ? 'bg-amber-500/20 text-amber-800 dark:text-amber-200' : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'}`}>
            {job.alert ? <Bell size={10} /> : <Check size={10} />}
            {job.state}
          </span>
        </div>
      ))}
    </div>
  );
}

export function AutoCleanupCanvas({ step, isZh }: { step: number; isZh: boolean }) {
  const items = [
    { name: isZh ? '过期运行日志' : 'Expired run logs', size: '1.4 GB' },
    { name: isZh ? '冗余模型缓存' : 'Stale tool cache', size: '2.6 GB' },
    { name: isZh ? '临时大附件' : 'Temp attachments', size: '0.8 GB' },
  ];

  return (
    <div className="flex h-full flex-col justify-between gap-3 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--sep)] pb-2.5 text-xs">
        <span className="inline-flex items-center gap-1.5 font-bold text-[var(--ink)]">
          <HardDrive size={14} className="text-[#0055E5]" />
          {isZh ? '本机自维护面板' : 'Local Maintenance'}
        </span>
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
          <ShieldCheck size={12} />
          {isZh ? '文件始终留本机' : 'Files stay local'}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 text-xs">
        {items.map((item) => (
          <div
            key={item.name}
            className={`rounded-xl border p-2.5 transition ${step === 0 ? 'border-amber-500/50 bg-amber-500/8' : 'border-[var(--sep)] bg-[var(--surface-solid)]'}`}
          >
            <div className="text-[11px] font-semibold text-[var(--ink)]">{item.name}</div>
            <div className="mt-1 font-mono text-xs font-bold text-[var(--ink-2)]">
              {step >= 1 ? (isZh ? '已回收' : 'Cleared') : item.size}
            </div>
          </div>
        ))}
      </div>

      <div className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs transition ${step === 1 ? 'border-[#0055E5]/55 bg-[#0055E5]/10 font-semibold text-[var(--ink)]' : step === 2 ? 'border-emerald-500/55 bg-emerald-500/10 font-semibold text-emerald-800 dark:text-emerald-300' : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink-2)]'}`}>
        <span className="inline-flex items-center gap-1.5">
          {step === 2 ? <Check size={13} /> : <Trash2 size={13} />}
          {step === 0
            ? isZh ? '扫描发现 4.8 GB 可安全清理的冗余文件' : 'Found 4.8 GB of stale local cache safe to trim'
            : step === 1
              ? isZh ? '已安全释放 4.8 GB，当前项目代码与聊天 0 改动' : 'Safely freed 4.8 GB with zero changes to project files'
              : isZh ? '长期运行不爆盘，启动与响应始终轻快' : 'Runs smoothly for months with low RAM & fast startup'}
        </span>
      </div>
    </div>
  );
}
