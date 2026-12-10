import React, { useEffect, useState } from 'react';
import { z } from 'zod';
import { createComponentImplementation, useA2uiSurface } from '@a2ui/react';
import { CommonSchemas } from '@a2ui/web_core/v1_0';
import type {
  Attachment,
  Category,
  ReceiptJob,
  Transaction,
  TransactionType,
} from '../../types/billbox';
import { formatDateTimeVi, formatVnd } from '../../data/mockBillBox';
import { emitA2uiAction } from '../actionHelper';
import { AlertIcon, CheckIcon, PlusIcon, RefreshIcon, SparkReceiptIcon } from './Icons';
import { ReceiptPreviewCard } from './ReceiptPreviewCard';
import { PiggyBi } from './Mascot';

export const ReceiptsSplitViewApi = {
  name: 'BillBoxReceipts',
  schema: z
    .object({
      receiptFilter: CommonSchemas.DynamicString,
      selectedReceiptId: CommonSchemas.DynamicString,
      transactions: CommonSchemas.DynamicValue,
      receiptJobs: CommonSchemas.DynamicValue,
      attachments: CommonSchemas.DynamicValue,
      categories: CommonSchemas.DynamicValue,
    })
    .strict(),
};

export const ReceiptsSplitView = createComponentImplementation(
  ReceiptsSplitViewApi,
  ({ props, context }) => {
    const surface = useA2uiSurface();

    const filter = (props.receiptFilter || 'all') as 'all' | 'draft_ai' | 'processing' | 'failed';
    const selectedId = String(props.selectedReceiptId || '');
    const transactions = (Array.isArray(props.transactions) ? props.transactions : []) as Transaction[];
    const receiptJobs = (Array.isArray(props.receiptJobs) ? props.receiptJobs : []) as ReceiptJob[];
    const attachments = (Array.isArray(props.attachments) ? props.attachments : []) as Attachment[];
    const categories = (Array.isArray(props.categories) ? props.categories : []) as Category[];

    // Only show jobs that still need attention (draft_ai, pending/processing, or failed)
    const queueJobs = receiptJobs.filter((job) => {
      const tx = job.transactionId
        ? transactions.find((t) => t.id === job.transactionId)
        : undefined;
      const isPendingDraft = job.status === 'succeeded' && tx?.status === 'draft_ai';
      const isActive = job.status === 'pending' || job.status === 'processing';
      const isFailed = job.status === 'failed';
      if (!isPendingDraft && !isActive && !isFailed) return false;
      if (filter === 'draft_ai') return isPendingDraft;
      if (filter === 'processing') return isActive;
      if (filter === 'failed') return isFailed;
      return true;
    });

    const activeJob = queueJobs.find((j) => j.id === selectedId) ?? queueJobs[0];
    const activeTx = activeJob?.transactionId
      ? transactions.find((t) => t.id === activeJob.transactionId)
      : undefined;
    const activeAttachment = activeJob
      ? attachments.find((a) => a.id === activeJob.attachmentId)
      : undefined;

    // Editable 1-tap draft state synced when activeTx changes
    const [txType, setTxType] = useState<TransactionType>('expense');
    const [amountText, setAmountText] = useState('0');
    const [categoryId, setCategoryId] = useState('');
    const [merchant, setMerchant] = useState('');
    const [occurredAt, setOccurredAt] = useState('');
    const [note, setNote] = useState('');

    useEffect(() => {
      if (!activeTx) return;
      setTxType(activeTx.type);
      setAmountText(String(activeTx.amountVnd));
      setCategoryId(activeTx.categoryId ?? '');
      setMerchant(activeTx.merchantOrCounterparty);
      setOccurredAt(activeTx.occurredAt.slice(0, 16));
      setNote(activeTx.note);
    }, [activeTx?.id, activeTx?.status, activeTx?.amountVnd]);

    const filteredCategories = categories.filter((c) => c.type === txType);

    const draftCount = receiptJobs.filter((j) => {
      const tx = j.transactionId ? transactions.find((t) => t.id === j.transactionId) : undefined;
      return j.status === 'succeeded' && tx?.status === 'draft_ai';
    }).length;
    const processingCount = receiptJobs.filter(
      (j) => j.status === 'processing' || j.status === 'pending',
    ).length;
    const failedCount = receiptJobs.filter((j) => j.status === 'failed').length;

    const handleConfirm = (e: React.FormEvent) => {
      e.preventDefault();
      if (!activeTx || !activeJob) return;
      const parsedAmount = Math.max(1000, Math.round(Number(amountText.replace(/[^\d]/g, '')) || activeTx.amountVnd));
      emitA2uiAction(surface, context, 'confirm_draft', {
        transactionId: activeTx.id,
        jobId: activeJob.id,
        type: txType,
        amountVnd: parsedAmount,
        categoryId: categoryId || null,
        merchantOrCounterparty: merchant.trim() || activeTx.merchantOrCounterparty,
        occurredAt: occurredAt ? `${occurredAt}:00+07:00` : activeTx.occurredAt,
        note: note.trim(),
      });
    };

    return (
      <div className="bb-stack-md">
        {/* Top Filter & Simulated Upload Toolbar */}
        <div className="bb-toolbar">
          <div className="bb-chip-row" role="tablist" aria-label="Lọc hàng đợi hóa đơn">
            {[
              { id: 'all', label: `Tất cả (${draftCount + processingCount + failedCount})` },
              { id: 'draft_ai', label: `Chờ duyệt AI (${draftCount})` },
              { id: 'processing', label: `Đang xử lý (${processingCount})` },
              { id: 'failed', label: `Lỗi OCR (${failedCount})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={filter === tab.id}
                className={`bb-chip ${filter === tab.id ? 'is-active' : ''}`}
                onClick={() =>
                  emitA2uiAction(surface, context, 'set_receipt_filter', { filter: tab.id })
                }
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="bb-btn bb-btn-secondary bb-btn-sm"
            onClick={() => emitA2uiAction(surface, context, 'simulate_upload', { navigate: false })}
          >
            <PlusIcon size={14} />
            <span>Giả lập tải ảnh WebP</span>
          </button>
        </div>

        {/* Split-View: Queue Left | Side-by-Side Receipt + Form Right */}
        {queueJobs.length === 0 ? (
          <section className="bb-empty-panel">
            <PiggyBi mood="sleep" size={120} />
            <h2>Không còn hóa đơn nào trong bộ lọc này</h2>
            <p>
              Bạn có thể bấm &quot;Giả lập tải ảnh WebP&quot; để xem luồng async 9router tạo{' '}
              <code>draft_ai</code> trong ~1 giây.
            </p>
            <button
              type="button"
              className="bb-btn bb-btn-primary bb-btn-sm"
              onClick={() => emitA2uiAction(surface, context, 'simulate_upload', { navigate: false })}
            >
              <PlusIcon size={14} />
              <span>Tải hóa đơn VietQR mẫu</span>
            </button>
          </section>
        ) : (
          <div className="bb-receipt-split">
            {/* Left Queue Column */}
            <aside className="bb-queue-list" aria-label="Danh sách hóa đơn chờ xử lý">
              {queueJobs.map((job) => {
                const tx = job.transactionId
                  ? transactions.find((t) => t.id === job.transactionId)
                  : undefined;
                const selected = activeJob?.id === job.id;
                const confPct = job.confidence ? Math.round(job.confidence * 100) : null;
                return (
                  <button
                    key={job.id}
                    type="button"
                    className={`bb-queue-card ${selected ? 'is-selected' : ''}`}
                    onClick={() =>
                      emitA2uiAction(surface, context, 'select_receipt', { id: job.id })
                    }
                  >
                    <div className="bb-queue-card-top">
                      <strong>{tx?.merchantOrCounterparty ?? job.previewTitle}</strong>
                      <span className={`bb-status-pill status-${job.status === 'succeeded' ? 'draft' : job.status}`}>
                        {job.status === 'succeeded'
                          ? 'draft_ai'
                          : job.status === 'processing'
                            ? 'Đang trích xuất'
                            : job.status === 'failed'
                              ? 'failed'
                              : 'pending'}
                      </span>
                    </div>
                    <div className="bb-queue-card-bottom">
                      <span className="bb-mono-num">
                        {tx ? formatVnd(tx.amountVnd) : job.previewAmountVnd ? formatVnd(job.previewAmountVnd) : 'Chờ đọc số tiền'}
                      </span>
                      <span className="bb-queue-meta">
                        {confPct !== null ? `${confPct}% AI` : formatDateTimeVi(job.createdAt)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </aside>

            {/* Right Review & Form Area */}
            <section className="bb-panel bb-review-pane" aria-label="Đối chiếu hóa đơn và xác nhận">
              {activeJob?.status === 'processing' || activeJob?.status === 'pending' ? (
                <div className="bb-processing-box">
                  <div className="bb-processing-head">
                    <SparkReceiptIcon size={18} />
                    <strong>Đang gọi 9router (gemini/gemini-3.5-flash-lite)...</strong>
                  </div>
                  <p>Ảnh WebP đã lưu tại NVMe hot cache. Đang trích xuất JSON chuẩn schema BillBox.</p>
                  <div className="bb-skeleton-lines" aria-hidden="true">
                    <div className="bb-skel w-70" />
                    <div className="bb-skel w-45" />
                    <div className="bb-skel w-85" />
                  </div>
                </div>
              ) : activeJob?.status === 'failed' ? (
                <div className="bb-review-grid">
                  <ReceiptPreviewCard
                    title={activeJob.previewTitle}
                    occurredAt={activeJob.createdAt}
                    meta={activeJob.receiptMeta}
                    attachment={activeAttachment}
                    isFailed
                  />
                  <div className="bb-failed-panel">
                    <div className="bb-failed-badge">
                      <AlertIcon size={16} />
                      <span>ReceiptJob #{activeJob.id} · Thất bại ({activeJob.attempts} lần thử)</span>
                    </div>
                    <h3>Không đọc được tổng tiền hợp lệ</h3>
                    <p className="bb-failed-msg">{activeJob.errorMessage}</p>
                    <div className="bb-failed-actions">
                      <button
                        type="button"
                        className="bb-btn bb-btn-primary"
                        onClick={() =>
                          emitA2uiAction(surface, context, 'retry_receipt_job', { id: activeJob.id })
                        }
                      >
                        <RefreshIcon size={14} />
                        <span>Thử trích xuất lại (9router)</span>
                      </button>
                      <button
                        type="button"
                        className="bb-btn bb-btn-secondary"
                        onClick={() =>
                          emitA2uiAction(surface, context, 'convert_failed_to_manual', {
                            id: activeJob.id,
                          })
                        }
                      >
                        Nhập tay từ ảnh này
                      </button>
                    </div>
                  </div>
                </div>
              ) : activeTx && activeJob ? (
                <div className="bb-review-grid">
                  <ReceiptPreviewCard
                    title={activeTx.merchantOrCounterparty}
                    amountVnd={activeTx.amountVnd}
                    occurredAt={activeTx.occurredAt}
                    meta={activeTx.receiptMeta ?? activeJob.receiptMeta}
                    attachment={activeAttachment}
                  />

                  <form className="bb-review-form" onSubmit={handleConfirm}>
                    <div className="bb-review-form-head">
                      <div>
                        <span className="bb-status-pill status-draft">draft_ai</span>
                        <span className="bb-conf-text bb-mono-num">
                          Độ tin cậy AI: {Math.round((activeTx.confidence ?? 0.9) * 100)}%
                        </span>
                      </div>
                      <button
                        type="button"
                        className="bb-btn bb-btn-ghost bb-btn-xs"
                        onClick={() =>
                          emitA2uiAction(surface, context, 'discard_draft', {
                            transactionId: activeTx.id,
                            jobId: activeJob.id,
                          })
                        }
                      >
                        Bỏ nháp
                      </button>
                    </div>

                    <div className="bb-seg-control" role="group" aria-label="Loại giao dịch">
                      <button
                        type="button"
                        className={txType === 'expense' ? 'is-active' : ''}
                        onClick={() => setTxType('expense')}
                      >
                        Khoản chi
                      </button>
                      <button
                        type="button"
                        className={txType === 'income' ? 'is-active' : ''}
                        onClick={() => setTxType('income')}
                      >
                        Khoản thu
                      </button>
                    </div>

                    <div className="bb-form-grid">
                      <label className="bb-field">
                        <span>Số tiền (VND nguyên dương)</span>
                        <input
                          type="number"
                          min={1000}
                          step={1000}
                          className="bb-input bb-mono-num"
                          value={amountText}
                          onChange={(e) => setAmountText(e.target.value)}
                          required
                        />
                      </label>

                      <label className="bb-field">
                        <span>Danh mục</span>
                        <select
                          className="bb-input"
                          value={categoryId}
                          onChange={(e) => setCategoryId(e.target.value)}
                        >
                          <option value="">-- Chọn danh mục --</option>
                          {filteredCategories.map((cat) => (
                            <option key={cat.id} value={cat.id}>
                              {cat.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <label className="bb-field">
                      <span>Nơi chi / Đối tác</span>
                      <input
                        type="text"
                        className="bb-input"
                        value={merchant}
                        onChange={(e) => setMerchant(e.target.value)}
                        required
                      />
                    </label>

                    <label className="bb-field">
                      <span>Thời gian phát sinh</span>
                      <input
                        type="datetime-local"
                        className="bb-input bb-mono-num"
                        value={occurredAt}
                        onChange={(e) => setOccurredAt(e.target.value)}
                      />
                    </label>

                    <label className="bb-field">
                      <span>Ghi chú</span>
                      <input
                        type="text"
                        className="bb-input"
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                      />
                    </label>

                    <button type="submit" className="bb-btn bb-btn-primary bb-btn-block">
                      <CheckIcon size={16} />
                      <span>Xác nhận vào sổ (1 chạm)</span>
                    </button>
                  </form>
                </div>
              ) : null}
            </section>
          </div>
        )}
      </div>
    );
  },
);
