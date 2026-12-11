import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  Category,
  DashboardSummaryResponse,
  HealthResponse,
  Transaction,
  User,
} from '../types/api';
import { ApiError, getDashboardSummary, getHealth, listDeposits, listTransactions } from '../lib/api';
import { activeDepositPrincipal } from '../lib/deposits';
import {
  computeSavingsRate,
  formatDateShortVi,
  formatMonthLabelVi,
  formatMonthShortVi,
  formatShortVnd,
  formatSignedNetVnd,
  formatSignedVnd,
  formatVnd,
  getCurrentVietnamMonth,
  shiftMonth,
} from '../lib/format';
import { PiggyBi } from '../components/PiggyBi';
import {
  AlertIcon,
  ArrowRightIcon,
  BankIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  RefreshIcon,
  SettingsShieldIcon,
  SparkReceiptIcon,
} from '../components/Icons';

interface OverviewPageProps {
  user: User;
  categories: Category[];
  health: HealthResponse | null;
  onHealthUpdate: (health: HealthResponse) => void;
  onDraftCountSync: (count: number) => void;
  onOpenReceipts: () => void;
  onOpenLedger: (transactionId?: string) => void;
  onOpenDeposits: () => void;
}

export function OverviewPage({
  user,
  categories,
  health,
  onHealthUpdate,
  onDraftCountSync,
  onOpenReceipts,
  onOpenLedger,
  onOpenDeposits,
}: OverviewPageProps) {
  const [selectedMonth, setSelectedMonth] = useState<string>(() => getCurrentVietnamMonth());
  const [summary, setSummary] = useState<DashboardSummaryResponse | null>(null);
  const [recentTransactions, setRecentTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [chartMonth, setChartMonth] = useState<string | null>(null);
  const [depositBalance, setDepositBalance] = useState<number | 'error' | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setDepositBalance(null);
    listDeposits(controller.signal)
      .then(books => { if (!controller.signal.aborted) setDepositBalance(activeDepositPrincipal(books)); })
      .catch(() => { if (!controller.signal.aborted) setDepositBalance('error'); });
    return () => controller.abort();
  }, [user.id]);

  const loadOverview = useCallback(
    async (month: string, signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const [summaryResp, recentResp, healthResp] = await Promise.all([
          getDashboardSummary(month, signal),
          listTransactions({ limit: 5 }, signal),
          getHealth(signal).catch(() => null),
        ]);
        if (signal?.aborted) return;
        setSummary(summaryResp);
        setChartMonth(null);
        setRecentTransactions(recentResp.transactions);
        onDraftCountSync(summaryResp.draftCount);
        if (healthResp) {
          onHealthUpdate(healthResp);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof ApiError ? err.message : 'Không tải được dữ liệu tổng quan.');
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [onDraftCountSync, onHealthUpdate],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadOverview(selectedMonth, controller.signal);
    return () => controller.abort();
  }, [selectedMonth, loadOverview]);

  const categoryById = useMemo(() => {
    const map = new Map<string, Category>();
    for (const c of categories) {
      map.set(c.id, c);
    }
    return map;
  }, [categories]);

  const savingsRate = summary
    ? computeSavingsRate(summary.confirmedIncomeVnd, summary.confirmedExpenseVnd)
    : 0;
  const draftCount = summary?.draftCount ?? 0;
  const draftTotalVnd = summary?.draftTotalVnd ?? 0;
  const cashflow6m = summary?.cashflow6m ?? [];
  const expenseByCategory = summary?.expenseByCategory ?? [];

  const maxBarVnd = useMemo(() => {
    let maxVal = 1;
    for (const pt of cashflow6m) {
      if (pt.incomeVnd > maxVal) maxVal = pt.incomeVnd;
      if (pt.expenseVnd > maxVal) maxVal = pt.expenseVnd;
    }
    return maxVal;
  }, [cashflow6m]);

  const totalCategoryExpenseVnd = useMemo(
    () => expenseByCategory.reduce((acc, item) => acc + item.totalVnd, 0),
    [expenseByCategory],
  );

  const chartPoint = cashflow6m.find((pt) => pt.month === chartMonth) ?? cashflow6m[cashflow6m.length - 1];
  const currentVnMonth = getCurrentVietnamMonth();
  const isCurrentMonth = selectedMonth === currentVnMonth;

  return (
    <div className="min-w-0">
      {/* Peach Hero Header (rounded bottom 44px on desktop, ink text — never white on peach) */}
      <header className="bb-hero px-4 pt-5 pb-16 md:px-7 md:pt-6 md:pb-[74px]">
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-[22px] font-bold leading-tight tracking-tight text-[#3A3142]">
              Tổng quan tài chính
            </h1>
            <p className="mt-0.5 text-[13.5px] font-medium text-[#4E4557]">
              Không gian riêng của {user.displayName} · Chỉ tính số liệu đã xác nhận
            </p>
          </div>

          {/* Month Selector */}
          <div
            className="inline-flex items-center gap-1 rounded-full bg-[#FFFFFF]/80 p-1 shadow-[0_3px_0_rgba(59,42,74,0.08)]"
            role="group"
            aria-label="Chọn tháng xem báo cáo"
          >
            <button
              type="button"
              onClick={() => setSelectedMonth((m) => shiftMonth(m, -1))}
              aria-label="Tháng trước"
              className="flex h-9 w-9 items-center justify-center rounded-full text-[#3A3142] hover:bg-[#F5F0E8] cursor-pointer"
            >
              <ChevronLeftIcon size={17} />
            </button>
            <span className="bb-num px-2 text-[13.5px] font-bold text-[#3A3142] whitespace-nowrap">
              {formatMonthLabelVi(selectedMonth)}
            </span>
            <button
              type="button"
              onClick={() => setSelectedMonth((m) => shiftMonth(m, 1))}
              aria-label="Tháng sau"
              className="flex h-9 w-9 items-center justify-center rounded-full text-[#3A3142] hover:bg-[#F5F0E8] cursor-pointer"
            >
              <ChevronRightIcon size={17} />
            </button>
            {!isCurrentMonth && (
              <button
                type="button"
                onClick={() => setSelectedMonth(currentVnMonth)}
                className="ml-0.5 rounded-full bg-[#F5F0E8] px-2.5 py-1.5 text-[12px] font-bold text-[#3A3142] hover:bg-[#F6E3DC] cursor-pointer"
              >
                Tháng này
              </button>
            )}
          </div>
        </div>

        {/* Mascot Bi + Speech Bubble */}
        <div className="relative z-10 mt-4 flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:gap-4">
          <PiggyBi mood={draftCount > 0 ? 'hello' : 'happy'} size={108} />
          <div
            role="status"
            className="bb-bubble w-full max-w-[460px] px-4 py-3 text-[15px] font-semibold leading-snug text-[#3A3142]"
          >
            {loading && !summary ? (
              <>Đợi mình một chút nhé, mình đang tổng hợp sổ {formatMonthLabelVi(selectedMonth)} cho bạn...</>
            ) : draftCount > 0 ? (
              <>
                Chào {user.displayName}! {formatMonthLabelVi(selectedMonth)} bạn đang giữ lại{' '}
                <strong className="bb-num font-bold text-[#B0574C]">{savingsRate}%</strong> thu nhập. Hiện có{' '}
                <strong className="bb-num font-bold text-[#B0574C]">{draftCount} giao dịch nháp AI</strong>{' '}
                chờ bạn duyệt 1 chạm đó.
              </>
            ) : (
              <>
                Mọi thứ gọn gàng rồi, {user.displayName}! Không còn nháp AI chờ duyệt;{' '}
                {formatMonthLabelVi(selectedMonth)} bạn đang giữ lại{' '}
                <strong className="bb-num font-bold text-[#B0574C]">{savingsRate}%</strong> thu nhập đã xác
                nhận.
              </>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Overlapping Peach Hero */}
      <div className="relative z-10 -mt-10 flex flex-col gap-5 px-4 pb-6 md:-mt-11 md:px-7 md:pb-8">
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
              onClick={() => void loadOverview(selectedMonth)}
              className="bb-btn-secondary min-h-[38px] px-4 py-1.5 text-[13.5px]"
            >
              <RefreshIcon size={14} />
              <span>Thử lại</span>
            </button>
          </div>
        )}

        {/* Draft AI Work Queue Banner */}
        {draftCount > 0 ? (
          <section
            aria-label="Hàng đợi nháp AI"
            className="bb-card flex flex-wrap items-center justify-between gap-4 px-5 py-4"
          >
            <div className="flex min-w-0 items-start gap-3.5">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-[#F5EAD4] text-[#86592A]">
                <SparkReceiptIcon size={20} />
              </span>
              <div className="min-w-0">
                <h2 className="font-display text-[17px] font-bold leading-snug text-[#3A3142]">
                  {draftCount} giao dịch nháp AI sẵn sàng duyệt 1 chạm
                </h2>
                <p className="mt-0.5 text-[13.5px] text-[#6B6175]">
                  Tổng nháp đang chờ:{' '}
                  <strong className="bb-num font-bold text-[#86592A]">{formatVnd(draftTotalVnd)}</strong> —
                  chưa cộng vào báo cáo cho đến khi bạn xác nhận.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onOpenReceipts}
              className="bb-btn-primary min-h-[44px] w-full px-5 py-2.5 text-[14px] sm:w-auto"
            >
              <span>Mở hàng đợi Duyệt AI</span>
              <ArrowRightIcon size={16} />
            </button>
          </section>
        ) : (
          <section
            aria-label="Trạng thái hàng đợi duyệt"
            className="bb-card flex flex-wrap items-center justify-between gap-4 px-5 py-4"
          >
            <div className="flex min-w-0 items-start gap-3.5">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-[#E2F0E8] text-[#2F7559]">
                <CheckIcon size={20} />
              </span>
              <div className="min-w-0">
                <h2 className="font-display text-[17px] font-bold leading-snug text-[#3A3142]">
                  Hàng đợi Duyệt AI đã sạch
                </h2>
                <p className="mt-0.5 text-[13.5px] text-[#6B6175]">
                  Không còn giao dịch nháp nào chờ xác nhận. Bạn có thể ghi nhanh giao dịch thủ công trong sổ.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onOpenLedger()}
              className="bb-btn-secondary min-h-[44px] w-full px-4 py-2 text-[14px] sm:w-auto"
            >
              <span>Mở Sổ giao dịch</span>
              <ArrowRightIcon size={15} />
            </button>
          </section>
        )}

        {/* 4 KPI Cards (strictly confirmed totals) */}
        <section
          aria-label={`Chỉ số tài chính ${formatMonthLabelVi(selectedMonth)}`}
          className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4"
        >
          <article className="bb-card flex min-w-0 flex-col gap-1.5 p-4 sm:p-5">
            <span className="text-[13.5px] font-semibold text-[#6B6175]">Dòng tiền ròng</span>
            <strong
              className={`bb-kpi-num text-[22px] leading-tight ${
                (summary?.netCashflowVnd ?? 0) >= 0 ? 'text-[#2F7559]' : 'text-[#A8475B]'
              }`}
            >
              {summary ? formatSignedNetVnd(summary.netCashflowVnd) : '—'}
            </strong>
            <span className="text-[13px] text-[#6B6175]">
              {formatMonthLabelVi(selectedMonth)} · Đã xác nhận
            </span>
          </article>

          <article className="bb-card flex min-w-0 flex-col gap-1.5 p-4 sm:p-5">
            <span className="text-[13.5px] font-semibold text-[#6B6175]">Thu đã xác nhận</span>
            <strong className="bb-kpi-num text-[21px] leading-tight text-[#2F7559]">
              {summary ? `+${formatVnd(summary.confirmedIncomeVnd)}` : '—'}
            </strong>
            <span className="text-[13px] text-[#6B6175]">Tổng khoản thu đã chốt</span>
          </article>

          <article className="bb-card flex min-w-0 flex-col gap-1.5 p-4 sm:p-5">
            <span className="text-[13.5px] font-semibold text-[#6B6175]">Chi đã xác nhận</span>
            <strong className="bb-kpi-num text-[21px] leading-tight text-[#A8475B]">
              {summary ? `-${formatVnd(summary.confirmedExpenseVnd)}` : '—'}
            </strong>
            <span className="text-[13px] text-[#6B6175]">
              {draftTotalVnd > 0
                ? `Chưa cộng ${formatVnd(draftTotalVnd)} nháp AI`
                : 'Chỉ tính giao dịch đã xác nhận'}
            </span>
          </article>

          <article className="bb-card flex min-w-0 flex-col gap-1.5 p-4 sm:p-5">
            <span className="text-[13.5px] font-semibold text-[#6B6175]">Tỉ lệ giữ lại</span>
            <strong className="bb-kpi-num text-[21px] leading-tight text-[#3A3142]">
              {summary ? `${savingsRate}%` : '—'}
            </strong>
            <div className="my-1 h-2 w-full overflow-hidden rounded-full bg-[#EAE2D6]" aria-hidden="true">
              <div
                className="h-full rounded-full bg-[#E9B8A6] transition-[width] duration-200"
                style={{ width: `${savingsRate}%` }}
              />
            </div>
            <span className="text-[13px] text-[#6B6175]">
              {(summary?.confirmedIncomeVnd ?? 0) > 0
                ? 'Tính trên thu & chi đã xác nhận'
                : 'Chưa có khoản thu trong tháng'}
            </span>
          </article>
        </section>

        <button
          type="button"
          onClick={onOpenDeposits}
          className="bb-card flex w-full items-center gap-3 p-4 text-left hover:bg-[#F5F0E8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:p-5"
        >
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-[#F6E3DC] text-accent">
            <BankIcon size={22} />
          </span>
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="font-display text-lg font-bold">Tiền gửi ngân hàng</span>
            <span className="text-[13px] text-[#6B6175]">Tiền gốc đang gửi hiện tại</span>
            <strong className="bb-kpi-num text-xl">
              {depositBalance === null ? 'Đang tải…' : depositBalance === 'error' ? 'Chưa tải được số dư' : formatVnd(depositBalance)}
            </strong>
          </span>
          <ChevronRightIcon size={18} />
        </button>

        {/* Charts Row: 6-month Cashflow + Expense by Category */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* 6-month Cashflow Bar Chart */}
          <section className="bb-card flex min-w-0 flex-col gap-4 p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="font-display text-[17.5px] font-bold text-[#3A3142]">
                  Dòng tiền 6 tháng
                </h2>
                <p className="text-[13.5px] text-[#6B6175]">
                  Thu &amp; Chi đã xác nhận đến {formatMonthLabelVi(selectedMonth)}
                </p>
              </div>
              <div className="flex items-center gap-3 text-[13px] font-semibold text-[#4E4557]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-2.5 w-2.5 rounded-xs bg-[#E9B8A6]" />
                  Thu
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-2.5 w-2.5 rounded-xs bg-[#8C7AA3]" />
                  Chi
                </span>
              </div>
            </div>

            <div className="@container min-w-0">
              {chartPoint && (
                <div className="mb-2 rounded-[14px] bg-surface-muted px-3.5 py-2 text-[13px]">
                  <strong>{formatMonthLabelVi(chartPoint.month)}</strong>
                  <dl className="mt-1 grid gap-x-3 gap-y-0.5 @min-[34rem]:grid-cols-3">
                    {[
                      ['Thu', formatSignedNetVnd(chartPoint.incomeVnd), 'text-income'],
                      ['Chi', formatSignedNetVnd(-chartPoint.expenseVnd), 'text-expense'],
                      ['Ròng', formatSignedNetVnd(chartPoint.incomeVnd - chartPoint.expenseVnd), 'text-ink'],
                    ].map(([label, value, color]) => (
                      <div key={label} className="flex justify-between gap-2 @min-[34rem]:flex-col @min-[34rem]:gap-0">
                        <dt className="text-muted">{label}</dt>
                        <dd className={`bb-num whitespace-nowrap font-bold ${color}`}>{value}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}

              {cashflow6m.length === 0 ? (
                <div className="rounded-[16px] bg-[#F5F0E8] px-4 py-8 text-center text-[14px] text-[#6B6175]">
                  {loading ? 'Đang tải biểu đồ dòng tiền...' : 'Chưa có dữ liệu 6 tháng gần nhất.'}
                </div>
              ) : (
                <svg
                  viewBox="0 0 460 196"
                  className="block h-auto w-full"
                  role="group"
                  aria-label="Biểu đồ cột dòng tiền 6 tháng"
                >
                  {[0.25, 0.5, 0.75, 1].map((ratio) => {
                    const y = 152 - ratio * 124;
                    return (
                      <g key={ratio}>
                        <line
                          x1="58"
                          x2="448"
                          y1={y}
                          y2={y}
                          stroke="#EAE2D6"
                          strokeDasharray="3 3"
                        />
                        <text
                          x="50"
                          y={y + 4}
                          textAnchor="end"
                          fill="#4E4557"
                          fontSize="12"
                          fontFamily="'Be Vietnam Pro', system-ui, sans-serif"
                          style={{ fontVariantNumeric: 'tabular-nums' }}
                        >
                          {formatShortVnd(Math.round(maxBarVnd * ratio))}
                        </text>
                      </g>
                    );
                  })}

                  <line x1="58" x2="448" y1="152" y2="152" stroke="#DDD2C3" />

                  {cashflow6m.map((pt, idx) => {
                    const groupX = 70 + idx * 63;
                    const incH =
                      pt.incomeVnd > 0 ? Math.max(4, Math.round((pt.incomeVnd / maxBarVnd) * 124)) : 0;
                    const expH =
                      pt.expenseVnd > 0 ? Math.max(4, Math.round((pt.expenseVnd / maxBarVnd) * 124)) : 0;
                    const active = chartPoint?.month === pt.month;

                    return (
                      <g
                        key={pt.month}
                        className="cursor-pointer"
                        role="button"
                        tabIndex={0}
                        aria-label={formatMonthLabelVi(pt.month)}
                        aria-pressed={active}
                        onMouseEnter={() => setChartMonth(pt.month)}
                        onFocus={() => setChartMonth(pt.month)}
                        onClick={() => setChartMonth(pt.month)}
                        onKeyDown={event => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            setChartMonth(pt.month);
                          }
                        }}
                      >
                        <rect
                          x={groupX - 6}
                          y={16}
                          width={50}
                          height={158}
                          rx={8}
                          fill={active ? 'rgba(255, 225, 216, 0.55)' : 'transparent'}
                        />
                        {incH > 0 ? (
                          <rect
                            x={groupX}
                            y={152 - incH}
                            width={16}
                            height={incH}
                            rx={4}
                            fill="#E9B8A6"
                          />
                        ) : (
                          <rect x={groupX} y={149} width={16} height={3} rx={1.5} fill="#EAE2D6" />
                        )}
                        {expH > 0 ? (
                          <rect
                            x={groupX + 20}
                            y={152 - expH}
                            width={16}
                            height={expH}
                            rx={4}
                            fill="#8C7AA3"
                          />
                        ) : (
                          <rect x={groupX + 20} y={149} width={16} height={3} rx={1.5} fill="#EAE2D6" />
                        )}
                        <text
                          x={groupX + 18}
                          y={173}
                          textAnchor="middle"
                          fill={pt.month === selectedMonth ? '#B0574C' : '#4E4557'}
                          fontSize="12.5"
                          fontWeight={pt.month === selectedMonth ? '700' : '600'}
                          fontFamily="'Be Vietnam Pro', system-ui, sans-serif"
                        >
                          {formatMonthShortVi(pt.month)}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              )}
            </div>
          </section>

          {/* Expense by Category Ranking */}
          <section className="bb-card flex min-w-0 flex-col gap-4 p-5">
            <div>
              <h2 className="font-display text-[17.5px] font-bold text-[#3A3142]">
                Chi tiêu theo danh mục
              </h2>
              <p className="text-[13.5px] text-[#6B6175]">
                {formatMonthLabelVi(selectedMonth)} · Chỉ tính khoản chi đã xác nhận
              </p>
            </div>

            {expenseByCategory.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center rounded-[16px] bg-[#F5F0E8] px-4 py-8 text-center">
                <p className="text-[14px] font-semibold text-[#4E4557]">
                  {loading
                    ? 'Đang tổng hợp danh mục chi tiêu...'
                    : `Chưa có khoản chi đã xác nhận trong ${formatMonthLabelVi(selectedMonth)}.`}
                </p>
                {!loading && (
                  <button
                    type="button"
                    onClick={() => onOpenLedger()}
                    className="bb-btn-secondary mt-3 min-h-[38px] px-4 py-1.5 text-[13.5px]"
                  >
                    Ghi giao dịch đầu tiên
                  </button>
                )}
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {expenseByCategory.map((item) => {
                  const pct =
                    totalCategoryExpenseVnd > 0
                      ? Math.round((item.totalVnd / totalCategoryExpenseVnd) * 100)
                      : 0;
                  const dotColor = item.color || '#8C7AA3';
                  return (
                    <div key={item.categoryId ?? 'uncategorized'} className="flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-2 text-[14px]">
                        <span className="flex min-w-0 items-center gap-2 font-semibold text-[#3A3142]">
                          <span
                            className="inline-block h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: dotColor }}
                            aria-hidden="true"
                          />
                          <span className="truncate">{item.categoryName || 'Chưa phân loại'}</span>
                        </span>
                        <span className="bb-num shrink-0 font-bold text-[#3A3142]">
                          {formatVnd(item.totalVnd)}{' '}
                          <span className="text-[13px] font-medium text-[#6B6175]">({pct}%)</span>
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-[#F5F0E8]" aria-hidden="true">
                        <div
                          className="h-full rounded-full transition-[width] duration-200"
                          style={{
                            width: `${Math.max(4, pct)}%`,
                            backgroundColor: dotColor,
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* 5 Recent Transactions */}
        <section className="bb-card flex min-w-0 flex-col gap-3 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-[17.5px] font-bold text-[#3A3142]">
                5 giao dịch gần nhất
              </h2>
              <p className="text-[13.5px] text-[#6B6175]">
                Chạm một dòng để mở chi tiết trong Sổ giao dịch
              </p>
            </div>
            <button
              type="button"
              onClick={() => onOpenLedger()}
              className="bb-btn-ghost min-h-[38px] px-3 py-1.5 text-[13.5px] text-[#B0574C]"
            >
              <span>Xem toàn bộ sổ</span>
              <ArrowRightIcon size={15} />
            </button>
          </div>

          {recentTransactions.length === 0 ? (
            <div className="rounded-[16px] bg-[#F5F0E8] px-4 py-7 text-center text-[14px] text-[#6B6175]">
              {loading
                ? 'Đang tải giao dịch gần nhất...'
                : 'Chưa có giao dịch nào trong sổ của bạn.'}
            </div>
          ) : (
            <div className="divide-y divide-[#EAE2D6]">
              {recentTransactions.map((tx) => {
                const cat = tx.categoryId ? categoryById.get(tx.categoryId) : undefined;
                return (
                  <button
                    key={tx.id}
                    type="button"
                    onClick={() => onOpenLedger(tx.id)}
                    className="flex min-h-[56px] w-full items-center justify-between gap-3 rounded-[14px] px-2.5 py-2.5 text-left transition hover:bg-[#F5F0E8] cursor-pointer"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className="inline-block h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: cat?.color || '#8C7AA3' }}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <div className="truncate text-[14.5px] font-bold text-[#3A3142]">
                          {tx.merchantOrCounterparty || tx.note || 'Giao dịch không tên'}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[13px] text-[#6B6175]">
                          <span>{cat?.name ?? 'Chưa phân loại'}</span>
                          <span aria-hidden="true">·</span>
                          <span className="bb-num">{formatDateShortVi(tx.occurredAt)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-2.5">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-[12px] font-bold ${
                          tx.status === 'confirmed'
                            ? 'bg-[#E2F0E8] text-[#2F7559]'
                            : 'bg-[#F5EAD4] text-[#86592A]'
                        }`}
                      >
                        {tx.status === 'confirmed' ? 'Đã chốt' : 'Nháp AI'}
                      </span>
                      <strong
                        className={`bb-num text-[14.5px] font-bold whitespace-nowrap ${
                          tx.type === 'income' ? 'text-[#2F7559]' : 'text-[#A8475B]'
                        }`}
                      >
                        {formatSignedVnd(tx.amountVnd, tx.type)}
                      </strong>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Compact Bottom Health Strip */}
        <footer
          aria-label="Trạng thái hệ thống"
          className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 rounded-[18px] bg-[#F5F0E8] px-4 py-3 text-[13px] font-medium text-[#4E4557]"
        >
          <div className="flex items-center gap-2">
            <span
              className={`inline-block h-2 w-2 rounded-full ${
                health?.dbConnected ? 'bg-[#2F7559]' : 'bg-[#86592A]'
              }`}
            />
            <span>
              API {health ? health.status.toUpperCase() : 'Đang kiểm tra'} · Schema{' '}
              <strong className="bb-num font-bold text-[#3A3142]">
                {health?.dbSchema ?? '—'}
              </strong>
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <SettingsShieldIcon size={15} className="text-[#2F7559]" />
            <span>
              {health?.dbConnected ? 'PostgreSQL đã kết nối' : 'DB chưa kết nối'} · Bảo vệ Zero-Peek
            </span>
          </div>
        </footer>
      </div>
    </div>
  );
}
