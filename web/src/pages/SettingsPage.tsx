import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Category, HealthResponse, TransactionType, User } from '../types/api';
import {
  ApiError,
  createCategory,
  deleteCategory,
  canConfigureServer,
  DEFAULT_NATIVE_API_BASE_URL,
  USB_DEBUG_API_BASE_URL,
  isNativeAndroid,
  getApiBaseUrl,
  getHealth,
  setApiBaseUrl,
  updateCategory,
} from '../lib/api';
import {
  checkForAppUpdate,
  getBiometricTimeoutMinutes,
  getReminderSettings,
  installAndroidAppUpdate,
  saveBiometricTimeoutMinutes,
  saveDailyReminder,
  type AppUpdateCheckResult,
  type AppUpdateProgress,
  type BiometricVaultStatus,
} from '../lib/mobile';
import {
  BIOMETRIC_TIMEOUT_OPTIONS,
  resolveAppUpdateAction,
  type BiometricTimeoutMinutes,
} from '../lib/biometricLock';
import { getInitials } from '../lib/format';
import { parseReminderTime } from '../lib/reminderTime';
import { SettingsGroup, ReminderTimeFields } from '../components/SettingsLayout';
import { AISettingsPanel } from '../components/AISettingsPanel';
import { SettingsSurface } from '../components/SettingsSurface';
import { AdminSettings } from './AdminSettings';
import './SettingsPage.css';
import {
  AlertIcon,
  BellIcon,
  CheckIcon,
  CloseIcon,
  DownloadIcon,
  EditIcon,
  FingerprintIcon,
  LogOutIcon,
  PlusIcon,
  RefreshIcon,
  ServerIcon,
  SettingsShieldIcon,
  ChevronRightIcon,
  LedgerIcon,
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
  adminOpen: boolean;
  onAdminChange: (open: boolean) => void;
  categories: Category[];
  health: HealthResponse | null;
  appUpdateInfo?: AppUpdateCheckResult | null;
  biometricStatus?: BiometricVaultStatus | null;
  biometricBusy?: boolean;
  onToggleBiometric?: (enable: boolean) => Promise<void>;
  onAppUpdateInfoChange?: (info: AppUpdateCheckResult) => void;
  onCategoriesChange: () => Promise<void>;
  onHealthUpdate: (health: HealthResponse) => void;
  onLogout: () => void;
  onNotify: (kind: 'success' | 'error' | 'info', text: string) => void;
}

export default function SettingsPage({
  user,
  adminOpen,
  onAdminChange,
  categories,
  health,
  appUpdateInfo = null,
  biometricStatus = null,
  biometricBusy = false,
  onToggleBiometric,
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

  // Mobile API endpoint, biometric lock & offline daily reminder state
  const nativeAndroid = isNativeAndroid();
  const [biometricTimeout, setBiometricTimeout] = useState<BiometricTimeoutMinutes>(
    getBiometricTimeoutMinutes,
  );
  const [apiUrlInput, setApiUrlInput] = useState<string>(() => getApiBaseUrl());
  const [savingApiUrl, setSavingApiUrl] = useState(false);
  const [apiUrlError, setApiUrlError] = useState<string | null>(null);

  const [initialReminder] = useState(getReminderSettings);
  const [reminderEnabled, setReminderEnabled] = useState<boolean>(initialReminder.enabled);
  const [hourText, setHourText] = useState(() => String(initialReminder.hour).padStart(2, '0'));
  const [minuteText, setMinuteText] = useState(() => String(initialReminder.minute).padStart(2, '0'));
  const [savingReminder, setSavingReminder] = useState(false);
  const [reminderError, setReminderError] = useState<string | null>(null);

  // In-app Android APK update state
  const [updateResult, setUpdateResult] = useState<AppUpdateCheckResult | null>(appUpdateInfo);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<AppUpdateProgress | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);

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
    const time = parseReminderTime(hourText, minuteText) ?? (reminderEnabled ? null : getReminderSettings());
    if (!time) {
      setReminderError('Nhập giờ từ 0 đến 23 và phút từ 0 đến 59.');
      return;
    }

    setSavingReminder(true);
    try {
      const result = await saveDailyReminder(reminderEnabled, time.hour, time.minute);
      setReminderEnabled(result.settings.enabled);
      setHourText(String(result.settings.hour).padStart(2, '0'));
      setMinuteText(String(result.settings.minute).padStart(2, '0'));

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
    setEditCatColor(cat.color || '#8C7AA3');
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

  const restoreAdminFocus = useRef(false);
  const focusAdminTrigger = useCallback((button: HTMLButtonElement | null) => {
    if (button && restoreAdminFocus.current) {
      button.focus();
      restoreAdminFocus.current = false;
    }
  }, []);

  if (adminOpen && user.role === 'admin') {
    return <SettingsSurface view="admin" panels={{ admin: <AdminSettings user={user} onBack={() => onAdminChange(false)} onNotify={onNotify} /> }} />;
  }
  const updateAction = updateResult
    ? resolveAppUpdateAction(nativeAndroid, updateResult.hasUpdate)
    : 'none';
  const biometricEnrolled = Boolean(biometricStatus?.enrolled);
  const biometricAvailable = Boolean(biometricStatus?.available);
  const biometricToggleDisabled =
    biometricBusy || !onToggleBiometric || (!biometricAvailable && !biometricEnrolled);

  return <SettingsSurface view="personal" panels={{
    profile: (
      <header className="settings-mast">
        <h1>Cài đặt</h1>
        <div className="settings-profile">
          <span className="settings-avatar" aria-hidden="true">{getInitials(user.displayName)}</span>
          <div><strong>{user.displayName}</strong><small>{user.email}</small></div>
        </div>
      </header>
    ),
    biometric: nativeAndroid && (
      <SettingsGroup title="Cấu hình" value={biometricEnrolled ? "Khoá vân tay đang bật" : "Khoá vân tay đang tắt"} icon={<FingerprintIcon />}>
        <section aria-label="Khoá vân tay" className="settings-reminder">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[14px] font-bold text-[#3A3142]">
              <h2 className="font-display text-xl">Khoá vân tay</h2>
            </div>
            <div
              role="group"
              aria-label="Bật tắt mở khoá vân tay"
              className="inline-flex rounded-full border border-[#DDD2C3] bg-[#FFFFFF] p-0.5"
            >
              <button
                type="button"
                aria-pressed={biometricEnrolled}
                disabled={biometricToggleDisabled}
                onClick={() => {
                  if (!biometricEnrolled && onToggleBiometric) {
                    void onToggleBiometric(true);
                  }
                }}
                className={`min-h-[44px] rounded-full px-3 py-1 text-[12px] font-bold transition cursor-pointer ${
                  biometricEnrolled ? 'bg-[#F1D592] text-[#3A3142]' : 'text-[#6B6175]'
                }`}
              >
                {biometricBusy && !biometricEnrolled ? 'Đang bật...' : 'Bật'}
              </button>
              <button
                type="button"
                aria-pressed={!biometricEnrolled}
                disabled={biometricToggleDisabled}
                onClick={() => {
                  if (biometricEnrolled && onToggleBiometric) {
                    void onToggleBiometric(false);
                  }
                }}
                className={`min-h-[44px] rounded-full px-3 py-1 text-[12px] font-bold transition cursor-pointer ${
                  !biometricEnrolled ? 'bg-[#F6E3DC] text-[#B0574C]' : 'text-[#6B6175]'
                }`}
              >
                {biometricBusy && biometricEnrolled ? 'Đang tắt...' : 'Tắt'}
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-[13px] font-semibold text-[#4E4557]">
              Tự khoá khi chuyển sang ứng dụng khác
            </span>
            <div
              role="group"
              aria-label="Thời gian tự khoá ứng dụng"
              className="flex flex-wrap gap-1.5"
            >
              {BIOMETRIC_TIMEOUT_OPTIONS.map((option) => {
                const selected = biometricTimeout === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={selected}
                    disabled={biometricBusy}
                    onClick={() => {
                      const saved = saveBiometricTimeoutMinutes(option.value);
                      setBiometricTimeout(saved);
                      onNotify('info', `Đã đặt tự khoá: ${option.label}.`);
                    }}
                    className={`min-h-[40px] rounded-full px-3.5 py-1.5 text-[12.5px] font-bold transition cursor-pointer ${
                      selected
                        ? 'bg-[#B0574C] text-[#FFFFFF]'
                        : 'border border-[#DDD2C3] bg-[#FFFFFF] text-[#4E4557] hover:bg-[#F5F0E8]'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>

          <p className="text-[12.5px] text-[#6B6175]">
            {biometricStatus && !biometricAvailable
              ? biometricStatus.reason === 'none_enrolled'
                ? 'Điện thoại chưa đăng ký vân tay. Hãy thêm vân tay trong Cài đặt bảo mật của Android trước.'
                : 'Thiết bị này không hỗ trợ cảm biến sinh trắc học chuẩn mạnh (Class 3).'
              : 'Khoá màn hình bằng vân tay và tự đăng nhập lại an toàn qua Android Keystore mà không lưu mật khẩu.'}
          </p>
        </section>
      </SettingsGroup>
    ),
    reminder: (
      <form
        onSubmit={(e) => void handleSaveReminder(e)}
        className="bb-card settings-reminder"
        noValidate
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[14px] font-bold text-[#3A3142]">
            <BellIcon size={15} className="shrink-0 text-[#B0574C]" />
            <h2 className="font-display text-xl">Nhắc ghi sổ</h2>
          </div>
          <div
            role="group"
            aria-label="Bật tắt nhắc ghi hằng ngày"
            className="inline-flex rounded-full border border-[#DDD2C3] bg-[#FFFFFF] p-0.5"
          >
            <button
              type="button"
              aria-pressed={reminderEnabled} onClick={() => setReminderEnabled(true)}
              disabled={savingReminder}
              className={`min-h-[44px] rounded-full px-3 py-1 text-[12px] font-bold transition cursor-pointer ${
                reminderEnabled ? 'bg-[#F1D592] text-[#3A3142]' : 'text-[#6B6175]'
              }`}
            >
              Bật
            </button>
            <button
              type="button"
              aria-pressed={!reminderEnabled} onClick={() => setReminderEnabled(false)}
              disabled={savingReminder}
              className={`min-h-[44px] rounded-full px-3 py-1 text-[12px] font-bold transition cursor-pointer ${
                !reminderEnabled ? 'bg-[#F6E3DC] text-[#B0574C]' : 'text-[#6B6175]'
              }`}
            >
              Tắt
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-3">
          <ReminderTimeFields hour={hourText} minute={minuteText} onHour={setHourText} onMinute={setMinuteText} disabled={savingReminder || !reminderEnabled} />

          <button
            type="submit"
            disabled={savingReminder}
            className="bb-btn-primary min-h-[42px] px-4 py-2 text-[13.5px]"
          >
            <CheckIcon size={15} />
            <span>{savingReminder ? 'Đang lưu...' : 'Lưu lịch nhắc'}</span>
          </button>
        </div>

        <p className="text-[12.5px] text-[#6B6175]">
          {nativeAndroid
            ? 'Nhắc hằng ngày trên điện thoại, kể cả khi ngoại tuyến.'
            : 'Giờ nhắc được lưu trên trình duyệt này. Ứng dụng Android có thể gửi thông báo hằng ngày.'}
        </p>

        {reminderError && (
          <p
            role="alert"
            className="rounded-[10px] bg-[#F7E6EA] px-3 py-2 text-[13px] font-semibold text-[#A8475B]"
          >
            {reminderError}
          </p>
        )}
      </form>
    ),
    categories: (
      <SettingsGroup title="Danh mục cá nhân" value={categories.length + ' danh mục'} icon={<LedgerIcon />}>
        <p className="text-sm text-muted">Khi xóa danh mục, giao dịch cũ chuyển về Chưa phân loại.</p>
        {catError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[14px] bg-[#F7E6EA] px-3.5 py-3 text-[13.5px] font-semibold text-[#A8475B]"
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
              className="min-h-[44px] rounded-[12px] border border-[#DDD2C3] bg-[#FFFFFF] px-3 py-2 text-[14px] font-semibold text-[#3A3142]"
            >
              <option value="expense">Chi</option>
              <option value="income">Thu</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[13px] font-semibold text-[#4E4557]">Màu chấm:</span>
              {COLOR_PRESETS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  aria-label={`Chọn màu ${hex}`}
                  onClick={() => setCatColor(hex)}
                  className={`flex h-7 w-7 items-center justify-center rounded-full border transition cursor-pointer ${
                    catColor.toUpperCase() === hex.toUpperCase()
                      ? 'border-[#3A3142] ring-2 ring-[#B0574C]/40'
                      : 'border-[#DDD2C3]'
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
                className="h-8 w-9 cursor-pointer rounded-[8px] border border-[#DDD2C3] bg-[#FFFFFF] p-0.5"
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
            <div className="rounded-[14px] bg-[#F5F0E8] px-4 py-6 text-center text-[14px] text-[#6B6175]">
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
                    className="flex flex-wrap items-center gap-2 rounded-[14px] border border-[#DDD2C3] bg-[#F5F0E8] p-3"
                  >
                    <input
                      type="color"
                      aria-label="Sửa màu danh mục"
                      value={editCatColor}
                      onChange={(e) => setEditCatColor(e.target.value)}
                      className="h-9 w-10 shrink-0 cursor-pointer rounded-[8px] border border-[#DDD2C3] bg-[#FFFFFF] p-0.5"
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
                  className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[#EAE2D6] bg-[#F5F0E8] px-3.5 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className="inline-block h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: cat.color || '#8C7AA3' }}
                      aria-hidden="true"
                    />
                    <strong className="truncate text-[14.5px] font-bold text-[#3A3142]">
                      {cat.name}
                    </strong>
                    <span
                      className={`inline-flex shrink-0 rounded-full px-2 py-0.5 text-[12px] font-bold ${
                        cat.type === 'income'
                          ? 'bg-[#E2F0E8] text-[#2F7559]'
                          : 'bg-[#FFFFFF] text-[#4E4557]'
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
                          className="flex h-9 w-9 items-center justify-center rounded-full border border-[#EAE2D6] bg-[#FFFFFF] text-[#4E4557] hover:border-[#DDD2C3] hover:text-[#3A3142] cursor-pointer"
                        >
                          <EditIcon size={15} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteCategory(cat)}
                          disabled={catBusy}
                          aria-label={`Xóa danh mục ${cat.name}`}
                          className="flex h-9 w-9 items-center justify-center rounded-full border border-[#EAE2D6] bg-[#FFFFFF] text-[#A8475B] hover:bg-[#F7E6EA] cursor-pointer"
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

      </SettingsGroup>
    ),
    ai: user.role === 'admin' && <AISettingsPanel onNotify={onNotify} />,
    connection: (
      <SettingsGroup title="Kết nối máy chủ" value={health?.dbConnected ? 'Đã kết nối' : 'Kiểm tra kết nối'} icon={<ServerIcon />}>
        <section className="bb-card flex flex-col gap-4 p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="font-display text-[17.5px] font-bold text-[#3A3142]">
                  Trạng thái kết nối
                </h2>
                <p className="mt-0.5 text-[13.5px] text-[#6B6175]">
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
                className="rounded-[14px] bg-[#F7E6EA] px-3.5 py-3 text-[13.5px] font-semibold text-[#A8475B]"
              >
                {healthError}
              </div>
            )}

            <dl className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="rounded-[14px] border border-[#EAE2D6] bg-[#F5F0E8] px-3.5 py-2.5">
                <dt className="text-[12.5px] font-semibold text-[#6B6175]">Dịch vụ API</dt>
                <dd className="mt-0.5 text-[14.5px] font-bold text-[#2F7559]">
                  {health ? `${health.status.toUpperCase()} · ${health.app}` : 'Chưa rõ'}
                </dd>
              </div>
              <div className="rounded-[14px] border border-[#EAE2D6] bg-[#F5F0E8] px-3.5 py-2.5">
                <dt className="text-[12.5px] font-semibold text-[#6B6175]">Schema PostgreSQL</dt>
                <dd className="bb-num mt-0.5 text-[14.5px] font-bold text-[#3A3142]">
                  {health?.dbSchema ?? '—'}
                </dd>
              </div>
              <div className="rounded-[14px] border border-[#EAE2D6] bg-[#F5F0E8] px-3.5 py-2.5 sm:col-span-2">
                <dt className="text-[12.5px] font-semibold text-[#6B6175]">Kết nối cơ sở dữ liệu</dt>
                <dd className="mt-1 flex items-center gap-2 text-[14px] font-bold">
                  <span
                    className={`inline-block h-2.5 w-2.5 rounded-full ${
                      health?.dbConnected ? 'bg-[#2F7559]' : 'bg-[#86592A]'
                    }`}
                  />
                  <span className={health?.dbConnected ? 'text-[#2F7559]' : 'text-[#86592A]'}>
                    {health?.dbConnected ? 'Đã kết nối ổn định' : 'Chưa kết nối cơ sở dữ liệu'}
                  </span>
                </dd>
              </div>
            </dl>
          </section>
            {canConfigureServer() && (
              <div className="flex flex-col gap-2.5 rounded-[16px] border border-[#EAE2D6] bg-[#F5F0E8]/70 p-3.5">
                <div className="flex items-center gap-2 text-[14px] font-bold text-[#3A3142]">
                  <ServerIcon size={15} className="shrink-0 text-[#B0574C]" />
                  <span>Địa chỉ máy chủ API</span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    disabled={savingApiUrl}
                    onClick={() => void handleSaveApiBaseUrl(DEFAULT_NATIVE_API_BASE_URL)}
                    className={`min-h-[34px] rounded-full px-3 py-1 text-[12px] font-bold transition cursor-pointer ${
                      apiUrlInput === DEFAULT_NATIVE_API_BASE_URL
                        ? 'bg-[#B0574C] text-[#FFFFFF]'
                        : 'border border-[#DDD2C3] bg-[#FFFFFF] text-[#4E4557] hover:bg-[#F3EDE4]'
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
                        ? 'bg-[#B0574C] text-[#FFFFFF]'
                        : 'border border-[#DDD2C3] bg-[#FFFFFF] text-[#4E4557] hover:bg-[#F3EDE4]'
                    }`}
                  >
                    USB Debug (127.0.0.1:8095)
                  </button>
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
                    className="rounded-[10px] bg-[#F7E6EA] px-3 py-2 text-[13px] font-semibold text-[#A8475B]"
                  >
                    {apiUrlError}
                  </p>
                )}
              </div>
            )}


      </SettingsGroup>
    ),
    updates: (
      <SettingsGroup title="Cập nhật ứng dụng" value={updateResult?.installed ? 'Phiên bản ' + updateResult.installed.versionName : 'BillBox Android'} icon={<DownloadIcon />}>
        <section
            aria-label="Cập nhật ứng dụng"
            className="bb-card flex min-w-0 flex-col gap-3.5 p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-2.5">
              <div className="min-w-0 flex-1">
                <h2 className="font-display text-[17.5px] font-bold text-[#3A3142]">
                  Cập nhật ứng dụng
                </h2>
                <p className="mt-0.5 text-[13.5px] text-[#6B6175]">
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

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[#EAE2D6] bg-[#F5F0E8]/70 px-3.5 py-2.5 text-[13.5px]">
              <span className="font-semibold text-[#4E4557]">Phiên bản hiện tại</span>
              <span className="bb-num font-bold text-[#3A3142]">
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
              <div className="flex flex-col gap-3 rounded-[16px] border border-[#EAE2D6] bg-[#FAF7F2] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="bb-num text-[15px] font-bold text-[#3A3142]">
                      v{updateResult.remote.latestVersionName}
                    </span>
                    <span className="bb-num inline-flex rounded-full bg-[#F3EDE4] px-2.5 py-0.5 text-[12px] font-bold text-[#4E4557]">
                      Mã {updateResult.remote.latestVersionCode}
                    </span>
                  </div>
                  <span
                    className={`inline-flex rounded-full px-2.5 py-0.5 text-[12px] font-bold ${
                      updateResult.hasUpdate
                        ? 'bg-[#F5EAD4] text-[#86592A]'
                        : 'bg-[#E2F0E8] text-[#2F7559]'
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
                  <p className="whitespace-pre-line break-words text-[13px] leading-relaxed text-[#4E4557]">
                    {updateResult.remote.releaseNotes}
                  </p>
                )}

                {installingUpdate && downloadProgress && (
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between text-[12.5px] font-semibold text-[#4E4557]">
                      <span>Đang tải gói cài đặt APK...</span>
                      <span className="bb-num font-bold text-[#3A3142]">
                        {downloadProgress.percent >= 0 ? `${downloadProgress.percent}%` : 'Đang tải'}
                      </span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label="Tiến trình tải bản cập nhật APK"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={downloadProgress.percent >= 0 ? downloadProgress.percent : 0}
                      className="h-2 w-full overflow-hidden rounded-full bg-[#F3EDE4]"
                    >
                      <div
                        className="h-full rounded-full bg-[#F1D592] transition-all duration-150"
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

                {updateAction !== 'none' && (
                  <div className="flex flex-wrap items-center gap-2.5">
                    {updateAction === 'install_native' ? (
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
                )}
              </div>
            ) : (
              <p className="rounded-[14px] border border-[#EAE2D6] bg-[#FAF7F2] px-3.5 py-2.5 text-[13px] font-medium text-[#6B6175]">
                {checkingUpdate
                  ? 'Đang kiểm tra thông tin phát hành APK mới...'
                  : 'Chưa có gói phát hành APK mới được cấu hình trên máy chủ.'}
              </p>
            )}

            {updateError && (
              <p
                role="alert"
                className="rounded-[10px] bg-[#F7E6EA] px-3 py-2 text-[13px] font-semibold text-[#A8475B]"
              >
                {updateError}
              </p>
            )}
          </section>
      </SettingsGroup>
    ),
    administration: user.role === 'admin' && (
      <button ref={focusAdminTrigger} type="button" className="settings-admin-link" onClick={() => { restoreAdminFocus.current = true; onAdminChange(true); }}>
        <span className="settings-symbol"><SettingsShieldIcon /></span>
        <span className="settings-group-label"><strong>Quản trị</strong><small>Lời mời và tài khoản thành viên</small></span>
        <ChevronRightIcon size={17} />
      </button>
    ),
    logout: <button type="button" onClick={onLogout} className="settings-logout"><LogOutIcon size={16} />Đăng xuất khỏi thiết bị này</button>,
  }} />;
}
