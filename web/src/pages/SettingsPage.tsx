import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { Category, HealthResponse, TransactionType, User, UserInvite } from '../types/api';
import {
  adminCreateInvite,
  adminListInvites,
  adminListUsers,
  adminRevokeInvite,
  adminUpdateUser,
  ApiError,
  createCategory,
  deleteCategory,
  getApiBaseUrl,
  getHealth,
  setApiBaseUrl,
  updateCategory,
} from '../lib/api';
import {
  checkForAppUpdate,
  DEFAULT_NATIVE_API_BASE_URL,
  getReminderSettings,
  installAndroidAppUpdate,
  isNativeAndroid,
  saveDailyReminder,
  USB_DEBUG_API_BASE_URL,
  type AppUpdateCheckResult,
  type AppUpdateProgress,
} from '../lib/mobile';
import { formatDateTimeVi } from '../lib/format';
import {
  AlertIcon,
  BellIcon,
  CheckIcon,
  CloseIcon,
  DownloadIcon,
  EditIcon,
  LogOutIcon,
  PlusIcon,
  RefreshIcon,
  ServerIcon,
  SettingsShieldIcon,
  TrashIcon,
} from '../components/Icons';

const COLOR_PRESETS = [
  '#C23C26',
  '#0D6B4A',
  '#2F52C4',
  '#7A5C9A',
  '#D97706',
  '#B8264A',
  '#0F766E',
  '#475569',
];

interface SettingsPageProps {
  user: User;
  categories: Category[];
  health: HealthResponse | null;
  appUpdateInfo?: AppUpdateCheckResult | null;
  onAppUpdateInfoChange?: (info: AppUpdateCheckResult) => void;
  onCategoriesChange: () => Promise<void>;
  onHealthUpdate: (health: HealthResponse) => void;
  onLogout: () => void;
  onNotify: (kind: 'success' | 'error' | 'info', text: string) => void;
}

export function SettingsPage({
  user,
  categories,
  health,
  appUpdateInfo = null,
  onAppUpdateInfoChange,
  onCategoriesChange,
  onHealthUpdate,
  onLogout,
  onNotify,
}: SettingsPageProps) {
  // Add category form
  const [catName, setCatName] = useState('');
  const [catType, setCatType] = useState<TransactionType>('expense');
  const [catColor, setCatColor] = useState('#0F766E');
  const [catBusy, setCatBusy] = useState(false);
  const [catError, setCatError] = useState<string | null>(null);

  // Inline edit category
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editCatName, setEditCatName] = useState('');
  const [editCatColor, setEditCatColor] = useState('#0F766E');
  const [confirmDeleteCatId, setConfirmDeleteCatId] = useState<string | null>(null);

  // Health refresh
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [healthError, setHealthError] = useState<string | null>(null);

  // Mobile API endpoint & offline daily reminder state
  const nativeAndroid = isNativeAndroid();
  const [apiUrlInput, setApiUrlInput] = useState<string>(() => getApiBaseUrl());
  const [savingApiUrl, setSavingApiUrl] = useState(false);
  const [apiUrlError, setApiUrlError] = useState<string | null>(null);

  const initialReminder = getReminderSettings();
  const [reminderEnabled, setReminderEnabled] = useState<boolean>(initialReminder.enabled);
  const [reminderTime, setReminderTime] = useState<string>(
    () =>
      `${String(initialReminder.hour).padStart(2, '0')}:${String(initialReminder.minute).padStart(2, '0')}`,
  );
  const [savingReminder, setSavingReminder] = useState(false);
  const [reminderError, setReminderError] = useState<string | null>(null);

  // In-app Android APK update state
  const [updateResult, setUpdateResult] = useState<AppUpdateCheckResult | null>(appUpdateInfo);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<AppUpdateProgress | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);

  // Admin Zero-Peek state (only loaded when user.role === 'admin')
  const isAdmin = user.role === 'admin';
  const [invites, setInvites] = useState<UserInvite[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminError, setAdminError] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [sendingInvite, setSendingInvite] = useState(false);
  const [adminActionId, setAdminActionId] = useState<string | null>(null);

  const refreshHealth = useCallback(async () => {
    setCheckingHealth(true);
    setHealthError(null);
    try {
      const resp = await getHealth();
      onHealthUpdate(resp);
    } catch (err) {
      setHealthError(err instanceof ApiError ? err.message : 'Không kết nối được tới API.');
    } finally {
      setCheckingHealth(false);
    }
  }, [onHealthUpdate]);

  useEffect(() => {
    if (appUpdateInfo) {
      setUpdateResult(appUpdateInfo);
    }
  }, [appUpdateInfo]);

  const handleCheckAppUpdate = useCallback(
    async (options: { silent?: boolean; signal?: AbortSignal } = {}) => {
      const { silent = false, signal } = options;
      setCheckingUpdate(true);
      setUpdateError(null);
      try {
        const res = await checkForAppUpdate(signal);
        if (signal?.aborted) return;
        setUpdateResult(res);
        onAppUpdateInfoChange?.(res);
        if (!silent) {
          if (res.hasUpdate) {
            onNotify('info', `Đã tìm thấy bản BillBox Android v${res.remote.latestVersionName}.`);
          } else if (res.remote.latestVersionCode > 0 && res.remote.downloadUrl) {
            onNotify(
              'success',
              res.nativeAndroid
                ? `Bạn đang dùng bản mới nhất (v${res.installed?.versionName ?? res.remote.latestVersionName}).`
                : `Bản APK mới nhất hiện là v${res.remote.latestVersionName}.`,
            );
          } else {
            onNotify('info', 'Hiện chưa có gói phát hành APK mới trên máy chủ.');
          }
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        const msg =
          err instanceof ApiError ? err.message : 'Không kiểm tra được bản cập nhật mới lúc này.';
        if (!silent) {
          setUpdateError(msg);
          onNotify('error', msg);
        }
      } finally {
        if (!signal?.aborted) {
          setCheckingUpdate(false);
        }
      }
    },
    [onAppUpdateInfoChange, onNotify],
  );

  useEffect(() => {
    if (appUpdateInfo !== null) return;
    const controller = new AbortController();
    void handleCheckAppUpdate({ silent: true, signal: controller.signal });
    return () => controller.abort();
  }, [appUpdateInfo, handleCheckAppUpdate]);

  const handleInstallAndroidUpdate = async () => {
    const url = updateResult?.remote.downloadUrl?.trim();
    if (!url || installingUpdate) return;
    setInstallingUpdate(true);
    setUpdateError(null);
    setDownloadProgress({ downloadedBytes: 0, totalBytes: 0, percent: 0 });
    try {
      const res = await installAndroidAppUpdate(url, (progress) => {
        setDownloadProgress(progress);
      });
      if (res.status === 'permission_required') {
        onNotify(
          'info',
          'Vui lòng bật "Cho phép cài đặt ứng dụng từ nguồn này" trong Cài đặt Android rồi quay lại bấm cập nhật.',
        );
      } else {
        onNotify('success', 'Đã tải xong bản APK mới và mở trình cài đặt Android.');
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Không thể tải hoặc mở trình cài đặt APK mới.';
      setUpdateError(msg);
      onNotify('error', msg);
    } finally {
      setInstallingUpdate(false);
      setDownloadProgress(null);
    }
  };

  const handleSaveApiBaseUrl = async (rawUrl: string) => {
    const trimmed = rawUrl.trim().replace(/\/+$/, '');
    if (trimmed && !/^https?:\/\/[^/\s]+/i.test(trimmed)) {
      setApiUrlError('Địa chỉ máy chủ cần bắt đầu bằng http:// hoặc https://');
      return;
    }

    setSavingApiUrl(true);
    setApiUrlError(null);
    setHealthError(null);
    setApiBaseUrl(trimmed);
    setApiUrlInput(getApiBaseUrl());

    try {
      const resp = await getHealth();
      onHealthUpdate(resp);
      onNotify(
        'success',
        `Đã lưu địa chỉ máy chủ và kết nối tới ${resp.app} (${resp.dbSchema}).`,
      );
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : 'Đã lưu địa chỉ nhưng không kết nối được tới máy chủ BillBox.';
      setApiUrlError(msg);
      onNotify('error', msg);
    } finally {
      setSavingApiUrl(false);
    }
  };

  const handleSaveReminder = async (e: FormEvent) => {
    e.preventDefault();
    setReminderError(null);
    const [hourStr = '21', minuteStr = '00'] = reminderTime.split(':');
    const hour = Number.parseInt(hourStr, 10);
    const minute = Number.parseInt(minuteStr, 10);
    if (!Number.isFinite(hour) || !Number.isFinite(minute)) {
      setReminderError('Vui lòng chọn giờ nhắc hợp lệ (HH:MM).');
      return;
    }

    setSavingReminder(true);
    try {
      const result = await saveDailyReminder(reminderEnabled, hour, minute);
      setReminderEnabled(result.settings.enabled);
      setReminderTime(
        `${String(result.settings.hour).padStart(2, '0')}:${String(result.settings.minute).padStart(2, '0')}`,
      );

      if (result.permissionDenied) {
        const msg =
          'Ứng dụng chưa được cấp quyền thông báo trên Android. Hãy bật quyền Thông báo trong Cài đặt thiết bị.';
        setReminderError(msg);
        onNotify('error', msg);
      } else if (!result.settings.enabled) {
        onNotify('info', 'Đã tắt nhắc ghi sổ hằng ngày.');
      } else if (result.nativeScheduled) {
        onNotify(
          'success',
          `Đã đặt nhắc ghi sổ ngoại tuyến hằng ngày lúc ${String(result.settings.hour).padStart(2, '0')}:${String(result.settings.minute).padStart(2, '0')}.`,
        );
      } else {
        onNotify(
          'info',
          `Đã lưu giờ nhắc ${String(result.settings.hour).padStart(2, '0')}:${String(result.settings.minute).padStart(2, '0')} (thông báo đẩy cục bộ hoạt động trên ứng dụng Android).`,
        );
      }
    } catch {
      const msg = 'Không thể cập nhật lịch nhắc lúc này. Vui lòng thử lại.';
      setReminderError(msg);
      onNotify('error', msg);
    } finally {
      setSavingReminder(false);
    }
  };

  const loadAdminData = useCallback(
    async (signal?: AbortSignal) => {
      if (!isAdmin) return;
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
    [isAdmin],
  );

  useEffect(() => {
    if (!isAdmin) return;
    const controller = new AbortController();
    void loadAdminData(controller.signal);
    return () => controller.abort();
  }, [isAdmin, loadAdminData]);

  const handleAddCategory = async (e: FormEvent) => {
    e.preventDefault();
    setCatError(null);
    const trimmed = catName.trim();
    if (!trimmed) {
      setCatError('Vui lòng nhập tên danh mục.');
      return;
    }

    setCatBusy(true);
    try {
      await createCategory({
        name: trimmed,
        type: catType,
        icon: '',
        color: catColor,
      });
      setCatName('');
      await onCategoriesChange();
      onNotify('success', `Đã thêm danh mục "${trimmed}".`);
    } catch (err) {
      setCatError(err instanceof ApiError ? err.message : 'Không thể tạo danh mục.');
    } finally {
      setCatBusy(false);
    }
  };

  const startEditCategory = (cat: Category) => {
    setEditingCatId(cat.id);
    setEditCatName(cat.name);
    setEditCatColor(cat.color || '#7A5C9A');
    setConfirmDeleteCatId(null);
    setCatError(null);
  };

  const handleSaveCategory = async (catId: string) => {
    const trimmed = editCatName.trim();
    if (!trimmed) {
      setCatError('Tên danh mục không được để trống.');
      return;
    }
    setCatBusy(true);
    setCatError(null);
    try {
      await updateCategory(catId, { name: trimmed, color: editCatColor });
      setEditingCatId(null);
      await onCategoriesChange();
      onNotify('success', `Đã cập nhật danh mục "${trimmed}".`);
    } catch (err) {
      setCatError(err instanceof ApiError ? err.message : 'Không thể cập nhật danh mục.');
    } finally {
      setCatBusy(false);
    }
  };

  const handleDeleteCategory = async (cat: Category) => {
    if (confirmDeleteCatId !== cat.id) {
      setConfirmDeleteCatId(cat.id);
      setEditingCatId(null);
      return;
    }
    setCatBusy(true);
    setCatError(null);
    try {
      await deleteCategory(cat.id);
      setConfirmDeleteCatId(null);
      await onCategoriesChange();
      onNotify(
        'info',
        `Đã xóa danh mục "${cat.name}". Giao dịch cũ giữ trạng thái Chưa phân loại.`,
      );
    } catch (err) {
      setCatError(err instanceof ApiError ? err.message : 'Không thể xóa danh mục.');
    } finally {
      setCatBusy(false);
    }
  };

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

  const nowMs = Date.now();

  return (
    <div className="flex min-w-0 flex-col gap-5 px-4 py-5 md:px-7 md:py-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-[22px] font-extrabold leading-tight text-[#2E1F3D]">
            Cài đặt &amp; Riêng tư
          </h1>
          <p className="mt-1 text-[14px] text-[#5C4A6B]">
            Quản lý danh mục cá nhân, kiểm tra kết nối máy chủ và phạm vi bảo mật Zero-Peek.
          </p>
        </div>
      </header>

      {/* Row 1: Personal Categories + System Health & Account */}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
        {/* Personal Categories */}
        <section className="bb-card flex min-w-0 flex-col gap-4 p-5">
          <div>
            <h2 className="font-display text-[17.5px] font-extrabold text-[#2E1F3D]">
              Danh mục cá nhân
            </h2>
            <p className="mt-0.5 text-[13.5px] text-[#5C4A6B]">
              Riêng từng tài khoản · Xóa danh mục sẽ giữ giao dịch ở mục Chưa phân loại.
            </p>
          </div>

          {catError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[14px] bg-[#FFE1E8] px-3.5 py-3 text-[13.5px] font-semibold text-[#B8264A]"
            >
              <AlertIcon size={17} className="mt-0.5 shrink-0" />
              <span>{catError}</span>
            </div>
          )}

          {/* Add Category Form */}
          <form onSubmit={(e) => void handleAddCategory(e)} className="flex flex-col gap-3" noValidate>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                aria-label="Tên danh mục mới"
                placeholder="Tên danh mục mới (vd: Cà phê, Điện nước...)"
                className="bb-input min-w-[180px] flex-1"
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                maxLength={60}
                disabled={catBusy}
                required
              />
              <select
                aria-label="Loại danh mục"
                value={catType}
                onChange={(e) => setCatType(e.target.value as TransactionType)}
                disabled={catBusy}
                className="min-h-[44px] rounded-[12px] border border-[#E3C9AE] bg-[#FFFFFF] px-3 py-2 text-[14px] font-semibold text-[#2E1F3D]"
              >
                <option value="expense">Chi</option>
                <option value="income">Thu</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] font-semibold text-[#44335A]">Màu chấm:</span>
                {COLOR_PRESETS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    aria-label={`Chọn màu ${hex}`}
                    onClick={() => setCatColor(hex)}
                    className={`flex h-7 w-7 items-center justify-center rounded-full border transition cursor-pointer ${
                      catColor.toUpperCase() === hex.toUpperCase()
                        ? 'border-[#2E1F3D] ring-2 ring-[#C23C26]/40'
                        : 'border-[#E3C9AE]'
                    }`}
                    style={{ backgroundColor: '#FFFFFF' }}
                  >
                    <span
                      className="inline-block h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: hex }}
                    />
                  </button>
                ))}
                <input
                  type="color"
                  aria-label="Chọn màu tùy chỉnh"
                  value={catColor}
                  onChange={(e) => setCatColor(e.target.value)}
                  className="h-8 w-9 cursor-pointer rounded-[8px] border border-[#E3C9AE] bg-[#FFFFFF] p-0.5"
                />
              </div>

              <button
                type="submit"
                disabled={catBusy}
                className="bb-btn-primary min-h-[40px] px-4 py-2 text-[13.5px]"
              >
                <PlusIcon size={15} />
                <span>Thêm danh mục</span>
              </button>
            </div>
          </form>

          {/* Category List */}
          <div className="flex flex-col gap-2">
            {categories.length === 0 ? (
              <div className="rounded-[14px] bg-[#FFF2E4] px-4 py-6 text-center text-[14px] text-[#5C4A6B]">
                Bạn chưa có danh mục nào.
              </div>
            ) : (
              categories.map((cat) => {
                const isEditing = editingCatId === cat.id;
                const isConfirmDelete = confirmDeleteCatId === cat.id;

                if (isEditing) {
                  return (
                    <div
                      key={cat.id}
                      className="flex flex-wrap items-center gap-2 rounded-[14px] border border-[#E3C9AE] bg-[#FFF2E4] p-3"
                    >
                      <input
                        type="color"
                        aria-label="Sửa màu danh mục"
                        value={editCatColor}
                        onChange={(e) => setEditCatColor(e.target.value)}
                        className="h-9 w-10 shrink-0 cursor-pointer rounded-[8px] border border-[#E3C9AE] bg-[#FFFFFF] p-0.5"
                      />
                      <input
                        type="text"
                        aria-label="Sửa tên danh mục"
                        value={editCatName}
                        onChange={(e) => setEditCatName(e.target.value)}
                        maxLength={60}
                        className="bb-input min-w-[140px] flex-1 py-1.5"
                        disabled={catBusy}
                      />
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleSaveCategory(cat.id)}
                          disabled={catBusy}
                          className="bb-btn-primary min-h-[36px] px-3.5 py-1.5 text-[13px]"
                        >
                          <CheckIcon size={14} />
                          <span>Lưu</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingCatId(null)}
                          disabled={catBusy}
                          aria-label="Hủy sửa"
                          className="bb-btn-secondary min-h-[36px] px-3 py-1.5 text-[13px]"
                        >
                          <CloseIcon size={14} />
                        </button>
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={cat.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[#F1E1D0] bg-[#FFF2E4] px-3.5 py-2.5"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className="inline-block h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: cat.color || '#7A5C9A' }}
                        aria-hidden="true"
                      />
                      <strong className="truncate text-[14.5px] font-bold text-[#2E1F3D]">
                        {cat.name}
                      </strong>
                      <span
                        className={`inline-flex shrink-0 rounded-full px-2 py-0.5 text-[12px] font-bold ${
                          cat.type === 'income'
                            ? 'bg-[#D6F2E5] text-[#0D6B4A]'
                            : 'bg-[#FFFFFF] text-[#44335A]'
                        }`}
                      >
                        {cat.type === 'income' ? 'Thu' : 'Chi'}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {isConfirmDelete ? (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleDeleteCategory(cat)}
                            disabled={catBusy}
                            className="bb-btn-danger min-h-[34px] px-3 py-1 text-[12.5px]"
                          >
                            Xóa ngay
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteCatId(null)}
                            disabled={catBusy}
                            className="bb-btn-secondary min-h-[34px] px-3 py-1 text-[12.5px]"
                          >
                            Hủy
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => startEditCategory(cat)}
                            disabled={catBusy}
                            aria-label={`Sửa danh mục ${cat.name}`}
                            className="flex h-9 w-9 items-center justify-center rounded-full border border-[#F1E1D0] bg-[#FFFFFF] text-[#44335A] hover:border-[#E3C9AE] hover:text-[#2E1F3D] cursor-pointer"
                          >
                            <EditIcon size={15} />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteCategory(cat)}
                            disabled={catBusy}
                            aria-label={`Xóa danh mục ${cat.name}`}
                            className="flex h-9 w-9 items-center justify-center rounded-full border border-[#F1E1D0] bg-[#FFFFFF] text-[#B8264A] hover:bg-[#FFE1E8] cursor-pointer"
                          >
                            <TrashIcon size={15} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Right Column: Account + Health Status */}
        <div className="flex min-w-0 flex-col gap-5">
          {/* Account Card */}
          <section className="bb-card flex flex-col gap-4 p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="font-display text-[17.5px] font-extrabold text-[#2E1F3D]">
                  Tài khoản hiện tại
                </h2>
                <p className="mt-0.5 text-[13.5px] text-[#5C4A6B]">
                  Mọi truy vấn dữ liệu được khóa chặt theo mã tài khoản của bạn.
                </p>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#FFE1D8] px-3 py-1 text-[12px] font-bold text-[#C23C26]">
                <SettingsShieldIcon size={13} />
                <span>{user.role === 'admin' ? 'Admin' : 'Thành viên'}</span>
              </span>
            </div>

            <dl className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="rounded-[14px] border border-[#F1E1D0] bg-[#FFF2E4] px-3.5 py-2.5">
                <dt className="text-[12.5px] font-semibold text-[#5C4A6B]">Tên hiển thị</dt>
                <dd className="mt-0.5 text-[14.5px] font-bold text-[#2E1F3D]">{user.displayName}</dd>
              </div>
              <div className="rounded-[14px] border border-[#F1E1D0] bg-[#FFF2E4] px-3.5 py-2.5">
                <dt className="text-[12.5px] font-semibold text-[#5C4A6B]">Email đăng nhập</dt>
                <dd className="mt-0.5 truncate text-[14.5px] font-bold text-[#2E1F3D]">{user.email}</dd>
              </div>
            </dl>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={onLogout}
                className="bb-btn-secondary min-h-[42px] px-4 py-2 text-[14px]"
              >
                <LogOutIcon size={15} />
                <span>Đăng xuất khỏi thiết bị này</span>
              </button>
            </div>
          </section>

          {/* System Health Card */}
          <section className="bb-card flex flex-col gap-4 p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="font-display text-[17.5px] font-extrabold text-[#2E1F3D]">
                  Trạng thái kết nối
                </h2>
                <p className="mt-0.5 text-[13.5px] text-[#5C4A6B]">
                  Kiểm tra trực tiếp máy chủ BillBox và schema PostgreSQL.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void refreshHealth()}
                disabled={checkingHealth}
                className="bb-btn-secondary min-h-[38px] px-3.5 py-1.5 text-[13.5px]"
              >
                <RefreshIcon size={14} />
                <span>{checkingHealth ? 'Đang kiểm tra...' : 'Kiểm tra lại'}</span>
              </button>
            </div>

            {healthError && (
              <div
                role="alert"
                className="rounded-[14px] bg-[#FFE1E8] px-3.5 py-3 text-[13.5px] font-semibold text-[#B8264A]"
              >
                {healthError}
              </div>
            )}

            <dl className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="rounded-[14px] border border-[#F1E1D0] bg-[#FFF2E4] px-3.5 py-2.5">
                <dt className="text-[12.5px] font-semibold text-[#5C4A6B]">Dịch vụ API</dt>
                <dd className="mt-0.5 text-[14.5px] font-bold text-[#0D6B4A]">
                  {health ? `${health.status.toUpperCase()} · ${health.app}` : 'Chưa rõ'}
                </dd>
              </div>
              <div className="rounded-[14px] border border-[#F1E1D0] bg-[#FFF2E4] px-3.5 py-2.5">
                <dt className="text-[12.5px] font-semibold text-[#5C4A6B]">Schema PostgreSQL</dt>
                <dd className="bb-num mt-0.5 text-[14.5px] font-bold text-[#2E1F3D]">
                  {health?.dbSchema ?? '—'}
                </dd>
              </div>
              <div className="rounded-[14px] border border-[#F1E1D0] bg-[#FFF2E4] px-3.5 py-2.5 sm:col-span-2">
                <dt className="text-[12.5px] font-semibold text-[#5C4A6B]">Kết nối cơ sở dữ liệu</dt>
                <dd className="mt-1 flex items-center gap-2 text-[14px] font-bold">
                  <span
                    className={`inline-block h-2.5 w-2.5 rounded-full ${
                      health?.dbConnected ? 'bg-[#0D6B4A]' : 'bg-[#8F4300]'
                    }`}
                  />
                  <span className={health?.dbConnected ? 'text-[#0D6B4A]' : 'text-[#8F4300]'}>
                    {health?.dbConnected ? 'Đã kết nối ổn định' : 'Chưa kết nối cơ sở dữ liệu'}
                  </span>
                </dd>
              </div>
            </dl>
          </section>

          {/* Mobile App & Offline Daily Reminder Card */}
          <section
            aria-label="Ứng dụng di động và Nhắc ghi hằng ngày"
            className="bb-card flex flex-col gap-4 p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="font-display text-[17.5px] font-extrabold text-[#2E1F3D]">
                  Ứng dụng di động &amp; Nhắc ghi hằng ngày
                </h2>
                <p className="mt-0.5 text-[13.5px] text-[#5C4A6B]">
                  Đổi máy chủ API cho bản Android và đặt lịch nhắc ghi sổ cục bộ ngoại tuyến.
                </p>
              </div>
              <span
                className={`inline-flex items-center rounded-full px-3 py-1 text-[12px] font-bold ${
                  nativeAndroid
                    ? 'bg-[#D6F2E5] text-[#0D6B4A]'
                    : 'bg-[#FFF2E4] text-[#44335A]'
                }`}
              >
                {nativeAndroid ? 'Android APK' : 'Trình duyệt Web'}
              </span>
            </div>

            {/* API Endpoint Block */}
            <div className="flex flex-col gap-2.5 rounded-[16px] border border-[#F1E1D0] bg-[#FFF2E4]/70 p-3.5">
              <div className="flex items-center gap-2 text-[14px] font-bold text-[#2E1F3D]">
                <ServerIcon size={15} className="shrink-0 text-[#C23C26]" />
                <span>Địa chỉ máy chủ API</span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  disabled={savingApiUrl}
                  onClick={() => void handleSaveApiBaseUrl(DEFAULT_NATIVE_API_BASE_URL)}
                  className={`min-h-[34px] rounded-full px-3 py-1 text-[12px] font-bold transition cursor-pointer ${
                    apiUrlInput === DEFAULT_NATIVE_API_BASE_URL
                      ? 'bg-[#C23C26] text-[#FFFFFF]'
                      : 'border border-[#E3C9AE] bg-[#FFFFFF] text-[#44335A] hover:bg-[#FFEEDE]'
                  }`}
                >
                  HomeServer (HTTPS)
                </button>
                <button
                  type="button"
                  disabled={savingApiUrl}
                  onClick={() => void handleSaveApiBaseUrl(USB_DEBUG_API_BASE_URL)}
                  className={`min-h-[34px] rounded-full px-3 py-1 text-[12px] font-bold transition cursor-pointer ${
                    apiUrlInput === USB_DEBUG_API_BASE_URL
                      ? 'bg-[#C23C26] text-[#FFFFFF]'
                      : 'border border-[#E3C9AE] bg-[#FFFFFF] text-[#44335A] hover:bg-[#FFEEDE]'
                  }`}
                >
                  USB Debug (127.0.0.1:8095)
                </button>
                {!nativeAndroid && (
                  <button
                    type="button"
                    disabled={savingApiUrl}
                    onClick={() => void handleSaveApiBaseUrl('')}
                    className={`min-h-[34px] rounded-full px-3 py-1 text-[12px] font-bold transition cursor-pointer ${
                      apiUrlInput === ''
                        ? 'bg-[#C23C26] text-[#FFFFFF]'
                        : 'border border-[#E3C9AE] bg-[#FFFFFF] text-[#44335A] hover:bg-[#FFEEDE]'
                    }`}
                  >
                    Mặc định cùng tên miền
                  </button>
                )}
              </div>

              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="url"
                  inputMode="url"
                  aria-label="Địa chỉ máy chủ BillBox"
                  placeholder={DEFAULT_NATIVE_API_BASE_URL}
                  value={apiUrlInput}
                  onChange={(e) => setApiUrlInput(e.target.value)}
                  disabled={savingApiUrl}
                  className="bb-input flex-1"
                />
                <button
                  type="button"
                  disabled={savingApiUrl}
                  onClick={() => void handleSaveApiBaseUrl(apiUrlInput)}
                  className="bb-btn-secondary min-h-[42px] shrink-0 px-4 py-2 text-[13.5px]"
                >
                  <RefreshIcon size={14} />
                  <span>{savingApiUrl ? 'Đang kiểm tra...' : 'Lưu & Kiểm tra'}</span>
                </button>
              </div>

              {apiUrlError && (
                <p
                  role="alert"
                  className="rounded-[10px] bg-[#FFE1E8] px-3 py-2 text-[13px] font-semibold text-[#B8264A]"
                >
                  {apiUrlError}
                </p>
              )}
            </div>

            {/* Offline Daily Reminder Block */}
            <form
              onSubmit={(e) => void handleSaveReminder(e)}
              className="flex flex-col gap-3 rounded-[16px] border border-[#F1E1D0] bg-[#FFF2E4]/70 p-3.5"
              noValidate
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[14px] font-bold text-[#2E1F3D]">
                  <BellIcon size={15} className="shrink-0 text-[#C23C26]" />
                  <span>Nhắc ghi sổ hằng ngày (ngoại tuyến)</span>
                </div>
                <div
                  role="group"
                  aria-label="Bật tắt nhắc ghi hằng ngày"
                  className="inline-flex rounded-full border border-[#E3C9AE] bg-[#FFFFFF] p-0.5"
                >
                  <button
                    type="button"
                    onClick={() => setReminderEnabled(true)}
                    disabled={savingReminder}
                    className={`min-h-[32px] rounded-full px-3 py-1 text-[12px] font-bold transition cursor-pointer ${
                      reminderEnabled ? 'bg-[#FFC94D] text-[#3B2A4A]' : 'text-[#5C4A6B]'
                    }`}
                  >
                    Bật
                  </button>
                  <button
                    type="button"
                    onClick={() => setReminderEnabled(false)}
                    disabled={savingReminder}
                    className={`min-h-[32px] rounded-full px-3 py-1 text-[12px] font-bold transition cursor-pointer ${
                      !reminderEnabled ? 'bg-[#FFE1D8] text-[#C23C26]' : 'text-[#5C4A6B]'
                    }`}
                  >
                    Tắt
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-end justify-between gap-3">
                <label className="flex flex-col gap-1">
                  <span className="text-[12.5px] font-semibold text-[#44335A]">
                    Giờ nhắc mỗi ngày
                  </span>
                  <input
                    type="time"
                    value={reminderTime}
                    onChange={(e) => setReminderTime(e.target.value)}
                    disabled={savingReminder || !reminderEnabled}
                    className="bb-input bb-num w-[140px] py-2 font-semibold"
                  />
                </label>

                <button
                  type="submit"
                  disabled={savingReminder}
                  className="bb-btn-primary min-h-[42px] px-4 py-2 text-[13.5px]"
                >
                  <CheckIcon size={15} />
                  <span>{savingReminder ? 'Đang lưu...' : 'Lưu lịch nhắc'}</span>
                </button>
              </div>

              <p className="text-[12.5px] text-[#5C4A6B]">
                {nativeAndroid
                  ? 'Thông báo lặp lại hằng ngày ngay trên máy Android, không cần Internet hay Firebase.'
                  : 'Cài đặt được lưu trên trình duyệt; thông báo đẩy cục bộ hoạt động khi mở trên ứng dụng BillBox Android.'}
              </p>

              {reminderError && (
                <p
                  role="alert"
                  className="rounded-[10px] bg-[#FFE1E8] px-3 py-2 text-[13px] font-semibold text-[#B8264A]"
                >
                  {reminderError}
                </p>
              )}
            </form>
          </section>

          {/* In-App & APK Auto-Update Card */}
          <section
            aria-label="Cập nhật ứng dụng"
            className="bb-card flex min-w-0 flex-col gap-3.5 p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-2.5">
              <div className="min-w-0 flex-1">
                <h2 className="font-display text-[17.5px] font-extrabold text-[#2E1F3D]">
                  Cập nhật ứng dụng
                </h2>
                <p className="mt-0.5 text-[13.5px] text-[#5C4A6B]">
                  {nativeAndroid
                    ? 'Kiểm tra và cài đặt trực tiếp bản APK mới từ máy chủ hoặc GitHub Releases.'
                    : 'Bản Web luôn tự động cập nhật theo HomeServer; kiểm tra và tải APK Android tại đây.'}
                </p>
              </div>
              <button
                type="button"
                disabled={checkingUpdate || installingUpdate}
                onClick={() => void handleCheckAppUpdate({ silent: false })}
                className="bb-btn-secondary min-h-[38px] shrink-0 px-3.5 py-1.5 text-[13px]"
              >
                <RefreshIcon size={14} className={checkingUpdate ? 'animate-spin' : ''} />
                <span>{checkingUpdate ? 'Đang kiểm tra...' : 'Kiểm tra bản mới'}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[#F1E1D0] bg-[#FFF2E4]/70 px-3.5 py-2.5 text-[13.5px]">
              <span className="font-semibold text-[#44335A]">Phiên bản hiện tại</span>
              <span className="bb-num font-bold text-[#2E1F3D]">
                {nativeAndroid && updateResult?.installed
                  ? `Android v${updateResult.installed.versionName} (mã ${updateResult.installed.versionCode})`
                  : nativeAndroid
                    ? 'Android APK (đang đọc phiên bản...)'
                    : 'Bản Web (tự đồng bộ máy chủ)'}
              </span>
            </div>

            {updateResult &&
            updateResult.remote.latestVersionCode > 0 &&
            updateResult.remote.downloadUrl ? (
              <div className="flex flex-col gap-3 rounded-[16px] border border-[#F1E1D0] bg-[#FFF7EC] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="bb-num text-[15px] font-extrabold text-[#2E1F3D]">
                      v{updateResult.remote.latestVersionName}
                    </span>
                    <span className="bb-num inline-flex rounded-full bg-[#FFEEDE] px-2.5 py-0.5 text-[12px] font-bold text-[#44335A]">
                      Mã {updateResult.remote.latestVersionCode}
                    </span>
                  </div>
                  <span
                    className={`inline-flex rounded-full px-2.5 py-0.5 text-[12px] font-bold ${
                      updateResult.hasUpdate
                        ? 'bg-[#FFE9B3] text-[#8F4300]'
                        : 'bg-[#D6F2E5] text-[#0D6B4A]'
                    }`}
                  >
                    {nativeAndroid
                      ? updateResult.hasUpdate
                        ? 'Có bản mới'
                        : 'Đã cập nhật mới nhất'
                      : 'APK sẵn sàng'}
                  </span>
                </div>

                {updateResult.remote.releaseNotes && (
                  <p className="whitespace-pre-line break-words text-[13px] leading-relaxed text-[#44335A]">
                    {updateResult.remote.releaseNotes}
                  </p>
                )}

                {installingUpdate && downloadProgress && (
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between text-[12.5px] font-semibold text-[#44335A]">
                      <span>Đang tải gói cài đặt APK...</span>
                      <span className="bb-num font-bold text-[#2E1F3D]">
                        {downloadProgress.percent >= 0 ? `${downloadProgress.percent}%` : 'Đang tải'}
                      </span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label="Tiến trình tải bản cập nhật APK"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={downloadProgress.percent >= 0 ? downloadProgress.percent : 0}
                      className="h-2 w-full overflow-hidden rounded-full bg-[#FFEEDE]"
                    >
                      <div
                        className="h-full rounded-full bg-[#FFC94D] transition-all duration-150"
                        style={{
                          width: `${
                            downloadProgress.percent >= 0
                              ? Math.min(100, Math.max(8, downloadProgress.percent))
                              : 50
                          }%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2.5">
                  {nativeAndroid && updateResult.hasUpdate ? (
                    <button
                      type="button"
                      disabled={installingUpdate || checkingUpdate}
                      onClick={() => void handleInstallAndroidUpdate()}
                      className="bb-btn-primary min-h-[42px] px-4 py-2 text-[14px]"
                    >
                      <DownloadIcon size={16} />
                      <span>
                        {installingUpdate ? 'Đang tải & mở cài đặt...' : 'Tải & Cài đặt bản mới'}
                      </span>
                    </button>
                  ) : (
                    <a
                      href={updateResult.remote.downloadUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="bb-btn-secondary min-h-[40px] px-4 py-2 text-[13.5px]"
                    >
                      <DownloadIcon size={15} />
                      <span>Tải file APK mới nhất</span>
                    </a>
                  )}
                </div>
              </div>
            ) : (
              <p className="rounded-[14px] border border-[#F1E1D0] bg-[#FFF7EC] px-3.5 py-2.5 text-[13px] font-medium text-[#5C4A6B]">
                {checkingUpdate
                  ? 'Đang kiểm tra thông tin phát hành APK mới...'
                  : 'Chưa có gói phát hành APK mới được cấu hình trên máy chủ.'}
              </p>
            )}

            {updateError && (
              <p
                role="alert"
                className="rounded-[10px] bg-[#FFE1E8] px-3 py-2 text-[13px] font-semibold text-[#B8264A]"
              >
                {updateError}
              </p>
            )}
          </section>
        </div>
      </div>

      {/* Row 2: Admin Zero-Peek Management (ONLY when user.role === 'admin') */}
      {isAdmin && (
        <section
          aria-label="Quản trị Zero-Peek"
          className="bb-card flex min-w-0 flex-col gap-4 p-5 sm:p-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="max-w-[700px]">
              <h2 className="font-display text-[18px] font-extrabold text-[#2E1F3D]">
                Quản trị Zero-Peek (Lời mời 48h &amp; Tài khoản)
              </h2>
              <p className="mt-1 text-[13.5px] text-[#5C4A6B]">
                Ranh giới bảo mật bắt buộc: Quản trị viên chỉ có quyền gửi/thu hồi lời mời email và
                bật/tắt tài khoản — <strong>không thể xem</strong> giao dịch, số dư, danh mục hay ảnh
                hóa đơn của bất kỳ thành viên nào khác.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FFE1D8] px-3 py-1 text-[12px] font-bold text-[#C23C26]">
                <SettingsShieldIcon size={13} />
                <span>Zero-Peek Enforced</span>
              </span>
              <button
                type="button"
                onClick={() => void loadAdminData()}
                disabled={adminLoading}
                className="bb-btn-secondary min-h-[36px] px-3 py-1.5 text-[13px]"
              >
                <RefreshIcon size={14} />
                <span>Làm mới</span>
              </button>
            </div>
          </div>

          {adminError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[14px] bg-[#FFE1E8] px-3.5 py-3 text-[13.5px] font-semibold text-[#B8264A]"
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
              placeholder="Nhập email thành viên mới để gửi liên kết lời mời 48 giờ..."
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
              <h3 className="text-[14px] font-bold text-[#44335A]">
                Lời mời đã phát hành ({invites.length})
              </h3>
              {adminLoading && invites.length === 0 ? (
                <div className="rounded-[14px] bg-[#FFF2E4] px-4 py-5 text-[13.5px] text-[#5C4A6B]">
                  Đang tải danh sách lời mời...
                </div>
              ) : invites.length === 0 ? (
                <div className="rounded-[14px] bg-[#FFF2E4] px-4 py-5 text-[13.5px] text-[#5C4A6B]">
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
                        className="flex flex-wrap items-center justify-between gap-2.5 rounded-[14px] border border-[#F1E1D0] bg-[#FFF2E4] px-3.5 py-3"
                      >
                        <div className="min-w-0 flex-1">
                          <strong className="block truncate text-[14px] font-bold text-[#2E1F3D]">
                            {inv.email}
                          </strong>
                          <span className="bb-num block text-[12.5px] text-[#5C4A6B]">
                            {isAccepted
                              ? `Kích hoạt lúc ${formatDateTimeVi(inv.acceptedAt!)}`
                              : `Hết hạn: ${formatDateTimeVi(inv.expiresAt)}`}
                          </span>
                        </div>

                        {isAccepted ? (
                          <span className="inline-flex rounded-full bg-[#D6F2E5] px-2.5 py-0.5 text-[12px] font-bold text-[#0D6B4A]">
                            Đã nhận
                          </span>
                        ) : isExpired ? (
                          <div className="flex items-center gap-2">
                            <span className="inline-flex rounded-full bg-[#FFE1E8] px-2.5 py-0.5 text-[12px] font-bold text-[#B8264A]">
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
                            <span className="inline-flex rounded-full bg-[#FFE9B3] px-2.5 py-0.5 text-[12px] font-bold text-[#8F4300]">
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
              <h3 className="text-[14px] font-bold text-[#44335A]">
                Tài khoản thành viên ({users.length})
              </h3>
              {adminLoading && users.length === 0 ? (
                <div className="rounded-[14px] bg-[#FFF2E4] px-4 py-5 text-[13.5px] text-[#5C4A6B]">
                  Đang tải danh sách tài khoản...
                </div>
              ) : users.length === 0 ? (
                <div className="rounded-[14px] bg-[#FFF2E4] px-4 py-5 text-[13.5px] text-[#5C4A6B]">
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
                        className="flex flex-wrap items-center justify-between gap-2.5 rounded-[14px] border border-[#F1E1D0] bg-[#FFF2E4] px-3.5 py-3"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <strong className="truncate text-[14px] font-bold text-[#2E1F3D]">
                              {member.displayName}
                            </strong>
                            <span className="inline-flex rounded-full border border-[#E3C9AE] bg-[#FFFFFF] px-2 py-0.5 text-[12px] font-bold text-[#44335A]">
                              {member.role}
                            </span>
                            <span
                              className={`inline-flex rounded-full px-2 py-0.5 text-[12px] font-bold ${
                                isActive
                                  ? 'bg-[#D6F2E5] text-[#0D6B4A]'
                                  : 'bg-[#FFE1E8] text-[#B8264A]'
                              }`}
                            >
                              {isActive ? 'Hoạt động' : 'Đã khóa'}
                            </span>
                          </div>
                          <span className="block truncate text-[12.5px] text-[#5C4A6B]">
                            {member.email}
                          </span>
                        </div>

                        {isSelf ? (
                          <span className="text-[12.5px] font-semibold text-[#5C4A6B]">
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
      )}
    </div>
  );
}
