import { expect, test } from '@playwright/test';

test('personal categories use the same type for filtering and saving, with separate drafts', async ({ page }) => {
  const categories = [
    { id: 'food', name: 'Ăn uống', type: 'expense', color: '#C23C26' },
    { id: 'salary', name: 'Lương', type: 'income', color: '#0D6B4A' },
  ];
  await page.addInitScript(() => localStorage.setItem('billbox_auth_token', 'test-session'));
  await page.route('**/api/v1/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.slice('/api/v1/'.length);
    if (path === 'categories' && request.method() === 'POST') {
      const category = { ...request.postDataJSON(), id: 'new-' + categories.length };
      categories.push(category);
      return route.fulfill({ json: { category } });
    }
    const index = categories.findIndex(item => path === 'categories/' + item.id);
    if (index >= 0 && request.method() === 'PATCH') {
      const category = Object.assign(categories[index], request.postDataJSON());
      return route.fulfill({ json: { category } });
    }
    if (index >= 0 && request.method() === 'DELETE') {
      categories.splice(index, 1);
      return route.fulfill({ status: 204 });
    }
    const data: Record<string, unknown> = {
      'auth/me': { user: { id: 'tester', displayName: 'Minh', email: 'minh@example.test', role: 'member' } },
      health: { status: 'ok', dbConnected: true, dbSchema: 'billbox_test' },
      categories: { categories }, transactions: { transactions: [] }, deposits: [],
      'dashboard/summary': { draftCount: 0, confirmedIncomeVnd: 0, confirmedExpenseVnd: 0, netCashflowVnd: 0 },
    };
    return route.fulfill({ json: data[path] ?? {} });
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Cài đặt', exact: true }).click();
  await page.getByText('Danh mục cá nhân', { exact: true }).click();
  await expect(page.getByText('Ăn uống', { exact: true })).toBeVisible();
  await expect(page.getByText('Lương', { exact: true })).toHaveCount(0);

  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  const input = page.getByLabel('Tên danh mục mới');
  await input.fill('Cà phê');
  await click('Chọn màu Cam');
  await click('Thu 1');
  await expect(input).toHaveValue('');
  await expect(page.getByText('Ăn uống', { exact: true })).toHaveCount(0);
  await click('Xóa danh mục Lương');
  await page.getByRole('dialog').getByRole('button', { name: 'Hủy' }).click();
  await expect(page.getByText('Lương', { exact: true })).toBeVisible();
  await click('Xóa danh mục Lương');
  await click('Xóa ngay');
  await expect(page.getByText('Chưa có danh mục thu nào.')).toBeVisible();
  await input.fill('Thưởng');
  await click('Chi 1');
  await expect(input).toHaveValue('Cà phê');
  await click('Thêm danh mục chi');
  await expect(page.getByText('Cà phê', { exact: true })).toBeVisible();
  expect(categories.at(-1)).toMatchObject({ type: 'expense', color: '#D97706' });
  await click('Sửa danh mục Cà phê');
  await page.getByLabel('Sửa tên danh mục').fill('Cà phê sáng');
  await click('Lưu thay đổi');
  await expect(page.getByText('Cà phê sáng', { exact: true })).toBeVisible();
  await click('Thu 0');
  await expect(input).toHaveValue('Thưởng');
  await click('Thêm danh mục thu');
  await expect(page.getByText('Thưởng', { exact: true })).toBeVisible();
  expect(categories.at(-1)).toMatchObject({ type: 'income', color: '#0F766E' });
  await click('Chi 2');
  await expect(page.getByText('Thưởng', { exact: true })).toHaveCount(0);
});
