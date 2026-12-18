import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isJwtFresh,
  normalizeBiometricTimeout,
  resolveAppUpdateAction,
  shouldAutoLockOnResume,
} from '../src/lib/biometricLock.ts';
import {
  clearMemoryToken,
  clearStoredToken,
  getStoredToken,
  setStoredToken,
} from '../src/lib/api.ts';

function fakeJwt(expSeconds) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub: 'user-1', exp: expSeconds })).toString('base64url');
  return `${header}.${payload}.sig`;
}

test('normalizeBiometricTimeout supports 0, 2, 5, 15 and defaults unknown values to 2', () => {
  assert.equal(normalizeBiometricTimeout(0), 0);
  assert.equal(normalizeBiometricTimeout('0'), 0);
  assert.equal(normalizeBiometricTimeout(2), 2);
  assert.equal(normalizeBiometricTimeout('2'), 2);
  assert.equal(normalizeBiometricTimeout(5), 5);
  assert.equal(normalizeBiometricTimeout('5'), 5);
  assert.equal(normalizeBiometricTimeout(15), 15);
  assert.equal(normalizeBiometricTimeout('15'), 15);
  assert.equal(normalizeBiometricTimeout(null), 2);
  assert.equal(normalizeBiometricTimeout('30'), 2);
});

test('shouldAutoLockOnResume respects timeout windows and external intent suppression', () => {
  const t0 = 1_700_000_000_000;
  const five = { hiddenAtMs: t0, timeoutMinutes: 5, suppressedUntilMs: 0 };
  assert.equal(shouldAutoLockOnResume({ ...five, nowMs: t0 + 299_999 }), false);
  assert.equal(shouldAutoLockOnResume({ ...five, nowMs: t0 + 300_000 }), true);

  assert.equal(
    shouldAutoLockOnResume({ hiddenAtMs: t0, nowMs: t0 + 1000, timeoutMinutes: 0, suppressedUntilMs: 0 }),
    true,
  );
  assert.equal(
    shouldAutoLockOnResume({ hiddenAtMs: t0, nowMs: t0 + 1000, timeoutMinutes: 0, suppressedUntilMs: t0 + 5000 }),
    false,
  );
  assert.equal(
    shouldAutoLockOnResume({ hiddenAtMs: t0, nowMs: t0 + 119_999, timeoutMinutes: 2, suppressedUntilMs: 0 }),
    false,
  );
  assert.equal(
    shouldAutoLockOnResume({ hiddenAtMs: t0, nowMs: t0 + 120_000, timeoutMinutes: 2, suppressedUntilMs: 0 }),
    true,
  );
  assert.equal(
    shouldAutoLockOnResume({ hiddenAtMs: t0, nowMs: t0 + 14 * 60_000, timeoutMinutes: 15, suppressedUntilMs: 0 }),
    false,
  );
  assert.equal(
    shouldAutoLockOnResume({ hiddenAtMs: t0, nowMs: t0 + 15 * 60_000, timeoutMinutes: 15, suppressedUntilMs: 0 }),
    true,
  );
  assert.equal(
    shouldAutoLockOnResume({ hiddenAtMs: null, nowMs: t0 + 60_000, timeoutMinutes: 0, suppressedUntilMs: 0 }),
    false,
  );
});

test('isJwtFresh checks remaining lifetime beyond the safety margin', () => {
  const nowMs = 1_700_000_000_000;
  const nowSec = Math.floor(nowMs / 1000);
  assert.equal(isJwtFresh(fakeJwt(nowSec + 600), nowMs), true);
  assert.equal(isJwtFresh(fakeJwt(nowSec + 240), nowMs), false);
  assert.equal(isJwtFresh(fakeJwt(nowSec - 10), nowMs), false);
  assert.equal(isJwtFresh('not-a-jwt', nowMs), false);
  assert.equal(isJwtFresh(null, nowMs), false);
});

test('resolveAppUpdateAction hides download buttons when Android APK is already up to date', () => {
  assert.equal(resolveAppUpdateAction(true, false), 'none');
  assert.equal(resolveAppUpdateAction(true, true), 'install_native');
  assert.equal(resolveAppUpdateAction(false, false), 'download_web');
  assert.equal(resolveAppUpdateAction(false, true), 'download_web');
});

test('setStoredToken with persist=false keeps JWT in memory only and strips plaintext localStorage', (t) => {
  const saved = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (key) => saved.get(key) ?? null,
      setItem: (key, value) => saved.set(key, value),
      removeItem: (key) => saved.delete(key),
    },
  };
  t.after(() => {
    clearStoredToken();
    delete globalThis.window;
  });

  setStoredToken('legacy-token');
  assert.equal(saved.get('billbox_auth_token'), 'legacy-token');
  assert.equal(getStoredToken(), 'legacy-token');

  setStoredToken('mem-token', { persist: false });
  assert.equal(saved.has('billbox_auth_token'), false);
  assert.equal(getStoredToken(), 'mem-token');

  clearMemoryToken();
  assert.equal(getStoredToken(), null);
});
