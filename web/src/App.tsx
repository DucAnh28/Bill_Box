import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { App as NativeApp } from '@capacitor/app';
import { androidBackDestination } from './lib/androidBack';
import type { AuthResponse, Category, HealthResponse, User } from './types/api';
import {
  clearStoredToken,
  getHealth,
  getMe,
  isNativeAndroid,
  getStoredToken,
  listCategories,
  setStoredToken,
  setUnauthorizedHandler,
} from './lib/api';
import {
  captureReceiptWithCamera,
  checkForAppUpdate,
  registerShareIntentListener,
  type AppUpdateCheckResult,
} from './lib/mobile';
import { AppShell, type NavTab, type ToastNotice } from './components/AppShell';
import { PiggyBi } from './components/PiggyBi';
import { AuthPage } from './pages/AuthPage';
import { LedgerIcon, BankIcon } from './components/Icons';
import { formatMonthLabelVi, getCurrentVietnamMonth } from './lib/format';
import { OverviewPage } from './pages/OverviewPage';
import { ReceiptsPage } from './pages/ReceiptsPage';
import { LedgerPage } from './pages/LedgerPage';
import { DepositsPage } from './pages/DepositsPage';
import { listenDepositTaps, syncDepositReminders } from './lib/depositReminders';


interface InviteRouteInfo {
  isInviteRoute: boolean;
  token: string;
}

function parseInviteRoute(): InviteRouteInfo {
  const pathname = window.location.pathname.toLowerCase();
  const searchParams = new URLSearchParams(window.location.search);

  if (pathname === '/accept-invite' || pathname.endsWith('/accept-invite')) {
    return {
      isInviteRoute: true,
      token: searchParams.get('token')?.trim() ?? '',
    };
  }

  const rawHash = window.location.hash.replace(/^#/, '');
  if (rawHash) {
    const [hashPathPart, hashQueryPart = ''] = rawHash.split('?');
    const normalizedHashPath = hashPathPart.toLowerCase();
    if (
      normalizedHashPath === '/accept-invite' ||
      normalizedHashPath === 'accept-invite' ||
      normalizedHashPath.endsWith('/accept-invite')
    ) {
      const hashParams = new URLSearchParams(hashQueryPart);
      return {
        isInviteRoute: true,
        token: hashParams.get('token')?.trim() || searchParams.get('token')?.trim() || '',
      };
    }
  }

  return { isInviteRoute: false, token: '' };
}

const SettingsPage = lazy(() => import('./pages/SettingsPage'));

export default function App() {
  const nativeAndroid = isNativeAndroid();
  const [inviteRoute] = useState<InviteRouteInfo>(() => parseInviteRoute());
  const [booting, setBooting] = useState<boolean>(() => !inviteRoute.isInviteRoute && Boolean(getStoredToken()));
  const [user, setUser] = useState<User | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [adminOpen, setAdminOpen] = useState(false);
  const [depositView, setDepositView] = useState<string | null>(null);
  const [depositTap, setDepositTap] = useState<{ owner: string; id: string } | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [draftCount, setDraftCount] = useState<number>(0);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [pendingLedgerTxId, setPendingLedgerTxId] = useState<string | undefined>(undefined);
  const [incomingReceiptFiles, setIncomingReceiptFiles] = useState<File[] | null>(null);
  const [pendingSharedFiles, setPendingSharedFiles] = useState<File[] | null>(null);
  const [appUpdateInfo, setAppUpdateInfo] = useState<AppUpdateCheckResult | null>(null);
  const [notice, setNotice] = useState<ToastNotice | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const userRef = useRef<User | null>(null);
  userRef.current = user;

  const selectTab = useCallback((tab: NavTab) => {
    setAdminOpen(false);
    setDepositView(null);
    setActiveTab(tab);
  }, []);

  const navigationRef = useRef({ activeTab, depositView, adminOpen });
  useLayoutEffect(() => {
    navigationRef.current = { activeTab, depositView, adminOpen };
  }, [activeTab, depositView, adminOpen]);

  useEffect(() => {
    if (!nativeAndroid) return;
    let active = true;
    const listener = NativeApp.addListener('backButton', () => {
      if (!active) return;
      const receipt = document.querySelector<HTMLDialogElement>('dialog.receipt-lightbox:modal');
      if (receipt) {
        receipt.close();
        return;
      }
      const ledgerDialog = document.querySelector<HTMLDialogElement>('dialog.ledger-detail-panel:modal');
      if (ledgerDialog) {
        ledgerDialog.dispatchEvent(new Event('cancel', { cancelable: true }));
        return;
      }
      const current = navigationRef.current;
      const destination = androidBackDestination(current.activeTab, current.depositView, current.adminOpen);
      if (destination === 'exit') void NativeApp.exitApp();
      else selectTab(destination);
    });
    return () => {
      active = false;
      void listener.then(handle => handle.remove());
    };
  }, [nativeAndroid, selectTab]);

  const showNotice = useCallback((kind: ToastNotice['kind'], text: string) => {
    setNotice({ kind, text });
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice(null);
      noticeTimerRef.current = null;
    }, 5000);
  }, []);

  const dismissNotice = useCallback(() => {
    setNotice(null);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const resetToLoggedOut = useCallback((reason?: string) => {
    setAdminOpen(false);
    void syncDepositReminders(null).catch(() => {});
    setDepositTap(null);
    setDepositView(null);
    clearStoredToken();
    setUser(null);
    setCategories([]);
    setDraftCount(0);
    setActiveTab('overview');
    setPendingLedgerTxId(undefined);
    setIncomingReceiptFiles(null);
    setNotice(null);
    if (reason) {
      setSessionNotice(reason);
    }
  }, []);

  // Global 401 session-expiry handler
  useEffect(() => {
    setUnauthorizedHandler((message) => {
      resetToLoggedOut(message ?? 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
    });
    return () => setUnauthorizedHandler(null);
  }, [resetToLoggedOut]);

  // Initial health check + session verification via /api/v1/auth/me
  useEffect(() => {
    const controller = new AbortController();

    void getHealth(controller.signal)
      .then((resp) => {
        if (!controller.signal.aborted) {
          setHealth(resp);
        }
      })
      .catch(() => {
        // Ignore transient offline health probe during boot.
      });

    if (inviteRoute.isInviteRoute) {
      setBooting(false);
      return () => controller.abort();
    }

    const token = getStoredToken();
    if (!token) {
      setBooting(false);
      return () => controller.abort();
    }

    setBooting(true);
    void getMe(controller.signal)
      .then((resp) => {
        if (!controller.signal.aborted) {
          setUser(resp.user);
          setSessionNotice(null);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          clearStoredToken();
          setUser(null);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setBooting(false);
        }
      });

    return () => controller.abort();
  }, [inviteRoute.isInviteRoute]);

  // Silent startup check for newer Android APK release when running on Capacitor native shell.
  useEffect(() => {
    if (!nativeAndroid) return;
    const controller = new AbortController();
    void checkForAppUpdate(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setAppUpdateInfo(result);
        if (result.hasUpdate) {
          showNotice(
            'info',
            `BillBox đã có bản cập nhật mới v${result.remote.latestVersionName}. Vào Cài đặt để cập nhật 1 chạm.`,
          );
        }
      })
      .catch(() => {
        // Ignore offline/transient update probe failures on startup.
      });
    return () => controller.abort();
  }, [nativeAndroid, showNotice]);

  useEffect(() => listenDepositTaps((owner, id) => setDepositTap({owner, id})), []);
  useEffect(() => {
    if (!user || !depositTap) return;
    if (user.id === depositTap.owner) {
      setDepositView(depositTap.id);
      setActiveTab('ledger');
    }
    setDepositTap(null);
  }, [user, depositTap]);
  useEffect(() => {
    if (!user || !nativeAndroid) return;
    const sync = () => { if (!document.hidden) void syncDepositReminders(user.id).catch(() => {}); };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, [user, nativeAndroid]);

  const reloadCategories = useCallback(async () => {
    try {
      const resp = await listCategories();
      setCategories(resp.categories);
    } catch {
      // Errors are surfaced by active views or 401 handler.
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    const controller = new AbortController();
    void listCategories(undefined, controller.signal)
      .then((resp) => {
        if (!controller.signal.aborted) {
          setCategories(resp.categories);
        }
      })
      .catch(() => {
        // Ignore abort / let 401 handler run.
      });
    return () => controller.abort();
  }, [user]);

  const handleAuthenticated = useCallback(
    (session: AuthResponse) => {
      setStoredToken(session.token);
      setUser(session.user);
      setSessionNotice(null);
      if (pendingSharedFiles) {
        setIncomingReceiptFiles(pendingSharedFiles);
        setPendingSharedFiles(null);
        setActiveTab('receipts');
      } else {
        setActiveTab('overview');
      }
      if (
        window.location.pathname.toLowerCase().includes('/accept-invite') ||
        window.location.hash.toLowerCase().includes('accept-invite')
      ) {
        window.history.replaceState(null, '', '/');
      }
    },
    [pendingSharedFiles],
  );

  const handleLogout = useCallback(() => {
    resetToLoggedOut('Bạn đã đăng xuất khỏi BillBox.');
  }, [resetToLoggedOut]);

  const handleOpenLedger = useCallback((transactionId?: string) => {
    setDepositView(null);
    setPendingLedgerTxId(transactionId);
    setActiveTab('ledger');
  }, []);

  const handleClearPendingLedgerTxId = useCallback(() => {
    setPendingLedgerTxId(undefined);
  }, []);

  const handleDraftCountDelta = useCallback((delta: number) => {
    setDraftCount((prev) => Math.max(0, prev + delta));
  }, []);

  const handleIncomingReceiptFiles = useCallback((files: File[]) => {
    setIncomingReceiptFiles(files);
    setActiveTab('receipts');
  }, []);

  const handleClearIncomingReceiptFiles = useCallback(() => {
    setIncomingReceiptFiles(null);
  }, []);

  // Deliver queued Android shared receipt once session finishes restoring or logging in.
  useEffect(() => {
    if (!user || !pendingSharedFiles) return;
    setIncomingReceiptFiles(pendingSharedFiles);
    setPendingSharedFiles(null);
    setActiveTab('receipts');
  }, [user, pendingSharedFiles]);

  // Native Android ACTION_SEND Share Target listener (cold start + warm onNewIntent).
  useEffect(() => {
    return registerShareIntentListener(
      (files) => {
        if (userRef.current) {
          handleIncomingReceiptFiles(files);
        } else {
          setPendingSharedFiles(files);
          setSessionNotice(
            'Đã nhận ảnh hóa đơn từ chia sẻ. Hãy đăng nhập để tiếp tục quét hóa đơn.',
          );
        }
      },
      (errorMsg) => {
        if (userRef.current) {
          showNotice('error', errorMsg);
        } else {
          setSessionNotice(errorMsg);
        }
      },
    );
  }, [handleIncomingReceiptFiles, showNotice]);

  // Bridge seam for Phase 4 Android Share Target / native camera capture events.
  useEffect(() => {
    const onIncomingReceiptEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ file?: unknown }>).detail;
      if (detail?.file instanceof File) {
        handleIncomingReceiptFiles([detail.file]);
      }
    };
    window.addEventListener('billbox:incoming-receipt', onIncomingReceiptEvent);
    return () => {
      window.removeEventListener('billbox:incoming-receipt', onIncomingReceiptEvent);
    };
  }, [handleIncomingReceiptFiles]);

  if (booting) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-[#FAF7F2] px-4 text-center text-[#3A3142]">
        <PiggyBi mood="hello" size={110} />
        <div>
          <p className="font-display text-[20px] font-bold text-[#3A3142]">
            Đang mở sổ BillBox...
          </p>
          <p className="mt-1 text-[14px] text-[#6B6175]">Đang xác thực phiên làm việc của bạn</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthPage
        initialMode={inviteRoute.isInviteRoute ? 'invite' : 'login'}
        initialInviteToken={inviteRoute.token}
        sessionNotice={sessionNotice}
        health={health}
        onHealthUpdate={setHealth}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  return (
    <AppShell
      user={user}
      activeTab={activeTab}
      draftCount={draftCount}
      health={health}
      notice={notice}
      onDismissNotice={dismissNotice}
      onSelectTab={selectTab}
      onLogout={handleLogout}
    >
      {activeTab === 'overview' && depositView === null && (
        <OverviewPage
          user={user}
          categories={categories}
          health={health}
          onHealthUpdate={setHealth}
          onDraftCountSync={setDraftCount}
          onOpenReceipts={() => setActiveTab('receipts')}
          onOpenLedger={handleOpenLedger}
          onOpenDeposits={() => { setActiveTab('ledger'); setDepositView('list'); }}
        />
      )}

      {activeTab === 'receipts' && (
        <ReceiptsPage
          key={user.id}
          categories={categories}
          onDraftCountSync={setDraftCount}
          onNotify={showNotice}
          onOpenLedger={() => setActiveTab('ledger')}
          incomingFiles={incomingReceiptFiles}
          onClearIncomingFiles={handleClearIncomingReceiptFiles}
          onRequestCameraCapture={nativeAndroid ? captureReceiptWithCamera : undefined}
        />
      )}

      {activeTab === 'ledger' && (
        <section key={user.id}>
          <header className="ledger-mast">
            <div className="flex items-center gap-3 px-5 pt-6 pb-4">
              <span className="ledger-emblem"><LedgerIcon size={24} /></span>
              <div>
                <span className="text-xs text-[#65564f]">{formatMonthLabelVi(getCurrentVietnamMonth())}</span>
                <h1 className="font-display text-2xl font-bold">Sổ thu chi</h1>
              </div>
            </div>
            <nav aria-label="Phân mục Sổ thu chi" className="ledger-tabs">
              <button aria-current={depositView === null ? 'page' : undefined} onClick={() => setDepositView(null)}>
                <LedgerIcon /> Giao dịch
              </button>
              <button aria-current={depositView !== null ? 'page' : undefined} onClick={() => setDepositView('list')}>
                <BankIcon /> Tiền gửi ngân hàng
              </button>
            </nav>
          </header>
          <div hidden={depositView !== null}>
            <LedgerPage
          openDeposits={setDepositView}
          categories={categories}
          initialSelectedTxId={pendingLedgerTxId}
          onClearInitialSelectedTxId={handleClearPendingLedgerTxId}
          onDraftCountDelta={handleDraftCountDelta}
          onNotify={showNotice}
        />
          </div>
          {depositView !== null && (
            <DepositsPage key={depositView} owner={user.id} initial={depositView} />
          )}
        </section>
      )}

      {activeTab === 'settings' && (
        <Suspense fallback={<p role="status" className="p-4">Đang mở Cài đặt…</p>}>
          <SettingsPage
            adminOpen={adminOpen}
            onAdminChange={setAdminOpen}
            user={user}
            categories={categories}
            health={health}
            appUpdateInfo={appUpdateInfo}
            onAppUpdateInfoChange={setAppUpdateInfo}
            onCategoriesChange={reloadCategories}
            onHealthUpdate={setHealth}
            onLogout={handleLogout}
            onNotify={showNotice}
          />
        </Suspense>
      )}
    </AppShell>
  );
}
