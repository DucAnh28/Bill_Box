import { BILLBOX_SURFACE_ID, createBillBoxController } from '../src/a2ui/controller';
import { computeDecemberMetrics } from '../src/data/mockBillBox';
import type { BillBoxDataModel } from '../src/types/billbox';

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) {
    throw new Error(`SMOKE TEST FAILED: ${message}`);
  }
}

const { processor, dispose } = createBillBoxController();

try {
  const surface = processor.getSurface(BILLBOX_SURFACE_ID);
  assert(surface, 'Surface "billbox-web" should exist after boot');

  const rootComp = surface.componentsModel.get('root');
  assert(rootComp && rootComp.type === 'BillBoxShell', 'Root component must be BillBoxShell');

  const initial = surface.dataModel.get<BillBoxDataModel>('/');
  assert(initial, 'Initial DataModel must be populated');
  assert(initial.activeTab === 'overview', 'Initial activeTab must be overview');

  const initialMetrics = computeDecemberMetrics(initial.transactions, initial.categories);
  assert(initialMetrics.draftCount === 3, `Expected 3 draft_ai items, got ${initialMetrics.draftCount}`);

  // 1. Dispatch switch_tab -> receipts
  await surface.dispatchAction(
    { event: { name: 'switch_tab', context: { tab: 'receipts' } } },
    'root',
  );
  assert(
    surface.dataModel.get<string>('/activeTab') === 'receipts',
    'switch_tab should update /activeTab to receipts',
  );

  // 2. Dispatch confirm_draft on tx-draft-1
  await surface.dispatchAction(
    {
      event: {
        name: 'confirm_draft',
        context: {
          transactionId: 'tx-draft-1',
          jobId: 'rj-01',
          type: 'expense',
          amountVnd: 65000,
          categoryId: 'cat-food',
          merchantOrCounterparty: 'Highlands Coffee',
          occurredAt: '2026-12-10T09:15:00+07:00',
          note: 'Cà phê sáng VietQR',
        },
      },
    },
    'receiptsView',
  );

  const afterConfirm = surface.dataModel.get<BillBoxDataModel>('/');
  const afterMetrics = computeDecemberMetrics(afterConfirm.transactions, afterConfirm.categories);
  assert(
    afterMetrics.draftCount === initialMetrics.draftCount - 1,
    `Draft count should decrease from ${initialMetrics.draftCount} to ${initialMetrics.draftCount - 1}, got ${afterMetrics.draftCount}`,
  );
  assert(
    afterMetrics.expenseVnd === initialMetrics.expenseVnd + 65000,
    'Confirmed expense total should increase by 65000 VND',
  );

  // 3. Dispatch add_transaction
  await surface.dispatchAction(
    {
      event: {
        name: 'add_transaction',
        context: {
          type: 'expense',
          amountVnd: 45000,
          categoryId: 'cat-food',
          merchantOrCounterparty: 'Bánh mì Phố',
          note: 'Ăn sáng',
        },
      },
    },
    'ledgerView',
  );

  const afterAdd = surface.dataModel.get<BillBoxDataModel>('/');
  const afterAddMetrics = computeDecemberMetrics(afterAdd.transactions, afterAdd.categories);
  assert(
    afterAddMetrics.expenseVnd === afterMetrics.expenseVnd + 45000,
    'Confirmed expense total should increase by 45000 VND after add_transaction',
  );

  console.log(
    JSON.stringify({
      ok: true,
      surfaceId: surface.id,
      catalogId: surface.defaultCatalog?.id,
      componentCount: surface.componentsModel.size,
      initialDrafts: initialMetrics.draftCount,
      afterConfirmDrafts: afterMetrics.draftCount,
      finalConfirmedExpenseVnd: afterAddMetrics.expenseVnd,
    }),
  );
} finally {
  dispose();
}
