import { test, expect, type Page } from '@playwright/test';

async function openApp(page: Page, role = 'admin') {
  await page.addInitScript(() => localStorage.setItem('billbox_auth_token', 'test-session'));
  await page.route('**/api/v1/**', route => {
    const url = new URL(route.request().url());
    const data: Record<string, unknown> = {
      'auth/me': { user: { id: 'qa', displayName: 'Minh', email: 'minh@example.test', role } },
      categories: { categories: [] },
      'transaction-suggestions': { suggestions: [] },
      transactions: { transactions: [] },
      'receipt-jobs': { jobs: [], aiConfigured: true, aiDestination: { id: 'first', origin: 'https://vision.example', model: 'vision/first' } },
      'dashboard/summary': {
        month: url.searchParams.get('month'), draftCount: 0,
        confirmedIncomeVnd: 300000, confirmedExpenseVnd: 90000, netCashflowVnd: 210000,
        cashflow6m: [{ month: url.searchParams.get('month'), incomeVnd: 300000, expenseVnd: 90000 }],
        expenseByCategory: [{ categoryName: 'Ăn uống', totalVnd: 90000, color: '#B0574C' }],
      },
      health: { status: 'ok', dbConnected: true },
      deposits: [],
    };
    return route.fulfill({ json: data[url.pathname.slice('/api/v1/'.length)] ?? {} });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Cài đặt', exact: true }).waitFor();

}

test('reports stay visible on entry and when changing month', async ({ page }) => {
  await openApp(page);
  const chart = page.getByRole('heading', { name: 'Dòng tiền 6 tháng' });
  await expect(chart).toBeVisible();
  await expect(page.getByText('Ăn uống', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Tháng trước' }).click();
  await expect(chart).toBeVisible();
  await expect(page.locator('summary', { hasText: 'Chi tiết báo cáo' })).toHaveCount(0);
  await expect(page.getByText('Ăn uống', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('reports.png') });
});

test('only admins can select a model and changing the API address requires a new key or clearing it', async ({ page }) => {
  await openApp(page);
  let config = { baseUrl: 'https://vision.example/v1', model: 'vision/first', hasApiKey: true };
  const changes: unknown[] = [];
  await page.route('**/api/v1/settings/ai', route => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON();
      changes.push(body);
      config = { baseUrl: body.baseUrl, model: body.model, hasApiKey: body.apiKey !== '' };
    }
    return route.fulfill({ json: config });
  });
  await page.getByRole('button', { name: 'Cài đặt', exact: true }).click();
  await page.getByText('AI đọc hóa đơn', { exact: true }).click();
  const model = page.getByLabel('Mô hình AI');
  await expect(model).toHaveValue('vision/first');
  await expect(page.getByLabel('Khóa API', { exact: true })).toHaveValue('');
  await model.fill('vision/second');
  const submit = page.getByRole('button', { name: 'Lưu cấu hình AI' });
  await submit.click();
  await expect(page.getByText('vision/second', { exact: true })).toBeVisible();
  expect(changes).toEqual([{ baseUrl: config.baseUrl, model: 'vision/second' }]);
  await page.getByLabel('Địa chỉ API').fill('https://another.example/v1');
  await submit.click();
  await expect(page.getByText(/Hãy nhập khóa mới/)).toBeVisible();
  expect(changes).toHaveLength(1);
  await page.getByLabel('Xóa khóa đã lưu').check();
  await submit.click();
  await expect(page.getByLabel('Xóa khóa đã lưu')).toHaveCount(0);
  expect(changes[1]).toMatchObject({ apiKey: '' });
  await expect(submit).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await model.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await page.screenshot({ path: test.info().outputPath('ai-settings.png') });
});

test('five pages make one shared expense and members have no server AI controls', async ({ page }) => {
  await openApp(page, 'member');
  const uploads: string[] = [];
  const writes: unknown[] = [];
  const draft = {
    id: 'draft', status: 'draft_ai', type: 'expense', amountVnd: 33334, splitCount: 3, receiptTotalVnd: 100000,
    merchantOrCounterparty: 'Quán Cơm', note: '', occurredAt: '2026-12-12T05:00:00Z',
    attachmentId: 'a', attachmentIds: ['a', 'b', 'c', 'd', 'e'],
  };
  await page.route('**/api/v1/receipts/upload', route => {
    uploads.push(route.request().postDataBuffer()!.toString('latin1'));
    return route.fulfill({ status: 202, json: { job: { id: 'one', status: 'succeeded', createdAt: draft.occurredAt } } });
  });
  await page.route('**/api/v1/transactions?*', route => route.fulfill({ json: { transactions: uploads.length ? [draft] : [] } }));
  await page.route('**/api/v1/transactions/draft', route => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({ json: { transaction: { ...draft, status: 'confirmed' } } });
  });
  const buffer = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 150;
    canvas.height = 180;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff9ef';
    ctx.fillRect(0, 0, 150, 180);
    ctx.fillStyle = '#3a3142';
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText('Quán Cơm', 14, 28);
    ctx.fillText('100.000 ₫', 14, 145);
    return canvas.toDataURL().split(',')[1];
  }), 'base64');
  await page.route('**/api/v1/attachments/*/file', route => route.fulfill({ contentType: 'image/png', body: buffer }));
  await page.getByRole('button', { name: 'Cài đặt', exact: true }).click();
  await expect(page.getByText('Danh mục cá nhân', { exact: true })).toBeVisible();
  await expect(page.getByText('AI đọc hóa đơn', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Duyệt AI', exact: true }).click();
  const input = page.getByLabel('Chọn tệp ảnh biên lai');
  const files = Array.from({ length: 6 }, (_, i) => ({ name: 'trang-' + i + '.png', mimeType: 'image/png', buffer }));
  await input.setInputFiles(files);
  await expect(page.getByText(/Mỗi giao dịch tối đa 5 ảnh/)).toBeVisible();
  expect(uploads).toHaveLength(0);
  await input.setInputFiles(files.slice(0, 5));
  await page.getByRole('button', { name: 'Bỏ ảnh 5' }).click();
  await input.setInputFiles(files[4]);
  await page.getByRole('button', { name: 'Chia đều' }).click();
  const people = page.getByLabel('Số người (kể cả bạn)');
  await people.fill('1');
  const scan = page.getByRole('button', { name: 'Quét 5 ảnh cho 1 giao dịch' });
  await expect(scan).toBeDisabled();
  await people.fill('3');
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await expect(scan).toBeEnabled();
  const upload = page.getByRole('region', { name: 'Tải ảnh biên lai AI' });
  await expect(upload).toBeVisible();
  await expect(upload).not.toContainText('vision/first');
  await expect(upload).not.toContainText('https://vision.example');
  await scan.evaluate(button => button.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await expect(scan).toBeInViewport();
  await page.screenshot({ path: test.info().outputPath('scan.png') });
  await scan.click();
  const review = page.locator('form').filter({ hasText: 'Xác nhận vào sổ' });
  await expect(review).toContainText('33.334 ₫');
  expect(uploads).toHaveLength(1);
  expect(uploads[0].match(/name="file"/g)).toHaveLength(5);
  expect(uploads[0]).toMatch(/name="aiDestination"\s+first/);
  expect(uploads[0]).toMatch(/name="splitCount"\s+3/);
  await page.getByRole('button', { name: 'Ảnh 5 trên 5' }).click();
  await expect(page.getByRole('button', { name: 'Ảnh 5 trên 5' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Phóng to ảnh biên lai' }).click();
  const zoom = page.getByRole('dialog', { name: 'Xem ảnh biên lai phóng to' });
  await expect(zoom.getByRole('button', { name: 'Ảnh tiếp theo' })).toBeDisabled();
  await page.keyboard.press('ArrowLeft');
  await expect(zoom).toContainText('4 / 5');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Ảnh 4 trên 5' })).toHaveAttribute('aria-pressed', 'true');
  await review.getByRole('button', { name: 'Tự trả toàn bộ' }).click();
  await expect(review.getByPlaceholder('65000')).toHaveValue('100000');
  await review.getByRole('button', { name: 'Chia đều' }).click();
  await expect(review).toContainText('50.000 ₫');
  await review.getByLabel('Số người (kể cả bạn)').fill('3');
  await expect(review).toContainText('33.334 ₫');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await review.getByLabel('Số người (kể cả bạn)').evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await page.screenshot({ path: test.info().outputPath('review.png') });
  await review.getByRole('button', { name: /Xác nhận vào sổ/ }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({ status: 'confirmed', amountVnd: 33334, receiptTotalVnd: 100000, splitCount: 3 });
});

test('enlarged receipts swipe both ways without leaving the edit or losing the selected page', async ({ page }) => {
  await openApp(page);
  const entry = {
    id: 'pair', type: 'expense', status: 'confirmed', amountVnd: 85000,
    merchantOrCounterparty: 'Cà phê Mây · Hóa đơn và chuyển khoản', note: '', occurredAt: '2026-12-12T05:00:00Z',
    attachmentId: 'receipt', attachmentIds: ['receipt', 'payment'],
  };
  await page.route('**/api/v1/transactions?*', route => route.fulfill({ json: { transactions: [entry] } }));
  let failPayment = true;
  await page.route('**/api/v1/attachments/*/file', route => {
    const payment = route.request().url().endsWith('/payment/file');
    if (payment && failPayment) {
      failPayment = false;
      return route.fulfill({ status: 503, json: { message: 'Ảnh tạm thời không khả dụng' } });
    }
    return route.fulfill({ contentType: 'image/svg+xml',
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="${payment ? 320 : 400}" height="550"><rect width="100%" height="100%" fill="white"/></svg>` });
  });
  await page.getByRole('button', { name: /^Sổ (giao dịch|thu chi)$/ }).click();
  await page.getByText(entry.merchantOrCounterparty, { exact: true }).filter({ visible: true }).first().click();
  const panel = page.getByRole('dialog', { name: 'Chi tiết giao dịch' });
  await panel.getByRole('button', { name: 'Sửa', exact: true }).click();
  await panel.getByLabel('Ghi chú').fill('Đang sửa');
  const open = panel.getByRole('button', { name: 'Phóng to ảnh biên lai' });
  await open.click();
  const zoom = page.getByRole('dialog', { name: 'Xem ảnh biên lai phóng to' });
  const prev = zoom.getByRole('button', { name: 'Ảnh trước' });
  const next = zoom.getByRole('button', { name: 'Ảnh tiếp theo' });
  const shown = zoom.getByRole('img');
  const swipe = async (dx: number, dy = 0) => {
    const box = (await shown.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 5 });
    await page.mouse.up();
  };
  await expect(prev).toBeDisabled();
  expect(await zoom.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await swipe(100);
  await swipe(-12);
  await swipe(-60, 100);
  await expect(zoom).toContainText('1 / 2');
  await swipe(-110);
  await expect(zoom.getByRole('alert')).toBeVisible();
  await expect(next).toBeDisabled();
  await zoom.getByRole('button', { name: 'Tải lại ảnh' }).click();
  await expect(shown).toHaveJSProperty('naturalWidth', 320);
  await swipe(110);
  await expect(shown).toHaveJSProperty('naturalWidth', 400);
  await next.click();
  await expect(shown).toHaveJSProperty('naturalWidth', 320);
  await page.keyboard.press('ArrowRight');
  await expect(zoom).toContainText('2 / 2');
  await zoom.getByRole('button', { name: 'Đóng' }).click();
  await expect(panel.getByLabel('Ghi chú')).toHaveValue('Đang sửa');
  await expect(panel.getByRole('button', { name: 'Ảnh 2 trên 2' })).toHaveAttribute('aria-pressed', 'true');
  await open.click();
  await expect(zoom).toContainText('2 / 2');
  await prev.click();
  await page.keyboard.press('Escape');
  await expect(panel.getByRole('button', { name: 'Ảnh 1 trên 2' })).toHaveAttribute('aria-pressed', 'true');
});

test('manual entry and edit append images without sending them to AI', async ({ page }) => {
  await openApp(page, 'member');
  let entry: Record<string, unknown> | undefined;
  const writes: string[] = [];
  await page.route('**/api/v1/transactions**', async route => {
    const request = route.request();
    if (request.method() === 'GET') return route.fulfill({ json: { transactions: entry ? [entry] : [] } });
    const raw = request.postDataBuffer()!.toString('utf8');
    const part = raw.match(/name="transaction"\r?\n\r?\n([^\r\n]+)/);
    if (!part) return route.fulfill({ status: 400, json: {} });
    writes.push(request.method());
    const count = raw.match(/name="file"/g)?.length ?? 0;
    expect(count).toBe(request.method() === 'POST' ? 2 : 3);
    entry = {
      id: 'manual', ...entry, ...JSON.parse(part[1]), attachmentId: 'a',
      attachmentIds: entry ? ['a', 'b', 'c', 'd', 'e'] : ['a', 'b'],
    };
    return route.fulfill({ json: { transaction: entry } });
  });
  await page.route('**/api/v1/receipts/upload', route => { writes.push('AI'); return route.abort(); });
  const buffer = Buffer.from(await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1]), 'base64');
  await page.route('**/api/v1/attachments/*/file', route => route.fulfill({ contentType: 'image/png', body: buffer }));
  const files = Array.from({ length: 4 }, (_, i) => ({ name: 'trang-' + i + '.png', mimeType: 'image/png', buffer }));
  await page.getByRole('button', { name: /^Sổ (giao dịch|thu chi)$/ }).click();
  await page.getByRole('button', { name: 'Ghi giao dịch', exact: true }).click();
  const form = page.locator('form').filter({ hasText: 'Ghi giao dịch mới' });
  await form.getByLabel('Số tiền (VND)').fill('80000');
  await form.getByLabel('Nơi chi / Đối tác').fill('Cà phê');
  await form.getByLabel('Đính kèm ảnh').setInputFiles(files.slice(0, 2));
  await form.getByText('Lưu vào sổ').click();
  const panel = page.getByRole('dialog', { name: 'Chi tiết giao dịch' });
  await expect(panel.getByRole('button', { name: 'Ảnh 2 trên 2' })).toBeVisible();
  await panel.getByRole('button', { name: 'Sửa', exact: true }).click();
  const picker = panel.getByLabel('Đính kèm ảnh');
  const note = panel.getByLabel('Ghi chú');
  await note.fill('Chưa lưu');
  await picker.setInputFiles(files[0]);
  await picker.dispatchEvent('cancel', { bubbles: true, cancelable: false });
  await expect(note).toHaveValue('Chưa lưu');
  await expect(panel.getByText(files[0].name)).toBeVisible();
  expect(writes).toEqual(['POST']);
  await picker.setInputFiles(files.slice(1));
  await expect(panel.getByRole('alert')).toContainText('tối đa 5 ảnh');
  await picker.setInputFiles(files.slice(1, 3));
  await panel.getByRole('button', { name: 'Lưu thay đổi' }).click();
  await panel.getByRole('button', { name: 'Ảnh 5 trên 5' }).click();
  await expect(panel).toContainText('-80.000 ₫');
  expect(writes).toEqual(['POST', 'PATCH']);
});

test('Android gallery shares are staged together before scanning', async ({ page }) => {
  test.skip(test.info().project.name !== 'android-bridge', 'Android native bridge only');
  await page.addInitScript(() => {
    Object.assign(window, {
      androidBridge: {},
      Capacitor: {
        PluginHeaders: ['App', 'LocalNotifications', 'ShareIntent'].map(name => ({
          name, methods: [{ name: 'addListener' }, { name: 'removeListener' }, { name: 'getPendingShare', rtype: 'promise' }],
        })),
        nativeCallback(_plugin: string, method: string, options: { eventName: string }, callback: (value: unknown) => void) {
          if (method === 'addListener' && options.eventName === 'shareReceived') Object.assign(window, { share: callback });
          return Promise.resolve('listener');
        },
        nativePromise() { return Promise.resolve({}); },
      },
    });
  });
  await openApp(page);
  await page.getByRole('heading', { name: 'Dòng tiền 6 tháng' }).waitFor();
  await page.evaluate(() => {
    const data = document.createElement('canvas').toDataURL().split(',')[1];
    (window as unknown as { share: (x: unknown) => void }).share({
      files: ['phiếu.png', 'hóa đơn.png'].map(fileName => ({ fileName, base64: data, mimeType: 'image/png' })),
    });
  });
  await expect(page.getByText('phiếu.png')).toBeVisible();
  await expect(page.getByText('hóa đơn.png')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Quét 2 ảnh cho 1 giao dịch' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tự trả toàn bộ' })).toHaveAttribute('aria-pressed', 'true');
});

test('retry uses saved AI settings after a model change without an extra prompt', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await openApp(page, 'member');
  const job = { id: 'bad', status: 'failed', attempts: 1, createdAt: '2026-12-12T05:00:00Z' };
  let destination = { id: 'first', model: 'vision/first', origin: 'https://vision.example' };
  let configured = false;
  await page.route('**/api/v1/receipt-jobs?*', route => route.fulfill({
    json: { jobs: [job], aiConfigured: configured, aiDestination: configured ? destination : undefined },
  }));
  const retries: unknown[] = [];
  await page.route('**/api/v1/receipt-jobs/bad/retry', route => {
    retries.push(route.request().postDataJSON());
    return route.fulfill({ json: { job: { ...job, status: 'pending' } } });
  });
  await page.getByRole('button', { name: 'Duyệt AI', exact: true }).click();
  const retry = page.getByRole('button', { name: 'Thử lại', exact: true });
  const refresh = page.getByRole('button', { name: 'Làm mới', exact: true });
  await expect(retry).toBeDisabled();
  await expect(page.getByText(/Quản trị viên cần thiết lập/)).toBeVisible();
  configured = true;
  await refresh.click();
  await expect(retry).toBeEnabled({ timeout: 2500 });
  destination = { id: 'second', model: 'vision/second', origin: 'https://other.example' };
  await refresh.click();
  await expect(refresh).toBeEnabled();
  const upload = page.getByRole('region', { name: 'Tải ảnh biên lai AI' });
  await expect(upload).not.toContainText(destination.model);
  await expect(upload).not.toContainText(destination.origin);
  await expect(upload).not.toContainText('AI đọc hóa đơn ·');
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await retry.click();
  await expect.poll(() => retries).toEqual([{ aiDestination: 'second' }]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
