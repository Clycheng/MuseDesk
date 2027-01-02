import { useState } from 'react';
import { useT } from '@/lib/i18n';
import { useImeGuard } from '@/lib/imeGuard';
import { useMobileViewport } from '@/lib/useMobileViewport';
import { DemoComposerBar, DemoHeaderBar } from './DemoChromeParts';
import { DemoMessageList } from './DemoMessageList';
import { DemoOverlays } from './DemoOverlays';
import { DemoSidebar } from './DemoSidebar';
import { DemoPrototypePreviewModal } from './demo/DemoPrototypePreviewModal';
import { DemoScenarioBar } from './demo/DemoScenarioBar';
import { useDemoPageController } from './demo/useDemoPageController';

export function DemoPage() {
  const { t, pick, locale } = useT();
  const isZh = locale === 'zh-CN';
  const ime = useImeGuard();
  const { keyboardOpen } = useMobileViewport();
  const d = useDemoPageController(isZh, pick);

  const [agentModal, setAgentModal] = useState(false);
  const [groupModal, setGroupModal] = useState(false);
  const [skillsModal, setSkillsModal] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [diffOpen, setDiffOpen] = useState(false);

  return (
    <div
      data-testid="demo-page"
      data-scenario={d.scenario}
      className="relative grid h-[var(--app-vh,100dvh)] grid-cols-1 overflow-hidden bg-[var(--bg)] text-[var(--ink)] md:grid-cols-[300px_minmax(0,1fr)]"
    >
      <DemoSidebar
        isZh={isZh} host={d.host} agents={d.agents} threads={d.threads} skills={d.skills} activeId={d.activeId}
        agentById={d.agentById} onSelectThread={d.setActiveId} onOpenAgentModal={() => setAgentModal(true)}
        onOpenSkillsModal={() => setSkillsModal(true)} t={t} pick={pick}
      />

      <main className="relative flex min-h-0 min-w-0 flex-col">
        <DemoHeaderBar
          host={d.host} agents={d.agents} activeThread={d.activeThread} scenario={d.scenario} flashText={d.flashText}
          hideLegacyScenarioTabs agentById={d.agentById} onSelectScenario={() => {}} onSwapEngine={d.handleSwapEngine}
          onOpenDiff={() => setDiffOpen(true)} onOpenSettings={() => setSettingsOpen(true)} t={t} pick={pick}
        />

        <DemoScenarioBar
          scenarios={d.scenarios} activeScenarioId={d.scenario} activeConfig={d.config} playing={d.playing}
          isPartialReplay={d.isPartialReplay} activeSpaceId={d.activeSpaceId} onSelectScenario={d.setScenario}
          onStartReplay={d.startReplay} onTogglePause={() => d.setPlaying((p) => !p)}
          onShowAllNow={() => { d.setPlaying(false); d.setRevealedCount(null); }}
          onOpenDiff={() => setDiffOpen(true)} onOpenPrototype={() => d.setPrototypeOpen(true)}
          onSelectSpace={(sp) => {
            d.setActiveSpaceId(sp);
            d.flash(
              sp === 'personal'
                ? pick('已切至个人副业独立空间（0 公司记忆）', 'Switched to Personal Space (0 company memories)')
                : pick('已切回公司主营独立空间', 'Switched to Company Space'),
            );
          }}
          pick={pick}
        />

        <DemoMessageList
          messages={d.visibleMessages} approvalMeta={d.config.approvalMeta} copiedMsgId={d.copiedMsgId}
          quickBranches={d.activeThread.id === 'g1' ? d.config.quickBranches : []} activeSpace={d.activeSpace}
          agentById={d.agentById} onCopyMessage={d.handleCopyMessage} onApprove={d.handleApprove}
          onRunBranch={d.handleRunBranch} pick={pick}
        />

        <DemoComposerBar
          input={d.input} onChangeInput={d.setInput} onSend={d.handleSend} keyboardOpen={keyboardOpen} ime={ime} pick={pick}
        />
      </main>

      <DemoOverlays
        host={d.host} agents={d.agents} threads={d.threads} activeThread={d.activeThread} skills={d.skills} diff={d.diff}
        agentModal={agentModal} groupModal={groupModal} skillsModal={skillsModal} settingsOpen={settingsOpen}
        diffOpen={diffOpen} onCloseAgentModal={() => setAgentModal(false)} onCloseGroupModal={() => setGroupModal(false)}
        onCloseSkillsModal={() => setSkillsModal(false)} onCloseSettings={() => setSettingsOpen(false)}
        onCloseDiff={() => setDiffOpen(false)} setAgents={d.setAgents} setThreads={d.setThreads} setSkills={d.setSkills}
        setActiveId={d.setActiveId} flash={d.flash} pick={pick}
      />

      <DemoPrototypePreviewModal
        open={d.prototypeOpen} spec={d.config.prototypeSpec} variant={d.prototypeVariant}
        onChangeVariant={d.setPrototypeVariant} onClose={() => d.setPrototypeOpen(false)} pick={pick}
      />
    </div>
  );
}
