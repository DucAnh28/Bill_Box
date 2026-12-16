import { expect, test } from '@playwright/test';

test('AI queue shows only the five newest jobs across uploads and refreshes', async ({ page }) => {
  const job = (id: number, status: string) => ({
    id: String(id), status, attempts: 1, createdAt: `2026-12-12T08:0${id}:00Z`,
  });
  const jobs = [
    job(8, 'succeeded'), job(7, 'failed'), job(6, 'processing'), job(5, 'pending'), job(4, 'failed'),
    job(3, 'failed'), job(2, 'processing'), job(1, 'pending'),
  ];
  await page.addInitScript(() => localStorage.setItem('billbox_auth_token', 'test-session'));
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname.slice('/api/v1/'.length);
    if (path === 'receipts/upload') {
      expect(route.request().postDataBuffer()!.toString('latin1')).toMatch(/name="aiDestination"\s+current/);
      jobs.unshift(job(9, 'pending'));
      return route.fulfill({ status: 202, json: { job: jobs[0] } });
    }
    const data: Record<string, unknown> = {
      'auth/me': { user: { id: 'tester', displayName: 'Người thử' } },
      categories: { categories: [] },
      transactions: { transactions: [] },
      deposits: [],
      'dashboard/summary': { draftCount: 0, confirmedIncomeVnd: 0, confirmedExpenseVnd: 0, netCashflowVnd: 0 },
      health: { status: 'ok', dbConnected: true },
      'receipt-jobs': { jobs, aiConfigured: true, aiDestination: { id: 'current', origin: 'https://vision.example', model: 'vision/current' } },
    };
    await route.fulfill({ json: data[path] ?? {} });
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Duyệt AI', exact: true }).click();
  const queue = page.getByRole('region', { name: 'Hàng đợi xử lý AI' });
  const rows = queue.getByRole('listitem');
  await expect(queue).toBeVisible();
  await queue.evaluate(section => section.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await page.screenshot({ path: test.info().outputPath('receipt-queue.png') });
  await expect(rows).toHaveCount(5);
  await expect(queue).toContainText('2 lỗi');
  await expect(page.getByText('2 đang xử lý', { exact: true })).toBeVisible();
  await expect(rows).toContainText(['Đã tạo nháp', 'Thất bại', 'AI đang đọc', 'Đang chờ AI', 'Thất bại']);

  await page.evaluate(() => {
    document.createElement('canvas').toBlob(blob => {
      const file = new File([blob!], 'receipt.png', { type: 'image/png' });
      window.dispatchEvent(new CustomEvent('billbox:incoming-receipt', { detail: { file } }));
    });
  });
  await expect(rows.first()).toContainText('Đang chờ AI');
  await expect(rows).toHaveCount(5);
  await expect(queue).toContainText('1 lỗi');
  jobs[0] = job(9, 'succeeded');
  await expect(rows.first()).toContainText('Đã tạo nháp', { timeout: 8000 });
  await expect(rows).toHaveCount(5);
  await expect(queue).toContainText('Hiển thị 5 tác vụ gần đây');

  jobs.splice(2);
  await expect(rows).toHaveCount(2, { timeout: 8000 });
  await expect(queue).toContainText('Hiển thị 2 tác vụ gần đây');
});
