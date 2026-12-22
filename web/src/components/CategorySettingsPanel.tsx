import { useRef, useState, type FormEvent } from 'react';
import { ApiError, createCategory, deleteCategory, updateCategory } from '../lib/api';
import type { Category, TransactionType } from '../types/api';
import { CheckIcon, EditIcon, LedgerIcon, PlusIcon, TrashIcon } from './Icons';
import { SettingsGroup } from './SettingsLayout';

const COLORS = [
  ['#C23C26', 'Đỏ gạch'], ['#D97706', 'Cam'], ['#0F766E', 'Xanh ngọc'],
  ['#2F52C4', 'Xanh lam'], ['#7A5C9A', 'Tím'], ['#B8264A', 'Hồng'],
  ['#0D6B4A', 'Xanh lá'], ['#475569', 'Xám'],
];
const EMPTY = { name: '', color: '#0F766E' };
const TYPES = ['expense', 'income'] as const;

interface CategorySettingsProps {
  categories: Category[];
  onCategoriesChange: () => Promise<void>;
  onNotify: (kind: 'success' | 'info', message: string) => void;
}

export function CategorySettingsPanel({ categories, onCategoriesChange, onNotify }: CategorySettingsProps) {
  const [type, setType] = useState<TransactionType>('expense');
  const [drafts, setDrafts] = useState({ expense: EMPTY, income: EMPTY });
  const [editing, setEditing] = useState<Category | null>(null);
  const [removing, setRemoving] = useState<Category | null>(null);
  const [moreColors, setMoreColors] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  const groups = {
    expense: categories.filter(category => category.type === 'expense'),
    income: categories.filter(category => category.type === 'income'),
  };
  const visible = groups[type];
  const kind = type === 'expense' ? 'chi' : 'thu';
  const { name, color } = editing ?? drafts[type];
  const selected = COLORS.findIndex(([hex]) => hex === color);
  const palette = moreColors ? COLORS : [...COLORS.slice(0, 4), COLORS[selected > 4 ? selected : 4]];

  function change(values: Partial<typeof EMPTY>) {
    if (editing) setEditing({ ...editing, ...values });
    else setDrafts({ ...drafts, [type]: { ...drafts[type], ...values } });
    setError('');
  }

  function resetEditor() {
    setEditing(null);
    setMoreColors(false);
    setError('');
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Vui lòng nhập tên danh mục.');
      input.current?.focus();
      return;
    }

    setBusy(true);
    setError('');
    try {
      const values = { name: trimmed, color };
      if (editing) {
        await updateCategory(editing.id, values);
      } else {
        await createCategory({ ...values, type, icon: '' });
        setDrafts({ ...drafts, [type]: EMPTY });
      }
      resetEditor();
      await onCategoriesChange();
      onNotify('success', `Đã ${editing ? 'cập nhật' : 'thêm'} danh mục "${trimmed}".`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không thể lưu danh mục.');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!removing) return;
    setBusy(true);
    setError('');
    try {
      await deleteCategory(removing.id);
      if (editing?.id === removing.id) resetEditor();
      await onCategoriesChange();
      dialog.current?.close();
      onNotify('info', `Đã xóa danh mục "${removing.name}". Giao dịch cũ chuyển về Chưa phân loại.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không thể xóa danh mục.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsGroup title="Danh mục cá nhân" value={categories.length + ' danh mục'} icon={<LedgerIcon />}>
      <div className="category-tabs" role="group" aria-label="Loại danh mục">
        {TYPES.map(key => (
          <button key={key} type="button" aria-pressed={key === type} disabled={busy}
            onClick={() => {
              if (key === type) return;
              resetEditor();
              setType(key);
            }}>
            {key === 'expense' ? 'Chi' : 'Thu'}
            <span>{groups[key].length}</span>
          </button>
        ))}
      </div>
      <div className="category-layout">
        <form onSubmit={save} noValidate>
          {editing && <h3>Sửa danh mục {kind}</h3>}
          <label className="category-name">
            Tên danh mục
            <span className="relative block">
              <span className="category-dot" style={{ backgroundColor: color }} />
              <input ref={input} className="bb-input" aria-label={editing ? 'Sửa tên danh mục' : 'Tên danh mục mới'}
                placeholder={type === 'expense' ? 'Ví dụ như Cà phê' : 'Ví dụ như Thưởng dự án'}
                value={name} onChange={e => change({ name: e.target.value })}
                maxLength={60} required disabled={busy} />
            </span>
          </label>
          <div className="category-colors" role="group" aria-label="Màu danh mục">
            {palette.map(([hex, label], index) => (
              <button key={hex} type="button" disabled={busy}
                className={index >= 5 ? 'order-last' : ''} aria-label={`Chọn màu ${label}`} title={label}
                aria-pressed={color === hex} onClick={() => change({ color: hex })}>
                <span style={{ backgroundColor: hex, outlineColor: hex }}>
                  {color === hex && <CheckIcon />}
                </span>
              </button>
            ))}
            <label className="category-custom" data-selected={selected < 0} title="Màu tùy chỉnh">
              <span style={{ backgroundColor: selected < 0 ? color : undefined }} />
              <input type="color" aria-label="Chọn màu tùy chỉnh" value={color} disabled={busy}
                onChange={e => change({ color: e.target.value.toUpperCase() })} />
            </label>
            <button type="button" aria-label="Thêm màu" aria-expanded={moreColors} disabled={busy}
              onClick={() => setMoreColors(!moreColors)}>
              <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
                <path d="M3 10h.1M10 10h.1M17 10h.1" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
              </svg>
            </button>
          </div>
          {error && !removing && <p role="alert" className="mb-2 text-[14px] text-expense">{error}</p>}
          <div className="flex gap-2">
            {editing && (
              <button type="button" className="bb-btn-secondary px-4" disabled={busy} onClick={resetEditor}>Hủy</button>
            )}
            <button type="submit" disabled={busy} className="bb-btn-primary min-h-[46px] flex-1 text-[14px]">
              {editing ? <CheckIcon /> : <PlusIcon />}
              {busy && !removing ? 'Đang lưu…' : editing ? 'Lưu thay đổi' : `Thêm danh mục ${kind}`}
            </button>
          </div>
        </form>

        <section>
          <h3>Danh mục {kind}</h3>
          {visible.length === 0 && <p className="py-4 text-center text-muted">Chưa có danh mục {kind} nào.</p>}
          <ul>
            {visible.map(category => (
              <li key={category.id}>
                <span className="category-dot" style={{ backgroundColor: category.color || '#8C7AA3' }} />
                <strong>{category.name}</strong>
                <button type="button" className="bb-btn-ghost" disabled={busy} aria-label={`Sửa danh mục ${category.name}`}
                  onClick={() => {
                    setError('');
                    setMoreColors(false);
                    setEditing({ ...category, color: category.color || '#8C7AA3' });
                    input.current?.focus();
                  }}>
                  <EditIcon size={18} />
                </button>
                <button type="button" className="bb-btn-ghost" disabled={busy} aria-label={`Xóa danh mục ${category.name}`}
                  onClick={() => {
                    setError('');
                    setRemoving(category);
                    dialog.current?.showModal();
                  }}>
                  <TrashIcon size={18} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <dialog ref={dialog} className="category-delete" aria-labelledby="category-delete-title"
        onCancel={e => { if (busy) e.preventDefault(); }}
        onClose={() => { setRemoving(null); setError(''); }}>
        <h2 id="category-delete-title">Xóa “{removing?.name}”?</h2>
        <p className="mt-2 text-muted">Các giao dịch cũ sẽ chuyển sang “Chưa phân loại”.</p>
        {error && <p role="alert" className="mt-2 text-expense">{error}</p>}
        <div className="mt-5 flex gap-3">
          <button type="button" disabled={busy} className="bb-btn-secondary min-h-[44px] px-5"
            onClick={() => dialog.current?.close()}>Hủy</button>
          <button type="button" disabled={busy} className="bb-btn-danger flex-1" onClick={remove}>
            {busy ? 'Đang xóa…' : 'Xóa ngay'}
          </button>
        </div>
      </dialog>
    </SettingsGroup>
  );
}
