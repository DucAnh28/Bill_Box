import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import type { Category, Transaction, TransactionType } from '../types/api';
import { ApiError, deleteTransaction, listTransactions, updateTransaction } from '../lib/api';
import {
  formatDateShortVi,
  formatVnd,
  fromVietnamDateTimeLocalValue,
  parsePositiveVndInput,
  toVietnamDateTimeLocalValue,
} from '../lib/format';
import { PiggyBi } from '../components/PiggyBi';
import {
  AlertIcon,
  CameraNoteIcon,
  CheckIcon,
  RefreshIcon,
  TrashIcon,
} from '../components/Icons';

interface ReceiptsPageProps {
  categories: Category[];
  onDraftCountSync: (count: number) => void;
  onNotify: (kind: 'success' | 'error' | 'info', text: string) => void;
  onOpenLedger: () => void;
}

export function ReceiptsPage({
  categories,
  onDraftCountSync,
  onNotify,
  onOpenLedger,
}: ReceiptsPageProps) {
  const [drafts, setDrafts] = useState<Transaction[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Form fields for currently selected draft
  const [txType, setTxType] = useState<TransactionType>('expense');
  const [amountInput, setAmountInput] = useState<string>('');
  const [categoryId, setCategoryId] = useState<string>('');
  const [merchant, setMerchant] = useState<string>('');
  const [occurredAtLocal, setOccurredAtLocal] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const [confirmingDelete, setConfirmingDelete] = useState<boolean>(false);

  const loadDrafts = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const resp = await listTransactions({ status: 'draft_ai', limit: 50 }, signal);
        if (signal?.aborted) return;
        setDrafts(resp.transactions);
        onDraftCountSync(resp.transactions.length);
        setSelectedId((prev) => {
          if (prev && resp.transactions.some((t) => t.id === prev)) {
            return prev;
          }
          return resp.transactions[0]?.id ?? '';
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof ApiError ? err.message : 'Không tải được hàng đợi nháp AI.');
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [onDraftCountSync],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadDrafts(controller.signal);
    return () => controller.abort();
  }, [loadDrafts]);

  const activeDraft = useMemo(
    () => drafts.find((t) => t.id === selectedId) ?? drafts[0] ?? null,
    [drafts, selectedId],
  );

  useEffect(() => {
    if (!activeDraft) return;
    setTxType(activeDraft.type);
    setAmountInput(String(activeDraft.amountVnd));
    setCategoryId(activeDraft.categoryId ?? '');
    setMerchant(activeDraft.merchantOrCounterparty);
    setOccurredAtLocal(toVietnamDateTimeLocalValue(activeDraft.occurredAt));
    setNote(activeDraft.note);
    setFormError(null);
    setConfirmingDelete(false);
  }, [activeDraft]);

  const categoryById = useMemo(() => {
    const map = new Map<string, Category>();
    for (const c of categories) {
      map.set(c.id, c);
    }
    return map;
  }, [categories]);

  const filteredCategories = useMemo(
    () => categories.filter((c) => c.type === txType),
    [categories, txType],
  );

  const parsedPreviewAmount = parsePositiveVndInput(amountInput);

  const handleSwitchType = (nextType: TransactionType) => {
    setTxType(nextType);
    if (categoryId) {
      const currentCat = categoryById.get(categoryId);
      if (currentCat && currentCat.type !== nextType) {
        setCategoryId('');
      }
    }
  };

  const handleConfirmDraft = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeDraft) return;
    setFormError(null);

    const parsedAmount = parsePositiveVndInput(amountInput);
    if (parsedAmount === null) {
      setFormError('Số tiền phải là số nguyên dương lớn hơn 0 VND (ví dụ: 65000).');
      return;
    }

    setSaving(true);
    try {
      await updateTransaction(activeDraft.id, {
        type: txType,
        amountVnd: parsedAmount,
        categoryId: categoryId || null,
        merchantOrCounterparty: merchant.trim(),
        occurredAt: fromVietnamDateTimeLocalValue(occurredAtLocal),
        note: note.trim(),
        status: 'confirmed',
      });

      const remaining = drafts.filter((t) => t.id !== activeDraft.id);
      setDrafts(remaining);
      setSelectedId(remaining[0]?.id ?? '');
      onDraftCountSync(remaining.length);
      onNotify(
        'success',
        `Đã xác nhận giao dịch ${formatVnd(parsedAmount)} vào sổ chính thức.`,
      );
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Không thể xác nhận nháp lúc này.';
      setFormError(msg);
      onNotify('error', msg);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteDraft = async () => {
    if (!activeDraft) return;
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      await deleteTransaction(activeDraft.id);
      const remaining = drafts.filter((t) => t.id !== activeDraft.id);
      setDrafts(remaining);
      setSelectedId(remaining[0]?.id ?? '');
      onDraftCountSync(remaining.length);
      setConfirmingDelete(false);
      onNotify('info', 'Đã xóa giao dịch nháp AI khỏi hàng đợi.');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Không thể xóa nháp lúc này.';
      setFormError(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-5 px-4 py-5 md:px-7 md:py-6">
      {/* Page Header */}
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-[22px] font-extrabold leading-tight text-[#2E1F3D]">
            Duyệt hóa đơn AI
          </h1>
          <p className="mt-1 text-[14px] text-[#5C4A6B]">
            Kiểm tra lại thông tin giao dịch nháp và bấm xác nhận 1 chạm để cộng vào báo cáo.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-2 rounded-full border border-[#F1E1D0] bg-[#FFFFFF] px-3.5 py-2 text-[13px] font-semibold text-[#44335A]">
            <CameraNoteIcon size={15} className="text-[#C23C26]" />
            <span>Tải ảnh biên lai AI sẽ mở ở Phase 3</span>
          </span>
          <button
            type="button"
            onClick={() => void loadDrafts()}
            disabled={loading}
            className="bb-btn-secondary min-h-[40px] px-3.5 py-2 text-[13.5px]"
          >
            <RefreshIcon size={15} />
            <span>Làm mới</span>
          </button>
        </div>
      </header>

      {error && (
        <div
          role="alert"
          className="bb-card flex flex-wrap items-center justify-between gap-3 bg-[#FFE1E8] px-5 py-4 text-[#B8264A]"
        >
          <div className="flex items-center gap-2.5 text-[14px] font-semibold">
            <AlertIcon size={18} className="shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadDrafts()}
            className="bb-btn-secondary min-h-[38px] px-4 py-1.5 text-[13.5px]"
          >
            Thử lại
          </button>
        </div>
      )}

      {/* Body: Loading / Empty (Bi Sleep) / 2-Column Split */}
      {loading && drafts.length === 0 ? (
        <section className="bb-card p-8 text-center text-[14.5px] font-medium text-[#5C4A6B]">
          Đang tải hàng đợi nháp AI...
        </section>
      ) : drafts.length === 0 ? (
        <section className="bb-card flex flex-col items-center gap-3 px-6 py-10 text-center">
          <PiggyBi mood="sleep" size={124} />
          <h2 className="font-display mt-1 text-[20px] font-extrabold text-[#2E1F3D]">
            Hàng đợi Duyệt AI đang trống
          </h2>
          <p className="max-w-[440px] text-[14.5px] text-[#5C4A6B]">
            Mình đang nghỉ ngơi một chút vì không còn giao dịch nháp nào chờ duyệt. Tính năng tải ảnh biên
            lai AI sẽ mở ở Phase 3; hiện bạn có thể ghi giao dịch thủ công trong Sổ giao dịch.
          </p>
          <button
            type="button"
            onClick={onOpenLedger}
            className="bb-btn-primary mt-2 min-h-[44px] px-5 py-2.5 text-[14.5px]"
          >
            Mở Sổ giao dịch
          </button>
        </section>
      ) : (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[320px_minmax(0,1fr)]">
          {/* Left Column: Draft Queue List */}
          <aside aria-label="Danh sách nháp AI chờ duyệt" className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between px-1 text-[13px] font-semibold text-[#5C4A6B]">
              <span>
                Đang chờ duyệt:{' '}
                <strong className="bb-num text-[#8F4300]">{drafts.length} phiếu</strong>
              </span>
              <span className="inline-flex rounded-full bg-[#FFE9B3] px-2.5 py-0.5 text-[12px] font-bold text-[#8F4300]">
                draft_ai
              </span>
            </div>

            {drafts.map((tx) => {
              const selected = activeDraft?.id === tx.id;
              const cat = tx.categoryId ? categoryById.get(tx.categoryId) : undefined;
              return (
                <button
                  key={tx.id}
                  type="button"
                  onClick={() => setSelectedId(tx.id)}
                  className={`bb-queue-card flex w-full flex-col gap-2 p-4 text-left cursor-pointer ${
                    selected ? 'bb-queue-card-selected' : 'hover:bg-[#FFF2E4]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <strong className="truncate text-[15px] font-bold text-[#2E1F3D]">
                      {tx.merchantOrCounterparty || tx.note || 'Giao dịch nháp AI'}
                    </strong>
                    <span className="shrink-0 rounded-full bg-[#FFE9B3] px-2 py-0.5 text-[12px] font-bold text-[#8F4300]">
                      draft_ai
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[13.5px]">
                    <span
                      className={`bb-num font-bold ${
                        tx.type === 'income' ? 'text-[#0D6B4A]' : 'text-[#B8264A]'
                      }`}
                    >
                      {tx.type === 'income' ? '+' : '-'}
                      {formatVnd(tx.amountVnd)}
                    </span>
                    <span className="bb-num text-[13px] text-[#5C4A6B]">
                      {formatDateShortVi(tx.occurredAt)}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 text-[13px] text-[#5C4A6B]">
                    <span
                      className="inline-block h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: cat?.color || '#7A5C9A' }}
                      aria-hidden="true"
                    />
                    <span className="truncate">{cat?.name ?? 'Chưa phân loại'}</span>
                  </div>
                </button>
              );
            })}
          </aside>

          {/* Right Column: Review & 1-Tap Confirm Form */}
          {activeDraft && (
            <section
              aria-label="Chi tiết phiếu nháp AI"
              className="bb-card flex min-w-0 flex-col gap-4 p-5 sm:p-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F1E1D0] pb-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex rounded-full bg-[#FFE9B3] px-3 py-1 text-[12px] font-bold text-[#8F4300]">
                    draft_ai
                  </span>
                  <span className="text-[13.5px] font-medium text-[#5C4A6B]">
                    Chưa cộng vào tổng thu/chi cho đến khi xác nhận
                  </span>
                </div>

                {confirmingDelete ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleDeleteDraft()}
                      disabled={saving}
                      className="bb-btn-danger min-h-[36px] px-3.5 py-1.5 text-[13px]"
                    >
                      Xác nhận xóa nháp
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmingDelete(false)}
                      disabled={saving}
                      className="bb-btn-ghost min-h-[36px] px-3 py-1.5 text-[13px]"
                    >
                      Hủy
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmingDelete(true)}
                    disabled={saving}
                    className="bb-btn-danger min-h-[38px] px-3.5 py-1.5 text-[13.5px]"
                  >
                    <TrashIcon size={15} />
                    <span>Xóa nháp</span>
                  </button>
                )}
              </div>

              {formError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-[14px] bg-[#FFE1E8] px-3.5 py-3 text-[13.5px] font-semibold text-[#B8264A]"
                >
                  <AlertIcon size={17} className="mt-0.5 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <form onSubmit={(e) => void handleConfirmDraft(e)} className="flex flex-col gap-4" noValidate>
                {/* Segmented Chi / Thu Control */}
                <div
                  role="group"
                  aria-label="Loại giao dịch"
                  className="grid grid-cols-2 rounded-full border border-[#E3C9AE] bg-[#FFF2E4] p-1"
                >
                  <button
                    type="button"
                    onClick={() => handleSwitchType('expense')}
                    className={`min-h-[40px] rounded-full px-4 py-1.5 text-[14px] font-bold transition cursor-pointer ${
                      txType === 'expense'
                        ? 'bg-[#FFC94D] text-[#3B2A4A]'
                        : 'text-[#44335A] hover:text-[#2E1F3D]'
                    }`}
                  >
                    Khoản chi
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchType('income')}
                    className={`min-h-[40px] rounded-full px-4 py-1.5 text-[14px] font-bold transition cursor-pointer ${
                      txType === 'income'
                        ? 'bg-[#FFC94D] text-[#3B2A4A]'
                        : 'text-[#44335A] hover:text-[#2E1F3D]'
                    }`}
                  >
                    Khoản thu
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[13.5px] font-semibold text-[#44335A]">
                      Số tiền (số nguyên VND)
                    </span>
                    <input
                      type="text"
                      inputMode="numeric"
                      className="bb-input bb-num font-semibold"
                      value={amountInput}
                      onChange={(e) => setAmountInput(e.target.value)}
                      placeholder="65000"
                      disabled={saving}
                      required
                    />
                    <span className="bb-num text-[12.5px] font-medium text-[#5C4A6B]">
                      {parsedPreviewAmount !== null
                        ? `Hiển thị: ${txType === 'income' ? '+' : '-'}${formatVnd(parsedPreviewAmount)}`
                        : 'Nhập số nguyên dương > 0'}
                    </span>
                  </label>

                  <label className="flex flex-col gap-1.5">
                    <span className="text-[13.5px] font-semibold text-[#44335A]">Danh mục</span>
                    <select
                      className="bb-input"
                      value={categoryId}
                      onChange={(e) => setCategoryId(e.target.value)}
                      disabled={saving}
                    >
                      <option value="">Chưa phân loại</option>
                      {filteredCategories.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[13.5px] font-semibold text-[#44335A]">
                      Nơi chi / Đối tác
                    </span>
                    <input
                      type="text"
                      className="bb-input"
                      value={merchant}
                      onChange={(e) => setMerchant(e.target.value)}
                      placeholder="Ví dụ: Highlands Coffee, Cơm tấm..."
                      maxLength={160}
                      disabled={saving}
                    />
                  </label>

                  <label className="flex flex-col gap-1.5">
                    <span className="text-[13.5px] font-semibold text-[#44335A]">
                      Thời gian phát sinh (UTC+7)
                    </span>
                    <input
                      type="datetime-local"
                      className="bb-input bb-num"
                      value={occurredAtLocal}
                      onChange={(e) => setOccurredAtLocal(e.target.value)}
                      disabled={saving}
                      required
                    />
                  </label>
                </div>

                <label className="flex flex-col gap-1.5">
                  <span className="text-[13.5px] font-semibold text-[#44335A]">Ghi chú</span>
                  <input
                    type="text"
                    className="bb-input"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Ghi chú thêm (tùy chọn)"
                    maxLength={500}
                    disabled={saving}
                  />
                </label>

                <button
                  type="submit"
                  disabled={saving}
                  className="bb-btn-primary mt-1 min-h-[48px] w-full px-5 py-3 text-[15px]"
                >
                  <CheckIcon size={18} />
                  <span>{saving ? 'Đang xác nhận...' : 'Xác nhận vào sổ (1 chạm)'}</span>
                </button>
              </form>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
