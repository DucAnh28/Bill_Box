import React, { useState } from 'react';
import { z } from 'zod';
import { createComponentImplementation, useA2uiSurface } from '@a2ui/react';
import { CommonSchemas } from '@a2ui/web_core/v1_0';
import type {
  Attachment,
  CashflowMonth,
  Category,
  HealthResponse,
  ReceiptJob,
  Transaction,
} from '../../types/billbox';
import {
  computeDecemberMetrics,
  formatDateTimeVi,
  formatShortVnd,
  formatVnd,
} from '../../data/mockBillBox';
import { emitA2uiAction } from '../actionHelper';
import { CheckIcon, CloudDriveIcon, PlusIcon, SparkReceiptIcon } from './Icons';

export const OverviewViewApi = {
  name: 'BillBoxOverview',
  schema: z
    .object({
      transactions: CommonSchemas.DynamicValue,
      categories: CommonSchemas.DynamicValue,
      receiptJobs: CommonSchemas.DynamicValue,
      attachments: CommonSchemas.DynamicValue,
      cashflow6m: CommonSchemas.DynamicValue,
      health: CommonSchemas.DynamicValue,
    })
    .strict(),
};

export const OverviewView = createComponentImplementation(OverviewViewApi, ({ props, context }) => {
  const surface = useA2uiSurface();
  const [hoveredMonth, setHoveredMonth] = useState<string | null>(null);

  const transactions = (Array.isArray(props.transactions) ? props.transactions : []) as Transaction[];
  const categories = (Array.isArray(props.categories) ? props.categories : []) as Category[];
  const receiptJobs = (Array.isArray(props.receiptJobs) ? props.receiptJobs : []) as ReceiptJob[];
  const attachments = (Array.isArray(props.attachments) ? props.attachments : []) as Attachment[];
  const baseCashflow = (Array.isArray(props.cashflow6m) ? props.cashflow6m : []) as CashflowMonth[];
  const health = (props.health ?? { status: 'ok', app: 'BillBox', dbSchema: 'billbox_prod', dbConnected: true }) as HealthResponse;

  const metrics = computeDecemberMetrics(transactions, categories);
  const failedCount = receiptJobs.filter((j) => j.status === 'failed').length;

  const chartData: CashflowMonth[] = baseCashflow.map((m) =>
    m.monthKey === '2026-12'
      ? { ...m, incomeVnd: metrics.incomeVnd, expenseVnd: metrics.expenseVnd }
      : m,
  );
  const maxBarVnd = Math.max(
    1,
    ...chartData.map((d) => Math.max(d.incomeVnd, d.expenseVnd)),
  );
  const activeHover = chartData.find((d) => d.monthKey === hoveredMonth) ?? null;

  const recentConfirmed = transactions
    .filter((t) => t.status === 'confirmed')
    .slice()
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
    .slice(0, 5);

  const hotCount = attachments.filter((a) => a.storageState === 'hot_local').length;
  const syncedCount = attachments.filter((a) => a.storageState === 'synced').length;
  const coldCount = attachments.filter((a) => a.storageState === 'cold_drive_only').length;

  return (
    <div className="bb-stack-lg">
      {/* Work Queue Banner (Ramp style) */}
      {metrics.draftCount > 0 || failedCount > 0 ? (
        <section className="bb-queue-banner" aria-label="Hàng đợi cần xử lý">
          <div className="bb-queue-banner-copy">
            <span className="bb-queue-icon">
              <SparkReceiptIcon size={17} />
            </span>
            <div>
              <strong>
                {metrics.draftCount} hóa đơn AI sẵn sàng duyệt 1 chạm
                {failedCount > 0 ? ` · ${failedCount} biên lai mờ cần xem lại` : ''}
              </strong>
              <p>
                Tổng nháp chờ vào sổ:{' '}
                <span className="bb-mono-num">{formatVnd(metrics.draftsTotalVnd)}</span> — chỉ
                cộng vào báo cáo sau khi bạn xác nhận.
              </p>
            </div>
          </div>
          <div className="bb-queue-banner-actions">
            <button
              type="button"
              className="bb-btn bb-btn-primary bb-btn-sm"
              onClick={() => emitA2uiAction(surface, context, 'switch_tab', { tab: 'receipts' })}
            >
              Mở hàng đợi duyệt →
            </button>
          </div>
        </section>
      ) : (
        <section className="bb-queue-banner is-clear" aria-label="Trạng thái hàng đợi">
          <div className="bb-queue-banner-copy">
            <span className="bb-queue-icon is-clear">
              <CheckIcon size={16} />
            </span>
            <div>
              <strong>Hàng đợi hóa đơn AI đã sạch</strong>
              <p>Mọi giao dịch trích xuất bởi 9router đều đã được xác nhận vào sổ tháng 12/2026.</p>
            </div>
          </div>
          <button
            type="button"
            className="bb-btn bb-btn-secondary bb-btn-sm"
            onClick={() => emitA2uiAction(surface, context, 'simulate_upload', { navigate: true })}
          >
            <PlusIcon size={14} />
            <span>Thử quét hóa đơn mới</span>
          </button>
        </section>
      )}

      {/* 4-Card Verdict Row ("Am I Okay?") */}
      <section className="bb-kpi-grid" aria-label="Chỉ số tháng 12/2026">
        <article className="bb-kpi-card is-verdict">
          <span className="bb-kpi-label">Dòng tiền ròng T12</span>
          <strong className={`bb-kpi-value bb-mono-num ${metrics.netVnd >= 0 ? 'is-income' : 'is-expense'}`}>
            {metrics.netVnd >= 0 ? '+' : ''}
            {formatVnd(metrics.netVnd)}
          </strong>
          <span className="bb-kpi-foot">Dựa trên {metrics.confirmedCount} giao dịch đã chốt</span>
        </article>

        <article className="bb-kpi-card">
          <span className="bb-kpi-label">Tổng thu (Confirmed)</span>
          <strong className="bb-kpi-value bb-mono-num is-income">+{formatVnd(metrics.incomeVnd)}</strong>
          <span className="bb-kpi-foot">Lương &amp; hoàn tiền tháng 12</span>
        </article>

        <article className="bb-kpi-card">
          <span className="bb-kpi-label">Tổng chi (Confirmed)</span>
          <strong className="bb-kpi-value bb-mono-num is-expense">-{formatVnd(metrics.expenseVnd)}</strong>
          <span className="bb-kpi-foot">
            Chưa gồm {formatVnd(metrics.draftsTotalVnd)} đang chờ duyệt
          </span>
        </article>

        <article className="bb-kpi-card">
          <span className="bb-kpi-label">Tỷ lệ giữ lại</span>
          <strong className="bb-kpi-value bb-mono-num">{metrics.savingsRate}%</strong>
          <div className="bb-progress-track" aria-hidden="true">
            <div className="bb-progress-fill" style={{ width: `${Math.min(100, metrics.savingsRate)}%` }} />
          </div>
          <span className="bb-kpi-foot">Mục tiêu an toàn ≥ 35%</span>
        </article>
      </section>

      {/* Analytics Row: 6-month Cashflow + Category Ranking */}
      <div className="bb-two-col">
        <section className="bb-panel">
          <div className="bb-panel-head">
            <div>
              <h2>Dòng tiền 6 tháng</h2>
              <p>So sánh Thu &amp; Chi đã xác nhận (T7 – T12/2026)</p>
            </div>
            <div className="bb-legend-row">
              <span className="bb-legend-item">
                <i className="bb-swatch is-income" /> Thu
              </span>
              <span className="bb-legend-item">
                <i className="bb-swatch is-expense" /> Chi
              </span>
            </div>
          </div>

          <div className="bb-chart-wrap">
            {activeHover && (
              <div className="bb-chart-tooltip">
                <strong>Tháng {activeHover.label}/2026</strong>
                <span className="bb-mono-num is-income">Thu: +{formatVnd(activeHover.incomeVnd)}</span>
                <span className="bb-mono-num is-expense">Chi: -{formatVnd(activeHover.expenseVnd)}</span>
                <span className="bb-mono-num">
                  Ròng: {formatVnd(activeHover.incomeVnd - activeHover.expenseVnd)}
                </span>
              </div>
            )}

            <svg
              viewBox="0 0 460 190"
              className="bb-bar-svg"
              role="img"
              aria-label="Biểu đồ dòng tiền 6 tháng gần nhất"
            >
              {[0.25, 0.5, 0.75, 1].map((ratio) => {
                const y = 148 - ratio * 124;
                return (
                  <g key={ratio}>
                    <line x1="54" x2="448" y1={y} y2={y} className="bb-grid-line" />
                    <text x="48" y={y + 3} textAnchor="end" className="bb-axis-text">
                      {formatShortVnd(Math.round(maxBarVnd * ratio))}
                    </text>
                  </g>
                );
              })}

              {chartData.map((d, idx) => {
                const groupX = 66 + idx * 66;
                const incH = Math.max(4, Math.round((d.incomeVnd / maxBarVnd) * 124));
                const expH = Math.max(4, Math.round((d.expenseVnd / maxBarVnd) * 124));
                const isActive = hoveredMonth === d.monthKey;
                return (
                  <g
                    key={d.monthKey}
                    className={`bb-bar-group ${isActive ? 'is-hovered' : ''}`}
                    onMouseEnter={() => setHoveredMonth(d.monthKey)}
                    onMouseLeave={() => setHoveredMonth(null)}
                  >
                    <rect
                      x={groupX - 6}
                      y={16}
                      width={52}
                      height={150}
                      rx={6}
                      className="bb-bar-hitbox"
                    />
                    <rect
                      x={groupX}
                      y={148 - incH}
                      width={17}
                      height={incH}
                      rx={4}
                      className="bb-bar-income"
                    />
                    <rect
                      x={groupX + 21}
                      y={148 - expH}
                      width={17}
                      height={expH}
                      rx={4}
                      className="bb-bar-expense"
                    />
                    <text x={groupX + 19} y="168" textAnchor="middle" className="bb-axis-text">
                      {d.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </section>

        <section className="bb-panel">
          <div className="bb-panel-head">
            <div>
              <h2>Chi tiêu theo danh mục</h2>
              <p>Tháng 12/2026 · Chỉ tính giao dịch đã xác nhận</p>
            </div>
          </div>

          <div className="bb-cat-bars">
            {metrics.categoryTotals.map((row) => (
              <div key={row.categoryId} className="bb-cat-bar-row">
                <div className="bb-cat-bar-meta">
                  <span className="bb-cat-name">
                    <i className="bb-dot" style={{ backgroundColor: row.color }} />
                    {row.name}
                  </span>
                  <span className="bb-mono-num bb-cat-amt">
                    {formatVnd(row.totalVnd)} <small>({row.sharePct}%)</small>
                  </span>
                </div>
                <div className="bb-cat-track">
                  <div
                    className="bb-cat-fill"
                    style={{
                      width: `${Math.max(4, row.sharePct)}%`,
                      backgroundColor: row.color,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Recent Confirmed Transactions Preview */}
      <section className="bb-panel">
        <div className="bb-panel-head">
          <div>
            <h2>Giao dịch xác nhận gần đây</h2>
            <p>Bấm một giao dịch để mở chi tiết trong Sổ giao dịch</p>
          </div>
          <button
            type="button"
            className="bb-btn bb-btn-ghost bb-btn-sm"
            onClick={() => emitA2uiAction(surface, context, 'switch_tab', { tab: 'transactions' })}
          >
            Xem toàn bộ sổ →
          </button>
        </div>

        <div className="bb-recent-list">
          {recentConfirmed.map((tx) => {
            const cat = categories.find((c) => c.id === tx.categoryId);
            return (
              <button
                key={tx.id}
                type="button"
                className="bb-recent-row"
                onClick={() =>
                  emitA2uiAction(surface, context, 'open_transaction_detail', { id: tx.id })
                }
              >
                <div className="bb-recent-left">
                  <span
                    className="bb-dot"
                    style={{ backgroundColor: cat?.color ?? '#64748B' }}
                    aria-hidden="true"
                  />
                  <div>
                    <strong>{tx.merchantOrCounterparty}</strong>
                    <span>
                      {cat?.name ?? 'Chưa phân loại'} · {formatDateTimeVi(tx.occurredAt)}
                    </span>
                  </div>
                </div>
                <div className="bb-recent-right">
                  {tx.attachmentId && (
                    <span className="bb-mini-chip">Có hóa đơn</span>
                  )}
                  <strong
                    className={`bb-mono-num ${tx.type === 'income' ? 'is-income' : 'is-expense'}`}
                  >
                    {tx.type === 'income' ? '+' : '-'}
                    {formatVnd(tx.amountVnd)}
                  </strong>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Compact System & Hybrid Storage Footer Strip (replaces bloated Phase 0 Health card) */}
      <footer className="bb-system-strip">
        <div className="bb-system-item">
          <span className={`bb-status-dot ${health.dbConnected ? 'is-ok' : 'is-warn'}`} />
          <span>API {health.status.toUpperCase()}</span>
          <span className="bb-mono-num">({health.dbSchema})</span>
        </div>
        <div className="bb-system-item">
          <CloudDriveIcon size={14} />
          <span>
            Kho lai 90 ngày: <strong className="bb-mono-num">{hotCount}</strong> NVMe ·{' '}
            <strong className="bb-mono-num">{syncedCount}</strong> Synced ·{' '}
            <strong className="bb-mono-num">{coldCount}</strong> Cold Drive
          </span>
        </div>
        <div className="bb-system-item">
          <span>Privacy: Zero-Peek User Scope</span>
        </div>
      </footer>
    </div>
  );
});
