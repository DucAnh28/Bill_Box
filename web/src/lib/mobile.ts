import { dailyReminderSchedule } from './reminderTime';
import {
  DEFAULT_BIOMETRIC_TIMEOUT_MINUTES,
  EXTERNAL_INTENT_GRACE_MS,
  normalizeBiometricTimeout,
  type BiometricTimeoutMinutes,
} from './biometricLock';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import { LocalNotifications } from '@capacitor/local-notifications';
import { getAppVersion, isNativeAndroid } from './api';
export { isNativeAndroid } from './api';
import type { AppVersionResponse } from '../types/api';

const DAILY_REMINDER_STORAGE_KEY = 'billbox_daily_reminder';
const DAILY_REMINDER_NOTIFICATION_ID = 7001;
const BIOMETRIC_TIMEOUT_STORAGE_KEY = 'billbox_biometric_timeout_min';

let autoLockSuppressedUntilMs = 0;

export function suppressBiometricAutoLock(durationMs = EXTERNAL_INTENT_GRACE_MS): void {
  autoLockSuppressedUntilMs = Math.max(autoLockSuppressedUntilMs, Date.now() + durationMs);
}

export function peekAutoLockSuppressedUntil(): number {
  return autoLockSuppressedUntilMs;
}

export function consumeAutoLockSuppressedUntil(): number {
  const until = autoLockSuppressedUntilMs;
  autoLockSuppressedUntilMs = 0;
  return until;
}

export type BiometricAvailabilityReason = 'ready' | 'none_enrolled' | 'hw_unavailable' | 'no_hardware';

export interface BiometricVaultStatus {
  available: boolean;
  reason: BiometricAvailabilityReason;
  enrolled: boolean;
  invalidated: boolean;
  sessionId?: string;
  userId?: string;
  email?: string;
  displayName?: string;
}

export interface BiometricUnlockPayload {
  biometricToken: string;
  sessionId: string;
  userId: string;
  email: string;
  displayName: string;
}

export type BiometricErrorCode =
  | 'cancelled'
  | 'use_password'
  | 'lockout'
  | 'key_invalidated'
  | 'not_enrolled'
  | 'prompt_busy'
  | 'biometric_error';

export class BiometricPluginError extends Error {
  readonly code: BiometricErrorCode;

  constructor(code: BiometricErrorCode, message: string) {
    super(message);
    this.name = 'BiometricPluginError';
    this.code = code;
  }
}

interface BiometricAuthPluginInterface {
  getStatus(): Promise<BiometricVaultStatus>;
  enroll(options: {
    biometricToken: string;
    sessionId: string;
    userId: string;
    email: string;
    displayName: string;
  }): Promise<{ enrolled: boolean }>;
  unlock(): Promise<BiometricUnlockPayload>;
  clear(): Promise<{ cleared: boolean }>;
}

const BiometricAuth = registerPlugin<BiometricAuthPluginInterface>('BiometricAuth');

function toBiometricPluginError(err: unknown, fallbackMessage: string): BiometricPluginError {
  const candidate = err as { code?: unknown; message?: unknown } | null;
  const rawCode = typeof candidate?.code === 'string' ? candidate.code : 'biometric_error';
  const validCodes: readonly BiometricErrorCode[] = [
    'cancelled',
    'use_password',
    'lockout',
    'key_invalidated',
    'not_enrolled',
    'prompt_busy',
    'biometric_error',
  ];
  const code = validCodes.includes(rawCode as BiometricErrorCode)
    ? (rawCode as BiometricErrorCode)
    : 'biometric_error';
  const message =
    typeof candidate?.message === 'string' && candidate.message.trim()
      ? candidate.message
      : err instanceof Error && err.message.trim()
        ? err.message
        : fallbackMessage;
  return new BiometricPluginError(code, message);
}

export function getBiometricTimeoutMinutes(): BiometricTimeoutMinutes {
  try {
    return normalizeBiometricTimeout(window.localStorage.getItem(BIOMETRIC_TIMEOUT_STORAGE_KEY));
  } catch {
    return DEFAULT_BIOMETRIC_TIMEOUT_MINUTES;
  }
}

export function saveBiometricTimeoutMinutes(minutes: BiometricTimeoutMinutes): BiometricTimeoutMinutes {
  const normalized = normalizeBiometricTimeout(minutes);
  try {
    window.localStorage.setItem(BIOMETRIC_TIMEOUT_STORAGE_KEY, String(normalized));
  } catch {
    // Ignore storage quota / private-mode restrictions.
  }
  return normalized;
}

export async function getBiometricStatus(): Promise<BiometricVaultStatus> {
  if (!isNativeAndroid()) {
    return {
      available: false,
      reason: 'no_hardware',
      enrolled: false,
      invalidated: false,
    };
  }
  try {
    return await BiometricAuth.getStatus();
  } catch {
    return {
      available: false,
      reason: 'hw_unavailable',
      enrolled: false,
      invalidated: false,
    };
  }
}

export async function enrollBiometricVault(options: {
  biometricToken: string;
  sessionId: string;
  userId: string;
  email: string;
  displayName: string;
}): Promise<void> {
  if (!isNativeAndroid()) {
    throw new BiometricPluginError('biometric_error', 'Mở khoá vân tay chỉ hỗ trợ trên ứng dụng Android.');
  }
  try {
    await BiometricAuth.enroll(options);
  } catch (err) {
    throw toBiometricPluginError(err, 'Không thể bật mở khoá vân tay lúc này.');
  }
}

export async function unlockBiometricVault(): Promise<BiometricUnlockPayload> {
  if (!isNativeAndroid()) {
    throw new BiometricPluginError('biometric_error', 'Mở khoá vân tay chỉ hỗ trợ trên ứng dụng Android.');
  }
  try {
    return await BiometricAuth.unlock();
  } catch (err) {
    throw toBiometricPluginError(err, 'Không thể xác thực vân tay lúc này.');
  }
}

export async function clearBiometricVault(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await BiometricAuth.clear();
  } catch {
    // Ignore cleanup errors on non-native environments.
  }
}

export interface DailyReminderSettings {
  enabled: boolean;
  hour: number;
  minute: number;
}

export interface SaveDailyReminderResult {
  settings: DailyReminderSettings;
  permissionDenied?: boolean;
  nativeScheduled: boolean;
}

interface ShareIntentPayload {
  files?: { base64: string; mimeType: string; fileName: string }[];
  error?: string;
}

interface ShareIntentPluginInterface {
  getPendingShare(): Promise<ShareIntentPayload>;
  addListener(
    eventName: 'shareReceived',
    listenerFunc: (payload: ShareIntentPayload) => void,
  ): Promise<PluginListenerHandle>;
}

const ShareIntent = registerPlugin<ShareIntentPluginInterface>('ShareIntent');

export interface InstalledAppInfo {
  packageName: string;
  versionName: string;
  versionCode: number;
}

export interface AppUpdateProgress {
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
}

export interface AppUpdateCheckResult {
  nativeAndroid: boolean;
  installed: InstalledAppInfo | null;
  remote: AppVersionResponse;
  hasUpdate: boolean;
}

export interface InstallUpdateResult {
  status: 'installer_launched' | 'permission_required' | string;
  filePath?: string;
}

interface AppUpdatePluginInterface {
  getAppInfo(): Promise<InstalledAppInfo>;
  downloadAndInstall(options: { downloadUrl: string }): Promise<InstallUpdateResult>;
  addListener(
    eventName: 'downloadProgress',
    listenerFunc: (progress: AppUpdateProgress) => void,
  ): Promise<PluginListenerHandle>;
}

const AppUpdate = registerPlugin<AppUpdatePluginInterface>('AppUpdate');

function decodeBase64ToFile(base64: string, mimeType: string, fileName: string): File {
  const cleanBase64 = base64.replace(/\s+/g, '');
  const binary = window.atob(cleanBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const safeMime = mimeType && mimeType.startsWith('image/') ? mimeType : 'image/jpeg';
  const safeName = fileName.trim() || 'shared-receipt.jpg';
  return new File([bytes], safeName, { type: safeMime, lastModified: Date.now() });
}

function dataUrlToFile(dataUrl: string, fallbackFormat = 'jpeg'): File {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) {
    throw new Error('Dữ liệu ảnh chụp từ máy ảnh không hợp lệ.');
  }
  const header = dataUrl.slice(0, commaIdx);
  const base64 = dataUrl.slice(commaIdx + 1);
  const mimeMatch = header.match(/^data:([^;]+);base64$/i);
  const mimeType = mimeMatch?.[1] || `image/${fallbackFormat === 'jpg' ? 'jpeg' : fallbackFormat}`;
  const ext = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg';
  return decodeBase64ToFile(base64, mimeType, `camera-receipt-${Date.now()}.${ext}`);
}

/**
 * Listens for Android ACTION_SEND image/* share intents (both cold-start pending shares
 * and warm-start onNewIntent events). Safely returns a no-op cleanup on regular Web.
 */
export function registerShareIntentListener(
  onFiles: (files: File[]) => void,
  onError?: (message: string) => void,
): () => void {
  if (!isNativeAndroid()) {
    return () => {};
  }

  let disposed = false;
  let listenerHandle: PluginListenerHandle | null = null;

  const handlePayload = (payload: ShareIntentPayload | null | undefined) => {
    if (disposed || !payload) return;
    if (payload.error) {
      onError?.(payload.error);
      return;
    }
    if (!payload.files?.length) return;
    try {
      onFiles(payload.files.map(file => decodeBase64ToFile(file.base64, file.mimeType, file.fileName)));
    } catch {
      onError?.('Không thể giải mã ảnh biên lai được chia sẻ.');
    }
  };

  void ShareIntent.addListener('shareReceived', handlePayload)
    .then((handle) => {
      if (disposed) {
        void handle.remove();
      } else {
        listenerHandle = handle;
        return ShareIntent.getPendingShare().then(handlePayload);
      }
    })
    .catch(() => {
      // Ignore if plugin is unavailable in non-native preview environments.
    });

  return () => {
    disposed = true;
    if (listenerHandle) {
      void listenerHandle.remove();
      listenerHandle = null;
    }
  };
}

function isCameraCancelledError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return (
    msg.includes('cancel') ||
    msg.includes('no image picked') ||
    msg.includes('user denied') === false && msg.includes('aborted')
  );
}

/**
 * Captures a paper receipt using the native device camera via @capacitor/camera.
 * Returns null gently if the user cancels the camera screen.
 */
export async function captureReceiptWithCamera(): Promise<File | null> {
  if (!isNativeAndroid()) {
    return null;
  }

  suppressBiometricAutoLock();
  try {
    const photo = await Camera.getPhoto({
      source: CameraSource.Camera,
      resultType: CameraResultType.DataUrl,
      quality: 85,
      width: 1600,
      correctOrientation: true,
    });
    if (!photo.dataUrl) {
      return null;
    }
    return dataUrlToFile(photo.dataUrl, photo.format || 'jpeg');
  } catch (err) {
    if (isCameraCancelledError(err)) {
      return null;
    }
    throw new Error('Không thể mở máy ảnh để chụp hóa đơn. Hãy kiểm tra quyền Camera cho BillBox.');
  }
}

function clampInt(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

export function getReminderSettings(): DailyReminderSettings {
  const defaults: DailyReminderSettings = { enabled: false, hour: 21, minute: 0 };
  try {
    const raw = window.localStorage.getItem(DAILY_REMINDER_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<DailyReminderSettings>;
    return {
      enabled: Boolean(parsed.enabled),
      hour: clampInt(Number(parsed.hour), 0, 23, 21),
      minute: clampInt(Number(parsed.minute), 0, 59, 0),
    };
  } catch {
    return defaults;
  }
}

function persistReminderSettings(settings: DailyReminderSettings): void {
  try {
    window.localStorage.setItem(DAILY_REMINDER_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota / private-mode restrictions.
  }
}

export async function saveDailyReminder(
  enabled: boolean,
  hour: number,
  minute: number,
): Promise<SaveDailyReminderResult> {
  const safeHour = clampInt(hour, 0, 23, 21);
  const safeMinute = clampInt(minute, 0, 59, 0);
  const nextSettings: DailyReminderSettings = {
    enabled,
    hour: safeHour,
    minute: safeMinute,
  };

  if (!Capacitor.isNativePlatform()) {
    persistReminderSettings(nextSettings);
    return { settings: nextSettings, nativeScheduled: false };
  }

  try {
    await LocalNotifications.cancel({
      notifications: [{ id: DAILY_REMINDER_NOTIFICATION_ID }],
    });
  } catch {
    // Ignore cancel errors when no prior reminder was scheduled.
  }

  if (!enabled) {
    persistReminderSettings(nextSettings);
    return { settings: nextSettings, nativeScheduled: true };
  }

  const perm = await LocalNotifications.requestPermissions();
  if (perm.display !== 'granted') {
    const disabledSettings: DailyReminderSettings = {
      enabled: false,
      hour: safeHour,
      minute: safeMinute,
    };
    persistReminderSettings(disabledSettings);
    return {
      settings: disabledSettings,
      permissionDenied: true,
      nativeScheduled: false,
    };
  }

  await LocalNotifications.schedule({
    notifications: [
      {
        id: DAILY_REMINDER_NOTIFICATION_ID,
        title: 'BillBox nhắc nhẹ bạn',
        body: 'Nhớ ghi lại hóa đơn chi tiêu hôm nay cùng mình nhé!',
        smallIcon: 'ic_stat_billbox',
        iconColor: '#B0574C',
        autoCancel: true,
        schedule: dailyReminderSchedule(safeHour, safeMinute),
      },
    ],
  });

  persistReminderSettings(nextSettings);
  return { settings: nextSettings, nativeScheduled: true };
}

export async function getInstalledAppInfo(): Promise<InstalledAppInfo | null> {
  if (!isNativeAndroid()) return null;
  try {
    return await AppUpdate.getAppInfo();
  } catch {
    return null;
  }
}

export async function checkForAppUpdate(signal?: AbortSignal): Promise<AppUpdateCheckResult> {
  const native = isNativeAndroid();
  const [installed, remote] = await Promise.all([
    native ? getInstalledAppInfo() : Promise.resolve(null),
    getAppVersion(signal),
  ]);

  const hasRemoteRelease =
    remote.latestVersionCode > 0 && Boolean(remote.downloadUrl && remote.downloadUrl.trim());
  const hasUpdate = Boolean(
    native &&
      installed &&
      hasRemoteRelease &&
      remote.latestVersionCode > installed.versionCode,
  );

  return {
    nativeAndroid: native,
    installed,
    remote,
    hasUpdate,
  };
}

export async function installAndroidAppUpdate(
  downloadUrl: string,
  onProgress?: (progress: AppUpdateProgress) => void,
): Promise<InstallUpdateResult> {
  if (!isNativeAndroid()) {
    throw new Error('Cài đặt APK trực tiếp chỉ hỗ trợ trên ứng dụng Android.');
  }

  suppressBiometricAutoLock();
  let listener: PluginListenerHandle | null = null;
  if (onProgress) {
    listener = await AppUpdate.addListener('downloadProgress', onProgress);
  }
  try {
    return await AppUpdate.downloadAndInstall({ downloadUrl });
  } finally {
    if (listener) {
      await listener.remove().catch(() => {});
    }
  }
}
