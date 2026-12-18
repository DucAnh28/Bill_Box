import { useEffect, useRef } from 'react';
import { PiggyBi } from './PiggyBi';
import { AlertIcon, FingerprintIcon, LockIcon } from './Icons';

interface BiometricLockScreenProps {
  displayName?: string;
  email?: string;
  busy: boolean;
  notice?: string | null;
  errorMessage?: string | null;
  onUnlock: () => void;
  onUsePassword: () => void;
}

export function BiometricLockScreen({
  displayName,
  email,
  busy,
  notice,
  errorMessage,
  onUnlock,
  onUsePassword,
}: BiometricLockScreenProps) {
  const autoTriggeredRef = useRef(false);

  useEffect(() => {
    if (autoTriggeredRef.current) return;
    autoTriggeredRef.current = true;
    onUnlock();
  }, [onUnlock]);

  const ownerLabel = displayName?.trim() || email?.trim() || 'Sổ cá nhân BillBox';

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-[#FAF7F2] px-4 py-8 text-[#3A3142]">
      <div className="flex w-full max-w-[420px] flex-col gap-5">
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="inline-flex items-center gap-2 rounded-full bg-[#F3EDE4] px-3.5 py-1.5 text-[13px] font-bold text-[#4E4557]">
            <LockIcon size={14} className="text-[#B0574C]" />
            <span>BillBox đang được khoá bảo vệ</span>
          </div>

          <PiggyBi mood="hello" size={104} />
        </div>

        <section className="bb-card flex flex-col gap-4 p-6 text-center sm:p-7">
          <div>
            <h1 className="font-display text-[22px] font-bold leading-tight text-[#3A3142]">
              Chạm vân tay để mở sổ
            </h1>
            <p className="mt-1.5 text-[15px] text-[#4E4557]">{ownerLabel}</p>
            {displayName?.trim() && email?.trim() && (
              <p className="mt-0.5 text-[13px] text-[#6B6175]">{email}</p>
            )}
          </div>

          {notice && !errorMessage && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-[14px] bg-[#F5EAD4] px-3.5 py-3 text-left text-[13.5px] font-semibold text-[#86592A]"
            >
              <AlertIcon size={17} className="mt-0.5 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-[14px] bg-[#F7E6EA] px-3.5 py-3 text-left text-[13.5px] font-semibold text-[#A8475B]"
            >
              <AlertIcon size={17} className="mt-0.5 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          <div className="mt-1 flex flex-col gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={onUnlock}
              className="bb-btn-primary min-h-[48px] w-full px-5 py-3 text-[15px]"
            >
              <FingerprintIcon size={19} />
              <span>{busy ? 'Đang xác thực vân tay...' : 'Chạm vân tay để mở sổ'}</span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={onUsePassword}
              className="bb-btn-secondary min-h-[44px] w-full px-5 py-2.5 text-[14px]"
            >
              <span>Đăng nhập bằng mật khẩu</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
