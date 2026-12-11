import {
  useEffect,
  useState,
  type FormEvent,
  type InputHTMLAttributes,
} from 'react';
import {
  ApiError,
  createDeposit,
  decideDeposit,
  listDeposits,
} from '../lib/api';
import {
  activeDepositPrincipal,
  depositDay,
  estimatedInterest,
  maxVnd,
  type Decision,
  type Deposit,
} from '../lib/deposits';
import { syncDepositReminders } from '../lib/depositReminders';
import { isNativeAndroid } from '../lib/mobile';
import { formatVnd, formatVndInput } from '../lib/format';
import { PlusIcon } from '../components/Icons';

const options: Record<Decision, string> = {
  compound: 'Gửi tiếp cả gốc và lãi',
  principal: 'Gửi tiếp tiền gốc',
  close: 'Rút toàn bộ',
};
const panel = 'rounded-[24px] bg-white p-5 shadow-sm';
const button = 'bb-btn-secondary min-h-[44px] px-4';
const dateLabel = (s: string) => s.split('-').reverse().join('/');
function Field({
  label,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <label className="grid min-w-0 gap-1 text-sm font-semibold">
      {label}
      <input required className="bb-input w-full min-w-0" {...props} />
    </label>
  );
}
function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-3 py-1">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function MoneyField({ label, digits, onChange, allowZero = false }: {
  label: string;
  digits: string;
  onChange: (digits: string) => void;
  allowZero?: boolean;
}) {
  const invalid = digits !== '' && (Number(digits) > maxVnd || (!allowZero && digits === '0'));
  return (
    <label className="grid min-w-0 gap-1 text-sm font-semibold">
      {label}
      <input
        required
        className="bb-input w-full min-w-0"
        type="text"
        inputMode="numeric"
        value={formatVndInput(digits)}
        ref={input => { input?.setCustomValidity(invalid ? `Nhập từ ${allowZero ? 0 : 1} đến ${formatVnd(maxVnd)}.` : ''); }}
        onPaste={event => {
          const text = event.clipboardData.getData('text').trim();
          if (!/^(?:\d+|\d{1,3}([., ])\d{3}(?:\1\d{3})*)$/.test(text)) event.preventDefault();
        }}
        onKeyDown={event => {
          const input = event.currentTarget;
          const pos = input.selectionStart;
          if (pos === null || pos !== input.selectionEnd) return;
          if (event.key === 'Backspace' && input.value[pos - 1] === '.') input.setSelectionRange(pos - 1, pos - 1);
          if (event.key === 'Delete' && input.value[pos] === '.') input.setSelectionRange(pos + 1, pos + 1);
        }}
        onChange={event => {
          const input = event.currentTarget;
          if (/[^\d.,\s]/.test(input.value)) return;
          const rightDigits = input.value.slice(input.selectionStart ?? input.value.length).replace(/\D/g, '').length;
          const next = input.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
          const formatted = formatVndInput(next);
          input.value = formatted;
          let caret = formatted.length;
          for (let remaining = rightDigits; remaining > 0 && caret > 0;) {
            if (formatted[--caret] !== '.') remaining--;
          }
          input.setSelectionRange(caret, caret);
          onChange(next);
        }}
      />
    </label>
  );
}
function TermForm({
  book,
  save,
  cancel,
}: {
  book?: Deposit;
  save: () => void;
  cancel: () => void;
}) {
  const today = depositDay();
  const [bank, setBank] = useState(book?.bank ?? '');
  const [principal, setPrincipal] = useState('');
  const [rate, setRate] = useState(book ? String(book.rateBps / 100) : '');
  const [start, setStart] = useState(today);
  const [maturity, setMaturity] = useState(
    book
      ? new Date(
          Date.parse(today) +
            Date.parse(book.maturity) -
            Date.parse(book.start),
        )
          .toISOString()
          .slice(0, 10)
      : '',
  );
  const [actual, setActual] = useState(
    book ? String(estimatedInterest(book)) : '',
  );
  const [choice, setChoice] = useState<Decision | ''>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const rolling = !!book && !!choice && choice !== 'close';
  const nextPrincipal = book
    ? book.principal + (choice === 'compound' ? Number(actual) : 0)
    : Number(principal);
  const term = {
    bank: bank.trim(),
    principal: nextPrincipal,
    rateBps: Math.round(Number(rate) * 100),
    start,
    maturity,
  };
  const interest = estimatedInterest(term);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || (book && !choice)) return;
    setBusy(true);
    setError('');
    try {
      if (book && choice)
        await decideDeposit(book.id, {
          choice,
          actual: Number(actual),
          ...(rolling ? { rateBps: term.rateBps, maturity } : {}),
        });
      else await createDeposit(term);
      save();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        save();
        return;
      }
      setError(
        err instanceof ApiError && err.status === 400
          ? 'Kiểm tra số tiền, lãi suất và thời hạn (tối đa 50 năm).'
          : 'Chưa xác nhận được kết quả. Về danh sách để kiểm tra trước khi thử lại.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className={panel} onSubmit={submit}>
      <fieldset disabled={busy} className="grid gap-3">
        <h2 className="font-display text-xl font-bold">
          {book ? 'Xử lý sổ đến hạn' : 'Mở sổ tiền gửi'}
        </h2>
        {book ? (
          <>
            {(Object.keys(options) as Decision[]).map((key) => (
              <label
                key={key}
                className="flex min-h-[44px] items-center gap-3 rounded-xl border border-[#DDD2C3] px-3 py-2 has-checked:bg-[#F6E3DC]"
              >
                <input
                  type="radio"
                  required
                  name="decision"
                  checked={choice === key}
                  onChange={() => setChoice(key)}
                />
                {options[key]}
              </label>
            ))}
            {choice && (
              <MoneyField
                label="Lãi thực tế ngân hàng trả (₫)"
                allowZero
                digits={actual}
                onChange={setActual}
              />
            )}
          </>
        ) : (
          <>
            <Field
              label="Tên ngân hàng"
              maxLength={120}
              value={bank}
              onChange={(e) => setBank(e.target.value)}
            />
            <MoneyField
              label="Tiền gốc (₫)"
              digits={principal}
              onChange={setPrincipal}
            />
          </>
        )}
        {(!book || rolling) && (
          <>
            {rolling && (
              <Row label="Tiền gốc kỳ mới" value={formatVnd(nextPrincipal)} />
            )}
            <Field
              label="Lãi suất (%/năm)"
              type="number"
              min="0"
              max="100"
              step="0.01"
              value={rate}
              onChange={(e) => setRate(e.target.value)}
            />
            {!book && (
              <Field
                label="Ngày gửi"
                type="date"
                value={start}
                onChange={(e) => setStart(e.target.value)}
              />
            )}
            <Field
              label={rolling ? 'Đáo hạn kỳ mới' : 'Ngày đáo hạn'}
              type="date"
              min={
                start
                  ? new Date(Date.parse(start) + 86400000)
                      .toISOString()
                      .slice(0, 10)
                  : undefined
              }
              value={maturity}
              onChange={(e) => setMaturity(e.target.value)}
            />
            {nextPrincipal > 0 && rate !== '' && maturity > start && (
              <div className="rounded-xl bg-[#E2F0E8] p-3">
                <Row label="Lãi dự kiến" value={formatVnd(interest)} />
                <Row
                  label="Tổng cuối kỳ"
                  value={formatVnd(nextPrincipal + interest)}
                />
                <small>Lãi đơn theo số ngày gửi thực tế / 365.</small>
              </div>
            )}
          </>
        )}
        {book && choice && (
          <Row
            label="Tiền nhận về"
            value={formatVnd(
              choice === 'compound'
                ? 0
                : Number(actual) + (choice === 'close' ? book.principal : 0),
            )}
          />
        )}
        {error && <p role="alert">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button
            className="bb-btn-primary min-h-[44px] px-4"
            disabled={busy || (!!book && !choice)}
          >
            {busy
              ? 'Đang lưu…'
              : !book
                ? 'Lưu sổ'
                : choice === 'close'
                  ? 'Xác nhận tất toán'
                  : 'Xác nhận gửi tiếp'}
          </button>
          <button type="button" className={button} onClick={cancel}>
            {book ? 'Để sau' : 'Hủy'}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
export function DepositsPage({
  owner,
  initial,
}: {
  owner: string;
  initial: string;
}) {
  const [view, setView] = useState(initial);
  const [books, setBooks] = useState<Deposit[]>([]);
  const [revision, refresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [today, setToday] = useState(depositDay);
  const [reminder, setReminder] = useState('');
  useEffect(() => {
    const tick = window.setInterval(() => setToday(depositDay()), 30000);
    return () => window.clearInterval(tick);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    listDeposits(controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) setBooks(rows);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError('Không tải được danh sách sổ.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [revision]);
  async function reminders(ask: boolean) {
    try {
      const ok = await syncDepositReminders(owner, ask);
      setReminder(
        ok
          ? 'Đã đồng bộ lịch nhắc đáo hạn.'
          : 'Hãy cho phép BillBox gửi thông báo trong cài đặt Android.',
      );
    } catch {
      setReminder('Chưa đồng bộ được lịch nhắc. Vui lòng thử lại.');
    }
  }
  function saved() {
    setNotice('Đã cập nhật sổ tiền gửi.');
    setView('list');
    refresh((n) => n + 1);
    if (isNativeAndroid()) void reminders(true);
  }
  const book = books.find((b) => b.id === view);
  const status = (b: Deposit) =>
    b.decision
      ? b.decision === 'close'
        ? 'Đã tất toán'
        : 'Đã tái tục'
      : b.maturity <= today
        ? 'Đến hạn · Chờ quyết định'
        : 'Đang gửi';
  return (
    <section className="grid min-w-0 gap-4 px-4 py-5 md:px-7">
      {view === 'list' && !loading && !error && <div className="deposit-balance">
        <span>Tiền gốc đang gửi</span>
        <strong>{formatVnd(activeDepositPrincipal(books))}</strong>
        <small>{books.filter(b => !b.decision).length} sổ đang gửi</small>
      </div>}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-xl font-bold">{view === 'list' ? 'Lịch đáo hạn' : 'Sổ tiền gửi'}</h2>
        {view === 'list' ? (
          <button
            className="bb-btn-primary min-h-[44px] px-4 py-2"
            onClick={() => {
              setNotice('');
              setView('new');
            }}
          >
            <PlusIcon size={16} />
            <span>Mở sổ tiền gửi</span>
          </button>
        ) : (
          <button className={button} onClick={() => setView('list')}>
            Danh sách sổ
          </button>
        )}
      </header>
      {notice && <p role="status">{notice}</p>}
      {isNativeAndroid() && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>{reminder || 'Nhắc đáo hạn lúc 09:00 (giờ Việt Nam).'}</span>
          <button className={button} onClick={() => void reminders(true)}>
            Bật / đồng bộ lịch nhắc
          </button>
        </div>
      )}
      {view === 'new' ? (
        <TermForm save={saved} cancel={() => setView('list')} />
      ) : loading ? (
        <p>Đang tải sổ…</p>
      ) : error ? (
        <p role="alert">
          {error}{' '}
          <button className={button} onClick={() => refresh((n) => n + 1)}>
            Thử lại
          </button>
        </p>
      ) : view === 'list' ? (
        <>
          {!books.length && (
            <p>
              Chưa có sổ tiền gửi. Chọn “Mở sổ tiền gửi” để theo dõi kỳ gửi đầu tiên.
            </p>
          )}
          {books.slice().sort((a, b) => a.maturity.localeCompare(b.maturity)).map((b) => (
            <button
              key={b.id}
              className="deposit-row"
              onClick={() => {
                setView(b.id);
                setNotice('');
              }}
            >
              <time dateTime={b.maturity}><b>{Number(b.maturity.slice(8))}</b><small>Thg {Number(b.maturity.slice(5, 7))}</small></time>
              <span className="min-w-0 flex-1">
                <b>{b.bank}</b>
                <small className="block">
                  {(b.rateBps / 100).toLocaleString('vi-VN')}%/năm · {b.maturity.slice(0, 4)} · {status(b)}
                </small>
              </span>
              <strong>{formatVnd(b.principal)} ›</strong>
            </button>
          ))}
        </>
      ) : book ? (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <article className={panel}>
            <span>{status(book)}</span>
            <h2 className="font-display text-xl font-bold">{book.bank}</h2>
            <Row label="Tiền gốc" value={formatVnd(book.principal)} />
            <Row
              label={book.decision ? 'Lãi thực nhận' : 'Lãi dự kiến'}
              value={formatVnd(book.actualInterest ?? estimatedInterest(book))}
            />
            <Row
              label="Tổng cuối kỳ"
              value={formatVnd(
                book.principal +
                  (book.actualInterest ?? estimatedInterest(book)),
              )}
            />
            <Row
              label="Lãi suất năm"
              value={(book.rateBps / 100).toLocaleString('vi-VN') + '%'}
            />
            <Row label="Ngày gửi" value={dateLabel(book.start)} />
            <Row label="Đáo hạn" value={dateLabel(book.maturity)} />
          </article>
          {!book.decision && book.maturity <= today && (
            <TermForm
              key={book.id}
              book={book}
              save={saved}
              cancel={() => setView('list')}
            />
          )}
        </div>
      ) : (
        <p>Sổ này hiện không có trong tài khoản.</p>
      )}
    </section>
  );
}
