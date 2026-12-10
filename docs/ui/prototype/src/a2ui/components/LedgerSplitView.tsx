import React, { useEffect, useState } from 'react';
import { z } from 'zod';
import { createComponentImplementation, useA2uiSurface } from '@a2ui/react';
import { CommonSchemas } from '@a2ui/web_core/v1_0';
import type {
  Attachment,
  Category,
  Transaction,
  TransactionStatus,
  TransactionType,
} from '../../types/billbox';
import { formatDateTimeVi, formatVnd } from '../../data/mockBillBox';
import { emitA2uiAction } from '../actionHelper';
import { CheckIcon, PlusIcon, SearchIcon, TrashIcon } from './Icons';
import { ReceiptPreviewCard } from './ReceiptPreviewCard';

export const LedgerSplitViewApi = {
  name: 'BillBoxLedger',
  schema: z
    .object({
      selectedTransactionId: CommonSchemas.DynamicString,
      transactions: CommonSchemas.DynamicValue,
      categories: CommonSchemas.DynamicValue,
      attachments: CommonSchemas.DynamicValue,
    })
    .strict(),
};

export const LedgerSplitView = createComponentImplementation(
  LedgerSplitViewApi,
  ({ props, context }) => {
    const surface = useA2uiSurface();

    const selectedTxId = String(props.selectedTransactionId || '');
    const transactions = (Array.isArray(props.transactions) ? props.transactions : []) as Transaction[];
    const categories = (Array.isArray(props.categories) ? props.categories : []) as Category[];
    const attachments = (Array.isArray(props.attachments) ? props.attachments : []) as Attachment[];

    const [query, setQuery] = useState('');
    const [typeFilter, setTypeFilter] = useState<'all' | TransactionType>('all');
    const [statusFilter, setStatusFilter] = useState<'all' | TransactionStatus>('all');
    const [catFilter, setCatFilter] = useState('all');
    const [showNewForm, setShowNewForm] = useState(false);
    const [coldRestoring, setColdRestoring] = useState(false);

    // Inline quick-add transaction form state
    const [newType, setNewType] = useState<TransactionType>('expense');
    const [newAmount, setNewAmount] = useState('50000');
    const [newCatId, setNewCatId] = useState('cat-food');
    const [newMerchant, setNewMerchant] = useState('');
    const [newNote, setNewNote] = useState('');

    // Inspector edit state for selected row
    const selectedTx = transactions.find((t) => t.id === selectedTxId) ?? null;
    const selectedAttachment = selectedTx?.attachmentId
      ? attachments.find((a) => a.id === selectedTx.attachmentId)
      : undefined;

    const [editType, setEditType] = useState<TransactionType>('expense');
    const [editAmount, setEditAmount] = useState('');
    const [editCatId, setEditCatId] = useState('');
    const [editMerchant, setEditMerchant] = useState('');
    const [editNote, setEditNote] = useState('');

    useEffect(() => {
      if (!selectedTx) return;
      setEditType(selectedTx.type);
      setEditAmount(String(selectedTx.amountVnd));
      setEditCatId(selectedTx.categoryId ?? '');
      setEditMerchant(selectedTx.merchantOrCounterparty);
      setEditNote(selectedTx.note);
      setColdRestoring(false);
    }, [selectedTx?.id, selectedTx?.amountVnd, selectedTx?.status]);

    const filteredRows = transactions
      .slice()
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
      .filter((tx) => {
        if (typeFilter !== 'all' && tx.type !== typeFilter) return false;
        if (statusFilter !== 'all' && tx.status !== statusFilter) return false;
        if (catFilter !== 'all' && tx.categoryId !== catFilter) return false;
        if (query.trim()) {
          const q = query.trim().toLowerCase();
          const catName = categories.find((c) => c.id === tx.categoryId)?.name.toLowerCase() ?? '';
          const match =
            tx.merchantOrCounterparty.toLowerCase().includes(q) ||
            tx.note.toLowerCase().includes(q) ||
            catName.includes(q);
          if (!match) return false;
        }
        return true;
      });

    const totalVisibleNet = filteredRows.reduce(
      (sum, tx) => sum + (tx.type === 'income' ? tx.amountVnd : -tx.amountVnd),
      0,
    );

    const handleCreate = (e: React.FormEvent) => {
      e.preventDefault();
      const amountVnd = Math.max(1000, Math.round(Number(newAmount.replace(/[^\d]/g, '')) || 0));
      if (!newMerchant.trim() || amountVnd <= 0) return;
      emitA2uiAction(surface, context, 'add_transaction', {
        type: newType,
        amountVnd,
        categoryId: newCatId || null,
        merchantOrCounterparty: newMerchant.trim(),
        note: newNote.trim(),
      });
      setNewMerchant('');
      setNewNote('');
      setNewAmount('50000');
      setShowNewForm(false);
    };

    const handleSaveEdit = (e: React.FormEvent) => {
      e.preventDefault();
      if (!selectedTx) return;
      const amountVnd = Math.max(1000, Math.round(Number(editAmount.replace(/[^\d]/g, '')) || selectedTx.amountVnd));
      emitA2uiAction(surface, context, 'update_transaction', {
        id: selectedTx.id,
        type: editType,
        amountVnd,
        categoryId: editCatId || null,
        merchantOrCounterparty: editMerchant.trim() || selectedTx.merchantOrCounterparty,
        note: editNote.trim(),
      });
    };

    const handleColdLoad = () => {
      setColdRestoring(true);
      window.setTimeout(() => {
        setColdRestoring(false);
        if (selectedTx?.attachmentId) {
          emitA2uiAction(surface, context, 'restore_cold_attachment', {
            attachmentId: selectedTx.attachmentId,
          });
        }
      }, 650);
    };

    const storageBadgeLabel = (att?: Attachment) => {
      if (!att) return null;
      if (att.storageState === 'hot_local') return { text: 'NVMe', cls: 'state-hot_local' };
      if (att.storageState === 'synced') return { text: 'Synced', cls: 'state-synced' };
      return { text: 'Drive 90d+', cls: 'state-cold_drive_only' };
    };

    return (
      <div className="bb-stack-md">
        {/* Filter Bar + Quick Add Trigger */}
        <div className="bb-toolbar bb-ledger-toolbar">
          <div className="bb-filter-group">
            <label className="bb-search-box">
              <SearchIcon size={14} />
              <input
                type="search"
                placeholder="Tìm đối tác, ghi chú, danh mục..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>

            <div className="bb-chip-row" role="group" aria-label="Lọc loại giao dịch">
              {[
                { id: 'all', label: 'Tất cả' },
                { id: 'expense', label: 'Chi' },
                { id: 'income', label: 'Thu' },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`bb-chip ${typeFilter === t.id ? 'is-active' : ''}`}
                  onClick={() => setTypeFilter(t.id as 'all' | TransactionType)}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <select
              aria-label="Lọc trạng thái"
              className="bb-select-sm"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | TransactionStatus)}
            >
              <option value="all">Mọi trạng thái</option>
              <option value="confirmed">Đã xác nhận</option>
              <option value="draft_ai">Nháp AI</option>
            </select>

            <select
              aria-label="Lọc danh mục"
              className="bb-select-sm"
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value)}
            >
              <option value="all">Mọi danh mục</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            className="bb-btn bb-btn-primary bb-btn-sm"
            onClick={() => setShowNewForm((prev) => !prev)}
          >
            <PlusIcon size={14} />
            <span>{showNewForm ? 'Đóng form' : 'Ghi giao dịch'}</span>
          </button>
        </div>

        {/* Inline Quick Entry Panel (No Modal) */}
        {showNewForm && (
          <form className="bb-panel bb-inline-form" onSubmit={handleCreate}>
            <div className="bb-inline-form-head">
              <strong>Thêm giao dịch thủ công (POST /api/v1/transactions)</strong>
              <span>Số tiền nhập nguyên dương VND; hướng dòng tiền do loại Thu/Chi quyết định.</span>
            </div>
            <div className="bb-inline-form-grid">
              <div className="bb-seg-control">
                <button
                  type="button"
                  className={newType === 'expense' ? 'is-active' : ''}
                  onClick={() => {
                    setNewType('expense');
                    setNewCatId('cat-food');
                  }}
                >
                  Chi
                </button>
                <button
                  type="button"
                  className={newType === 'income' ? 'is-active' : ''}
                  onClick={() => {
                    setNewType('income');
                    setNewCatId('cat-salary');
                  }}
                >
                  Thu
                </button>
              </div>

              <input
                type="number"
                min={1000}
                step={1000}
                className="bb-input bb-mono-num"
                placeholder="Số tiền VND"
                value={newAmount}
                onChange={(e) => setNewAmount(e.target.value)}
                required
              />

              <select
                className="bb-input"
                value={newCatId}
                onChange={(e) => setNewCatId(e.target.value)}
              >
                {categories
                  .filter((c) => c.type === newType)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>

              <input
                type="text"
                className="bb-input"
                placeholder="Nơi chi / Đối tác (vd: Cơm tấm, Grab...)"
                value={newMerchant}
                onChange={(e) => setNewMerchant(e.target.value)}
                required
              />

              <input
                type="text"
                className="bb-input"
                placeholder="Ghi chú ngắn (tùy chọn)"
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
              />

              <button type="submit" className="bb-btn bb-btn-primary bb-btn-sm">
                <CheckIcon size={14} />
                <span>Lưu vào sổ</span>
              </button>
            </div>
          </form>
        )}

        {/* Master-Detail Split Layout (Lunch Money precision table + Inspector panel) */}
        <div className={`bb-ledger-split ${selectedTx ? 'has-inspector' : ''}`}>
          <section className="bb-panel bb-table-card">
            <div className="bb-table-meta-bar">
              <span>
                Hiển thị <strong className="bb-mono-num">{filteredRows.length}</strong> giao dịch
              </span>
              <span>
                Tổng ròng bộ lọc:{' '}
                <strong className={`bb-mono-num ${totalVisibleNet >= 0 ? 'is-income' : 'is-expense'}`}>
                  {totalVisibleNet >= 0 ? '+' : ''}
                  {formatVnd(totalVisibleNet)}
                </strong>
              </span>
            </div>

            {filteredRows.length === 0 ? (
              <div className="bb-empty-inline">
                Không tìm thấy giao dịch phù hợp bộ lọc hiện tại.
              </div>
            ) : (
              <div className="bb-table-scroll">
                <table className="bb-table">
                  <thead>
                    <tr>
                      <th>Thời gian</th>
                      <th>Đối tác &amp; Ghi chú</th>
                      <th>Danh mục</th>
                      <th>Hóa đơn</th>
                      <th>Trạng thái</th>
                      <th className="is-num">Số tiền</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRows.map((tx) => {
                      const cat = categories.find((c) => c.id === tx.categoryId);
                      const att = tx.attachmentId
                        ? attachments.find((a) => a.id === tx.attachmentId)
                        : undefined;
                      const badge = storageBadgeLabel(att);
                      const isSelected = selectedTx?.id === tx.id;
                      return (
                        <tr
                          key={tx.id}
                          className={isSelected ? 'is-selected' : ''}
                          onClick={() =>
                            emitA2uiAction(surface, context, 'select_transaction', {
                              id: isSelected ? '' : tx.id,
                            })
                          }
                        >
                          <td className="bb-mono-num bb-td-date">
                            {formatDateTimeVi(tx.occurredAt)}
                          </td>
                          <td>
                            <div className="bb-td-merchant">{tx.merchantOrCounterparty}</div>
                            {tx.note && <div className="bb-td-note">{tx.note}</div>}
                          </td>
                          <td>
                            <span className="bb-cat-pill">
                              <i
                                className="bb-dot"
                                style={{ backgroundColor: cat?.color ?? '#64748B' }}
                              />
                              {cat?.name ?? 'Chưa phân loại'}
                            </span>
                          </td>
                          <td>
                            {badge ? (
                              <span className={`bb-storage-chip ${badge.cls}`}>{badge.text}</span>
                            ) : (
                              <span className="bb-muted-dash">—</span>
                            )}
                          </td>
                          <td>
                            <span
                              className={`bb-status-pill ${
                                tx.status === 'confirmed' ? 'status-confirmed' : 'status-draft'
                              }`}
                            >
                              {tx.status === 'confirmed' ? 'confirmed' : 'draft_ai'}
                            </span>
                          </td>
                          <td
                            className={`is-num bb-mono-num bb-td-amt ${
                              tx.type === 'income' ? 'is-income' : 'is-expense'
                            }`}
                          >
                            {tx.type === 'income' ? '+' : '-'}
                            {formatVnd(tx.amountVnd)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {selectedTx && (
            <aside className="bb-panel bb-inspector-pane" aria-label="Chi tiết giao dịch">
              <div className="bb-inspector-pane-head">
                <div>
                  <h2>Chi tiết giao dịch</h2>
                  <span className="bb-mono-num">{selectedTx.id}</span>
                </div>
                <button
                  type="button"
                  className="bb-toast-close"
                  aria-label="Đóng bảng chi tiết"
                  onClick={() =>
                    emitA2uiAction(surface, context, 'select_transaction', { id: '' })
                  }
                >
                  ×
                </button>
              </div>

              <form className="bb-stack-sm" onSubmit={handleSaveEdit}>
                <div className="bb-seg-control">
                  <button
                    type="button"
                    className={editType === 'expense' ? 'is-active' : ''}
                    onClick={() => setEditType('expense')}
                  >
                    Khoản chi
                  </button>
                  <button
                    type="button"
                    className={editType === 'income' ? 'is-active' : ''}
                    onClick={() => setEditType('income')}
                  >
                    Khoản thu
                  </button>
                </div>

                <label className="bb-field">
                  <span>Số tiền (VND)</span>
                  <input
                    type="number"
                    min={1000}
                    step={1000}
                    className="bb-input bb-mono-num"
                    value={editAmount}
                    onChange={(e) => setEditAmount(e.target.value)}
                  />
                </label>

                <label className="bb-field">
                  <span>Danh mục</span>
                  <select
                    className="bb-input"
                    value={editCatId}
                    onChange={(e) => setEditCatId(e.target.value)}
                  >
                    <option value="">-- Chưa phân loại --</option>
                    {categories
                      .filter((c) => c.type === editType)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                </label>

                <label className="bb-field">
                  <span>Đối tác</span>
                  <input
                    type="text"
                    className="bb-input"
                    value={editMerchant}
                    onChange={(e) => setEditMerchant(e.target.value)}
                  />
                </label>

                <label className="bb-field">
                  <span>Ghi chú</span>
                  <input
                    type="text"
                    className="bb-input"
                    value={editNote}
                    onChange={(e) => setEditNote(e.target.value)}
                  />
                </label>

                <div className="bb-inspector-actions">
                  <button type="submit" className="bb-btn bb-btn-primary bb-btn-sm">
                    <CheckIcon size={14} />
                    <span>
                      {selectedTx.status === 'draft_ai' ? 'Lưu & Xác nhận' : 'Cập nhật'}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="bb-btn bb-btn-danger bb-btn-sm"
                    onClick={() =>
                      emitA2uiAction(surface, context, 'delete_transaction', { id: selectedTx.id })
                    }
                  >
                    <TrashIcon size={14} />
                    <span>Xóa</span>
                  </button>
                </div>
              </form>

              {selectedAttachment && (
                <div className="bb-inspector-receipt">
                  <h3>Chứng từ đính kèm</h3>
                  <ReceiptPreviewCard
                    title={selectedTx.merchantOrCounterparty}
                    amountVnd={selectedTx.amountVnd}
                    occurredAt={selectedTx.occurredAt}
                    meta={selectedTx.receiptMeta}
                    attachment={selectedAttachment}
                    isColdRestoring={coldRestoring}
                    onSimulateColdLoad={handleColdLoad}
                  />
                </div>
              )}
            </aside>
          )}
        </div>
      </div>
    );
  },
);
