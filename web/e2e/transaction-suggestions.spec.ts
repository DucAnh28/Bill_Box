import { expect, test, type Page } from '@playwright/test';

async function openEntry(page: Page) {
  const categories = [
    { id: 'travel', name: 'Di chuyển', type: 'expense' },
    { id: 'food', name: 'Ăn uống', type: 'expense' },
    { id: 'wages', name: 'Tiền lương', type: 'income' },
  ];
  const history = [
    { type: 'expense', merchantOrCounterparty: 'Cà phê', categoryId: 'food', amountVnd: 35000, pinned: false },
    { type: 'expense', merchantOrCounterparty: 'Xăng xe', categoryId: 'travel', amountVnd: 100000, pinned: false },
    { type: 'income', merchantOrCounterparty: 'Lương', categoryId: 'wages', amountVnd: 8000000, pinned: false },
  ];
  const entries: unknown[] = [];
  const errors = { load: false, pin: false };
  if (test.info().project.name === 'android-bridge') {
    await page.addInitScript(() => { Object.assign(window, { androidBridge: {} }); });
  }
  await page.addInitScript(() => localStorage.setItem('billbox_auth_token', 'test-session'));
  await page.route('**/api/v1/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.slice('/api/v1/'.length);
    if (path === 'transaction-suggestions') {
      if (request.method() === 'PATCH') {
        if (errors.pin) return route.fulfill({ status: 503, json: {} });
        const body = request.postDataJSON();
        const item = history.find(h => h.type === body.type && h.merchantOrCounterparty === body.merchantOrCounterparty);
        if (!item) return route.fulfill({ status: 404, json: {} });
        expect(body).toEqual({ type: item.type, merchantOrCounterparty: item.merchantOrCounterparty, pinned: !item.pinned });
        item.pinned = body.pinned;
        return route.fulfill({ status: 204 });
      }
      if (errors.load) return route.fulfill({ status: 503, json: {} });
      const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd');
      const query = fold(url.searchParams.get('q') || '');
      const suggestions = history.filter(h => h.type === url.searchParams.get('type') &&
        fold(h.merchantOrCounterparty).startsWith(query))
        .sort((a, b) => Number(b.pinned) - Number(a.pinned));
      return route.fulfill({ json: { suggestions } });
    }
    if (path === 'transactions' && request.method() === 'POST') {
      entries.push(request.postDataJSON());
      return route.fulfill({ status: 201, json: { transaction: { id: 'new', ...request.postDataJSON() } } });
    }
    const data: Record<string, unknown> = {
      'auth/me': { user: { id: 'member', role: 'member', displayName: 'Thử nghiệm' } },
      categories: { categories }, transactions: { transactions: [] }, deposits: [],
      'dashboard/summary': { draftCount: 0, confirmedIncomeVnd: 0, confirmedExpenseVnd: 0, netCashflowVnd: 0 },
      health: { status: 'ok', dbConnected: true },
      'counterparty-rules/lookup': { rule: { preferredMerchant: 'Nhà hàng', categoryId: 'food', counterpartyBank: 'VCB' } },
    };
    await route.fulfill({ json: data[path] ?? {} });
  });

  await page.goto('/');
  await page.getByRole('button', { name: /^Sổ (giao dịch|thu chi)$/ }).click();
  const open = page.getByRole('button', { name: 'Ghi giao dịch', exact: true });
  await open.click();
  const form = page.locator('form').filter({ hasText: 'Ghi giao dịch mới' });
  const templates = form.getByRole('region', { name: 'Mẫu giao dịch' });
  await expect(templates.getByRole('listitem')).toHaveCount(2);
  return {
    entries, errors, open, form, templates,
    merchant: form.getByLabel('Nơi chi / Đối tác'),
    category: form.getByLabel('Danh mục'),
    amount: form.getByLabel('Số tiền (VND)'),
    fuel: templates.getByRole('button', { name: /^Xăng xe/ }),
  };
}

test('pinning changes order across form opens, applying a match only fills a draft', async ({ page }) => {
  const { entries, open, form, templates, merchant, category, amount, fuel } = await openEntry(page);
  const date = form.getByLabel('Thời gian');
  await templates.getByRole('button', { name: 'Ghim Xăng xe' }).click();
  await expect(templates.getByRole('listitem').first()).toContainText('Xăng xe');
  await expect(merchant).toHaveValue('');
  await expect(amount).toHaveValue('');
  await form.getByText('Hủy').click();
  await open.click();
  await templates.getByRole('button', { name: 'Bỏ ghim Xăng xe' }).click();
  await expect(templates.getByRole('listitem').first()).toContainText('Cà phê');
  const initialDate = await date.inputValue();
  expect(initialDate).toBeTruthy();
  await merchant.fill('xang');
  await expect(templates.getByRole('listitem')).toHaveCount(1);
  await fuel.click();
  await expect(merchant).toHaveValue('Xăng xe');
  await expect(amount).toHaveValue('100000');
  await expect(category).toHaveValue('travel');
  await expect(date).toHaveValue(initialDate);
  await expect(form.getByLabel('Ghi chú')).toHaveValue('');
  expect(entries).toEqual([]);
  await amount.fill('95000');
  await form.getByText('Lưu vào sổ').click();
  await expect(form).toBeHidden();
  expect(entries).toEqual([{
    type: 'expense', merchantOrCounterparty: 'Xăng xe', categoryId: 'travel', amountVnd: 95000,
    status: 'confirmed', note: '', counterpartyBank: '', counterpartyAccount: '', occurredAt: initialDate + ':00+07:00',
  }]);
  await open.click();
  await expect(merchant).toHaveValue('');
  await expect(category).toHaveValue('');
  await expect(amount).toHaveValue('');
});

test('manual edits survive template selection and switching types clears only suggested fields', async ({ page }) => {
  const { form, templates, merchant, amount, category, fuel } = await openEntry(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await fuel.click();
  await merchant.fill('Cà');
  await expect(amount).toHaveValue('');
  await expect(category).toHaveValue('');
  await merchant.clear();
  await fuel.click();
  await form.getByRole('button', { name: 'Thu', exact: true }).click();
  await expect(merchant).toHaveValue('');
  await expect(amount).toHaveValue('');
  await expect(category).toHaveValue('');
  await templates.getByRole('button', { name: /^Lương/ }).click();
  await expect(category).toHaveValue('wages');
  await expect(amount).toHaveValue('8000000');
  await form.getByRole('button', { name: 'Chi', exact: true }).click();
  await amount.fill('73000');
  await category.selectOption('food');
  await form.getByLabel('Ghi chú').fill('Đã nhập tay');
  await form.getByLabel('Thời gian').fill('2026-01-21T12:13');
  await fuel.click();
  await expect(merchant).toHaveValue('Xăng xe');
  await expect(category).toHaveValue('food');
  await expect(amount).toHaveValue('73000');
  await expect(form.getByLabel('Ghi chú')).toHaveValue('Đã nhập tay');
  await expect(form.getByLabel('Thời gian')).toHaveValue('2026-01-21T12:13');
});

test('failed suggestions and pinning stay recoverable and separate from bank rules', async ({ page }) => {
  const { form, errors, templates, merchant, category, entries } = await openEntry(page);
  errors.pin = true;
  await templates.getByRole('button', { name: 'Ghim Xăng xe' }).click();
  await expect(templates.getByRole('alert')).toContainText('Không lưu được');
  errors.load = true;
  await merchant.fill('zzz');
  await expect(templates.getByText('Thử lại')).toBeVisible();
  errors.load = false;
  await templates.getByText('Thử lại').click();
  await expect(templates).toContainText('Chưa có mẫu phù hợp');
  await merchant.clear();
  await form.getByLabel('Ngân hàng nhận').fill('VCB');
  await expect(templates).toBeHidden();
  await form.getByLabel('Ngân hàng nhận').clear();
  await form.getByLabel('Số tài khoản nhận').fill('12345678');
  await expect(templates).toBeHidden();
  await expect(category).toHaveValue('food');
  await expect(merchant).toHaveValue('Nhà hàng');
  expect(entries).toEqual([]);
});
