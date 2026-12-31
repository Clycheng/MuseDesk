import { Link } from 'react-router-dom';
import { SidebarHostMenuDropdown } from '@/features/sidebar/SidebarHostMenuDropdown';
import { SidebarPlusActionMenu } from '@/features/sidebar/SidebarPlusActionMenu';
import { isIsolatedTenantHost, isNonOwnerHost, isSharedScopeMemberHost } from '@/features/team/teamApi';
import { useT } from '@/lib/i18n';
import type { Host, User } from '@/types/musedesk';

export interface SidebarHeaderAndHostMenuProps {
  user: User | null;
  hosts: Host[];
  activeHost: Host | null;
  activeHostId: string | null;
  isSimple: boolean;
  hostMenuOpen: boolean;
  plusOpen: boolean;
  onToggleHostMenu: () => void;
  onCloseHostMenu: () => void;
  onTogglePlusMenu: () => void;
  onClosePlusMenu: () => void;
  onSelectHost: (hostId: string) => void;
  onOpenWizard: () => void;
  onOpenHostDetail: () => void;
  onOpenHireFlow: () => void;
  onOpenGroupModal: () => void;
  onOpenArchiveModal: () => void;
  onFlash: (msg: string) => void;
}

export function SidebarHeaderAndHostMenu(props: SidebarHeaderAndHostMenuProps) {
  const {
    user, hosts, activeHost, activeHostId, isSimple, hostMenuOpen, plusOpen,
    onToggleHostMenu, onCloseHostMenu, onTogglePlusMenu, onClosePlusMenu,
    onSelectHost, onOpenWizard, onOpenHostDetail, onOpenHireFlow, onOpenGroupModal, onOpenArchiveModal, onFlash,
  } = props;
  const { pick, locale } = useT();
  const isZh = locale !== 'en';
  const isSharedMember = isSharedScopeMemberHost(activeHost);
  const isIsolatedTenant = isIsolatedTenantHost(activeHost);
  const isNonOwner = isNonOwnerHost(activeHost);

  return (
    <div className="flex shrink-0 items-center justify-between px-4.5 pt-5 pb-3.5">
      <div>
        <Link to="/" className="inline-flex items-center gap-2.5 transition hover:opacity-85" title="返回 MuseDesk 官网">
          <img src="/logo.svg" alt="" width={34} height={34} className="rounded-[9px] shadow-sm" />
          <span className="text-[23px] font-bold tracking-tight">MuseDesk</span>
        </Link>

        <SidebarHostMenuDropdown
          user={user}
          hosts={hosts}
          activeHost={activeHost}
          activeHostId={activeHostId}
          isSimple={isSimple}
          isZh={isZh}
          isSharedMember={isSharedMember}
          isIsolatedTenant={isIsolatedTenant}
          isNonOwner={isNonOwner}
          hostMenuOpen={hostMenuOpen}
          onToggleHostMenu={onToggleHostMenu}
          onCloseHostMenu={onCloseHostMenu}
          onSelectHost={onSelectHost}
          onOpenWizard={onOpenWizard}
          onOpenHostDetail={onOpenHostDetail}
          pick={pick}
        />
      </div>

      {!isSharedMember && (
        <SidebarPlusActionMenu
          user={user}
          activeHost={activeHost}
          isSimple={isSimple}
          isNonOwner={isNonOwner}
          plusOpen={plusOpen}
          onTogglePlusMenu={onTogglePlusMenu}
          onClosePlusMenu={onClosePlusMenu}
          onOpenWizard={onOpenWizard}
          onOpenHireFlow={onOpenHireFlow}
          onOpenGroupModal={onOpenGroupModal}
          onOpenArchiveModal={onOpenArchiveModal}
          onFlash={onFlash}
          pick={pick}
        />
      )}
    </div>
  );
}
