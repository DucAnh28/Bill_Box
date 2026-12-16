import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import type {
  Category,
  CounterpartyRule,
  ReceiptJob,
  ReceiptJobStatus,
  Transaction,
  TransactionType,
} from '../types/api';
import {
  ApiError,
  deleteTransaction,
  listReceiptJobs,
  listTransactions,
  lookupCounterpartyRule,
  clearFailedJobs,
  retryReceiptJob,
  updateTransaction,
  uploadReceipt,
} from '../lib/api';
import {
  formatCounterpartyAccount,
  formatDateShortVi,
  formatVnd,
  fromVietnamDateTimeLocalValue,
  parsePositiveVndInput,
  toVietnamDateTimeLocalValue,
} from '../lib/format';
import { compressReceiptImages, formatByteSize, MAX_RECEIPT_IMAGES } from '../lib/imageCompress';
import { PiggyBi } from '../components/PiggyBi';
import { ReceiptSplit, personalAmount, validPeople } from '../components/ReceiptSplit';
import { SelectedImages } from '../components/TransactionImages';
import { ReceiptGallery } from '../components/ReceiptImagePreview';
import {
  AlertIcon,
  CameraNoteIcon,
  CheckIcon,
  ClockIcon,
  ImageIcon,
  RefreshIcon,
  TrashIcon,
  UploadIcon,
} from '../components/Icons';

interface ReceiptsPageProps {
  categories: Category[];
  onDraftCountSync: (count: number) => void;
  onNotify: (kind: 'success' | 'error' | 'info', text: string) => void;
  onOpenLedger: () => void;
  incomingFiles?: File[] | null;
  onClearIncomingFiles?: () => void;
  onRequestCameraCapture?: () => Promise<File | null>;
}

interface UploadCompressionSummary {
  filename: string;
  originalBytes: number;
  compressedBytes: number;
}

const JOB_STATUS_META: Record<
  ReceiptJobStatus,
  { label: string; badgeClass: string }
> = {
  pending: {
    label: 'Đang chờ AI',
    badgeClass: 'bg-[#F5EAD4] text-[#86592A]',
  },
  processing: {
    label: 'AI đang đọc',
    badgeClass: 'bg-[#E7ECF6] text-[#45609F]',
  },
  failed: {
    label: 'Thất bại',
    badgeClass: 'bg-[#F7E6EA] text-[#A8475B]',
  },
  succeeded: {
    label: 'Đã tạo nháp',
    badgeClass: 'bg-[#E2F0E8] text-[#2F7559]',
  },
};

export function ReceiptsPage({
  categories,
  onDraftCountSync,
  onNotify,
  onOpenLedger,
  incomingFiles,
  onClearIncomingFiles,
  onRequestCameraCapture,
}: ReceiptsPageProps) {
  const [drafts, setDrafts] = useState<Transaction[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // AI Upload & ReceiptJob queue state
  const [uploadStage, setUploadStage] = useState<'idle' | 'compressing' | 'uploading'>('idle');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSummary, setUploadSummary] = useState<UploadCompressionSummary | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [scanPeople, setScanPeople] = useState<string | null>(null);
  const [draftPeople, setDraftPeople] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [jobs, setJobs] = useState<ReceiptJob[]>([]);
  const [jobsLoading, setJobsLoading] = useState<boolean>(true);
  const [jobsError, setJobsError] = useState<string | null>(null);
  const [receiptsUnavailable, setReceiptsUnavailable] = useState<string | null>(null);
  const [destinationId, setDestinationId] = useState<string>();
  const [aiConfigured, setAIConfigured] = useState(true);
  const [clearingFailed, setClearingFailed] = useState(false);
  const jobsGeneration = useRef(0);
  const [retryingJobId, setRetryingJobId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadingRef = useRef<boolean>(false);
  const lastIncomingFilesRef = useRef<File[] | null>(null);
  const hasInitializedJobsRef = useRef<boolean>(false);
  const knownSucceededJobIdsRef = useRef<Set<string>>(new Set());

  // Form fields for currently selected draft
  const [txType, setTxType] = useState<TransactionType>('expense');
  const [amountInput, setAmountInput] = useState<string>('');
  const [categoryId, setCategoryId] = useState<string>('');
  const [merchant, setMerchant] = useState<string>('');
  const [counterpartyBank, setCounterpartyBank] = useState<string>('');
  const [counterpartyAccount, setCounterpartyAccount] = useState<string>('');
  const [occurredAtLocal, setOccurredAtLocal] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [lookedUpRule, setLookedUpRule] = useState<CounterpartyRule | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const [confirmingDelete, setConfirmingDelete] = useState<boolean>(false);

  const categoryRef = useRef(categoryId);
  categoryRef.current = categoryId;
  const merchantRef = useRef(merchant);
  merchantRef.current = merchant;
  const categoryManualRef = useRef(false);
  const merchantManualRef = useRef(false);
  const bankManualRef = useRef(false);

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

  const loadJobs = useCallback(
    async (options: { signal?: AbortSignal; silent?: boolean } = {}) => {
      const { signal, silent = false } = options;
      if (!silent) {
        setJobsLoading(true);
        setJobsError(null);
      }
      try {
        const generation = jobsGeneration.current;
        const resp = await listReceiptJobs(20, signal);
        if (signal?.aborted || generation !== jobsGeneration.current) return;

        setReceiptsUnavailable(null);
        setJobsError(null);
        setAIConfigured(resp.aiConfigured !== false);
        setDestinationId(resp.aiDestination?.id);
        setJobs(resp.jobs);

        if (!hasInitializedJobsRef.current) {
          const initialSucceeded = new Set<string>();
          for (const job of resp.jobs) {
            if (job.status === 'succeeded') {
              initialSucceeded.add(job.id);
            }
          }
          knownSucceededJobIdsRef.current = initialSucceeded;
          hasInitializedJobsRef.current = true;
        } else {
          let hasNewSucceeded = false;
          for (const job of resp.jobs) {
            if (job.status === 'succeeded' && !knownSucceededJobIdsRef.current.has(job.id)) {
              knownSucceededJobIdsRef.current.add(job.id);
              hasNewSucceeded = true;
            }
          }
          if (hasNewSucceeded) {
            void loadDrafts();
            onNotify('success', 'AI vừa đọc xong biên lai và tạo phiếu nháp mới.');
          }
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (err instanceof ApiError && (err.code === 'receipts_unavailable' || err.status === 503)) {
          setReceiptsUnavailable(err.message);
          setJobsError(null);
        } else if (!silent) {
          setJobsError(
            err instanceof ApiError ? err.message : 'Không tải được danh sách hàng đợi xử lý AI.',
          );
        }
      } finally {
        if (!signal?.aborted && !silent) {
          setJobsLoading(false);
        }
      }
    },
    [loadDrafts, onNotify],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadDrafts(controller.signal);
    void loadJobs({ signal: controller.signal });
    return () => controller.abort();
  }, [loadDrafts, loadJobs]);

  const hasActiveJobs = useMemo(
    () => jobs.some((job) => job.status === 'pending' || job.status === 'processing'),
    [jobs],
  );

  // Poll receipt-jobs every 3000ms ONLY while at least one job is pending or processing.
  useEffect(() => {
    if (!hasActiveJobs || receiptsUnavailable || !aiConfigured) return;

    const controller = new AbortController();
    const timer = window.setInterval(() => {
      void loadJobs({ signal: controller.signal, silent: true });
    }, 3000);

    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [hasActiveJobs, receiptsUnavailable, aiConfigured, loadJobs]);

  const handleUpload = useCallback(
    async (pages: File[], people: string | null) => {
      if (uploadingRef.current || !pages.length || pages.length > MAX_RECEIPT_IMAGES) return;
      if (!validPeople(people)) {
        setUploadError('Kiểm tra lại số người chia hóa đơn.');
        return;
      }
      uploadingRef.current = true;
      setUploadError(null);
      setUploadSummary(null);
      setUploadStage('compressing');

      try {
        const images = await compressReceiptImages(pages);
        const originalBytes = images.reduce((sum, image) => sum + image.originalBytes, 0);
        const compressedBytes = images.reduce((sum, image) => sum + image.compressedBytes, 0);
        setUploadStage('uploading');
        const resp = await uploadReceipt(images, Number(people ?? 1), destinationId);
        jobsGeneration.current++;
        setJobsLoading(false);
        setUploadSummary({ filename: images.length === 1 ? images[0].filename : `${images.length} ảnh · 1 giao dịch`, originalBytes, compressedBytes });
        setFiles([]);
        setScanPeople(null);
        hasInitializedJobsRef.current = true;
        setReceiptsUnavailable(null);
        setJobsError(null);
        setJobs((prev) => [resp.job, ...prev.filter((item) => item.id !== resp.job.id)]);

        if (resp.job.status === 'succeeded') {
          knownSucceededJobIdsRef.current.add(resp.job.id);
          void loadDrafts();
        }

        onNotify(
          'success',
          `Đã gửi ${images.length} ảnh để AI đọc một giao dịch.`,
        );
      } catch (err) {
        setFiles(pages);
        if (err instanceof ApiError && err.code === 'ai_changed') {
          setUploadError(err.message);
          void loadJobs();
        } else if (err instanceof ApiError && err.code === 'ai_unconfigured') {
          setAIConfigured(false);
        } else if (err instanceof ApiError && (err.code === 'receipts_unavailable' || err.status === 503)) {
          setReceiptsUnavailable(err.message);
          setUploadError(null);
          onNotify('info', err.message);
        } else {
          const msg =
            err instanceof Error ? err.message : 'Không thể nén hoặc tải ảnh biên lai lúc này.';
          setUploadError(msg);
          onNotify('error', msg);
        }
      } finally {
        uploadingRef.current = false;
        setUploadStage('idle');
        if (fileInputRef.current) {
          fileInputRef.current.value = '';
        }
      }
    },
    [loadDrafts, loadJobs, onNotify, destinationId],
  );

  function addFiles(incoming: File[]) {
    if (uploadingRef.current || !incoming.length) return;
    setUploadSummary(null);
    if (incoming.length + files.length > MAX_RECEIPT_IMAGES) {
      setUploadError('Mỗi giao dịch tối đa 5 ảnh. Hãy chọn lại hoặc bỏ bớt ảnh.');
      return;
    }
    setUploadError(null);
    setFiles([...files, ...incoming]);
  }

  // Keep single-image Android shares automatic unless a batch is being composed.
  useEffect(() => {
    if (!incomingFiles || lastIncomingFilesRef.current === incomingFiles || uploadStage !== 'idle' || jobsLoading) return;
    lastIncomingFilesRef.current = incomingFiles;
    onClearIncomingFiles?.();
    if (!aiConfigured || jobsError || receiptsUnavailable ||
        incomingFiles.length > 1 || files.length || scanPeople !== null) {
      addFiles(incomingFiles);
    } else {
      void handleUpload(incomingFiles, null);
    }
  }, [incomingFiles, onClearIncomingFiles, handleUpload, uploadStage, files, scanPeople, aiConfigured, jobsLoading, jobsError, receiptsUnavailable]);

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    addFiles(Array.from(event.target.files ?? []));
    event.target.value = '';
  };

  const handleDropZoneDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    addFiles(Array.from(event.dataTransfer.files));
  };

  const handleCameraCapture = async () => {
    if (!onRequestCameraCapture || uploadingRef.current) return;
    try {
      const captured = await onRequestCameraCapture();
      if (captured) {
        addFiles([captured]);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể mở máy ảnh chụp hóa đơn lúc này.';
      setUploadError(msg);
      onNotify('error', msg);
    }
  };

  const handleRetryJob = async (jobId: string) => {
    if (retryingJobId) return;
    setRetryingJobId(jobId);
    try {
      const resp = await retryReceiptJob(jobId, destinationId);
      setJobs((prev) => prev.map((item) => (item.id === resp.job.id ? resp.job : item)));
      onNotify('info', 'Đã đưa biên lai vào hàng đợi AI để thử đọc lại.');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ai_changed') void loadJobs();
      const msg = err instanceof ApiError ? err.message : 'Không thể thử lại tác vụ AI lúc này.';
      onNotify('error', msg);
    } finally {
      setRetryingJobId(null);
    }
  };

  const handleRefreshAll = () => {
    void loadDrafts();
    void loadJobs();
  };

  async function handleClearFailed() {
    if (clearingFailed || retryingJobId || !window.confirm('Dọn tất cả mục lỗi của bạn, kể cả mục cũ? Ảnh của các mục này sẽ bị xóa nếu chưa gắn với giao dịch nào và không còn lượt xử lý nào khác dùng đến.')) return;
    setClearingFailed(true);
    try {
      const { deleted } = await clearFailedJobs();
      jobsGeneration.current++;
      await loadJobs();
      onNotify('success', `Đã dọn ${deleted} mục lỗi.`);
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : 'Không thể dọn mục lỗi.');
    } finally {
      setClearingFailed(false);
    }
  }

  const visibleJobs = jobs.slice(0, 5);
  const activeJobsCount = visibleJobs.filter(
    (job) => job.status === 'pending' || job.status === 'processing',
  ).length;
  const failedJobsCount = visibleJobs.filter((job) => job.status === 'failed').length;

  const activeDraft = useMemo(
    () => drafts.find((t) => t.id === selectedId) ?? drafts[0] ?? null,
    [drafts, selectedId],
  );

  useEffect(() => {
    if (!activeDraft) return;
    setTxType(activeDraft.type);
    setAmountInput(String(activeDraft.receiptTotalVnd ?? activeDraft.amountVnd));
    setDraftPeople(activeDraft.receiptTotalVnd ? String(activeDraft.splitCount) : null);
    setCategoryId(activeDraft.categoryId ?? '');
    setMerchant(activeDraft.merchantOrCounterparty);
    setCounterpartyBank(activeDraft.counterpartyBank ?? '');
    setCounterpartyAccount(activeDraft.counterpartyAccount ?? '');
    setOccurredAtLocal(toVietnamDateTimeLocalValue(activeDraft.occurredAt));
    setNote(activeDraft.note);
    setLookedUpRule(null);
    categoryManualRef.current = false;
    merchantManualRef.current = false;
    bankManualRef.current = false;
    setFormError(null);
    setConfirmingDelete(false);
  }, [activeDraft?.id, activeDraft?.updatedAt]);

  // Lookup counterparty rule when editing or filling STK in the draft review form.
  useEffect(() => {
    if (!activeDraft) {
      setLookedUpRule(null);
      return;
    }
    const cleanAccount = counterpartyAccount.replace(/[\s._-]/g, '');
    if (cleanAccount.length < 4) {
      setLookedUpRule(null);
      return;
    }
    const sameInitialAccount =
      cleanAccount === (activeDraft.counterpartyAccount ?? '').replace(/[\s._-]/g, '');
    if (sameInitialAccount && activeDraft.suggestionSource === 'account_memory') {
      setLookedUpRule(null);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void lookupCounterpartyRule(
        {
          type: txType,
          bank: counterpartyBank.trim(),
          account: cleanAccount,
        },
        controller.signal,
      )
        .then((resp) => {
          if (controller.signal.aborted) return;
          const rule = resp.rule;
          setLookedUpRule(rule);
          if (!rule) return;
          if (!categoryManualRef.current && !categoryRef.current && rule.categoryId) {
            setCategoryId(rule.categoryId);
          }
          if (!merchantManualRef.current && !merchantRef.current.trim() && rule.preferredMerchant) {
            setMerchant(rule.preferredMerchant);
          }
          if (!bankManualRef.current && !counterpartyBank.trim() && rule.counterpartyBank) {
            setCounterpartyBank(rule.counterpartyBank);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setLookedUpRule(null);
          }
        });
    }, 280);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [activeDraft, txType, counterpartyBank, counterpartyAccount]);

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

    const split = txType === 'expense' ? draftPeople : null;
    const share = personalAmount(parsedAmount, split);
    if (share === null) {
      setFormError('Kiểm tra lại số người chia hóa đơn.');
      return;
    }
    setSaving(true);
    try {
      await updateTransaction(activeDraft.id, {
        type: txType,
        amountVnd: share,
        splitCount: activeDraft.attachmentId && (split !== null || activeDraft.receiptTotalVnd) ? Number(split ?? 1) : undefined,
        receiptTotalVnd: split !== null ? parsedAmount : undefined,
        categoryId: categoryId || null,
        merchantOrCounterparty: merchant.trim(),
        counterpartyBank: counterpartyBank.trim(),
        counterpartyAccount: counterpartyAccount.trim(),
        occurredAt: fromVietnamDateTimeLocalValue(occurredAtLocal),
        note: note.trim(),
        status: 'confirmed',
      });

      const remaining = drafts.filter((t) => t.id !== activeDraft.id);
      setDrafts(remaining);
      setSelectedId(remaining[0]?.id ?? '');
      onDraftCountSync(remaining.length);
      if (counterpartyAccount.replace(/[\s._-]/g, '').length >= 4 && remaining.length > 0) {
        void loadDrafts();
      }
      onNotify(
        'success',
        `Đã xác nhận giao dịch ${formatVnd(share)} vào sổ chính thức.`,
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
          <h1 className="font-display text-[22px] font-bold leading-tight text-[#3A3142]">
            Duyệt hóa đơn AI
          </h1>
          <p className="mt-1 text-[14px] text-[#6B6175]">
            Kiểm tra lại thông tin giao dịch nháp và bấm xác nhận 1 chạm để cộng vào báo cáo.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleRefreshAll}
            disabled={loading || jobsLoading}
            className="bb-btn-secondary min-h-[40px] px-3.5 py-2 text-[13.5px]"
          >
            <RefreshIcon size={15} />
            <span>Làm mới</span>
          </button>
        </div>
      </header>

      {/* AI Receipt Upload Card */}
      <section aria-label="Tải ảnh biên lai AI" className="bb-card flex min-w-0 flex-col gap-3.5 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-display text-[18px] font-bold text-[#3A3142]">
              Tải ảnh biên lai AI
            </h2>
            <p className="mt-0.5 text-[13.5px] text-[#6B6175]">
              Chọn từ 1 đến 5 ảnh của cùng một giao dịch. AI sẽ đọc tất cả ảnh và tạo một bản nháp.
            </p>
          </div>
          {activeJobsCount > 0 && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E7ECF6] px-3 py-1 text-[12px] font-bold text-[#45609F]">
              <ClockIcon size={14} />
              <span className="bb-num">{activeJobsCount} đang xử lý</span>
            </span>
          )}
        </div>

        {!aiConfigured && (
          <p role="status" className="rounded-xl bg-draft-soft p-3 text-[14px] text-draft">
            Quản trị viên cần thiết lập <strong>AI đọc hóa đơn</strong> trong Cài đặt. Bạn vẫn có thể ghi và đính kèm ảnh trong Sổ giao dịch.
          </p>
        )}
        {receiptsUnavailable && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-[16px] border border-[#EAE2D6] bg-[#F5F0E8] px-4 py-3 text-[13.5px] font-medium text-[#86592A]"
          >
            <AlertIcon size={17} className="mt-0.5 shrink-0" />
            <div className="min-w-0 flex-1 break-words">
              <p className="font-bold text-[#3A3142]">Dịch vụ đọc hóa đơn AI tạm chưa sẵn sàng</p>
              <p className="mt-0.5 text-[#6B6175]">{receiptsUnavailable}</p>
            </div>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/webp,image/png,image/jpeg"
          onChange={handleFileInputChange}
          className="sr-only"
          aria-label="Chọn tệp ảnh biên lai"
        />

        <div
          onDragOver={(event) => {
            event.preventDefault();
            if (uploadStage === 'idle' && files.length < MAX_RECEIPT_IMAGES) setIsDragging(true);
          }}
          onDragLeave={(event) => {
            event.preventDefault();
            setIsDragging(false);
          }}
          onDrop={handleDropZoneDrop}
          className={`flex flex-col items-center justify-between gap-3 rounded-[18px] border-2 border-dashed p-4 text-center transition sm:flex-row sm:text-left ${
            isDragging
              ? 'border-[#E9B8A6] bg-[#F6E3DC]/55'
              : 'border-[#DDD2C3] bg-[#F5F0E8]/70'
          }`}
        >
          <div className={files.length ? 'hidden' : 'flex min-w-0 items-center gap-3'}>
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#FFFFFF] text-[#B0574C] shadow-[0_3px_0_rgba(59,42,74,0.06)]">
              <UploadIcon size={20} />
            </div>
            <div className="min-w-0">
              <p className="text-[14.5px] font-bold text-[#3A3142]">
                {uploadStage === 'compressing'
                  ? 'Đang tối ưu kích thước ảnh trên thiết bị...'
                  : uploadStage === 'uploading'
                    ? 'Đang gửi ảnh biên lai lên hàng đợi AI...'
                    : 'Kéo thả ảnh hóa đơn vào đây hoặc chọn từ máy'}
              </p>
              <p className="mt-0.5 text-[13px] text-[#6B6175]">
                WebP, PNG, JPEG · Tổng tối đa 10 MB sau nén
              </p>
            </div>
          </div>

          {files.length > 0 && <span className="text-[14px] font-semibold">
            {files.length}/{MAX_RECEIPT_IMAGES} ảnh · Tối đa 10 MB sau nén
          </span>}
          {files.length < MAX_RECEIPT_IMAGES && <div className="flex min-w-0 flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              disabled={uploadStage !== 'idle'}
              onClick={() => fileInputRef.current?.click()}
              className="bb-btn-primary min-h-11 px-4 py-2 text-[14px]"
            >
              <UploadIcon size={16} />
              <span>
                {uploadStage === 'compressing'
                  ? 'Đang nén ảnh...'
                  : uploadStage === 'uploading'
                    ? 'Đang tải lên...'
                    : files.length ? 'Thêm ảnh' : 'Chọn ảnh biên lai'}
              </span>
            </button>

            {onRequestCameraCapture && (
              <button
                type="button"
                disabled={uploadStage !== 'idle'}
                onClick={() => void handleCameraCapture()}
                className="bb-btn-secondary min-h-11 px-4 py-2 text-[14px]"
              >
                <CameraNoteIcon size={16} />
                <span>Chụp hóa đơn</span>
              </button>
            )}
          </div>}
        </div>

        <SelectedImages files={files} disabled={uploadStage !== 'idle'}
          onChange={next => { setFiles(next); setUploadError(null); }} />
        <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
          <ReceiptSplit people={scanPeople} onChange={setScanPeople} disabled={uploadStage !== 'idle'} />
          {files.length > 0 && (
            <button type="button" className="bb-btn-primary min-h-12 px-5 text-[15px] sm:justify-self-end"
              onClick={() => void handleUpload(files, scanPeople)}
              disabled={!aiConfigured || jobsLoading || uploadStage !== 'idle' || !validPeople(scanPeople)}>
              {uploadStage === 'idle' ? `Quét ${files.length} ảnh cho 1 giao dịch` : 'Đang gửi ảnh…'}
            </button>
          )}
        </div>

        {uploadSummary && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] bg-[#F5F0E8] px-3.5 py-2.5 text-[13px] text-[#4E4557]">
            <span className="inline-flex min-w-0 items-center gap-2 font-semibold">
              <ImageIcon size={15} className="shrink-0 text-[#B0574C]" />
              <span className="truncate">{uploadSummary.filename}</span>
            </span>
            <span className="bb-num shrink-0 font-bold text-[#2F7559]">
              {formatByteSize(uploadSummary.originalBytes)} →{' '}
              {formatByteSize(uploadSummary.compressedBytes)}
            </span>
          </div>
        )}

        {uploadError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[14px] bg-[#F7E6EA] px-3.5 py-3 text-[13.5px] font-semibold text-[#A8475B]"
          >
            <AlertIcon size={17} className="mt-0.5 shrink-0" />
            <span className="min-w-0 break-words">{uploadError}</span>
          </div>
        )}
      </section>

      {/* AI Processing Queue (receipt-jobs) */}
      {!receiptsUnavailable && (jobsError || visibleJobs.length > 0) && (
        <section
          aria-label="Hàng đợi xử lý AI"
          className="bb-card flex min-w-0 flex-col gap-3 p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-[17.5px] font-bold text-[#3A3142]">
                Hàng đợi xử lý AI
              </h2>
              {hasActiveJobs && (
                <span className="inline-flex items-center rounded-full bg-[#E7ECF6] px-2.5 py-0.5 text-[12px] font-bold text-[#45609F]">
                  Tự cập nhật mỗi 3 giây
                </span>
              )}
              {failedJobsCount > 0 && (
                <span className="bb-num inline-flex items-center rounded-full bg-[#F7E6EA] px-2.5 py-0.5 text-[12px] font-bold text-[#A8475B]">
                  {failedJobsCount} lỗi
                </span>
              )}
            </div>
            <button type="button" className="bb-btn-secondary min-h-[44px] px-3" disabled={clearingFailed || retryingJobId !== null} onClick={() => void handleClearFailed()}>
              {clearingFailed ? 'Đang dọn…' : 'Dọn mục lỗi'}
            </button>
            <span className="bb-num text-[12.5px] font-medium text-[#6B6175]">
              Hiển thị {visibleJobs.length} tác vụ gần đây
            </span>
          </div>

          {jobsError && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] bg-[#F7E6EA] px-3.5 py-2.5 text-[13.5px] font-semibold text-[#A8475B]"
            >
              <span className="min-w-0 flex-1 break-words">{jobsError}</span>
              <button
                type="button"
                onClick={() => void loadJobs()}
                className="bb-btn-secondary min-h-[36px] px-3 py-1 text-[13px]"
              >
                Tải lại
              </button>
            </div>
          )}

          {visibleJobs.length > 0 && (
            <ul className="flex flex-col gap-2">
              {visibleJobs.map((job) => {
                const statusMeta = JOB_STATUS_META[job.status];
                const canRetry = job.status === 'failed' && job.attempts < 3;
                const isRetrying = retryingJobId === job.id;

                return (
                  <li
                    key={job.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-[16px] border border-[#EAE2D6] bg-[#FAF7F2]/60 px-3.5 py-3"
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-[12px] font-bold ${statusMeta.badgeClass}`}
                        >
                          {statusMeta.label}
                        </span>
                        {job.splitCount && job.splitCount > 1 && <span className="text-[13px] font-semibold">Chia {job.splitCount} người</span>}
                        <span className="bb-num text-[12.5px] font-semibold text-[#6B6175]">
                          Lần thử {job.attempts}/3
                        </span>
                        <span aria-hidden="true" className="text-[#DDD2C3]">
                          ·
                        </span>
                        <span className="bb-num text-[12.5px] text-[#6B6175]">
                          {formatDateShortVi(job.updatedAt || job.createdAt)}
                        </span>
                      </div>

                      {job.status === 'failed' && (
                        <p className="break-words text-[13px] font-medium text-[#A8475B]">
                          {job.errorMessage || 'AI chưa trích xuất được nội dung từ ảnh biên lai này.'}
                        </p>
                      )}
                    </div>

                    {job.status === 'failed' && (
                      <div className="shrink-0">
                        {canRetry ? (
                          <button
                            type="button"
                            disabled={!aiConfigured || clearingFailed || retryingJobId !== null}
                            onClick={() => void handleRetryJob(job.id)}
                            className="bb-btn-secondary min-h-[38px] px-3.5 py-1.5 text-[13px]"
                          >
                            <RefreshIcon size={14} />
                            <span>{isRetrying ? 'Đang gửi lại...' : 'Thử lại'}</span>
                          </button>
                        ) : (
                          <span className="inline-flex rounded-full bg-[#F5F0E8] px-2.5 py-1 text-[12px] font-semibold text-[#6B6175]">
                            Đã hết 3 lần thử
                          </span>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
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
            onClick={() => void loadDrafts()}
            className="bb-btn-secondary min-h-[38px] px-4 py-1.5 text-[13.5px]"
          >
            Thử lại
          </button>
        </div>
      )}

      {/* Body: Loading / Empty (Bi Sleep) / 2-Column Split */}
      {loading && drafts.length === 0 ? (
        <section className="bb-card p-8 text-center text-[14.5px] font-medium text-[#6B6175]">
          Đang tải hàng đợi nháp AI...
        </section>
      ) : drafts.length === 0 ? (
        <section className="bb-card flex flex-col items-center gap-3 px-6 py-10 text-center">
          <PiggyBi mood="sleep" size={124} />
          <h2 className="font-display mt-1 text-[20px] font-bold text-[#3A3142]">
            Hàng đợi Duyệt AI đang trống
          </h2>
          <p className="max-w-[440px] text-[14.5px] text-[#6B6175]">
            Mình đang nghỉ ngơi một chút vì không còn giao dịch nháp nào chờ duyệt. Hãy tải ảnh biên lai
            ở khung phía trên để AI đọc giúp, hoặc ghi giao dịch thủ công trong Sổ giao dịch.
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
            <div className="flex items-center justify-between px-1 text-[13px] font-semibold text-[#6B6175]">
              <span>
                Đang chờ duyệt:{' '}
                <strong className="bb-num text-[#86592A]">{drafts.length} phiếu</strong>
              </span>
              <span className="inline-flex rounded-full bg-[#F5EAD4] px-2.5 py-0.5 text-[12px] font-bold text-[#86592A]">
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
                    selected ? 'bb-queue-card-selected' : 'hover:bg-[#F5F0E8]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <strong className="truncate text-[15px] font-bold text-[#3A3142]">
                      {tx.merchantOrCounterparty || tx.note || 'Giao dịch nháp AI'}
                    </strong>
                    <span className="shrink-0 rounded-full bg-[#F5EAD4] px-2 py-0.5 text-[12px] font-bold text-[#86592A]">
                      draft_ai
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[13.5px]">
                    <span
                      className={`bb-num font-bold ${
                        tx.type === 'income' ? 'text-[#2F7559]' : 'text-[#A8475B]'
                      }`}
                    >
                      {tx.type === 'income' ? '+' : '-'}
                      {formatVnd(tx.amountVnd)}
                    </span>
                    <span className="bb-num text-[13px] text-[#6B6175]">
                      {formatDateShortVi(tx.occurredAt)}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-1.5 text-[13px] text-[#6B6175]">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className="inline-block h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: cat?.color || '#8C7AA3' }}
                        aria-hidden="true"
                      />
                      <span className="truncate">{cat?.name ?? 'Chưa phân loại'}</span>
                    </div>
                    {tx.suggestionSource === 'account_memory' && (
                      <span className="inline-flex shrink-0 rounded-full bg-[#E2F0E8] px-2 py-0.5 text-[12px] font-bold text-[#2F7559]">
                        Gợi ý từ STK
                      </span>
                    )}
                  </div>

                  {(tx.counterpartyAccount || tx.counterpartyBank) && (
                    <div className="bb-num break-all text-[12.5px] font-semibold text-[#4E4557]">
                      STK: {formatCounterpartyAccount(tx.counterpartyBank, tx.counterpartyAccount)}
                    </div>
                  )}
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
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAE2D6] pb-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex rounded-full bg-[#F5EAD4] px-3 py-1 text-[12px] font-bold text-[#86592A]">
                    draft_ai
                  </span>
                  <span className="text-[13.5px] font-medium text-[#6B6175]">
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
                  className="flex items-start gap-2 rounded-[14px] bg-[#F7E6EA] px-3.5 py-3 text-[13.5px] font-semibold text-[#A8475B]"
                >
                  <AlertIcon size={17} className="mt-0.5 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {activeDraft.suggestionSource === 'account_memory' && (
                <div
                  role="status"
                  className="flex items-start gap-2.5 rounded-[14px] border border-[#C5DFD1] bg-[#E2F0E8]/70 px-3.5 py-2.5 text-[13px] font-semibold text-[#2F7559]"
                >
                  <CheckIcon size={16} className="mt-0.5 shrink-0" />
                  <span className="min-w-0">
                    Đã tự động gợi ý danh mục &amp; tên đối tác từ lần xác nhận gần nhất với STK này.
                  </span>
                </div>
              )}

              <div
                className={
                  activeDraft.attachmentId
                    ? 'grid grid-cols-1 items-start gap-5 2xl:grid-cols-[280px_minmax(0,1fr)]'
                    : ''
                }
              >
                {activeDraft.attachmentId && (
                  <div className="flex min-w-0 flex-col gap-2">
                    <span className="text-[13.5px] font-semibold text-[#4E4557]">
                      Ảnh biên lai gốc
                    </span>
                    <ReceiptGallery
                      key={activeDraft.id}
                      ids={activeDraft.attachmentIds ?? [activeDraft.attachmentId]}
                      alt={`Ảnh biên lai của ${activeDraft.merchantOrCounterparty || 'giao dịch nháp AI'}`}
                    />
                  </div>
                )}

                <form
                  onSubmit={(e) => void handleConfirmDraft(e)}
                  className="flex min-w-0 flex-col gap-4"
                  noValidate
                >
                {/* Segmented Chi / Thu Control */}
                <div
                  role="group"
                  aria-label="Loại giao dịch"
                  className="grid grid-cols-2 rounded-full border border-[#DDD2C3] bg-[#F5F0E8] p-1"
                >
                  <button
                    type="button"
                    onClick={() => handleSwitchType('expense')}
                    className={`min-h-[40px] rounded-full px-4 py-1.5 text-[14px] font-bold transition cursor-pointer ${
                      txType === 'expense'
                        ? 'bg-[#F1D592] text-[#3A3142]'
                        : 'text-[#4E4557] hover:text-[#3A3142]'
                    }`}
                  >
                    Khoản chi
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchType('income')}
                    className={`min-h-[40px] rounded-full px-4 py-1.5 text-[14px] font-bold transition cursor-pointer ${
                      txType === 'income'
                        ? 'bg-[#F1D592] text-[#3A3142]'
                        : 'text-[#4E4557] hover:text-[#3A3142]'
                    }`}
                  >
                    Khoản thu
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[13.5px] font-semibold text-[#4E4557]">
                      {draftPeople !== null && txType === 'expense' ? 'Tổng hóa đơn (VND)' : 'Số tiền (số nguyên VND)'}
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
                    <span className="bb-num text-[12.5px] font-medium text-[#6B6175]">
                      {parsedPreviewAmount !== null
                        ? draftPeople !== null && txType === 'expense'
                          ? formatVnd(parsedPreviewAmount)
                          : `${txType === 'income' ? '+' : '-'}${formatVnd(parsedPreviewAmount)}`
                        : 'Nhập số nguyên dương > 0'}
                    </span>
                  </label>

                  <label className="flex flex-col gap-1.5">
                    <span className="text-[13.5px] font-semibold text-[#4E4557]">Danh mục</span>
                    <select
                      className="bb-input"
                      value={categoryId}
                      onChange={(e) => {
                        categoryManualRef.current = true;
                        setCategoryId(e.target.value);
                      }}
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

                {txType === 'expense' && activeDraft.attachmentId && (
                  <ReceiptSplit people={draftPeople} onChange={setDraftPeople} total={parsedPreviewAmount} disabled={saving} />
                )}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[13.5px] font-semibold text-[#4E4557]">
                      Nơi chi / Đối tác
                    </span>
                    <input
                      type="text"
                      className="bb-input"
                      value={merchant}
                      onChange={(e) => {
                        merchantManualRef.current = true;
                        setMerchant(e.target.value);
                      }}
                      placeholder="Ví dụ: Highlands Coffee, Cơm tấm..."
                      maxLength={160}
                      disabled={saving}
                    />
                  </label>

                  <label className="flex flex-col gap-1.5">
                    <span className="text-[13.5px] font-semibold text-[#4E4557]">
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

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[13.5px] font-semibold text-[#4E4557]">Ngân hàng nhận</span>
                    <input
                      type="text"
                      className="bb-input"
                      value={counterpartyBank}
                      onChange={(e) => {
                        bankManualRef.current = true;
                        setCounterpartyBank(e.target.value);
                      }}
                      placeholder="Ví dụ: TCB, VCB, MB, BIDV..."
                      maxLength={32}
                      disabled={saving}
                    />
                  </label>

                  <label className="flex flex-col gap-1.5">
                    <span className="text-[13.5px] font-semibold text-[#4E4557]">
                      Số tài khoản nhận (đầy đủ)
                    </span>
                    <input
                      type="text"
                      className="bb-input bb-num font-semibold"
                      value={counterpartyAccount}
                      onChange={(e) => setCounterpartyAccount(e.target.value)}
                      placeholder="Ví dụ: 19036868123456"
                      maxLength={40}
                      disabled={saving}
                    />
                  </label>
                </div>

                {counterpartyAccount.trim().length >= 4 && (
                  <p className="-mt-2 text-[12.5px] text-[#6B6175]">
                    Khi xác nhận hoặc sửa lại, BillBox sẽ tự nhớ danh mục &amp; tên đối tác gần nhất và đồng bộ cho các phiếu nháp cùng STK.
                  </p>
                )}

                {lookedUpRule &&
                  ((lookedUpRule.categoryId && categoryId !== lookedUpRule.categoryId) ||
                    (lookedUpRule.preferredMerchant &&
                      merchant.trim() !== lookedUpRule.preferredMerchant)) && (
                    <div
                      role="status"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[#C5DFD1] bg-[#E2F0E8]/70 px-3.5 py-2 text-[13px] font-semibold text-[#2F7559]"
                    >
                      <span className="min-w-0 flex-1">
                        Đã có gợi ý cho STK này:{' '}
                        <strong className="font-bold text-[#3A3142]">
                          {lookedUpRule.preferredMerchant || 'Chưa đặt tên'}
                        </strong>{' '}
                        ·{' '}
                        <strong className="font-bold text-[#3A3142]">
                          {(lookedUpRule.categoryId &&
                            categoryById.get(lookedUpRule.categoryId)?.name) ||
                            'Chưa phân loại'}
                        </strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          if (lookedUpRule.categoryId) setCategoryId(lookedUpRule.categoryId);
                          if (lookedUpRule.preferredMerchant) {
                            setMerchant(lookedUpRule.preferredMerchant);
                          }
                          if (!counterpartyBank.trim() && lookedUpRule.counterpartyBank) {
                            setCounterpartyBank(lookedUpRule.counterpartyBank);
                          }
                        }}
                        className="bb-btn-secondary min-h-[34px] shrink-0 px-3 py-1 text-[12.5px]"
                      >
                        <CheckIcon size={14} />
                        <span>Áp dụng gợi ý STK</span>
                      </button>
                    </div>
                  )}

                <label className="flex flex-col gap-1.5">
                  <span className="text-[13.5px] font-semibold text-[#4E4557]">Ghi chú</span>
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
                  disabled={saving || (txType === 'expense' && !validPeople(draftPeople, parsedPreviewAmount ?? 0))}
                  className="bb-btn-primary mt-1 min-h-[48px] w-full px-5 py-3 text-[15px]"
                >
                  <CheckIcon size={18} />
                  <span>{saving ? 'Đang xác nhận...' : 'Xác nhận vào sổ (1 chạm)'}</span>
                </button>
                </form>
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
