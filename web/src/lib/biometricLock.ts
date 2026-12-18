export type BiometricTimeoutMinutes = 0 | 2 | 5 | 15;

export const DEFAULT_BIOMETRIC_TIMEOUT_MINUTES: BiometricTimeoutMinutes = 2;
export const EXTERNAL_INTENT_GRACE_MS = 3 * 60_000;

export const BIOMETRIC_TIMEOUT_OPTIONS: readonly {
  value: BiometricTimeoutMinutes;
  label: string;
}[] = [
  { value: 0, label: 'Ngay lập tức' },
  { value: 2, label: 'Sau 2 phút' },
  { value: 5, label: 'Sau 5 phút' },
  { value: 15, label: 'Sau 15 phút' },
];

export function normalizeBiometricTimeout(raw: unknown): BiometricTimeoutMinutes {
  if (raw === 0 || raw === '0') return 0;
  if (raw === 5 || raw === '5') return 5;
  if (raw === 15 || raw === '15') return 15;
  return DEFAULT_BIOMETRIC_TIMEOUT_MINUTES;
}

export function shouldAutoLockOnResume(params: {
  hiddenAtMs: number | null;
  nowMs: number;
  timeoutMinutes: BiometricTimeoutMinutes;
  suppressedUntilMs: number;
}): boolean {
  const { hiddenAtMs, nowMs, timeoutMinutes, suppressedUntilMs } = params;
  if (suppressedUntilMs > nowMs) {
    return false;
  }
  if (hiddenAtMs === null || !Number.isFinite(hiddenAtMs)) {
    return false;
  }
  if (timeoutMinutes === 0) {
    return true;
  }
  return nowMs - hiddenAtMs >= timeoutMinutes * 60_000;
}

function decodeBase64UrlUTF8(segment: string): string | null {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  if (typeof globalThis.atob === 'function') {
    const binary = globalThis.atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }
  const buf = (globalThis as { Buffer?: { from(input: string, encoding: string): { toString(enc: string): string } } }).Buffer;
  if (buf) {
    return buf.from(padded, 'base64').toString('utf8');
  }
  return null;
}

export function isJwtFresh(
  token: string | null | undefined,
  nowMs = Date.now(),
  minRemainingMs = 5 * 60_000,
): boolean {
  if (!token) return false;
  const parts = token.trim().split('.');
  if (parts.length !== 3 || !parts[1]) return false;
  try {
    const jsonText = decodeBase64UrlUTF8(parts[1]);
    if (!jsonText) return false;
    const payload = JSON.parse(jsonText) as { exp?: unknown };
    return typeof payload.exp === 'number' && Number.isFinite(payload.exp) && payload.exp * 1000 > nowMs + minRemainingMs;
  } catch {
    return false;
  }
}

export type AppUpdateActionMode = 'install_native' | 'download_web' | 'none';

export function resolveAppUpdateAction(nativeAndroid: boolean, hasUpdate: boolean): AppUpdateActionMode {
  if (nativeAndroid) {
    return hasUpdate ? 'install_native' : 'none';
  }
  return 'download_web';
}
