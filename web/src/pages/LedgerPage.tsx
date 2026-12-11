import { groupJournal, journalTotal } from '../lib/journal';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type {
  Category,
  CounterpartyRule,
  Transaction,
  TransactionStatus,
  TransactionType,
} from '../types/api';
import {
  ApiError,
  createTransaction,
  deleteTransaction,
  listTransactions,
  lookupCounterpartyRule,
  updateTransaction,
} from '../lib/api';
import {
  formatCounterpartyAccount,
  formatDateShortVi,
  formatDateTimeVi,
  formatSignedNetVnd,
  formatSignedVnd,
  formatVnd,
  fromVietnamDateTimeLocalValue,
  parsePositiveVndInput,
  toVietnamDateTimeLocalValue,
} from '../lib/format';
import {
  AlertIcon,
  LedgerIcon,
  ClockIcon,
  CheckIcon,
  CloseIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  TrashIcon,
} from '../components/Icons';
import { ReceiptImagePreview } from '../components/ReceiptImagePreview';

interface LedgerPageProps {
  openDeposits: (view: string) => void;
  categories: Category[];
  initialSelectedTxId?: string;
  onClearInitialSelectedTxId: () => void;
  onDraftCountDelta: (delta: number) => void;
  onNotify: (kind: 'success' | 'error' | 'info', text: string) => void;
}

const PAGE_LIMIT = 30;

export function LedgerPage({
  openDeposits,
  categories,
  initialSelectedTxId,
  onClearInitialSelectedTxId,
  onDraftCountDelta,
  onNotify,
}: LedgerPageProps) {
  // Filter state
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | TransactionType>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | TransactionStatus>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');

  const [groupBy, setGroupBy] = useState<'day' | 'category'>('day');
  const [showSearch, setShowSearch] = useState(false);
  const [showFilters, setShowFilters] = useState(false);

  // List & pagination state
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [nextCursor, setNextCursor] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Inline create form state (no modal)
  const [showCreateForm, setShowCreateForm] = useState<boolean>(false);
  const [newType, setNewType] = useState<TransactionType>('expense');
  const [newAmount, setNewAmount] = useState<string>('');
  const [newCategoryId, setNewCategoryId] = useState<string>('');
  const [newMerchant, setNewMerchant] = useState<string>('');
  const [newCounterpartyBank, setNewCounterpartyBank] = useState<string>('');
  const [newCounterpartyAccount, setNewCounterpartyAccount] = useState<string>('');
  const [suggestedRule, setSuggestedRule] = useState<CounterpartyRule | null>(null);
  const [autoAppliedRule, setAutoAppliedRule] = useState<boolean>(false);
  const categoryManualRef = useRef<boolean>(false);
  const merchantManualRef = useRef<boolean>(false);
  const bankManualRef = useRef<boolean>(false);
  const [newOccurredAt, setNewOccurredAt] = useState<string>(() => toVietnamDateTimeLocalValue());
  const [newNote, setNewNote] = useState<string>('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState<boolean>(false);

  // Detail inspector state
  const [selectedId, setSelectedId] = useState<string>(initialSelectedTxId ?? '');
  const [editType, setEditType] = useState<TransactionType>('expense');
  const [editAmount, setEditAmount] = useState<string>('');
  const [editCategoryId, setEditCategoryId] = useState<string>('');
  const [editMerchant, setEditMerchant] = useState<string>('');
  const [editCounterpartyBank, setEditCounterpartyBank] = useState<string>('');
  const [editCounterpartyAccount, setEditCounterpartyAccount] = useState<string>('');
  const [editOccurredAt, setEditOccurredAt] = useState<string>('');
  const [editNote, setEditNote] = useState<string>('');
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState<boolean>(false);
  const [confirmingDelete, setConfirmingDelete] = useState<boolean>(false);

  // Debounce search query
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 260);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (initialSelectedTxId) {
      setSelectedId(initialSelectedTxId);
      onClearInitialSelectedTxId();
    }
  }, [initialSelectedTxId, onClearInitialSelectedTxId]);

  const categoryById = useMemo(() => {
    const map = new Map<string, Category>();
    for (const c of categories) {
      map.set(c.id, c);
    }
    return map;
  }, [categories]);

  const buildQuery = useCallback(
    (cursor?: string) => ({
      type: typeFilter === 'all' ? undefined : typeFilter,
      status: statusFilter === 'all' ? undefined : statusFilter,
      categoryId: categoryFilter === 'all' ? undefined : categoryFilter,
      q: debouncedQuery || undefined,
      limit: PAGE_LIMIT,
      cursor,
    }),
    [typeFilter, statusFilter, categoryFilter, debouncedQuery],
  );

  const listVersion = useRef(0);
  const loadFirstPage = useCallback(
    async (signal?: AbortSignal) => {
      const version = ++listVersion.current;
      setNextCursor('');
      setLoadingMore(false);
      setLoading(true);
      setError(null);
      try {
        const resp = await listTransactions(buildQuery(), signal);
        if (signal?.aborted || version !== listVersion.current) return;
        setTransactions(resp.transactions);
        setNextCursor(resp.nextCursor ?? '');
      } catch (err) {
        if (version !== listVersion.current || signal?.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof ApiError ? err.message : 'Không tải được danh sách giao dịch.');
      } finally {
        if (!signal?.aborted && version === listVersion.current) {
          setLoading(false);
        }
      }
    },
    [buildQuery],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadFirstPage(controller.signal);
    return () => controller.abort();
  }, [loadFirstPage]);

  const handleLoadMore = async () => {
    if (!nextCursor || loading || loadingMore) return;
    const version = listVersion.current;
    setLoadingMore(true);
    setError(null);
    try {
      const resp = await listTransactions(buildQuery(nextCursor));
      if (version !== listVersion.current) return;
      setTransactions((prev) => {
        const existing = new Set(prev.map((item) => item.id));
        const fresh = resp.transactions.filter((item) => !existing.has(item.id));
        return [...prev, ...fresh];
      });
      setNextCursor(resp.nextCursor ?? '');
    } catch (err) {
      if (version !== listVersion.current) return;
      setError(err instanceof ApiError ? err.message : 'Không tải thêm được giao dịch.');
    } finally {
      if (version === listVersion.current) setLoadingMore(false);
    }
  };

  const inspector = useRef<HTMLElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const panel = inspector.current;
    if (opener.current && panel?.getClientRects().length && matchMedia('(max-width: 767px)').matches) {
      panel.focus({ preventScroll: true });
      panel.scrollIntoView({ block: 'start' });
    }
  }, [selectedId]);

  const selectedTx = useMemo(
    () => transactions.find((t) => t.id === selectedId) ?? null,
    [transactions, selectedId],
  );

  useEffect(() => {
    if (!selectedTx) return;
    setEditType(selectedTx.type);
    setEditAmount(String(selectedTx.amountVnd));
    setEditCategoryId(selectedTx.categoryId ?? '');
    setEditMerchant(selectedTx.merchantOrCounterparty);
    setEditCounterpartyBank(selectedTx.counterpartyBank ?? '');
    setEditCounterpartyAccount(selectedTx.counterpartyAccount ?? '');
    setEditOccurredAt(toVietnamDateTimeLocalValue(selectedTx.occurredAt));
    setEditNote(selectedTx.note);
    setEditError(null);
    setConfirmingDelete(false);
  }, [selectedTx]);

  // Lookup learned counterparty rule & auto-fill unedited fields while typing full STK in Quick Entry.
  useEffect(() => {
    if (!showCreateForm) {
      setSuggestedRule(null);
      setAutoAppliedRule(false);
      return;
    }
    const cleanAccount = newCounterpartyAccount.replace(/[\s._-]/g, '');
    if (cleanAccount.length < 4) {
      setSuggestedRule(null);
      setAutoAppliedRule(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void lookupCounterpartyRule(
        {
          type: newType,
          bank: newCounterpartyBank.trim(),
          account: cleanAccount,
        },
        controller.signal,
      )
        .then((resp) => {
          if (controller.signal.aborted) return;
          const rule = resp.rule;
          setSuggestedRule(rule);
          if (!rule) {
            setAutoAppliedRule(false);
            return;
          }

          let applied = false;
          if (!categoryManualRef.current && rule.categoryId) {
            setNewCategoryId(rule.categoryId);
            applied = true;
          }
          if (!merchantManualRef.current && rule.preferredMerchant) {
            setNewMerchant(rule.preferredMerchant);
            applied = true;
          }
          if (!bankManualRef.current && rule.counterpartyBank) {
            setNewCounterpartyBank(rule.counterpartyBank);
            applied = true;
          }
          setAutoAppliedRule(applied);
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setSuggestedRule(null);
            setAutoAppliedRule(false);
          }
        });
    }, 280);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [showCreateForm, newType, newCounterpartyBank, newCounterpartyAccount]);

  const visibleNetVnd = useMemo(
    () =>
      transactions.reduce(
        (sum, tx) => sum + (tx.type === 'income' ? tx.amountVnd : -tx.amountVnd),
        0,
      ),
    [transactions],
  );

  const createCategories = useMemo(
    () => categories.filter((c) => c.type === newType),
    [categories, newType],
  );

  const editCategories = useMemo(
    () => categories.filter((c) => c.type === editType),
    [categories, editType],
  );

  const handleToggleCreateForm = () => {
    setShowCreateForm((prev) => {
      const opening = !prev;
      if (opening) {
        setNewOccurredAt(toVietnamDateTimeLocalValue());
        setCreateError(null);
      }
      categoryManualRef.current = false;
      merchantManualRef.current = false;
      bankManualRef.current = false;
      setAutoAppliedRule(false);
      return opening;
    });
  };

  const handleNewTypeChange = (nextType: TransactionType) => {
    setNewType(nextType);
    if (newCategoryId) {
      const cat = categoryById.get(newCategoryId);
      if (cat && cat.type !== nextType) {
        setNewCategoryId('');
      }
    }
  };

  const handleEditTypeChange = (nextType: TransactionType) => {
    setEditType(nextType);
    if (editCategoryId) {
      const cat = categoryById.get(editCategoryId);
      if (cat && cat.type !== nextType) {
        setEditCategoryId('');
      }
    }
  };

  const handleCreateTransaction = async (e: FormEvent) => {
    e.preventDefault();
    setCreateError(null);

    const parsedAmount = parsePositiveVndInput(newAmount);
    if (parsedAmount === null) {
      setCreateError('Số tiền phải là số nguyên dương lớn hơn 0 VND.');
      return;
    }

    setCreating(true);
    try {
      const resp = await createTransaction({
        type: newType,
        amountVnd: parsedAmount,
        categoryId: newCategoryId || null,
        merchantOrCounterparty: newMerchant.trim(),
        counterpartyBank: newCounterpartyBank.trim(),
        counterpartyAccount: newCounterpartyAccount.trim(),
        note: newNote.trim(),
        occurredAt: fromVietnamDateTimeLocalValue(newOccurredAt),
        status: 'confirmed',
      });

      setNewAmount('');
      setNewMerchant('');
      setNewCounterpartyBank('');
      setNewCounterpartyAccount('');
      setSuggestedRule(null);
      setAutoAppliedRule(false);
      categoryManualRef.current = false;
      merchantManualRef.current = false;
      bankManualRef.current = false;
      setNewNote('');
      setNewOccurredAt(toVietnamDateTimeLocalValue());
      setShowCreateForm(false);
      setSelectedId(resp.transaction.id);
      onNotify('success', `Đã ghi giao dịch ${formatSignedVnd(parsedAmount, newType)} vào sổ.`);
      void loadFirstPage();
    } catch (err) {
      setCreateError(err instanceof ApiError ? err.message : 'Không thể lưu giao dịch.');
    } finally {
      setCreating(false);
    }
  };

  const submitEdit = async (confirmDraft: boolean) => {
    if (!selectedTx) return;
    setEditError(null);

    const parsedAmount = parsePositiveVndInput(editAmount);
    if (parsedAmount === null) {
      setEditError('Số tiền phải là số nguyên dương lớn hơn 0 VND.');
      return;
    }

    setSavingEdit(true);
    try {
      const wasDraft = selectedTx.status === 'draft_ai';
      const resp = await updateTransaction(selectedTx.id, {
        type: editType,
        amountVnd: parsedAmount,
        categoryId: editCategoryId ? editCategoryId : null,
        merchantOrCounterparty: editMerchant.trim(),
        counterpartyBank: editCounterpartyBank.trim(),
        counterpartyAccount: editCounterpartyAccount.trim(),
        note: editNote.trim(),
        occurredAt: fromVietnamDateTimeLocalValue(editOccurredAt),
        ...(confirmDraft && wasDraft ? { status: 'confirmed' as const } : {}),
      });

      setTransactions((prev) =>
        prev.map((item) => (item.id === resp.transaction.id ? resp.transaction : item)),
      );
      if (confirmDraft && wasDraft) {
        onDraftCountDelta(-1);
        onNotify('success', 'Đã lưu chỉnh sửa và xác nhận giao dịch vào sổ.');
      } else {
        onNotify('success', 'Đã cập nhật giao dịch.');
      }
    } catch (err) {
      setEditError(err instanceof ApiError ? err.message : 'Không thể cập nhật giao dịch.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleSaveEditSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitEdit(selectedTx?.status === 'draft_ai');
  };

  const handleDeleteSelected = async () => {
    if (!selectedTx) return;
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      return;
    }

    setSavingEdit(true);
    setEditError(null);
    try {
      const wasDraft = selectedTx.status === 'draft_ai';
      await deleteTransaction(selectedTx.id);
      setTransactions((prev) => prev.filter((item) => item.id !== selectedTx.id));
      setSelectedId('');
      setConfirmingDelete(false);
      if (wasDraft) {
        onDraftCountDelta(-1);
      }
      onNotify('info', 'Đã xóa giao dịch khỏi sổ.');
    } catch (err) {
      setEditError(err instanceof ApiError ? err.message : 'Không thể xóa giao dịch.');
    } finally {
      setSavingEdit(false);
    }
  };

  const today = toVietnamDateTimeLocalValue().slice(0, 10);
  const yesterday = toVietnamDateTimeLocalValue(new Date(Date.now() - 86400000).toISOString()).slice(0, 10);
  const groups = useMemo(() => groupJournal(transactions, groupBy), [transactions, groupBy]);

  const parsedNewPreview = parsePositiveVndInput(newAmount);
  const parsedEditPreview = parsePositiveVndInput(editAmount);

  return (
    <div className="flex min-w-0 flex-col gap-4 px-4 py-5 md:px-7 md:py-6">
      <header className="flex items-center justify-between gap-2">
        <h2 className="font-display text-xl font-bold">Giao dịch</h2>
        <div>
          <button
            type="button"
            onClick={handleToggleCreateForm}
            className="bb-btn-primary min-h-[44px] px-5 py-2.5 text-[14px]"
          >
            {showCreateForm ? <CloseIcon size={16} /> : <PlusIcon size={16} />}
            <span>{showCreateForm ? 'Đóng form ghi' : 'Ghi giao dịch'}</span>
          </button>
        </div>
      </header>

      <div className="ledger-view-switch" role="group" aria-label="Kiểu hiển thị giao dịch">
        <button aria-pressed={groupBy === 'day'} onClick={() => setGroupBy('day')}><ClockIcon />Theo ngày</button>
        <button aria-pressed={groupBy === 'category'} onClick={() => setGroupBy('category')}><LedgerIcon />Theo danh mục</button>
      </div>
      <section aria-label="Bộ lọc giao dịch" className="flex flex-wrap items-center gap-2">
        {/* Type filter chips */}
        <div
          role="group"
          aria-label="Lọc loại giao dịch"
          className="ledger-types"
        >
          {(
            [
              { id: 'all', label: 'Tất cả' },
              { id: 'expense', label: 'Chi' },
              { id: 'income', label: 'Thu' },
            ] as const
          ).map((chip) => {
            const active = typeFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                aria-pressed={active}
                onClick={() => setTypeFilter(chip.id)}
                className={`min-h-[44px] rounded-full px-2.5 py-1.5 text-[13.5px] font-bold whitespace-nowrap transition cursor-pointer ${
                  active
                    ? 'bg-white text-[#3A3142] shadow-sm'
                    : 'text-[#4E4557] hover:bg-white/60'
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>

        <div className="ml-auto flex gap-1.5">
          <button type="button" className="ledger-tool" aria-label="Tìm giao dịch" aria-expanded={showSearch} onClick={() => setShowSearch(!showSearch)}>
            <SearchIcon />
          </button>
          <button type="button" aria-label="Bộ lọc" className="ledger-tool" aria-expanded={showFilters} onClick={() => setShowFilters(!showFilters)}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M3 7h8m5 0h5M3 17h3m5 0h10"/><circle cx="13.5" cy="7" r="2.5"/><circle cx="8.5" cy="17" r="2.5"/></svg>
          </button>
        </div>
        {showSearch && <div className="w-full"><label className="relative flex items-center">
          <SearchIcon size={16} className="pointer-events-none absolute left-3.5 text-[#6B6175]" />
          <input
            type="search"
            aria-label="Tìm giao dịch"
            placeholder="Tìm đối tác, STK, ghi chú..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className="w-full rounded-full border border-[#DDD2C3] bg-[#FFFFFF] py-2.5 pr-4 pl-10 text-[14px] text-[#3A3142] placeholder:text-[#6B6175]"
          />
        </label></div>}
        {showFilters && <div className="flex w-full flex-wrap items-center gap-2">
        {/* Status filter */}
        <select
          aria-label="Lọc trạng thái"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | TransactionStatus)}
          className="min-h-[40px] rounded-[12px] border border-[#DDD2C3] bg-[#FFFFFF] px-3 py-2 text-[13.5px] font-semibold text-[#3A3142]"
        >
          <option value="all">Mọi trạng thái</option>
          <option value="confirmed">Đã xác nhận</option>
          <option value="draft_ai">Nháp AI</option>
        </select>

        {/* Category filter (supports uncategorized) */}
        <select
          aria-label="Lọc danh mục"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="min-h-[40px] max-w-full rounded-[12px] border border-[#DDD2C3] bg-[#FFFFFF] px-3 py-2 text-[13.5px] font-semibold text-[#3A3142]"
        >
          <option value="all">Mọi danh mục</option>
          <option value="uncategorized">Chưa phân loại</option>
          {categories.map((cat) => (
            <option key={cat.id} value={cat.id}>
              {cat.name} ({cat.type === 'income' ? 'Thu' : 'Chi'})
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={() => void loadFirstPage()}
          disabled={loading}
          aria-label="Tải lại danh sách"
          className="bb-btn-secondary min-h-[40px] px-3.5 py-2 text-[13.5px]"
        >
          <RefreshIcon size={15} />
          <span className="hidden sm:inline">Làm mới</span>
        </button>
        </div>}
      </section>

      {/* Inline Quick Entry Form (NO Modal) */}
      {showCreateForm && (
        <form
          onSubmit={(e) => void handleCreateTransaction(e)}
          className="bb-card flex flex-col gap-4 p-5"
          noValidate
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-display text-[17.5px] font-bold text-[#3A3142]">
              Ghi giao dịch mới
            </h2>
            <span className="text-[13px] text-[#6B6175]">
              Số tiền nhập nguyên dương VND; chiều dòng tiền xác định theo Chi/Thu.
            </span>
          </div>

          {createError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[14px] bg-[#F7E6EA] px-3.5 py-3 text-[13.5px] font-semibold text-[#A8475B]"
            >
              <AlertIcon size={17} className="mt-0.5 shrink-0" />
              <span>{createError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            <div className="flex flex-col gap-1.5">
              <span className="text-[13.5px] font-semibold text-[#4E4557]">Loại giao dịch</span>
              <div className="grid grid-cols-2 rounded-full border border-[#DDD2C3] bg-[#F5F0E8] p-1">
                <button
                  type="button"
                  onClick={() => handleNewTypeChange('expense')}
                  className={`min-h-[38px] rounded-full text-[13.5px] font-bold transition cursor-pointer ${
                    newType === 'expense' ? 'bg-[#F1D592] text-[#3A3142]' : 'text-[#4E4557]'
                  }`}
                >
                  Chi
                </button>
                <button
                  type="button"
                  onClick={() => handleNewTypeChange('income')}
                  className={`min-h-[38px] rounded-full text-[13.5px] font-bold transition cursor-pointer ${
                    newType === 'income' ? 'bg-[#F1D592] text-[#3A3142]' : 'text-[#4E4557]'
                  }`}
                >
                  Thu
                </button>
              </div>
              {newType === 'income' && <button type="button" className="bb-btn-secondary mt-2" onClick={() => openDeposits('new')}>Mở sổ tiền gửi</button>}
            </div>

            <label className="flex flex-col gap-1.5">
              <span className="text-[13.5px] font-semibold text-[#4E4557]">Số tiền (VND)</span>
              <input
                type="text"
                inputMode="numeric"
                className="bb-input bb-num font-semibold"
                placeholder="Ví dụ: 55000"
                value={newAmount}
                onChange={(e) => setNewAmount(e.target.value)}
                disabled={creating}
                required
              />
              {parsedNewPreview !== null && (
                <span className="bb-num text-[12.5px] font-medium text-[#6B6175]">
                  {formatSignedVnd(parsedNewPreview, newType)}
                </span>
              )}
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="text-[13.5px] font-semibold text-[#4E4557]">Danh mục</span>
              <select
                className="bb-input"
                value={newCategoryId}
                onChange={(e) => {
                  categoryManualRef.current = true;
                  setNewCategoryId(e.target.value);
                }}
                disabled={creating}
              >
                <option value="">Chưa phân loại</option>
                {createCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="text-[13.5px] font-semibold text-[#4E4557]">Nơi chi / Đối tác</span>
              <input
                type="text"
                className="bb-input"
                placeholder="Cơm tấm, Grab, Lương tháng..."
                value={newMerchant}
                onChange={(e) => {
                  merchantManualRef.current = true;
                  setNewMerchant(e.target.value);
                }}
                maxLength={160}
                disabled={creating}
              />
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="text-[13.5px] font-semibold text-[#4E4557]">Thời gian (UTC+7)</span>
              <input
                type="datetime-local"
                className="bb-input bb-num"
                value={newOccurredAt}
                onChange={(e) => setNewOccurredAt(e.target.value)}
                disabled={creating}
                required
              />
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="text-[13.5px] font-semibold text-[#4E4557]">Ghi chú</span>
              <input
                type="text"
                className="bb-input"
                placeholder="Ghi chú ngắn (tùy chọn)"
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
                maxLength={500}
                disabled={creating}
              />
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="text-[13.5px] font-semibold text-[#4E4557]">
                Ngân hàng nhận (tùy chọn)
              </span>
              <input
                type="text"
                className="bb-input"
                placeholder="Ví dụ: TCB, VCB, MB..."
                value={newCounterpartyBank}
                onChange={(e) => {
                  bankManualRef.current = true;
                  setNewCounterpartyBank(e.target.value);
                }}
                maxLength={32}
                disabled={creating}
              />
            </label>

            <label className="flex flex-col gap-1.5 sm:col-span-2 lg:col-span-2">
              <span className="text-[13.5px] font-semibold text-[#4E4557]">
                Số tài khoản nhận (đầy đủ · tùy chọn)
              </span>
              <input
                type="text"
                className="bb-input bb-num font-semibold"
                placeholder="Ví dụ: 19036868123456"
                value={newCounterpartyAccount}
                onChange={(e) => setNewCounterpartyAccount(e.target.value)}
                maxLength={40}
                disabled={creating}
              />
            </label>
          </div>

          {suggestedRule && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2.5 rounded-[14px] border border-[#C5DFD1] bg-[#E2F0E8]/70 px-3.5 py-2.5 text-[13px] font-semibold text-[#2F7559]"
            >
              <span className="min-w-0 flex-1">
                {autoAppliedRule &&
                (!suggestedRule.categoryId || newCategoryId === suggestedRule.categoryId) &&
                (!suggestedRule.preferredMerchant || newMerchant === suggestedRule.preferredMerchant)
                  ? 'Đã tự động điền từ STK này: '
                  : 'Đã gặp STK này trước đây: '}
                <strong className="font-bold text-[#3A3142]">
                  {suggestedRule.preferredMerchant || 'Chưa đặt tên'}
                </strong>{' '}
                · Danh mục:{' '}
                <strong className="font-bold text-[#3A3142]">
                  {(suggestedRule.categoryId && categoryById.get(suggestedRule.categoryId)?.name) ||
                    'Chưa phân loại'}
                </strong>
              </span>
              {((suggestedRule.categoryId && newCategoryId !== suggestedRule.categoryId) ||
                (suggestedRule.preferredMerchant && newMerchant !== suggestedRule.preferredMerchant) ||
                (suggestedRule.counterpartyBank &&
                  newCounterpartyBank.trim() !== suggestedRule.counterpartyBank)) && (
                <button
                  type="button"
                  onClick={() => {
                    if (suggestedRule.categoryId) setNewCategoryId(suggestedRule.categoryId);
                    if (suggestedRule.preferredMerchant) setNewMerchant(suggestedRule.preferredMerchant);
                    if (suggestedRule.counterpartyBank && !newCounterpartyBank.trim()) {
                      setNewCounterpartyBank(suggestedRule.counterpartyBank);
                    }
                    setAutoAppliedRule(true);
                  }}
                  className="bb-btn-secondary min-h-[34px] shrink-0 px-3 py-1 text-[12.5px]"
                >
                  <CheckIcon size={14} />
                  <span>Áp dụng gợi ý</span>
                </button>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              disabled={creating}
              className="bb-btn-secondary min-h-[42px] px-4 py-2 text-[14px]"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={creating}
              className="bb-btn-primary min-h-[42px] px-5 py-2 text-[14px]"
            >
              <CheckIcon size={16} />
              <span>{creating ? 'Đang lưu...' : 'Lưu vào sổ'}</span>
            </button>
          </div>
        </form>
      )}

      {error && (
        <div
          role="alert"
          className="bb-card flex flex-wrap items-center justify-between gap-3 bg-[#F7E6EA] px-5 py-4 text-[#A8475B]"
        >
          <div className="flex items-center gap-2.5 text-[14px] font-semibold">
            <AlertIcon size={18} className="shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadFirstPage()}
            className="bb-btn-secondary min-h-[38px] px-4 py-1.5 text-[13.5px]"
          >
            Thử lại
          </button>
        </div>
      )}

      {/* Master-Detail Split */}
      <div
        className={`grid grid-cols-1 items-start gap-4 ${
          selectedTx ? 'xl:grid-cols-[minmax(0,1.4fr)_360px]' : ''
        }`}
      >
        {/* Transaction List Card */}
        <section className="min-w-0 overflow-hidden md:rounded-2xl md:bg-white">
          <div className="hidden flex-wrap items-center justify-between gap-2 md:flex border-b border-[#EAE2D6] bg-[#F5F0E8] px-4 py-3 text-[13.5px] text-[#4E4557]">
            <span>
              Đang hiển thị <strong className="bb-num font-bold text-[#3A3142]">{transactions.length}</strong>{' '}
              giao dịch
            </span>
            <span>
              Tổng ròng đang hiện:{' '}
              <strong
                className={`bb-num font-bold ${
                  visibleNetVnd >= 0 ? 'text-[#2F7559]' : 'text-[#A8475B]'
                }`}
              >
                {formatSignedNetVnd(visibleNetVnd)}
              </strong>
            </span>
          </div>

          {loading && transactions.length === 0 ? (
            <div className="px-4 py-10 text-center text-[14.5px] text-[#6B6175]">
              Đang tải sổ giao dịch...
            </div>
          ) : transactions.length === 0 ? (
            <div className="px-5 py-10 text-center">
              <p className="text-[15px] font-bold text-[#3A3142]">
                Chưa tìm thấy giao dịch phù hợp
              </p>
              <p className="mt-1 text-[13.5px] text-[#6B6175]">
                Thử đổi bộ lọc hoặc bấm &ldquo;Ghi giao dịch&rdquo; để thêm khoản thu chi đầu tiên.
              </p>
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className={groupBy === 'day' ? 'hidden overflow-x-auto md:block' : 'hidden'}>
                <table className="w-full border-collapse text-[14px]">
                  <thead>
                    <tr className="border-b border-[#EAE2D6] bg-[#FFFFFF] text-left text-[13px] font-bold text-[#4E4557]">
                      <th className="px-4 py-3 whitespace-nowrap">Thời gian</th>
                      <th className="px-3 py-3">Đối tác &amp; Ghi chú</th>
                      <th className="px-3 py-3 whitespace-nowrap">Danh mục</th>
                      <th className="px-3 py-3 whitespace-nowrap">Trạng thái</th>
                      <th className="px-4 py-3 text-right whitespace-nowrap">Số tiền</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EAE2D6]">
                    {transactions.map((tx) => {
                      const cat = tx.categoryId ? categoryById.get(tx.categoryId) : undefined;
                      const isSelected = selectedTx?.id === tx.id;
                      return (
                        <tr
                          key={tx.id}
                          onClick={() => setSelectedId(isSelected ? '' : tx.id)}
                          className={`cursor-pointer transition ${
                            isSelected ? 'bg-[#F6E3DC]' : 'hover:bg-[#F5F0E8]'
                          }`}
                        >
                          <td className="bb-num px-4 py-3 text-[13px] text-[#6B6175] whitespace-nowrap">
                            {formatDateTimeVi(tx.occurredAt)}
                          </td>
                          <td className="px-3 py-3 max-w-[280px]">
                            <div className="truncate font-bold text-[#3A3142]">
                              {tx.merchantOrCounterparty || 'Giao dịch không tên'}
                            </div>
                            {(tx.counterpartyAccount || tx.counterpartyBank) && (
                              <div className="bb-num truncate text-[12.5px] font-semibold text-[#4E4557]">
                                {formatCounterpartyAccount(tx.counterpartyBank, tx.counterpartyAccount)}
                              </div>
                            )}
                            {tx.note && (
                              <div className="truncate text-[13px] text-[#6B6175]">{tx.note}</div>
                            )}
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <span className="inline-flex items-center gap-2 text-[13.5px] font-medium text-[#3A3142]">
                              <span
                                className="inline-block h-2 w-2 shrink-0 rounded-full"
                                style={{ backgroundColor: cat?.color || '#8C7AA3' }}
                                aria-hidden="true"
                              />
                              <span>{cat?.name ?? 'Chưa phân loại'}</span>
                            </span>
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <span
                              className={`inline-flex rounded-full px-2.5 py-0.5 text-[12px] font-bold ${
                                tx.status === 'confirmed'
                                  ? 'bg-[#E2F0E8] text-[#2F7559]'
                                  : 'bg-[#F5EAD4] text-[#86592A]'
                              }`}
                            >
                              {tx.status === 'confirmed' ? 'Đã xác nhận' : 'draft_ai'}
                            </span>
                          </td>
                          <td
                            className={`bb-num px-4 py-3 text-right font-bold whitespace-nowrap ${
                              tx.type === 'income' ? 'text-[#2F7559]' : 'text-[#A8475B]'
                            }`}
                          >
                            {formatSignedVnd(tx.amountVnd, tx.type)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className={groupBy === 'day' ? 'md:hidden' : ''}>
                {Array.from(groups, ([key, rows]) => {
                  const entries = rows.map(tx => (
                    <button type="button" key={tx.id} className="journal-entry" aria-pressed={selectedId === tx.id}
                      onClick={(event) => {
                        opener.current = event.currentTarget;
                        setSelectedId(selectedId === tx.id ? '' : tx.id);
                      }}>
                      <time dateTime={tx.occurredAt}>{groupBy === 'day' ? toVietnamDateTimeLocalValue(tx.occurredAt).slice(11, 16) : toVietnamDateTimeLocalValue(tx.occurredAt).slice(5, 10).split('-').reverse().join('/')}</time>
                      <span className="min-w-0 flex-1 text-left">
                        <strong className="block truncate max-md:max-w-[11.5rem]">{tx.merchantOrCounterparty || 'Chưa có đối tác'}</strong>
                        <small className="block truncate font-medium">{tx.status === 'draft_ai' ? 'Nháp AI · ' : ''}{categoryById.get(tx.categoryId ?? '')?.name ?? 'Chưa phân loại'}</small>
                        {tx.note?.trim() && (
                          <small className="block truncate">{tx.note}</small>
                        )}
                      </span>
                      <b className={tx.type === 'income' ? 'text-[#2F7559]' : 'text-[#A8475B]'}>{formatSignedVnd(tx.amountVnd, tx.type)}</b>
                    </button>
                  ));
                  if (groupBy === 'category') {
                    const total = journalTotal(rows);
                    return <details className="journal-category" key={key}>
                      <summary><span>{categoryById.get(key)?.name ?? 'Chưa phân loại'}<small>{rows.length} giao dịch</small></span>
                        <b>{formatSignedNetVnd(total)}</b></summary>{entries}
                    </details>;
                  }
                  return <section key={key} className="journal-day">
                    <h3>{key === today ? 'Hôm nay' : key === yesterday ? 'Hôm qua' : key.split('-').reverse().join('/')}
                      {(key === today || key === yesterday) && <small>{key.slice(5).split('-').reverse().join('/')}</small>}
                    </h3>{entries}
                  </section>;
                })}
                {groupBy === 'category' && nextCursor && <p className="text-xs text-[#6B6175]">Tổng theo các giao dịch đã tải.</p>}
              </div>

              {/* Pagination: Load More via nextCursor */}
              {nextCursor && (
                <div className="border-t border-[#EAE2D6] bg-[#FFFFFF] px-4 py-3.5 text-center">
                  <button
                    type="button"
                    onClick={() => void handleLoadMore()}
                    disabled={loadingMore}
                    className="bb-btn-secondary min-h-[42px] px-5 py-2 text-[14px]"
                  >
                    {loadingMore ? 'Đang tải thêm...' : 'Tải thêm giao dịch'}
                  </button>
                </div>
              )}
            </>
          )}
        </section>

        {/* Right Detail Inspector Pane */}
        {selectedTx && (
          <aside ref={inspector} tabIndex={-1}
            aria-label="Chi tiết và chỉnh sửa giao dịch"
            className="bb-card flex min-w-0 flex-col gap-4 p-5"
          >
            <div className="flex items-start justify-between gap-2 border-b border-[#EAE2D6] pb-3">
              <div className="min-w-0">
                <h2 className="font-display text-[18px] font-bold text-[#3A3142]">
                  Chi tiết giao dịch
                </h2>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex rounded-full px-2.5 py-0.5 text-[12px] font-bold ${
                      selectedTx.status === 'confirmed'
                        ? 'bg-[#E2F0E8] text-[#2F7559]'
                        : 'bg-[#F5EAD4] text-[#86592A]'
                    }`}
                  >
                    {selectedTx.status === 'confirmed' ? 'Đã xác nhận' : 'Nháp AI (draft_ai)'}
                  </span>
                  <span className="bb-num text-[12.5px] text-[#6B6175]">
                    {formatDateShortVi(selectedTx.occurredAt)}
                  </span>
                  {selectedTx.status === 'draft_ai' &&
                    selectedTx.suggestionSource === 'account_memory' && (
                      <span className="inline-flex rounded-full bg-[#E2F0E8] px-2.5 py-0.5 text-[12px] font-bold text-[#2F7559]">
                        Gợi ý từ lịch sử STK
                      </span>
                    )}
                </div>
              </div>
              <button
                type="button"
                aria-label="Đóng khung chi tiết"
                onClick={() => {
                  setSelectedId('');
                  if (opener.current?.getClientRects().length && matchMedia('(max-width: 767px)').matches) {
                    opener.current.focus({ preventScroll: true });
                    opener.current.scrollIntoView({ block: 'center' });
                  }
                  opener.current = null;
                }}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#6B6175] hover:bg-[#F5F0E8] hover:text-[#3A3142] cursor-pointer"
              >
                <CloseIcon size={17} />
              </button>
            </div>

            {editError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-[14px] bg-[#F7E6EA] px-3.5 py-3 text-[13.5px] font-semibold text-[#A8475B]"
              >
                <AlertIcon size={17} className="mt-0.5 shrink-0" />
                <span>{editError}</span>
              </div>
            )}

            {selectedTx.attachmentId && (
              <div className="flex min-w-0 flex-col gap-2">
                <span className="text-[13.5px] font-semibold text-[#4E4557]">
                  Ảnh biên lai đính kèm
                </span>
                <ReceiptImagePreview
                  attachmentId={selectedTx.attachmentId}
                  compact
                  alt={`Ảnh biên lai của ${selectedTx.merchantOrCounterparty || 'giao dịch'}`}
                />
              </div>
            )}

            <form onSubmit={handleSaveEditSubmit} className="flex flex-col gap-3.5" noValidate>
              <div className="grid grid-cols-2 rounded-full border border-[#DDD2C3] bg-[#F5F0E8] p-1">
                <button
                  type="button"
                  onClick={() => handleEditTypeChange('expense')}
                  className={`min-h-[38px] rounded-full text-[13.5px] font-bold transition cursor-pointer ${
                    editType === 'expense' ? 'bg-[#F1D592] text-[#3A3142]' : 'text-[#4E4557]'
                  }`}
                >
                  Khoản chi
                </button>
                <button
                  type="button"
                  onClick={() => handleEditTypeChange('income')}
                  className={`min-h-[38px] rounded-full text-[13.5px] font-bold transition cursor-pointer ${
                    editType === 'income' ? 'bg-[#F1D592] text-[#3A3142]' : 'text-[#4E4557]'
                  }`}
                >
                  Khoản thu
                </button>
              </div>

              <label className="flex flex-col gap-1.5">
                <span className="text-[13.5px] font-semibold text-[#4E4557]">Số tiền (VND)</span>
                <input
                  type="text"
                  inputMode="numeric"
                  className="bb-input bb-num font-semibold"
                  value={editAmount}
                  onChange={(e) => setEditAmount(e.target.value)}
                  disabled={savingEdit}
                  required
                />
                <span className="bb-num text-[12.5px] text-[#6B6175]">
                  {parsedEditPreview !== null
                    ? formatSignedVnd(parsedEditPreview, editType)
                    : 'Nhập số nguyên dương > 0'}
                </span>
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="text-[13.5px] font-semibold text-[#4E4557]">Danh mục</span>
                <select
                  className="bb-input"
                  value={editCategoryId}
                  onChange={(e) => setEditCategoryId(e.target.value)}
                  disabled={savingEdit}
                >
                  <option value="">Chưa phân loại (bỏ danh mục)</option>
                  {editCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="text-[13.5px] font-semibold text-[#4E4557]">Nơi chi / Đối tác</span>
                <input
                  type="text"
                  className="bb-input"
                  value={editMerchant}
                  onChange={(e) => setEditMerchant(e.target.value)}
                  maxLength={160}
                  disabled={savingEdit}
                />
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="text-[13.5px] font-semibold text-[#4E4557]">
                  Thời gian phát sinh (UTC+7)
                </span>
                <input
                  type="datetime-local"
                  className="bb-input bb-num"
                  value={editOccurredAt}
                  onChange={(e) => setEditOccurredAt(e.target.value)}
                  disabled={savingEdit}
                  required
                />
              </label>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1.5">
                  <span className="text-[13.5px] font-semibold text-[#4E4557]">Ngân hàng nhận</span>
                  <input
                    type="text"
                    className="bb-input"
                    value={editCounterpartyBank}
                    onChange={(e) => setEditCounterpartyBank(e.target.value)}
                    placeholder="TCB, VCB, MB..."
                    maxLength={32}
                    disabled={savingEdit}
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="text-[13.5px] font-semibold text-[#4E4557]">
                    Số tài khoản nhận (đầy đủ)
                  </span>
                  <input
                    type="text"
                    className="bb-input bb-num font-semibold"
                    value={editCounterpartyAccount}
                    onChange={(e) => setEditCounterpartyAccount(e.target.value)}
                    placeholder="19036868123456"
                    maxLength={40}
                    disabled={savingEdit}
                  />
                </label>
              </div>

              <label className="flex flex-col gap-1.5">
                <span className="text-[13.5px] font-semibold text-[#4E4557]">Ghi chú</span>
                <input
                  type="text"
                  className="bb-input"
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  maxLength={500}
                  disabled={savingEdit}
                />
              </label>

              <div className="flex flex-col gap-2 pt-1">
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="bb-btn-primary min-h-[44px] w-full px-4 py-2.5 text-[14.5px]"
                >
                  <CheckIcon size={16} />
                  <span>
                    {savingEdit
                      ? 'Đang lưu...'
                      : selectedTx.status === 'draft_ai'
                        ? 'Lưu & Xác nhận vào sổ'
                        : 'Lưu thay đổi'}
                  </span>
                </button>

                {selectedTx.status === 'draft_ai' && (
                  <button
                    type="button"
                    disabled={savingEdit}
                    onClick={() => void submitEdit(false)}
                    className="bb-btn-secondary min-h-[40px] w-full px-4 py-2 text-[13.5px]"
                  >
                    Chỉ lưu sửa (giữ trạng thái nháp)
                  </button>
                )}

                <div className="mt-1 border-t border-[#EAE2D6] pt-3">
                  {confirmingDelete ? (
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        disabled={savingEdit}
                        onClick={() => void handleDeleteSelected()}
                        className="bb-btn-danger min-h-[40px] flex-1 px-3.5 py-2 text-[13.5px]"
                      >
                        <TrashIcon size={15} />
                        <span>Xác nhận xóa</span>
                      </button>
                      <button
                        type="button"
                        disabled={savingEdit}
                        onClick={() => setConfirmingDelete(false)}
                        className="bb-btn-secondary min-h-[40px] px-3.5 py-2 text-[13.5px]"
                      >
                        Hủy
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={savingEdit}
                      onClick={() => setConfirmingDelete(true)}
                      className="bb-btn-danger min-h-[40px] w-full px-4 py-2 text-[13.5px]"
                    >
                      <TrashIcon size={15} />
                      <span>Xóa giao dịch ({formatVnd(selectedTx.amountVnd)})</span>
                    </button>
                  )}
                </div>
              </div>
            </form>
          </aside>
        )}
      </div>
    </div>
  );
}
