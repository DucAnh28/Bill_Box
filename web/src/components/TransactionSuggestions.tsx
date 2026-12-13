import { useEffect, useState } from 'react';
import { listTransactionSuggestions, setTransactionPin } from '../lib/api';
import { formatVnd } from '../lib/format';
import type { Category, TransactionSuggestion, TransactionType } from '../types/api';

interface Props {
  type: TransactionType;
  query: string;
  categories: Map<string, Category>;
  disabled: boolean;
  onApply: (item: TransactionSuggestion) => void;
}

export function TransactionSuggestions({ type, query, categories, disabled, onApply }: Props) {
  const [items, setItems] = useState<TransactionSuggestion[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [saving, setSaving] = useState(false);
  const [pinError, setPinError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    setPinError('');
    const timer = window.setTimeout(async () => {
      try {
        const result = await listTransactionSuggestions(type, query, controller.signal);
        if (!controller.signal.aborted) setItems(result.suggestions);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, query ? 220 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [type, query, refresh]);

  async function togglePin(item: TransactionSuggestion) {
    setPinError('');
    setSaving(true);
    try {
      await setTransactionPin(item);
      setRefresh(value => value + 1);
    } catch {
      setPinError('Không lưu được thay đổi. Vui lòng thử lại.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-label="Mẫu giao dịch" aria-busy={loading || saving}
      className="col-span-full min-w-0 text-[13px] text-muted">
      {failed ? (
        <div role="alert" className="flex items-center gap-3">
          Chưa tải được gợi ý.
          <button type="button" className="min-h-[44px] cursor-pointer font-bold text-accent hover:underline"
            onClick={() => setRefresh(value => value + 1)}>Thử lại</button>
        </div>
      ) : loading && !items.length ? (
        <span role="status">Đang tìm mẫu…</span>
      ) : items.length === 0 ? (
        <span>{query ? 'Chưa có mẫu phù hợp.' : 'Các giao dịch nhập tay có tên sẽ được gợi ý ở đây.'}</span>
      ) : (
        <>
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-2">
            <h3 className="font-bold text-ink-2">{query ? 'Gợi ý từ lịch sử' : 'Mẫu thường dùng'}</h3>
            <span>{loading ? 'Đang tìm mẫu…' : 'Số tiền lần gần nhất'}</span>
          </div>
          <ul className="grid gap-1.5 [grid-template-columns:repeat(auto-fill,minmax(min(100%,275px),1fr))]">
            {items.map(item => {
              const name = item.merchantOrCounterparty;
              const category = item.categoryId ? categories.get(item.categoryId) : undefined;
              const pinLabel = item.pinned ? 'Bỏ ghim' : 'Ghim';
              return (
                <li key={name} className={`flex min-w-0 items-center rounded-[14px] ${item.pinned ? 'bg-accent-soft' : 'bg-surface-muted'}`}>
                  <button type="button" disabled={disabled || loading} onClick={() => onApply(item)}
                    className="flex min-h-[52px] min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 rounded-[14px] py-1.5 pl-3 pr-1 text-left text-ink hover:bg-black/5 disabled:opacity-60">
                    <span className="min-w-0">
                      <span className="block truncate text-[15px] font-bold" title={name}>{name}</span>
                      <span className="block truncate text-[12px] font-medium text-ink-2">{category?.name || 'Chưa phân loại'}</span>
                    </span>
                    <span className="bb-num shrink-0 text-[13.5px] font-semibold">{formatVnd(item.amountVnd)}</span>
                  </button>
                  <button type="button" title={pinLabel} aria-label={`${pinLabel} ${name}`}
                    disabled={saving || disabled || loading} onClick={() => void togglePin(item)}
                    className="grid size-[44px] shrink-0 cursor-pointer place-items-center rounded-full text-accent-hover hover:bg-white/70 disabled:opacity-60">
                    <svg width="19" height="19" viewBox="0 0 24 24" fill={item.pinned ? 'currentColor' : 'none'}
                      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="m15 3 6 6-3 1-4 5v4l-9-9h4l5-4zM9.5 14.5 3 21" />
                    </svg>
                  </button>
                </li>
              );
            })}
          </ul>
          {pinError && <p role="alert" className="mt-2 text-expense">{pinError}</p>}
        </>
      )}
    </section>
  );
}
