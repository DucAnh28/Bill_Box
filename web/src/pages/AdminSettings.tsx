import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { User, UserInvite } from '../types/api';
import { adminCreateInvite, adminListInvites, adminListUsers, adminRevokeInvite, adminUpdateUser, ApiError } from '../lib/api';
import { formatDateTimeVi } from '../lib/format';
import { AlertIcon, PlusIcon, RefreshIcon, ChevronLeftIcon } from '../components/Icons';

export function AdminSettings({ user, onBack, onNotify }: {
  user: User;
  onBack: () => void;
  onNotify: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [invites, setInvites] = useState<UserInvite[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminError, setAdminError] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [sendingInvite, setSendingInvite] = useState(false);
  const [adminActionId, setAdminActionId] = useState<string | null>(null);

  const loadAdminData = useCallback(
    async (signal?: AbortSignal) => {
      setAdminLoading(true);
      setAdminError(null);
      try {
        const [invResp, usrResp] = await Promise.all([
          adminListInvites(signal),
          adminListUsers(signal),
        ]);
        if (signal?.aborted) return;
        setInvites(invResp.invites);
        setUsers(usrResp.users);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setAdminError(
          err instanceof ApiError ? err.message : 'Không tải được dữ liệu quản trị Zero-Peek.',
        );
      } finally {
        if (!signal?.aborted) {
          setAdminLoading(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadAdminData(controller.signal);
    return () => controller.abort();
  }, [loadAdminData]);

  const handleCreateInvite = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = inviteEmail.trim();
    if (!trimmed) return;
    setSendingInvite(true);
    setAdminError(null);
    try {
      const resp = await adminCreateInvite(trimmed);
      setInvites((prev) => [resp.invite, ...prev]);
      setInviteEmail('');
      onNotify('success', `Đã gửi lời mời 48 giờ tới ${resp.invite.email}.`);
    } catch (err) {
      setAdminError(err instanceof ApiError ? err.message : 'Không thể tạo lời mời.');
    } finally {
      setSendingInvite(false);
    }
  };

  const handleRevokeInvite = async (invite: UserInvite) => {
    setAdminActionId(invite.id);
    setAdminError(null);
    try {
      await adminRevokeInvite(invite.id);
      setInvites((prev) => prev.filter((item) => item.id !== invite.id));
      onNotify('info', `Đã thu hồi lời mời gửi tới ${invite.email}.`);
    } catch (err) {
      setAdminError(err instanceof ApiError ? err.message : 'Không thể thu hồi lời mời.');
    } finally {
      setAdminActionId(null);
    }
  };

  const handleToggleUserStatus = async (target: User) => {
    const nextStatus = target.status === 'active' ? 'disabled' : 'active';
    setAdminActionId(target.id);
    setAdminError(null);
    try {
      const resp = await adminUpdateUser(target.id, { status: nextStatus });
      setUsers((prev) => prev.map((u) => (u.id === resp.user.id ? resp.user : u)));
      onNotify(
        'success',
        nextStatus === 'active'
          ? `Đã mở lại tài khoản ${resp.user.displayName}.`
          : `Đã tạm khóa tài khoản ${resp.user.displayName}.`,
      );
    } catch (err) {
      setAdminError(err instanceof ApiError ? err.message : 'Không thể cập nhật trạng thái tài khoản.');
    } finally {
      setAdminActionId(null);
    }
  };

  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);

  const nowMs = Date.now();

  return (
    <>
      <header className="settings-mast">
        <button type="button" onClick={onBack} className="settings-back"><ChevronLeftIcon size={17} /> Cài đặt</button>
        <h1 ref={heading} tabIndex={-1}>Quản trị</h1>
      </header>
      <section aria-label="Lời mời và tài khoản" className="bb-card settings-admin">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-xl font-bold">Lời mời và tài khoản</h2>
          <button type="button" onClick={() => void loadAdminData()} disabled={adminLoading} className="bb-btn-secondary min-h-[44px] px-3 text-sm">
            <RefreshIcon size={15} /> Làm mới
          </button>
        </div>
        <p className="text-sm text-muted">Quản lý quyền truy cập BillBox. Sổ thu chi của mỗi thành viên luôn riêng tư.</p>
          {adminError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[14px] bg-[#F7E6EA] px-3.5 py-3 text-[13.5px] font-semibold text-[#A8475B]"
            >
              <AlertIcon size={17} className="mt-0.5 shrink-0" />
              <span>{adminError}</span>
            </div>
          )}

          {/* Create Invite Form */}
          <form
            onSubmit={(e) => void handleCreateInvite(e)}
            className="flex flex-col gap-2.5 sm:flex-row"
            noValidate
          >
            <input
              type="email"
              aria-label="Email người được mời"
              placeholder="Email thành viên mới"
              className="bb-input flex-1"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              disabled={sendingInvite}
              required
            />
            <button
              type="submit"
              disabled={sendingInvite}
              className="bb-btn-primary min-h-[44px] shrink-0 px-5 py-2 text-[14px]"
            >
              <PlusIcon size={15} />
              <span>{sendingInvite ? 'Đang gửi...' : 'Gửi lời mời 48h'}</span>
            </button>
          </form>

          {/* Invites + Users 2-Column Grid */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Invites */}
            <div className="flex min-w-0 flex-col gap-2.5">
              <h3 className="text-[14px] font-bold text-[#4E4557]">
                Lời mời đã phát hành ({invites.length})
              </h3>
              {adminLoading && invites.length === 0 ? (
                <div className="rounded-[14px] bg-[#F5F0E8] px-4 py-5 text-[13.5px] text-[#6B6175]">
                  Đang tải danh sách lời mời...
                </div>
              ) : invites.length === 0 ? (
                <div className="rounded-[14px] bg-[#F5F0E8] px-4 py-5 text-[13.5px] text-[#6B6175]">
                  Chưa có lời mời nào được phát hành.
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {invites.map((inv) => {
                    const isAccepted = Boolean(inv.acceptedAt);
                    const isExpired = !isAccepted && new Date(inv.expiresAt).getTime() <= nowMs;
                    return (
                      <div
                        key={inv.id}
                        className="flex flex-wrap items-center justify-between gap-2.5 rounded-[14px] border border-[#EAE2D6] bg-[#F5F0E8] px-3.5 py-3"
                      >
                        <div className="min-w-0 flex-1">
                          <strong className="block truncate text-[14px] font-bold text-[#3A3142]">
                            {inv.email}
                          </strong>
                          <span className="bb-num block text-[12.5px] text-[#6B6175]">
                            {isAccepted
                              ? `Kích hoạt lúc ${formatDateTimeVi(inv.acceptedAt!)}`
                              : `Hết hạn: ${formatDateTimeVi(inv.expiresAt)}`}
                          </span>
                        </div>

                        {isAccepted ? (
                          <span className="inline-flex rounded-full bg-[#E2F0E8] px-2.5 py-0.5 text-[12px] font-bold text-[#2F7559]">
                            Đã nhận
                          </span>
                        ) : isExpired ? (
                          <div className="flex items-center gap-2">
                            <span className="inline-flex rounded-full bg-[#F7E6EA] px-2.5 py-0.5 text-[12px] font-bold text-[#A8475B]">
                              Hết hạn
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleRevokeInvite(inv)}
                              disabled={adminActionId === inv.id}
                              className="bb-btn-ghost min-h-[34px] px-2.5 py-1 text-[12.5px]"
                            >
                              Xóa
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2">
                            <span className="inline-flex rounded-full bg-[#F5EAD4] px-2.5 py-0.5 text-[12px] font-bold text-[#86592A]">
                              Chờ kích hoạt
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleRevokeInvite(inv)}
                              disabled={adminActionId === inv.id}
                              className="bb-btn-danger min-h-[34px] px-3 py-1 text-[12.5px]"
                            >
                              {adminActionId === inv.id ? 'Đang xử lý...' : 'Thu hồi'}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Users */}
            <div className="flex min-w-0 flex-col gap-2.5">
              <h3 className="text-[14px] font-bold text-[#4E4557]">
                Tài khoản thành viên ({users.length})
              </h3>
              {adminLoading && users.length === 0 ? (
                <div className="rounded-[14px] bg-[#F5F0E8] px-4 py-5 text-[13.5px] text-[#6B6175]">
                  Đang tải danh sách tài khoản...
                </div>
              ) : users.length === 0 ? (
                <div className="rounded-[14px] bg-[#F5F0E8] px-4 py-5 text-[13.5px] text-[#6B6175]">
                  Chưa có tài khoản nào.
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {users.map((member) => {
                    const isSelf = member.id === user.id;
                    const isActive = member.status === 'active';
                    return (
                      <div
                        key={member.id}
                        className="flex flex-wrap items-center justify-between gap-2.5 rounded-[14px] border border-[#EAE2D6] bg-[#F5F0E8] px-3.5 py-3"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <strong className="break-words text-[14px] font-bold text-[#3A3142]">
                              {member.displayName}
                            </strong>
                            <span className="inline-flex rounded-full border border-[#DDD2C3] bg-[#FFFFFF] px-2 py-0.5 text-[12px] font-bold text-[#4E4557]">
                              {member.role === 'admin' ? 'Quản trị viên' : 'Thành viên'}
                            </span>
                            <span
                              className={`inline-flex rounded-full px-2 py-0.5 text-[12px] font-bold ${
                                isActive
                                  ? 'bg-[#E2F0E8] text-[#2F7559]'
                                  : 'bg-[#F7E6EA] text-[#A8475B]'
                              }`}
                            >
                              {isActive ? 'Hoạt động' : 'Đã khóa'}
                            </span>
                          </div>
                          <span className="block truncate text-[12.5px] text-[#6B6175]">
                            {member.email}
                          </span>
                        </div>

                        {isSelf ? (
                          <span className="text-[12.5px] font-semibold text-[#6B6175]">
                            Tài khoản của bạn
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleToggleUserStatus(member)}
                            disabled={adminActionId === member.id}
                            className={`min-h-[36px] px-3.5 py-1.5 text-[13px] ${
                              isActive ? 'bb-btn-secondary' : 'bb-btn-primary'
                            }`}
                          >
                            {adminActionId === member.id
                              ? 'Đang lưu...'
                              : isActive
                                ? 'Tạm khóa'
                                : 'Mở lại'}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
      </section>
    </>
  );
}
