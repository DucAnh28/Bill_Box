import { useCallback, useEffect, useState } from 'react';
import type { HealthResponse } from './types/api';

type NavTab = 'overview' | 'transactions' | 'receipts' | 'settings';

interface NavItem {
  id: NavTab;
  label: string;
  phaseHint: string;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Overview', phaseHint: 'Phase 2 dashboard & monthly cashflow' },
  { id: 'transactions', label: 'Ledger', phaseHint: 'Phase 2 income, expense & categories' },
  { id: 'receipts', label: 'AI Receipts', phaseHint: 'Phase 3 WebP capture & 1-tap draft review' },
  { id: 'settings', label: 'Settings', phaseHint: 'Phase 1/4 account, privacy & daily reminder' },
];

type HealthState =
  | { kind: 'loading' }
  | { kind: 'ok'; data: HealthResponse }
  | { kind: 'error'; message: string };

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [health, setHealth] = useState<HealthState>({ kind: 'loading' });

  const checkHealth = useCallback(async () => {
    setHealth({ kind: 'loading' });
    try {
      const res = await fetch('/api/v1/health', {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as HealthResponse;
      setHealth({ kind: 'ok', data });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to reach API';
      setHealth({ kind: 'error', message });
    }
  }, []);

  useEffect(() => {
    void checkHealth();
  }, [checkHealth]);

  const currentNav = NAV_ITEMS.find((item) => item.id === activeTab) ?? NAV_ITEMS[0];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 md:flex">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-64 md:flex-col md:border-r md:border-slate-800 md:bg-slate-900/70">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div>
            <span className="text-lg font-semibold tracking-tight text-white">BillBox</span>
            <p className="text-xs text-slate-400">Private Expense Vault</p>
          </div>
          <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
            Zero-Peek
          </span>
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => {
            const active = item.id === activeTab;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm font-medium transition ${
                  active
                    ? 'bg-sky-500/15 text-sky-300 ring-1 ring-inset ring-sky-500/30'
                    : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                }`}
              >
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-800 p-4 text-xs text-slate-400">
          Strictly tenant-isolated. Only your account can view your ledger or receipts.
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex min-h-screen flex-1 flex-col pb-20 md:pb-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-800 bg-slate-950/90 px-4 py-3 backdrop-blur md:px-8">
          <div className="flex items-center gap-2.5">
            <span className="text-base font-semibold text-white md:hidden">BillBox</span>
            <h1 className="hidden text-base font-semibold text-white md:block">
              {currentNav.label}
            </h1>
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
              Zero-Peek Privacy
            </span>
          </div>
          <span className="text-xs text-slate-400">Phase 0 Foundation</span>
        </header>

        {/* Page Body */}
        <main className="mx-auto w-full max-w-4xl flex-1 space-y-6 px-4 py-6 md:px-8">
          {/* Live API Health Card */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
                  Backend Health Check
                </h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  Live probe against <code className="text-sky-300">GET /api/v1/health</code>
                </p>
              </div>
              <button
                type="button"
                onClick={() => void checkHealth()}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-sky-500/50 hover:text-white"
              >
                Refresh
              </button>
            </div>

            <div className="mt-4">
              {health.kind === 'loading' && (
                <p className="text-sm text-slate-400">Checking backend connectivity...</p>
              )}

              {health.kind === 'error' && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-sm text-amber-200">
                  <p className="font-medium">Backend unreachable ({health.message})</p>
                  <p className="mt-1 text-xs text-amber-300/80">
                    Start the Go server on <code className="font-mono">127.0.0.1:8095</code> with{' '}
                    <code className="font-mono">.\scripts\dev-local.ps1</code> to verify live API
                    status.
                  </p>
                </div>
              )}

              {health.kind === 'ok' && (
                <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                    <dt className="text-[11px] uppercase text-slate-400">Status</dt>
                    <dd className="mt-1 text-sm font-semibold text-emerald-400">
                      {health.data.status.toUpperCase()}
                    </dd>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                    <dt className="text-[11px] uppercase text-slate-400">Service</dt>
                    <dd className="mt-1 text-sm font-semibold text-white">{health.data.app}</dd>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                    <dt className="text-[11px] uppercase text-slate-400">DB Schema</dt>
                    <dd className="mt-1 font-mono text-sm text-sky-300">{health.data.dbSchema}</dd>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                    <dt className="text-[11px] uppercase text-slate-400">Database</dt>
                    <dd
                      className={`mt-1 text-sm font-semibold ${
                        health.data.dbConnected ? 'text-emerald-400' : 'text-amber-300'
                      }`}
                    >
                      {health.data.dbConnected ? 'Connected' : 'Standby (No URL)'}
                    </dd>
                  </div>
                </dl>
              )}
            </div>
          </section>

          {/* Active Workspace Skeleton */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/50 p-6">
            <h2 className="text-base font-semibold text-white">{currentNav.label} Workspace</h2>
            <p className="mt-1 text-sm text-slate-400">{currentNav.phaseHint}</p>

            <div className="mt-5 grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                <p className="text-xs font-medium text-slate-400">Tenant Boundary</p>
                <p className="mt-1 text-sm text-slate-200">
                  Every query requires authenticated <code className="text-sky-300">user_id</code>.
                  Admins never peek.
                </p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                <p className="text-xs font-medium text-slate-400">Integer VND Ledger</p>
                <p className="mt-1 text-sm text-slate-200">
                  All amounts stored strictly as <code className="text-sky-300">BIGINT &gt; 0</code>
                  .
                </p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                <p className="text-xs font-medium text-slate-400">Hybrid Receipt Vault</p>
                <p className="mt-1 text-sm text-slate-200">
                  WebP client upload → 90-day NVMe cache → Google Drive cold archive.
                </p>
              </div>
            </div>
          </section>
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-4 border-t border-slate-800 bg-slate-950/95 backdrop-blur md:hidden"
      >
        {NAV_ITEMS.map((item) => {
          const active = item.id === activeTab;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`py-3 text-center text-xs font-medium transition ${
                active ? 'text-sky-400' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
