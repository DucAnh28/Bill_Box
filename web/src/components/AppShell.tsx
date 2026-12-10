import type { ReactNode } from 'react';
import type { HealthResponse, User } from '../types/api';
import { getInitials } from '../lib/format';
import { PiggyBi } from './PiggyBi';
import {
  CloseIcon,
  LedgerIcon,
  LogOutIcon,
  OverviewIcon,
  SettingsShieldIcon,
  SparkReceiptIcon,
} from './Icons';

export type NavTab = 'overview' | 'receipts' | 'ledger' | 'settings';

export interface ToastNotice {
  kind: 'success' | 'error' | 'info';
  text: string;
}

interface NavItemConfig {
  id: NavTab;
  label: string;
  shortLabel: string;
}

const NAV_ITEMS: NavItemConfig[] = [
  { id: 'overview', label: 'Tổng quan', shortLabel: 'Tổng quan' },
  { id: 'receipts', label: 'Duyệt AI', shortLabel: 'Duyệt AI' },
  { id: 'ledger', label: 'Sổ giao dịch', shortLabel: 'Sổ thu chi' },
  { id: 'settings', label: 'Cài đặt', shortLabel: 'Cài đặt' },
];

interface AppShellProps {
  user: User;
  activeTab: NavTab;
  draftCount: number;
  health: HealthResponse | null;
  notice: ToastNotice | null;
  onDismissNotice: () => void;
  onSelectTab: (tab: NavTab) => void;
  onLogout: () => void;
  children: ReactNode;
}

function renderTabIcon(tab: NavTab) {
  switch (tab) {
    case 'overview':
      return <OverviewIcon size={18} />;
    case 'receipts':
      return <SparkReceiptIcon size={18} />;
    case 'ledger':
      return <LedgerIcon size={18} />;
    case 'settings':
      return <SettingsShieldIcon size={18} />;
  }
}

export function AppShell({
  user,
  activeTab,
  draftCount,
  health,
  notice,
  onDismissNotice,
  onSelectTab,
  onLogout,
  children,
}: AppShellProps) {
  const roleLabel = user.role === 'admin' ? 'Admin' : 'Thành viên';

  return (
    <div className="min-h-dvh bg-[#FFF7EC] text-[#2E1F3D] md:grid md:grid-cols-[228px_minmax(0,1fr)]">
      {/* Desktop Sidebar (228px, #FFEEDE) */}
      <aside
        aria-label="Điều hướng chính"
        className="hidden md:sticky md:top-0 md:flex md:h-dvh md:flex-col md:justify-between md:bg-[#FFEEDE] md:px-3.5 md:py-5"
      >
        <div className="flex flex-col gap-5">
          {/* Brand Logo Bi */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#FFFFFF] shadow-[0_3px_0_rgba(59,42,74,0.08)]">
                <PiggyBi mood="happy" size={34} />
              </div>
              <div className="min-w-0">
                <div className="font-display text-[19px] font-extrabold leading-tight tracking-tight text-[#2E1F3D]">
                  BillBox
                </div>
                <div className="text-[12px] font-medium text-[#5C4A6B] whitespace-nowrap">
                  Sổ chi tiêu riêng tư
                </div>
              </div>
            </div>
            <span
              className="inline-flex items-center rounded-full bg-[#FFFFFF] px-2.5 py-0.5 text-[12px] font-bold text-[#C23C26] shadow-[0_2px_0_rgba(59,42,74,0.05)]"
              title="Dữ liệu tài chính tách biệt hoàn toàn theo từng tài khoản"
            >
              Zero-Peek
            </span>
          </div>

          {/* Main Navigation */}
          <nav className="flex flex-col gap-1.5" aria-label="Các mục chính">
            {NAV_ITEMS.map((item) => {
              const active = item.id === activeTab;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => onSelectTab(item.id)}
                  className={`flex min-h-[44px] w-full items-center justify-between rounded-[14px] px-3 py-2.5 text-left text-[14.5px] font-semibold transition cursor-pointer ${
                    active
                      ? 'bg-[#FFFFFF] text-[#2E1F3D] shadow-[0_3px_0_rgba(59,42,74,0.07)]'
                      : 'text-[#44335A] hover:bg-[#FFF2E4] hover:text-[#2E1F3D]'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span className={active ? 'text-[#C23C26]' : 'text-[#5C4A6B]'}>
                      {renderTabIcon(item.id)}
                    </span>
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.id === 'receipts' && draftCount > 0 && (
                    <span
                      className="bb-num inline-flex min-w-[24px] items-center justify-center rounded-full bg-[#FFE9B3] px-2 py-0.5 text-[12px] font-bold text-[#8F4300]"
                      aria-label={`${draftCount} nháp AI chờ duyệt`}
                    >
                      {draftCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Sidebar Footer: User + Logout + Schema status */}
        <div className="flex flex-col gap-3 border-t border-[#F1E1D0] pt-4">
          <div className="flex items-center gap-2.5 px-1">
            <div
              aria-hidden="true"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#FFE1D8] text-[13px] font-bold text-[#C23C26]"
            >
              {getInitials(user.displayName)}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13.5px] font-bold leading-snug text-[#2E1F3D]">
                {user.displayName}
              </div>
              <div className="truncate text-[12px] font-medium text-[#5C4A6B]">
                {roleLabel} · {user.email}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onLogout}
            className="bb-btn-secondary min-h-[40px] w-full px-3.5 py-2 text-[13.5px]"
          >
            <LogOutIcon size={15} />
            <span>Đăng xuất</span>
          </button>

          {health && (
            <div className="flex flex-wrap items-center gap-1.5 px-1 text-[12px] font-medium text-[#5C4A6B]">
              <span
                className={`inline-block h-2 w-2 rounded-full ${
                  health.dbConnected ? 'bg-[#0D6B4A]' : 'bg-[#8F4300]'
                }`}
              />
              <span className="bb-num">{health.dbSchema}</span>
              <span aria-hidden="true">·</span>
              <span>{health.dbConnected ? 'DB sẵn sàng' : 'Chờ DB'}</span>
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Column */}
      <div className="flex min-w-0 flex-col pb-[calc(76px+env(safe-area-inset-bottom))] md:pb-0">
        {notice && (
          <div className="px-4 pt-3 md:px-7">
            <div
              role="status"
              aria-live="polite"
              className={`flex items-center justify-between gap-3 rounded-[16px] px-4 py-3 text-[14px] font-semibold shadow-[0_4px_0_rgba(59,42,74,0.07)] ${
                notice.kind === 'error'
                  ? 'bg-[#FFE1E8] text-[#B8264A]'
                  : notice.kind === 'success'
                    ? 'bg-[#D6F2E5] text-[#0D6B4A]'
                    : 'bg-[#FFFFFF] text-[#2E1F3D]'
              }`}
            >
              <span className="min-w-0 flex-1 break-words">{notice.text}</span>
              <button
                type="button"
                onClick={onDismissNotice}
                aria-label="Đóng thông báo"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full hover:bg-black/5 cursor-pointer"
              >
                <CloseIcon size={15} />
              </button>
            </div>
          </div>
        )}

        <main className="min-w-0 flex-1">{children}</main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Điều hướng di động"
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-[#F1E1D0] bg-[#FFEEDE]/95 px-1 pt-1.5 pb-[calc(0.45rem+env(safe-area-inset-bottom))] backdrop-blur md:hidden"
      >
        {NAV_ITEMS.map((item) => {
          const active = item.id === activeTab;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => onSelectTab(item.id)}
              className={`relative flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-xl px-1 py-1 text-[12px] leading-tight transition cursor-pointer ${
                active ? 'font-bold text-[#C23C26]' : 'font-semibold text-[#5C4A6B]'
              }`}
            >
              <span className="relative inline-flex">
                {renderTabIcon(item.id)}
                {item.id === 'receipts' && draftCount > 0 && (
                  <span className="bb-num absolute -top-1.5 -right-3 inline-flex min-w-[18px] items-center justify-center rounded-full bg-[#FFE9B3] px-1 text-[12px] font-bold leading-4 text-[#8F4300] shadow-xs">
                    {draftCount}
                  </span>
                )}
              </span>
              <span className="truncate max-w-full">{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
