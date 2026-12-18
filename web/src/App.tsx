import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { App as NativeApp } from '@capacitor/app';
import { androidBackDestination } from './lib/androidBack';
import type { AuthResponse, Category, HealthResponse, User } from './types/api';
import {
  ApiError,
  clearMemoryToken,
  clearStoredToken,
  enrollBiometricSession,
  getHealth,
  getMe,
  isNativeAndroid,
  getStoredToken,
  listCategories,
  loginWithBiometric,
  revokeBiometricSession,
  setStoredToken,
  setUnauthorizedHandler,
} from './lib/api';
import {
  BiometricPluginError,
  captureReceiptWithCamera,
  checkForAppUpdate,
  clearBiometricVault,
  consumeAutoLockSuppressedUntil,
  enrollBiometricVault,
  getBiometricStatus,
  getBiometricTimeoutMinutes,
  peekAutoLockSuppressedUntil,
  registerShareIntentListener,
  suppressBiometricAutoLock,
  unlockBiometricVault,
  type AppUpdateCheckResult,
  type BiometricVaultStatus,
} from './lib/mobile';
import { isJwtFresh, shouldAutoLockOnResume } from './lib/biometricLock';
import { AppShell, type NavTab, type ToastNotice } from './components/AppShell';
import { BiometricLockScreen } from './components/BiometricLockScreen';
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
  const [booting, setBooting] = useState<boolean>(() => !inviteRoute.isInviteRoute && (isNativeAndroid() || Boolean(getStoredToken())));
  const [user, setUser] = useState<User | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [biometricStatus, setBiometricStatus] = useState<BiometricVaultStatus | null>(null);
  const [biometricBusy, setBiometricBusy] = useState<boolean>(false);
  const [isLocked, setIsLocked] = useState<boolean>(false);
  const [unlockBusy, setUnlockBusy] = useState<boolean>(false);
  const [lockNotice, setLockNotice] = useState<string | null>(null);
  const [lockError, setLockError] = useState<string | null>(null);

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
  const isLockedRef = useRef<boolean>(false);
  isLockedRef.current = isLocked;
  const biometricStatusRef = useRef<BiometricVaultStatus | null>(null);
  biometricStatusRef.current = biometricStatus;
  const unlockBusyRef = useRef<boolean>(false);
  unlockBusyRef.current = unlockBusy;
  const hiddenAtRef = useRef<number | null>(null);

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
      if (isLockedRef.current) {
        void NativeApp.exitApp();
        return;
      }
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
      if (nativeAndroid && biometricStatusRef.current?.enrolled) {
        clearMemoryToken();
        setLockError(null);
        setLockNotice('Phiên 7 ngày đã hết hạn. Chạm vân tay để mở lại sổ.');
        setIsLocked(true);
        return;
      }
      resetToLoggedOut(message ?? 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
    });
    return () => setUnauthorizedHandler(null);
  }, [nativeAndroid, resetToLoggedOut]);

  // Initial health check + biometric status + session verification via /api/v1/auth/me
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

    const bootstrap = async () => {
      if (nativeAndroid) {
        const bio = await getBiometricStatus();
        if (controller.signal.aborted) return;
        setBiometricStatus(bio);
        if (bio.invalidated) {
          clearStoredToken();
          setUser(null);
          setSessionNotice('Dữ liệu vân tay trên thiết bị đã thay đổi. Vui lòng đăng nhập lại bằng mật khẩu.');
          setBooting(false);
          return;
        }
        if (bio.enrolled) {
          // Strip any legacy plaintext localStorage JWT once biometric protection is active.
          setStoredToken('', { persist: false });
          setIsLocked(true);
          setBooting(false);
          return;
        }
      }

      const token = getStoredToken();
      if (!token) {
        setBooting(false);
        return;
      }

      setBooting(true);
      try {
        const resp = await getMe(controller.signal);
        if (!controller.signal.aborted) {
          setUser(resp.user);
          setSessionNotice(null);
        }
      } catch {
        if (!controller.signal.aborted) {
          clearStoredToken();
          setUser(null);
        }
      } finally {
        if (!controller.signal.aborted) {
          setBooting(false);
        }
      }
    };

    void bootstrap();

    return () => controller.abort();
  }, [inviteRoute.isInviteRoute, nativeAndroid]);

  // Auto-lock on background / resume according to selected timeout, suppressing file picker/camera intents.
  useEffect(() => {
    if (!nativeAndroid) return;
    const onCaptureClick = (event: Event) => {
      const target = event.target;
      if (target instanceof HTMLInputElement && target.type === 'file') {
        suppressBiometricAutoLock();
      }
    };
    const onVisibilityChange = () => {
      const enrolled = Boolean(biometricStatusRef.current?.enrolled);
      if (!enrolled || (!userRef.current && !isLockedRef.current)) return;

      if (document.hidden) {
        if (!isLockedRef.current) {
          hiddenAtRef.current = Date.now();
          if (getBiometricTimeoutMinutes() === 0 && peekAutoLockSuppressedUntil() <= Date.now()) {
            setLockError(null);
            setIsLocked(true);
          }
        }
        return;
      }

      const suppressedUntilMs = consumeAutoLockSuppressedUntil();
      const shouldLock = shouldAutoLockOnResume({
        hiddenAtMs: hiddenAtRef.current,
        nowMs: Date.now(),
        timeoutMinutes: getBiometricTimeoutMinutes(),
        suppressedUntilMs,
      });
      hiddenAtRef.current = null;
      if (shouldLock && !isLockedRef.current) {
        setLockError(null);
        setIsLocked(true);
      }
    };
    document.addEventListener('click', onCaptureClick, true);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('click', onCaptureClick, true);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [nativeAndroid]);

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
    if (!user || !nativeAndroid || isLocked) return;
    const sync = () => { if (!document.hidden) void syncDepositReminders(user.id).catch(() => {}); };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, [user, nativeAndroid, isLocked]);

  const reloadCategories = useCallback(async () => {
    try {
      const resp = await listCategories();
      setCategories(resp.categories);
    } catch {
      // Errors are surfaced by active views or 401 handler.
    }
  }, []);

  useEffect(() => {
    if (!user || isLocked) return;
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
  }, [user, isLocked]);

  const enableBiometricForUser = useCallback(async (targetUser: User): Promise<boolean> => {
    const enrolled = await enrollBiometricSession('Android APK');
    try {
      await enrollBiometricVault({
        biometricToken: enrolled.biometricToken,
        sessionId: enrolled.sessionId,
        userId: targetUser.id,
        email: targetUser.email,
        displayName: targetUser.displayName,
      });
    } catch (err) {
      void revokeBiometricSession(enrolled.sessionId).catch(() => {});
      throw err;
    }

    const activeToken = getStoredToken();
    if (activeToken) {
      setStoredToken(activeToken, { persist: false });
    }
    const status = await getBiometricStatus();
    hiddenAtRef.current = null;
    setBiometricStatus(status);
    return true;
  }, []);

  const handleToggleBiometric = useCallback(async (enable: boolean) => {
    const activeUser = userRef.current;
    if (!nativeAndroid || !activeUser || biometricBusy) return;
    setBiometricBusy(true);
    try {
      if (enable) {
        await enableBiometricForUser(activeUser);
        showNotice('success', 'Đã bật mở khoá vân tay cho tài khoản này trên thiết bị.');
      } else {
        const currentSessionId = biometricStatusRef.current?.sessionId;
        if (currentSessionId) {
          void revokeBiometricSession(currentSessionId).catch(() => {});
        }
        await clearBiometricVault();
        const activeToken = getStoredToken();
        if (activeToken) {
          setStoredToken(activeToken, { persist: true });
        }
        const status = await getBiometricStatus();
        setBiometricStatus(status);
        showNotice('info', 'Đã tắt mở khoá vân tay trên thiết bị này.');
      }
    } catch (err) {
      if (err instanceof BiometricPluginError && err.code === 'cancelled') {
        showNotice('info', 'Bạn đã huỷ thao tác bật mở khoá vân tay.');
        return;
      }
      const msg =
        err instanceof Error ? err.message : 'Không thể thay đổi cài đặt vân tay lúc này.';
      showNotice('error', msg);
    } finally {
      setBiometricBusy(false);
    }
  }, [biometricBusy, enableBiometricForUser, nativeAndroid, showNotice]);

  const handleBiometricUnlock = useCallback(async () => {
    if (!nativeAndroid || unlockBusyRef.current) return;
    setUnlockBusy(true);
    setLockError(null);
    try {
      const vault = await unlockBiometricVault();
      const activeUser = userRef.current;
      if (activeUser && activeUser.id === vault.userId && isJwtFresh(getStoredToken())) {
        setIsLocked(false);
        setLockError(null);
        setLockNotice(null);
        return;
      }

      const session = await loginWithBiometric(vault.biometricToken);
      setStoredToken(session.token, { persist: false });
      setUser(session.user);
      setSessionNotice(null);
      setIsLocked(false);
      setLockError(null);
      setLockNotice(null);
    } catch (err) {
      if (err instanceof BiometricPluginError) {
        if (err.code === 'cancelled' || err.code === 'prompt_busy') {
          return;
        }
        if (err.code === 'use_password') {
          clearMemoryToken();
          setUser(null);
          setIsLocked(false);
          setLockError(null);
          setLockNotice(null);
          setSessionNotice('Nhập mật khẩu BillBox để mở sổ.');
          return;
        }
        if (err.code === 'key_invalidated' || err.code === 'not_enrolled') {
          const refreshed = await getBiometricStatus();
          setBiometricStatus(refreshed);
          clearStoredToken();
          setUser(null);
          setIsLocked(false);
          setLockError(null);
          setLockNotice(null);
          setSessionNotice(err.message);
          return;
        }
        setLockError(err.message);
        return;
      }

      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        await clearBiometricVault();
        const refreshed = await getBiometricStatus();
        setBiometricStatus(refreshed);
        clearStoredToken();
        setUser(null);
        setIsLocked(false);
        setLockError(null);
        setLockNotice(null);
        setSessionNotice(
          err.status === 403
            ? err.message
            : 'Phiên vân tay đã hết hạn hoặc bị thu hồi. Vui lòng đăng nhập lại bằng mật khẩu.',
        );
        return;
      }

      setLockError(
        err instanceof Error ? err.message : 'Không thể xác thực mở khoá vân tay lúc này.',
      );
    } finally {
      setUnlockBusy(false);
    }
  }, [nativeAndroid]);

  const handleUsePasswordFromLock = useCallback(() => {
    clearMemoryToken();
    setUser(null);
    setIsLocked(false);
    setLockError(null);
    setLockNotice(null);
    setSessionNotice('Nhập mật khẩu BillBox để mở sổ.');
  }, []);

  const handleAuthenticated = useCallback(
    async (session: AuthResponse) => {
      const currentBio = biometricStatusRef.current;
      let persistJwt = true;

      if (nativeAndroid && currentBio?.enrolled) {
        if (currentBio.userId === session.user.id) {
          persistJwt = false;
        } else {
          await clearBiometricVault();
          const refreshed = await getBiometricStatus();
          setBiometricStatus(refreshed);
        }
      }

      setStoredToken(session.token, { persist: persistJwt });

      setUser(session.user);
      setSessionNotice(null);
      setIsLocked(false);
      setLockError(null);
      setLockNotice(null);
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
    [nativeAndroid, pendingSharedFiles],
  );

  const handleLogout = useCallback(() => {
    const enrolledSessionId = biometricStatusRef.current?.enrolled
      ? biometricStatusRef.current.sessionId
      : undefined;
    if (nativeAndroid && enrolledSessionId) {
      void revokeBiometricSession(enrolledSessionId).catch(() => {});
    }
    if (nativeAndroid) {
      void clearBiometricVault()
        .then(() => getBiometricStatus())
        .then((status) => setBiometricStatus(status))
        .catch(() => {});
    }
    setIsLocked(false);
    setLockError(null);
    setLockNotice(null);
    resetToLoggedOut('Bạn đã đăng xuất khỏi BillBox.');
  }, [nativeAndroid, resetToLoggedOut]);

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

  // Deliver queued Android shared receipt once session finishes restoring or unlocking.
  useEffect(() => {
    if (!user || isLocked || !pendingSharedFiles) return;
    setIncomingReceiptFiles(pendingSharedFiles);
    setPendingSharedFiles(null);
    setActiveTab('receipts');
  }, [user, isLocked, pendingSharedFiles]);

  // Native Android ACTION_SEND Share Target listener (cold start + warm onNewIntent).
  useEffect(() => {
    return registerShareIntentListener(
      (files) => {
        if (userRef.current && !isLockedRef.current) {
          handleIncomingReceiptFiles(files);
        } else {
          setPendingSharedFiles(files);
          if (isLockedRef.current) {
            setLockNotice('Đã nhận ảnh hóa đơn từ chia sẻ. Chạm vân tay để mở và quét hóa đơn.');
          } else {
            setSessionNotice(
              'Đã nhận ảnh hóa đơn từ chia sẻ. Hãy đăng nhập để tiếp tục quét hóa đơn.',
            );
          }
        }
      },
      (errorMsg) => {
        if (userRef.current && !isLockedRef.current) {
          showNotice('error', errorMsg);
        } else if (isLockedRef.current) {
          setLockError(errorMsg);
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

  if (isLocked && biometricStatus?.enrolled) {
    return (
      <BiometricLockScreen
        displayName={biometricStatus.displayName}
        email={biometricStatus.email}
        busy={unlockBusy}
        notice={lockNotice}
        errorMessage={lockError}
        onUnlock={() => void handleBiometricUnlock()}
        onUsePassword={handleUsePasswordFromLock}
      />
    );
  }

  if (!user) {
    return (
      <AuthPage
        initialMode={inviteRoute.isInviteRoute ? 'invite' : 'login'}
        initialInviteToken={inviteRoute.token}
        sessionNotice={sessionNotice}
        health={health}
        biometricAvailable={Boolean(biometricStatus?.available)}
        biometricEnrolledEmail={biometricStatus?.enrolled ? (biometricStatus.email ?? null) : null}
        onRequestBiometricUnlock={() => {
          setLockError(null);
          setIsLocked(true);
        }}
        onHealthUpdate={setHealth}
        onAuthenticated={(session) => void handleAuthenticated(session)}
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
            biometricStatus={biometricStatus}
            biometricBusy={biometricBusy}
            onToggleBiometric={handleToggleBiometric}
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
