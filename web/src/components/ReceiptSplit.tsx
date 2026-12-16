import { formatVnd } from '../lib/format';

interface ReceiptSplitProps {
  people: string | null;
  onChange: (people: string | null) => void;
  disabled?: boolean;
  total?: number | null;
}

export function validPeople(people: string | null, total = 1000) {
  if (people === null) return true;
  const count = Number(people);
  return Number.isInteger(count) && count >= 2 && count <= 1000 && count <= total;
}

export function personalAmount(total: number, people: string | null) {
  if (people === null) return total;
  if (!validPeople(people, total)) return null;
  return Math.floor((total - 1) / Number(people)) + 1;
}

export function ReceiptSplit({ people, onChange, disabled, total }: ReceiptSplitProps) {
  const shared = people !== null;
  const amount = total ? personalAmount(total, people) : null;
  return (
    <fieldset disabled={disabled} className="grid min-w-0 gap-2 text-[14px]">
      <legend className="mb-1.5 font-semibold text-ink-2">Cách tính khoản chi</legend>
      <div className="grid grid-cols-2 rounded-full bg-surface-muted p-1">
        {['Tự trả toàn bộ', 'Chia đều'].map((name, i) => (
          <button key={name} type="button" aria-pressed={shared === (i === 1)}
            className="min-h-11 cursor-pointer rounded-full px-2 font-bold text-ink-2 hover:text-accent aria-pressed:bg-sun aria-pressed:text-ink"
            onClick={() => { if (shared !== (i === 1)) onChange(i ? '2' : null); }}>
            {name}
          </button>
        ))}
      </div>
      {shared && <>
        <label className="flex min-w-0 items-center justify-between gap-2 font-semibold">
          Số người (kể cả bạn)
          <input className="bb-input bb-num max-w-24" type="text" inputMode="numeric" maxLength={4}
            value={people} onFocus={e => e.target.select()}
            onChange={e => {
              const raw = e.target.value;
              if (/^\d*$/.test(raw)) onChange(raw);
            }} />
        </label>
        {!validPeople(people, total ?? undefined) && (
          <span role="alert" className="text-expense">Nhập từ 2 đến 1.000 người, mỗi người ít nhất 1 ₫.</span>
        )}
        {total != null && amount !== null && (
          <p className="bb-num rounded-xl bg-accent-soft p-3 font-semibold" aria-live="polite">
            Phần bạn chịu <strong>{formatVnd(amount)}</strong>
            {total % Number(people) !== 0 && <span className="block text-[13px] font-normal">Làm tròn lên đến đồng gần nhất.</span>}
          </p>
        )}
      </>}
    </fieldset>
  );
}
