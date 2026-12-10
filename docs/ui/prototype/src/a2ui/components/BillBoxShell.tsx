import React from 'react';
import { z } from 'zod';
import { createComponentImplementation, useA2uiSurface } from '@a2ui/react';
import { CommonSchemas } from '@a2ui/web_core/v1_0';
import type {
  A2uiWireLogEntry,
  Attachment,
  HealthResponse,
  NavTab,
  ReceiptJob,
  Transaction,
} from '../../types/billbox';
import { emitA2uiAction } from '../actionHelper';
import { computeDecemberMetrics } from '../../data/mockBillBox';
import { PiggyBi } from './Mascot';
import {
  BrandVaultIcon,
  CodeNodeIcon,
  LedgerIcon,
  OverviewIcon,
  PlusIcon,
  SettingsShieldIcon,
  SparkReceiptIcon,
} from './Icons';

export const BillBoxShellApi = {
  name: 'BillBoxShell',
  schema: z
    .object({
      activeTab: CommonSchemas.DynamicString,
      theme: CommonSchemas.DynamicString,
      inspectorOpen: CommonSchemas.DynamicBoolean,
      bannerNotice: CommonSchemas.DynamicString,
      transactions: CommonSchemas.DynamicValue,
      receiptJobs: CommonSchemas.DynamicValue,
      attachments: CommonSchemas.DynamicValue,
      health: CommonSchemas.DynamicValue,
      wireLog: CommonSchemas.DynamicValue,
      overviewChild: CommonSchemas.ComponentId,
      receiptsChild: CommonSchemas.ComponentId,
      ledgerChild: CommonSchemas.ComponentId,
      settingsChild: CommonSchemas.ComponentId,
    })
    .strict(),
};

const NAV_META: Array<{ id: NavTab; label: string; title: string; subtitle: string }> = [
  {
    id: 'overview',
    label: 'Tổng quan',
    title: 'Tổng quan tài chính',
    subtitle: 'Số liệu cá nhân tách biệt hoàn toàn · Tháng 12/2026',
  },
  {
    id: 'receipts',
    label: 'Duyệt AI',
    title: 'Duyệt hóa đơn AI',
    subtitle: 'Đối chiếu ảnh WebP & xác nhận nháp từ 9router chỉ với 1 chạm',
  },
  {
    id: 'transactions',
    label: 'Sổ giao dịch',
    title: 'Sổ giao dịch',
    subtitle: 'Thu chi số nguyên VND · Bấm một dòng để mở bảng chi tiết bên phải',
  },
  {
    id: 'settings',
    label: 'Cài đặt',
    title: 'Cài đặt & Zero-Peek',
    subtitle: 'Danh mục cá nhân, vòng đời kho 90 ngày NVMe/Drive và lời mời 48h',
  },
];

export const BillBoxShell = createComponentImplementation(BillBoxShellApi, ({ props, buildChild, context }) => {
  const surface = useA2uiSurface();

  const activeTab = (props.activeTab as NavTab) || 'overview';
  const theme = props.theme === 'dark' ? 'dark' : 'light';
  const inspectorOpen = Boolean(props.inspectorOpen);
  const transactions = (Array.isArray(props.transactions) ? props.transactions : []) as Transaction[];
  const receiptJobs = (Array.isArray(props.receiptJobs) ? props.receiptJobs : []) as ReceiptJob[];
  const attachments = (Array.isArray(props.attachments) ? props.attachments : []) as Attachment[];
  const health = (props.health ?? { status: 'ok', app: 'BillBox', dbSchema: 'billbox_prod', dbConnected: true }) as HealthResponse;
  const wireLog = (Array.isArray(props.wireLog) ? props.wireLog : []) as A2uiWireLogEntry[];

  const pendingDraftCount = transactions.filter((t) => t.status === 'draft_ai').length;
  const failedJobCount = receiptJobs.filter((j) => j.status === 'failed').length;
  const processingJobCount = receiptJobs.filter((j) => j.status === 'processing' || j.status === 'pending').length;
  const queueBadgeCount = pendingDraftCount + failedJobCount + processingJobCount;

  const currentMeta = NAV_META.find((m) => m.id === activeTab) ?? NAV_META[0];
  const heroMetrics = computeDecemberMetrics(transactions, []);
  const headerActions = (
    <div className="bb-topbar-actions">
      <span className="bb-sample-tag">Dữ liệu mẫu · Tháng 12/2026</span>
      <button
        type="button"
        className={`bb-btn bb-btn-ghost bb-btn-sm ${inspectorOpen ? 'is-active' : ''}`}
        onClick={() => emitA2uiAction(surface, context, 'toggle_inspector')}
      >
        <CodeNodeIcon size={14} />
        <span>A2UI v1.0</span>
      </button>
    </div>
  );
  const componentCount = surface ? surface.componentsModel.size : 0;

  const childMap: Record<NavTab, string> = {
    overview: String(props.overviewChild),
    receipts: String(props.receiptsChild),
    transactions: String(props.ledgerChild),
    settings: String(props.settingsChild),
  };

  const renderIcon = (id: NavTab) => {
    switch (id) {
      case 'overview':
        return <OverviewIcon size={16} />;
      case 'receipts':
        return <SparkReceiptIcon size={16} />;
      case 'transactions':
        return <LedgerIcon size={16} />;
      case 'settings':
        return <SettingsShieldIcon size={16} />;
    }
  };

  const totalHotKb = Math.round(
    attachments
      .filter((a) => a.storageState !== 'cold_drive_only')
      .reduce((acc, a) => acc + a.byteSize, 0) / 1024,
  );

  return (
    <div className="bb-app" data-theme="light">
      <div className="bb-shell">
        <aside className="bb-sidebar" aria-label="Điều hướng chính">
          <div className="bb-brand-row">
            <div className="bb-brand-mark">
              <span className="bb-brand-logo">
                <BrandVaultIcon size={18} />
              </span>
              <div>
                <div className="bb-brand-name">BillBox</div>
                <div className="bb-brand-sub">Sổ chi tiêu riêng tư</div>
              </div>
            </div>
            <span className="bb-zero-pill" title="Admin không thể truy vấn dữ liệu tài chính của thành viên">
              Zero-Peek
            </span>
          </div>

          <button
            type="button"
            className="bb-btn bb-btn-primary bb-sidebar-cta"
            onClick={() => emitA2uiAction(surface, context, 'simulate_upload', { navigate: true })}
          >
            <PlusIcon size={15} />
            <span>Quét hóa đơn AI</span>
          </button>

          <nav className="bb-nav-list">
            {NAV_META.map((item) => {
              const active = item.id === activeTab;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`bb-nav-item ${active ? 'is-active' : ''}`}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => emitA2uiAction(surface, context, 'switch_tab', { tab: item.id })}
                >
                  <span className="bb-nav-left">
                    {renderIcon(item.id)}
                    <span>{item.label}</span>
                  </span>
                  {item.id === 'receipts' && queueBadgeCount > 0 && (
                    <span className="bb-nav-badge bb-mono-num">{queueBadgeCount}</span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="bb-sidebar-footer">
            <div className="bb-user-row">
              <div className="bb-avatar" aria-hidden="true">ĐA</div>
              <div className="bb-user-meta">
                <strong>Đức Anh</strong>
                <span>Admin · Không gian riêng</span>
              </div>
            </div>

            <div className="bb-health-pill-line">
              <span className={`bb-status-dot ${health.dbConnected ? 'is-ok' : 'is-warn'}`} />
              <span className="bb-mono-num">{health.dbSchema}</span>
              <span className="bb-dot-sep">·</span>
              <span className="bb-mono-num">{totalHotKb} KB hot</span>
            </div>
          </div>
        </aside>

        <div className="bb-main-col">
          {props.bannerNotice ? (
            <div className="bb-toast-bar" role="status" aria-live="polite">
              <span>{String(props.bannerNotice)}</span>
              <button
                type="button"
                className="bb-toast-close"
                onClick={() => emitA2uiAction(surface, context, 'dismiss_notice')}
                aria-label="Đóng thông báo"
              >
                ×
              </button>
            </div>
          ) : null}

          {inspectorOpen && (
            <section className="bb-inspector-drawer" aria-label="A2UI v1.0 Protocol Inspector">
              <div className="bb-inspector-head">
                <div>
                  <strong>A2UI v1.0 Surface Inspector</strong>
                  <span className="bb-mono-num">
                    surfaceId=&quot;{surface?.id ?? 'billbox-web'}&quot; · components={componentCount}
                  </span>
                </div>
                <span className="bb-mono-num bb-inspector-catalog">{surface?.defaultCatalog?.id}</span>
              </div>
              <div className="bb-inspector-logs">
                {wireLog.slice(0, 4).map((entry) => (
                  <details key={entry.id} className="bb-inspector-item" open={entry.id === wireLog[0]?.id}>
                    <summary>
                      <span className={`bb-wire-kind kind-${entry.kind}`}>{entry.kind}</span>
                      <span>{entry.summary}</span>
                      <span className="bb-mono-num bb-wire-ts">{entry.ts}</span>
                    </summary>
                    <pre className="bb-wire-pre">{JSON.stringify(entry.payload, null, 2)}</pre>
                  </details>
                ))}
              </div>
            </section>
          )}

          {activeTab === 'overview' ? (
            <header className="bb-hero">
              <div className="bb-hero-top">
                <h1 className="bb-hero-title">{currentMeta.title}</h1>
                {headerActions}
              </div>
              <div className="bb-hero-greet">
                <PiggyBi mood={heroMetrics.draftCount > 0 ? 'hello' : 'happy'} size={118} />
                <div className="bb-bubble" role="status">
                  {heroMetrics.draftCount > 0 ? (
                    <>
                      Chào Đức Anh! Tháng này bạn giữ lại được <b>{heroMetrics.savingsRate}%</b> thu nhập rồi đó. Có{' '}
                      <b>{heroMetrics.draftCount} hóa đơn</b> đang chờ bạn bấm duyệt nè.
                    </>
                  ) : (
                    <>
                      Tuyệt vời! Không còn hóa đơn nào chờ duyệt, tháng này bạn giữ lại được{' '}
                      <b>{heroMetrics.savingsRate}%</b> thu nhập.
                    </>
                  )}
                </div>
              </div>
            </header>
          ) : (
            <header className="bb-topbar">
              <div className="bb-topbar-title-group">
                <h1 className="bb-page-title">{currentMeta.title}</h1>
                <p className="bb-page-sub">{currentMeta.subtitle}</p>
              </div>
              {headerActions}
            </header>
          )}

          <main className="bb-workspace">{buildChild(childMap[activeTab] ?? String(props.overviewChild))}</main>

          <nav className="bb-mobile-nav" aria-label="Điều hướng di động">
            {NAV_META.map((item) => {
              const active = item.id === activeTab;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`bb-mobile-nav-item ${active ? 'is-active' : ''}`}
                  onClick={() => emitA2uiAction(surface, context, 'switch_tab', { tab: item.id })}
                >
                  {renderIcon(item.id)}
                  <span>
                    {item.label}
                    {item.id === 'receipts' && queueBadgeCount > 0 ? ` (${queueBadgeCount})` : ''}
                  </span>
                </button>
              );
            })}
          </nav>
        </div>
      </div>
    </div>
  );
});
