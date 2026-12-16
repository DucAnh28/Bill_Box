import { useState } from 'react';
import { MAX_RECEIPT_IMAGES } from '../lib/imageCompress';
import { ImageIcon, TrashIcon } from './Icons';

export function SelectedImages({ files, onChange, disabled }: {
  files: File[];
  onChange: (files: File[]) => void;
  disabled: boolean;
}) {
  if (!files.length) return null;
  return (
    <ul aria-label="Ảnh đã chọn" className="grid min-w-0 gap-1.5">
      {files.map((file, index) => (
        <li className="flex min-w-0 items-center gap-2 rounded-xl bg-surface-muted pl-3 text-[14px]" key={index}>
          <span className="shrink-0 font-bold">{index + 1}</span>
          <span className="min-w-0 flex-1 truncate">{file.name}</span>
          <button className="grid h-11 w-11 cursor-pointer place-items-center text-expense" type="button"
            disabled={disabled} aria-label={`Bỏ ảnh ${index + 1}`}
            onClick={() => onChange(files.filter((_, i) => i !== index))}>
            <TrashIcon size={18} />
          </button>
        </li>
      ))}
    </ul>
  );
}

export function TransactionImages({ files, onChange, disabled, existing = 0 }: {
  files: File[];
  onChange: (files: File[]) => void;
  disabled: boolean;
  existing?: number;
}) {
  const [error, setError] = useState(false);
  const count = files.length + existing;
  return (
    <fieldset className="grid min-w-0 gap-2 text-[14px]" disabled={disabled}>
      <legend className="mb-1.5 font-semibold text-ink-2">Ảnh chứng từ · {count}/{MAX_RECEIPT_IMAGES}</legend>
      {count < MAX_RECEIPT_IMAGES && (
        <label className="bb-btn-secondary min-h-11 cursor-pointer gap-2 justify-self-start px-4 has-focus-visible:outline-2">
          <ImageIcon /> Đính kèm ảnh
          <input className="sr-only" type="file" accept="image/png,image/jpeg,image/webp" multiple
            onChange={event => {
              const next = Array.from(event.target.files ?? []);
              event.target.value = '';
              const overflow = count + next.length > MAX_RECEIPT_IMAGES;
              setError(overflow);
              if (!overflow) onChange([...files, ...next]);
            }} />
        </label>
      )}
      {error && <span role="alert" className="text-expense">Mỗi giao dịch tối đa 5 ảnh. Hãy chọn lại.</span>}
      <SelectedImages files={files} disabled={disabled} onChange={next => { onChange(next); setError(false); }} />
    </fieldset>
  );
}
