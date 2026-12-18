import { expect, test, type Page } from '@playwright/test';

interface VaultRecord {
  biometricToken: string;
  sessionId: string;
  userId: string;
  email: string;
  displayName: string;
}

async function installAndroidBridge(page: Page, initialVault: VaultRecord | null = null) {
  await page.addInitScript((seedVault) => {
    const state = {
      vault: seedVault as VaultRecord | null,
      shareCallback: null as ((payload: unknown) => void) | null,
    };
    try {
      const saved = window.sessionStorage.getItem('__e2e_bio_vault');
      if (saved !== null) {
        state.vault = JSON.parse(saved) as VaultRecord | null;
      } else if (seedVault) {
        window.sessionStorage.setItem('__e2e_bio_vault', JSON.stringify(seedVault));
      }
    } catch {
      // Ignore storage restrictions.
    }

    const saveVault = (next: VaultRecord | null) => {
      state.vault = next;
      try {
        if (next) {
          window.sessionStorage.setItem('__e2e_bio_vault', JSON.stringify(next));
        } else {
          window.sessionStorage.removeItem('__e2e_bio_vault');
        }
      } catch {
        // Ignore storage errors.
      }
    };

    Object.assign(window, {
      androidBridge: {},
      __e2eTriggerShare: (payload: unknown) => {
        state.shareCallback?.(payload);
      },
      Capacitor: {
        PluginHeaders: [
          {
            name: 'App',
            methods: [{ name: 'addListener' }, { name: 'removeListener' }, { name: 'exitApp', rtype: 'promise' }],
          },
          {
            name: 'LocalNotifications',
            methods: [
              { name: 'addListener' },
              { name: 'removeListener' },
              { name: 'cancel', rtype: 'promise' },
              { name: 'requestPermissions', rtype: 'promise' },
              { name: 'schedule', rtype: 'promise' },
            ],
          },
          {
            name: 'ShareIntent',
            methods: [
              { name: 'addListener' },
              { name: 'removeListener' },
              { name: 'getPendingShare', rtype: 'promise' },
            ],
          },
          {
            name: 'AppUpdate',
            methods: [
              { name: 'addListener' },
              { name: 'removeListener' },
              { name: 'getAppInfo', rtype: 'promise' },
              { name: 'downloadAndInstall', rtype: 'promise' },
            ],
          },
          {
            name: 'BiometricAuth',
            methods: [
              { name: 'getStatus', rtype: 'promise' },
              { name: 'enroll', rtype: 'promise' },
              { name: 'unlock', rtype: 'promise' },
              { name: 'clear', rtype: 'promise' },
            ],
          },
        ],
        nativeCallback(
          plugin: string,
          method: string,
          options: { eventName?: string },
          callback: (value: unknown) => void,
        ) {
          if (plugin === 'ShareIntent' && method === 'addListener' && options?.eventName === 'shareReceived') {
            state.shareCallback = callback;
          }
          return Promise.resolve('listener');
        },
        nativePromise(plugin: string, method: string, options: Record<string, unknown> = {}) {
          if (plugin === 'ShareIntent' && method === 'getPendingShare') {
            return Promise.resolve({});
          }
          if (plugin === 'AppUpdate' && method === 'getAppInfo') {
            return Promise.resolve({
              packageName: 'app.ducanh.billbox',
              versionName: '1.0.7',
              versionCode: 10007,
            });
          }
          if (plugin === 'BiometricAuth') {
            if (method === 'getStatus') {
              return Promise.resolve({
                available: true,
                reason: 'ready',
                enrolled: Boolean(state.vault),
                invalidated: false,
                ...(state.vault
                  ? {
                      sessionId: state.vault.sessionId,
                      userId: state.vault.userId,
                      email: state.vault.email,
                      displayName: state.vault.displayName,
                    }
                  : {}),
              });
            }
            if (method === 'enroll') {
              saveVault({
                biometricToken: String(options.biometricToken ?? ''),
                sessionId: String(options.sessionId ?? ''),
                userId: String(options.userId ?? ''),
                email: String(options.email ?? ''),
                displayName: String(options.displayName ?? ''),
              });
              return Promise.resolve({ enrolled: true });
            }
            if (method === 'unlock') {
              if (!state.vault) {
                return Promise.reject({ code: 'not_enrolled', message: 'Chưa bật mở khoá vân tay.' });
              }
              return Promise.resolve({ ...state.vault });
            }
            if (method === 'clear') {
              saveVault(null);
              return Promise.resolve({ cleared: true });
            }
          }
          return Promise.resolve({});
        },
      },
    });
  }, initialVault);
}

test('Android enrollment in configuration, timeout selection, automatic unlock and hidden APK update button', async ({
  page,
}) => {
  test.skip(test.info().project.name !== 'android-bridge', 'Android native bridge only');

  const enrolledSessions: { id: string; token: string }[] = [];
  let enrollCalls = 0;
  let bioLoginCalls = 0;

  await installAndroidBridge(page);

  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.slice('/api/v1/'.length);

    if (path === 'health') {
      return route.fulfill({
        json: { status: 'ok', app: 'BillBox', dbSchema: 'billbox_test', dbConnected: true },
      });
    }
    if (path === 'app/version') {
      return route.fulfill({
        json: {
          latestVersionCode: 10006,
          latestVersionName: '1.0.6',
          downloadUrl: 'https://github.com/DucAnh28/Bill_Box/releases/download/v1.0.6/billbox-v1.0.6.apk',
          releaseNotes: 'Bản phát hành 1.0.6',
          source: 'github',
        },
      });
    }
    if (path === 'auth/login') {
      return route.fulfill({
        json: {
          token: 'jwt-password-session',
          user: { id: 'user-qa', email: 'minh@example.test', displayName: 'Minh', role: 'member', status: 'active' },
        },
      });
    }
    if (path === 'auth/biometric/enroll') {
      enrollCalls += 1;
      const created = { id: 'bio-sess-1', token: 'bio-secret-token-1' };
      enrolledSessions.push(created);
      return route.fulfill({
        status: 201,
        json: {
          sessionId: created.id,
          biometricToken: created.token,
          expiresAt: '2027-03-18T00:00:00Z',
        },
      });
    }
    if (path === 'auth/biometric/login') {
      bioLoginCalls += 1;
      const body = req.postDataJSON() as { biometricToken?: string };
      const valid = enrolledSessions.some((s) => s.token === body.biometricToken);
      if (!valid) {
        return route.fulfill({ status: 401, json: { error: 'unauthorized', message: 'invalid biometric' } });
      }
      return route.fulfill({
        json: {
          token: 'jwt-biometric-session',
          user: { id: 'user-qa', email: 'minh@example.test', displayName: 'Minh', role: 'member', status: 'active' },
        },
      });
    }
    if (path.startsWith('auth/biometric/')) {
      return route.fulfill({ status: 204, body: '' });
    }
    const data: Record<string, unknown> = {
      'auth/me': {
        user: { id: 'user-qa', email: 'minh@example.test', displayName: 'Minh', role: 'member', status: 'active' },
      },
      categories: { categories: [] },
      'transaction-suggestions': { suggestions: [] },
      transactions: { transactions: [] },
      'receipt-jobs': { jobs: [], aiConfigured: true },
      'dashboard/summary': {
        month: url.searchParams.get('month'),
        draftCount: 0,
        confirmedIncomeVnd: 0,
        confirmedExpenseVnd: 0,
        netCashflowVnd: 0,
        cashflow6m: [],
        expenseByCategory: [],
      },
      deposits: [],
    };
    return route.fulfill({ json: data[path] ?? {} });
  });

  // 1. Login screen offers 1-click biometric setup checkbox on native Android.
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);
  const loadedFonts = await page.evaluate(() =>
    Array.from(document.fonts)
      .filter((f) => f.status === 'loaded')
      .map((f) => f.family),
  );
  expect(loadedFonts.some((f) => f.includes('Be Vietnam Pro'))).toBe(true);
  expect(loadedFonts.some((f) => f.includes('Baloo 2'))).toBe(true);

  const enableBox = page.getByLabel('Bật mở khoá bằng vân tay trên thiết bị này');
  await expect(enableBox).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  await page.getByLabel('Email').fill('minh@example.test');
  await page.getByLabel('Mật khẩu').fill('MemberPass123!');
  await page.getByRole('button', { name: 'Đăng nhập' }).click();

  // 2. Settings: Biometric lock card + APK update button hidden when up to date.
  await page.getByRole('button', { name: 'Cài đặt', exact: true }).click();
  const bioCard = page.getByRole('region', { name: 'Khoá vân tay' });
  await expect(bioCard).toBeHidden();
  const config = page.locator('details summary', { hasText: 'Cấu hình' });
  await config.click();
  await expect(bioCard).toBeVisible();

  const bioToggle = bioCard.getByRole('switch', { name: 'Khoá vân tay' });
  await expect(bioToggle).not.toBeChecked();
  await expect(bioCard.getByRole('group')).toHaveCount(0);
  expect((await bioToggle.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await bioToggle.click();
  await expect.poll(() => enrollCalls).toBe(1);
  await expect(bioToggle).toBeChecked();
  expect(await page.evaluate(() => window.localStorage.getItem('billbox_auth_token'))).toBeNull();

  const timeoutGroup = bioCard.getByRole('group', { name: 'Thời gian tự khoá ứng dụng' });
  const timeoutHeight = await timeoutGroup.getByRole('button', { name: 'Ngay lập tức' }).evaluate((el) => el.getBoundingClientRect().height);
  expect(timeoutHeight).toBeGreaterThanOrEqual(44);
  await expect(timeoutGroup.getByRole('button', { name: 'Sau 2 phút' })).toHaveAttribute('aria-pressed', 'true');
  const rows = await timeoutGroup.getByRole('button').evaluateAll(items => items.map(item => item.getBoundingClientRect().top));
  expect(rows).toHaveLength(4);
  expect(new Set(rows).size).toBe(1);
  await timeoutGroup.getByRole('button', { name: 'Ngay lập tức' }).click();
  expect(await page.evaluate(() => window.localStorage.getItem('billbox_biometric_timeout_min'))).toBe('0');
  await timeoutGroup.getByRole('button', { name: 'Sau 2 phút' }).click();
  expect(await page.evaluate(() => window.localStorage.getItem('billbox_biometric_timeout_min'))).toBe('2');

  await timeoutGroup.getByRole('button', { name: 'Sau 5 phút', exact: true }).click();
  expect(await page.evaluate(() => window.localStorage.getItem('billbox_biometric_timeout_min'))).toBe('5');

  await config.click();
  await page.locator('details summary', { hasText: 'Cập nhật ứng dụng' }).click();
  const updateSection = page.getByRole('region', { name: 'Cập nhật ứng dụng' });
  await expect(updateSection.getByText('Đã cập nhật mới nhất')).toBeVisible();
  await expect(updateSection.getByRole('button', { name: 'Kiểm tra bản mới' })).toBeVisible();
  await expect(updateSection.getByRole('button', { name: 'Tải & Cài đặt bản mới' })).toHaveCount(0);
  await expect(updateSection.getByRole('link', { name: 'Tải file APK mới nhất' })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  await page.setViewportSize({ width: 768, height: 1024 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });

  // 3. Cold reload automatically authenticates the enrolled device.
  await page.reload();
  // A successful prompt immediately opens the ledger.
  await expect.poll(() => bioLoginCalls).toBe(1);
  await expect(page.getByRole('button', { name: 'Cài đặt', exact: true })).toBeVisible();
});

test('BiometricLockScreen queues Android shared receipt until user unlocks via fingerprint', async ({
  page,
}) => {
  test.skip(test.info().project.name !== 'android-bridge', 'Android native bridge only');

  const seededVault: VaultRecord = {
    biometricToken: 'bio-secret-token-seeded',
    sessionId: 'bio-sess-seeded',
    userId: 'user-qa',
    email: 'minh@example.test',
    displayName: 'Minh',
  };
  await installAndroidBridge(page, seededVault);

  // Keep first unlock waiting so we can observe the lock screen & share queue before unlocking.
  await page.addInitScript(() => {
    const cap = (window as unknown as { Capacitor?: { nativePromise: (...args: unknown[]) => Promise<unknown> } }).Capacitor;
    if (!cap) return;
    const origPromise = cap.nativePromise.bind(cap);
    let firstUnlock = true;
    cap.nativePromise = (plugin: string, method: string, options?: unknown) => {
      if (plugin === 'BiometricAuth' && method === 'unlock' && firstUnlock) {
        firstUnlock = false;
        return Promise.reject({ code: 'cancelled', message: 'Đã huỷ' });
      }
      return origPromise(plugin, method, options);
    };
  });

  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.slice('/api/v1/'.length);
    if (path === 'health') {
      return route.fulfill({ json: { status: 'ok', app: 'BillBox', dbSchema: 'billbox_test', dbConnected: true } });
    }
    if (path === 'auth/biometric/login') {
      return route.fulfill({
        json: {
          token: 'jwt-unlocked',
          user: { id: 'user-qa', email: 'minh@example.test', displayName: 'Minh', role: 'member', status: 'active' },
        },
      });
    }
    const data: Record<string, unknown> = {
      categories: { categories: [] },
      'transaction-suggestions': { suggestions: [] },
      transactions: { transactions: [] },
      'receipt-jobs': { jobs: [], aiConfigured: true },
      'dashboard/summary': {
        month: url.searchParams.get('month'),
        draftCount: 0,
        confirmedIncomeVnd: 0,
        confirmedExpenseVnd: 0,
        netCashflowVnd: 0,
        cashflow6m: [],
        expenseByCategory: [],
      },
      deposits: [],
    };
    return route.fulfill({ json: data[path] ?? {} });
  });

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Chạm vân tay để mở sổ' })).toBeVisible();
  const unlockBtnHeight = await page.getByRole('button', { name: 'Chạm vân tay để mở sổ' }).evaluate((el) => el.getBoundingClientRect().height);
  expect(unlockBtnHeight).toBeGreaterThanOrEqual(44);
  await expect(page.getByRole('button', { name: 'Cài đặt', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  await page.evaluate(() => {
    const data = document.createElement('canvas').toDataURL().split(',')[1];
    const trigger = (window as unknown as { __e2eTriggerShare?: (p: unknown) => void }).__e2eTriggerShare;
    trigger?.({
      files: ['chuyen-khoan.png', 'hoa-don.png'].map((fileName) => ({
        fileName,
        base64: data,
        mimeType: 'image/png',
      })),
    });
  });

  await expect(page.getByText('Đã nhận ảnh hóa đơn từ chia sẻ. Chạm vân tay để mở và quét hóa đơn.')).toBeVisible();
  await page.getByRole('button', { name: 'Chạm vân tay để mở sổ' }).click();

  await expect(page.getByRole('heading', { name: 'Duyệt AI' })).toBeVisible();
  await expect(page.getByText('chuyen-khoan.png')).toBeVisible();
  await expect(page.getByText('hoa-don.png')).toBeVisible();
});
