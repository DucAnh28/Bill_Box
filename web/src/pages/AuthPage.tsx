import { useState, type FormEvent } from 'react';
import type { AuthResponse, HealthResponse } from '../types/api';
import {
  acceptInvite,
  ApiError,
  canConfigureServer,
  DEFAULT_NATIVE_API_BASE_URL,
  USB_DEBUG_API_BASE_URL,
  getApiBaseUrl,
  getHealth,
  isNativeAndroid,
  login,
  setApiBaseUrl,
} from '../lib/api';
import { PiggyBi } from '../components/PiggyBi';
import { AlertIcon, CheckIcon, FingerprintIcon, LockIcon, RefreshIcon, ServerIcon } from '../components/Icons';

export type AuthMode = 'login' | 'invite';

interface AuthPageProps {
  initialMode: AuthMode;
  initialInviteToken: string;
  sessionNotice: string | null;
  health: HealthResponse | null;
  biometricAvailable?: boolean;
  biometricEnrolledEmail?: string | null;
  onRequestBiometricUnlock?: () => void;
  onHealthUpdate?: (health: HealthResponse) => void;
  onAuthenticated: (session: AuthResponse) => void;
}

export function AuthPage({
  initialMode,
  initialInviteToken,
  sessionNotice,
  health,
  biometricAvailable = false,
  biometricEnrolledEmail = null,
  onRequestBiometricUnlock,
  onHealthUpdate,
  onAuthenticated,
}: AuthPageProps) {
  const nativeAndroid = isNativeAndroid();
  const [mode, setMode] = useState<AuthMode>(initialMode);

  const [serverOpen, setServerOpen] = useState(true);
  const [serverUrlInput, setServerUrlInput] = useState<string>(() => getApiBaseUrl());
  const [checkingServer, setCheckingServer] = useState<boolean>(false);
  const [serverStatus, setServerStatus] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);

  // Login fields
  const [email, setEmail] = useState(() => biometricEnrolledEmail ?? '');
  const [password, setPassword] = useState('');

  // Invite activation fields
  const [inviteToken, setInviteToken] = useState(initialInviteToken);
  const [displayName, setDisplayName] = useState('');
  const [invitePassword, setInvitePassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setErrorMessage('Vui lòng nhập đầy đủ email và mật khẩu.');
      return;
    }

    setSubmitting(true);
    try {
      const session = await login(trimmedEmail, password);
      onAuthenticated(session);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage('Không thể đăng nhập lúc này. Vui lòng thử lại.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleInviteSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const trimmedToken = inviteToken.trim();
    const trimmedName = displayName.trim();
    if (!trimmedToken) {
      setErrorMessage('Vui lòng dán mã lời mời từ liên kết email.');
      return;
    }
    if (!trimmedName) {
      setErrorMessage('Vui lòng nhập tên hiển thị của bạn.');
      return;
    }
    if (invitePassword.length < 8) {
      setErrorMessage('Mật khẩu cần có ít nhất 8 ký tự.');
      return;
    }
    if (invitePassword !== confirmPassword) {
      setErrorMessage('Mật khẩu nhập lại chưa khớp.');
      return;
    }

    setSubmitting(true);
    try {
      const session = await acceptInvite(trimmedToken, trimmedName, invitePassword);
      onAuthenticated(session);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage('Không thể kích hoạt tài khoản. Vui lòng thử lại.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setErrorMessage(null);
  };

  const applyServerBaseUrl = async (rawUrl: string) => {
    const trimmed = rawUrl.trim().replace(/\/+$/, '');
    if (trimmed && !/^https?:\/\/[^/\s]+/i.test(trimmed)) {
      setServerStatus({
        kind: 'error',
        text: 'Địa chỉ máy chủ cần bắt đầu bằng http:// hoặc https://',
      });
      return;
    }

    setApiBaseUrl(trimmed);
    setServerUrlInput(getApiBaseUrl());
    setCheckingServer(true);
    setServerStatus(null);
    try {
      const resp = await getHealth();
      onHealthUpdate?.(resp);
      setServerStatus({
        kind: 'ok',
        text: resp.dbConnected
          ? `Kết nối thành công tới ${resp.app} (${resp.dbSchema}).`
          : `Máy chủ phản hồi (${resp.app}) nhưng DB chưa sẵn sàng.`,
      });
    } catch (err) {
      setServerStatus({
        kind: 'error',
        text:
          err instanceof ApiError
            ? err.message
            : 'Không kết nối được tới máy chủ BillBox. Kiểm tra lại địa chỉ hoặc mạng.',
      });
    } finally {
      setCheckingServer(false);
    }
  };

  return (
    <div className="min-h-dvh bg-[#FAF7F2] px-4 py-8 text-[#3A3142] flex flex-col items-center justify-center">
      <div className="w-full max-w-[440px] flex flex-col gap-5">
        {/* Warm Mascot Header */}
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="inline-flex items-center gap-2 rounded-full bg-[#F3EDE4] px-3.5 py-1.5 text-[13px] font-bold text-[#4E4557]">
            <LockIcon size={14} className="text-[#B0574C]" />
            <span>BillBox · Sổ chi tiêu riêng tư Zero-Peek</span>
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-3.5 w-full justify-center">
            <PiggyBi mood={mode === 'invite' ? 'happy' : 'hello'} size={102} />
            <div className="bb-bubble px-4 py-3 text-left text-[14.5px] font-semibold leading-snug max-w-[290px]">
              {mode === 'login' ? (
                <>
                  Chào bạn! Mình là <span className="font-bold text-[#B0574C]">Bi</span>. Đăng nhập để mở sổ
                  thu chi riêng chỉ mình bạn xem được nhé.
                </>
              ) : (
                <>
                  Chào mừng bạn tới <span className="font-bold text-[#B0574C]">BillBox</span>! Nhập tên và mật
                  khẩu để kích hoạt không gian tài chính riêng của bạn.
                </>
              )}
            </div>
          </div>
        </div>

        {/* Auth Card */}
        <section className="bb-card p-6 sm:p-7">
          <div className="mb-5">
            <h1 className="font-display text-[22px] font-bold leading-tight text-[#3A3142]">
              {mode === 'login' ? 'Đăng nhập vào sổ' : 'Kích hoạt tài khoản từ lời mời'}
            </h1>
            <p className="mt-1 text-[13.5px] text-[#6B6175]">
              {mode === 'login'
                ? 'Mọi giao dịch và danh mục được cô lập theo từng tài khoản.'
                : 'Liên kết lời mời có hiệu lực 48 giờ và chỉ dùng một lần.'}
            </p>
          </div>

          {sessionNotice && !errorMessage && (
            <div
              role="status"
              className="mb-4 flex items-start gap-2.5 rounded-[14px] bg-[#F5EAD4] px-3.5 py-3 text-[13.5px] font-semibold text-[#86592A]"
            >
              <AlertIcon size={17} className="mt-0.5 shrink-0" />
              <span>{sessionNotice}</span>
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2.5 rounded-[14px] bg-[#F7E6EA] px-3.5 py-3 text-[13.5px] font-semibold text-[#A8475B]"
            >
              <AlertIcon size={17} className="mt-0.5 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {mode === 'login' ? (
            <form onSubmit={(e) => void handleLoginSubmit(e)} className="flex flex-col gap-4" noValidate>
              <label className="flex flex-col gap-1.5">
                <span className="text-[13.5px] font-semibold text-[#4E4557]">Email</span>
                <input
                  type="email"
                  name="email"
                  autoComplete="email"
                  placeholder="ten@example.com"
                  className="bb-input"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={submitting}
                  required
                />
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="text-[13.5px] font-semibold text-[#4E4557]">Mật khẩu</span>
                <input
                  type="password"
                  name="password"
                  autoComplete="current-password"
                  placeholder="Nhập mật khẩu của bạn"
                  className="bb-input"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={submitting}
                  required
                />
              </label>

              <button
                type="submit"
                disabled={submitting}
                className="bb-btn-primary mt-1 min-h-[46px] w-full px-5 py-2.5 text-[15px]"
              >
                <CheckIcon size={17} />
                <span>{submitting ? 'Đang đăng nhập...' : 'Đăng nhập'}</span>
              </button>

              {nativeAndroid && biometricAvailable && biometricEnrolledEmail && onRequestBiometricUnlock && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={onRequestBiometricUnlock}
                  className="bb-btn-secondary min-h-[44px] w-full px-5 py-2.5 text-[14.5px]"
                >
                  <FingerprintIcon size={18} />
                  <span>Mở khoá bằng vân tay</span>
                </button>
              )}
            </form>
          ) : (
            <form onSubmit={(e) => void handleInviteSubmit(e)} className="flex flex-col gap-3.5" noValidate>
              <label className="flex flex-col gap-1.5">
                <span className="text-[13.5px] font-semibold text-[#4E4557]">Mã lời mời (Invite token)</span>
                <input
                  type="text"
                  name="token"
                  placeholder="Dán mã từ liên kết lời mời..."
                  className="bb-input"
                  value={inviteToken}
                  onChange={(e) => setInviteToken(e.target.value)}
                  disabled={submitting}
                  required
                />
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="text-[13.5px] font-semibold text-[#4E4557]">Tên hiển thị</span>
                <input
                  type="text"
                  name="displayName"
                  autoComplete="name"
                  placeholder="Ví dụ: Minh Anh"
                  className="bb-input"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  disabled={submitting}
                  required
                />
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="text-[13.5px] font-semibold text-[#4E4557]">Mật khẩu mới (tối thiểu 8 ký tự)</span>
                <input
                  type="password"
                  name="new-password"
                  autoComplete="new-password"
                  placeholder="Ít nhất 8 ký tự"
                  className="bb-input"
                  value={invitePassword}
                  onChange={(e) => setInvitePassword(e.target.value)}
                  disabled={submitting}
                  minLength={8}
                  required
                />
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="text-[13.5px] font-semibold text-[#4E4557]">Nhập lại mật khẩu</span>
                <input
                  type="password"
                  name="confirm-password"
                  autoComplete="new-password"
                  placeholder="Nhập lại để xác nhận"
                  className="bb-input"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  disabled={submitting}
                  minLength={8}
                  required
                />
              </label>

              <button
                type="submit"
                disabled={submitting}
                className="bb-btn-primary mt-1 min-h-[46px] w-full px-5 py-2.5 text-[15px]"
              >
                <CheckIcon size={17} />
                <span>{submitting ? 'Đang kích hoạt...' : 'Kích hoạt tài khoản'}</span>
              </button>
            </form>
          )}

          {/* Mode Toggle Footer */}
          <div className="mt-5 border-t border-[#EAE2D6] pt-4 text-center text-[13.5px] text-[#6B6175]">
            {mode === 'login' ? (
              <>
                Bạn vừa nhận được liên kết mời?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('invite')}
                  className="font-bold text-[#B0574C] underline-offset-2 hover:underline cursor-pointer"
                >
                  Kích hoạt bằng mã lời mời
                </button>
              </>
            ) : (
              <>
                Đã có tài khoản?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="font-bold text-[#B0574C] underline-offset-2 hover:underline cursor-pointer"
                >
                  Quay lại đăng nhập
                </button>
              </>
            )}
          </div>
          {/* Server Base URL Configuration */}
          {canConfigureServer() && (
            <div className="mt-4 border-t border-[#EAE2D6] pt-4">
              <button
                type="button"
                onClick={() => setServerOpen((prev) => !prev)}
                aria-expanded={serverOpen}
                className="flex min-h-[40px] w-full items-center justify-between gap-2 rounded-[12px] bg-[#F5F0E8] px-3.5 py-2 text-left text-[13.5px] font-bold text-[#4E4557] transition hover:bg-[#F3EDE4] cursor-pointer"
              >
                <span className="inline-flex min-w-0 items-center gap-2">
                  <ServerIcon size={15} className="shrink-0 text-[#B0574C]" />
                  <span className="truncate">Cấu hình địa chỉ máy chủ</span>
                </span>
                <span className="shrink-0 text-[12px] font-semibold text-[#6B6175]">
                  {serverOpen ? 'Thu gọn' : 'Mở'}
                </span>
              </button>

              {serverOpen && (
                <div className="mt-3 flex flex-col gap-2.5 rounded-[14px] border border-[#EAE2D6] bg-[#FAF7F2]/75 p-3.5">
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      disabled={checkingServer}
                      onClick={() => void applyServerBaseUrl(DEFAULT_NATIVE_API_BASE_URL)}
                      className={`min-h-[34px] rounded-full px-3 py-1 text-[12px] font-bold transition cursor-pointer ${
                        serverUrlInput === DEFAULT_NATIVE_API_BASE_URL
                          ? 'bg-[#B0574C] text-[#FFFFFF]'
                          : 'border border-[#DDD2C3] bg-[#FFFFFF] text-[#4E4557] hover:bg-[#F5F0E8]'
                      }`}
                    >
                      HomeServer (HTTPS)
                    </button>
                    <button
                      type="button"
                      disabled={checkingServer}
                      onClick={() => void applyServerBaseUrl(USB_DEBUG_API_BASE_URL)}
                      className={`min-h-[34px] rounded-full px-3 py-1 text-[12px] font-bold transition cursor-pointer ${
                        serverUrlInput === USB_DEBUG_API_BASE_URL
                          ? 'bg-[#B0574C] text-[#FFFFFF]'
                          : 'border border-[#DDD2C3] bg-[#FFFFFF] text-[#4E4557] hover:bg-[#F5F0E8]'
                      }`}
                    >
                      USB Debug (127.0.0.1:8095)
                    </button>
                  </div>

                  <label className="flex flex-col gap-1">
                    <span className="text-[12.5px] font-semibold text-[#4E4557]">
                      URL máy chủ tùy chỉnh
                    </span>
                    <input
                      type="url"
                      inputMode="url"
                      placeholder={DEFAULT_NATIVE_API_BASE_URL}
                      value={serverUrlInput}
                      onChange={(e) => setServerUrlInput(e.target.value)}
                      disabled={checkingServer}
                      className="bb-input py-2 text-[14px]"
                    />
                  </label>

                  <button
                    type="button"
                    disabled={checkingServer}
                    onClick={() => void applyServerBaseUrl(serverUrlInput)}
                    className="bb-btn-secondary min-h-[40px] w-full px-4 py-2 text-[13.5px]"
                  >
                    <RefreshIcon size={14} />
                    <span>{checkingServer ? 'Đang kiểm tra kết nối...' : 'Lưu & kiểm tra kết nối'}</span>
                  </button>

                  {serverStatus && (
                    <p
                      role="status"
                      className={`rounded-[10px] px-3 py-2 text-[12.5px] font-semibold ${
                        serverStatus.kind === 'ok'
                          ? 'bg-[#E2F0E8] text-[#2F7559]'
                          : 'bg-[#F7E6EA] text-[#A8475B]'
                      }`}
                    >
                      {serverStatus.text}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Subtle Server Status */}
        <footer className="flex flex-wrap items-center justify-center gap-2 text-[12.5px] font-medium text-[#6B6175]">
          {health ? (
            <>
              <span
                className={`inline-block h-2 w-2 rounded-full ${
                  health.dbConnected ? 'bg-[#2F7559]' : 'bg-[#86592A]'
                }`}
              />
              <span>
                API {health.status.toUpperCase()} · <span className="bb-num">{health.dbSchema}</span> ·{' '}
                {health.dbConnected ? 'Cơ sở dữ liệu sẵn sàng' : 'Chờ kết nối DB'}
              </span>
            </>
          ) : (
            <span>Không gian tài chính riêng tư tự vận hành</span>
          )}
        </footer>
      </div>
    </div>
  );
}
