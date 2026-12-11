import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Capacitor } from '@capacitor/core';
import { getApiBaseUrl, resolveApiUrl, setApiBaseUrl } from '../src/lib/api.ts';

const homeServer = 'https://billbox.ducanhdev2k.dpdns.org';
const usbServer = 'http://127.0.0.1:8095';
const loginPath = '/api/v1/auth/login';

for (const [platform, debug, expected] of [
  ['web', false, ''],
  ['web', true, ''],
  ['android', false, homeServer],
  ['android', undefined, homeServer],
  ['android', true, usbServer],
]) {
  test(`${platform} DEBUG=${debug} resolves login safely with a saved override`, (t) => {
    t.mock.method(Capacitor, 'getPlatform', () => platform);
    t.mock.method(Capacitor, 'isNativePlatform', () => platform !== 'web');
    const saved = new Map([['billbox_api_base_url', usbServer]]);
    const previousDebug = Capacitor.DEBUG;
    Capacitor.DEBUG = debug;
    globalThis.window = { localStorage: {
      getItem: (key) => saved.get(key),
      setItem: (key, value) => saved.set(key, value),
      removeItem: (key) => saved.delete(key),
    } };
    t.after(() => {
      Capacitor.DEBUG = previousDebug;
      delete globalThis.window;
    });
    assert.equal(resolveApiUrl(loginPath), expected + loginPath);
    setApiBaseUrl('https://example.invalid/');
    assert.equal(getApiBaseUrl(), expected === usbServer ? 'https://example.invalid' : expected);
    saved.clear();
    assert.equal(getApiBaseUrl(), platform === 'android' ? homeServer : '');
  });
}
