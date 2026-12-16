import { expect, test } from '@playwright/test';

test('ledger entries open read-only and discard edits until explicitly saved', async ({ page }) => {
  const android = test.info().project.name === 'android-bridge';
  if (android) {
    await page.addInitScript(() => {
      Object.assign(window, {
        androidBridge: {},
        Capacitor: {
          PluginHeaders: ['App', 'LocalNotifications', 'ShareIntent'].map(name => ({
            name, methods: [{ name: 'addListener' }, { name: 'removeListener' }],
          })),
          nativeCallback(_plugin: string, method: string, options: { eventName: string }, callback: EventListener) {
            if (method === 'addListener') window.addEventListener(options.eventName, callback);
            else window.removeEventListener(options.eventName, callback);
            return Promise.resolve('test-listener');
          },
        },
      });
    });
  }
  const expense = {
    id: 'expense', type: 'expense', status: 'confirmed', amountVnd: 85000,
    merchantOrCounterparty: 'Quán Cơm', note: 'Bữa trưa', occurredAt: '2026-12-12T05:00:00Z',
    counterpartyBank: 'VCB', counterpartyAccount: '001234', categoryId: 'food',
  };
  const draft = { ...expense, id: 'draft', merchantOrCounterparty: 'Tiệm Bánh', status: 'draft_ai', attachmentId: 'receipt' };
  const writes: string[] = [];
  await page.addInitScript(() => localStorage.setItem('billbox_auth_token', 'test-session'));
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname.slice('/api/v1/'.length);
    if (path === 'attachments/receipt/file') {
      return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="100"><rect width="80" height="100" fill="white"/></svg>' });
    }
    if (route.request().method() !== 'GET') {
      writes.push(`${route.request().method()} ${path}`);
      return route.fulfill({ json: { transaction: { ...draft, ...route.request().postDataJSON() } } });
    }
    const data: Record<string, unknown> = {
      'auth/me': { user: { id: 'tester', displayName: 'Người thử', email: 'test@example.test' } },
      categories: { categories: [{ id: 'food', name: 'Ăn uống', type: 'expense' }] },
      transactions: { transactions: [expense, draft] },
      deposits: [],
      'dashboard/summary': { draftCount: 1, confirmedIncomeVnd: 0, confirmedExpenseVnd: 85000, netCashflowVnd: -85000 },
      health: { status: 'ok', dbSchema: 'billbox_test', dbConnected: true },
    };
    await route.fulfill({ json: data[path] ?? {} });
  });

  await page.goto('/');
  await page.getByRole('button', { name: /^Sổ (giao dịch|thu chi)$/ }).click();
  const row = (name: string) => page.getByText(name, { exact: true }).filter({ visible: true }).first();
  await row('Quán Cơm').click();
  const mobile = test.info().project.name !== 'desktop';
  const panel = page.getByRole('dialog', { name: 'Chi tiết giao dịch' });
  const edit = panel.getByRole('button', { name: 'Sửa', exact: true });
  const editors = panel.locator('input, select, textarea');
  await expect(panel).toBeVisible();
  if (mobile) {
    await expect(page.locator('dialog:modal')).toHaveCount(1);
    await panel.getByRole('button', { name: 'Đóng khung chi tiết' }).click();
    await expect(panel).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Quán Cơm/ })).toBeFocused();
    await row('Quán Cơm').click();
  }
  await expect(editors).toHaveCount(0);
  await expect(panel).toContainText('-85.000 ₫');
  await expect(panel).toContainText('Ăn uống');
  await expect(panel).toContainText('001234');
  await expect(panel).toContainText('Bữa trưa');
  await expect(panel.getByRole('button', { name: /Lưu|Xóa/ })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Sửa', exact: true })).toBeInViewport();
  await page.screenshot({ path: test.info().outputPath('chi-tiet-giao-dich.png') });

  await edit.click();
  const note = panel.getByLabel('Ghi chú');
  await note.fill('Chưa lưu');
  await panel.getByRole('button', { name: 'Hủy sửa' }).click();
  await expect(panel).toContainText('Bữa trưa');
  await edit.click();
  await expect(note).toHaveValue('Bữa trưa');
  if (mobile) await page.keyboard.press('Escape');
  await row('Tiệm Bánh').click();
  await expect(editors).toHaveCount(0);
  await expect(panel).toContainText('Nháp AI');
  if (mobile) {
    await panel.getByRole('button', { name: 'Phóng to ảnh biên lai' }).click();
    const zoom = page.getByRole('dialog', { name: 'Xem ảnh biên lai phóng to' });
    await expect(zoom).toBeVisible();
    await expect(zoom.getByRole('button', { name: /Ảnh trước|Ảnh tiếp theo/ })).toHaveCount(0);
    if (android) await page.evaluate(() => window.dispatchEvent(new Event('backButton')));
    else await page.keyboard.press('Escape');
    await expect(zoom).toBeHidden();
    await expect(panel).toBeVisible();
    if (android) await page.evaluate(() => window.dispatchEvent(new Event('backButton')));
    else await page.mouse.click(8, 8);
    await expect(panel).toBeHidden();
    await row('Tiệm Bánh').click();
  }
  expect(writes).toEqual([]);

  await edit.click();
  await note.fill('Đã kiểm tra');
  await panel.getByRole('button', { name: 'Lưu & Xác nhận vào sổ' }).click();
  await expect(editors).toHaveCount(0);
  await expect(panel).toContainText('Đã xác nhận');
  await expect(panel).toContainText('Đã kiểm tra');
  expect(writes).toEqual(['PATCH transactions/draft']);
});
