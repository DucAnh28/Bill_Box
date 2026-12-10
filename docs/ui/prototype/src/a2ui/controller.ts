import { Catalog, MessageProcessor, type ActionPayload, type ProcessableMessage } from '@a2ui/web_core';
import { BASIC_FUNCTIONS, basicCatalog, BasicCatalogThemeSchema } from '@a2ui/web_core/catalogs/basic/v1';
import type { ReactCatalogComponent } from '@a2ui/react';
import { BillBoxShell } from './components/BillBoxShell';
import { OverviewView } from './components/OverviewView';
import { ReceiptsSplitView } from './components/ReceiptsSplitView';
import { LedgerSplitView } from './components/LedgerSplitView';
import { SettingsView } from './components/SettingsView';
import { createInitialBillBoxData, formatVnd } from '../data/mockBillBox';
import type {
  A2uiWireLogEntry,
  Attachment,
  BillBoxDataModel,
  Category,
  NavTab,
  ReceiptJob,
  Transaction,
  TransactionType,
} from '../types/billbox';

export const BILLBOX_SURFACE_ID = 'billbox-web';
export const BILLBOX_CATALOG_ID = 'https://billbox.ducanhdev2k.dpdns.org/catalogs/billbox/v1/catalog.json';

const BILLBOX_CUSTOM_COMPONENTS: ReactCatalogComponent[] = [
  BillBoxShell,
  OverviewView,
  ReceiptsSplitView,
  LedgerSplitView,
  SettingsView,
];

export function createBillBoxCatalog(): Catalog<ReactCatalogComponent> {
  return new Catalog<ReactCatalogComponent>(
    BILLBOX_CATALOG_ID,
    '1.0',
    [...(basicCatalog.components.values() as Iterable<ReactCatalogComponent>), ...BILLBOX_CUSTOM_COMPONENTS],
    BASIC_FUNCTIONS,
    { themeSchema: BasicCatalogThemeSchema },
  );
}

export function buildInitialA2uiMessages(initialData: BillBoxDataModel): ProcessableMessage[] {
  return [
    {
      version: '1.0',
      createSurface: {
        surfaceId: BILLBOX_SURFACE_ID,
        catalogId: BILLBOX_CATALOG_ID,
      },
    },
    {
      version: '1.0',
      updateComponents: {
        surfaceId: BILLBOX_SURFACE_ID,
        components: [
          {
            id: 'root',
            component: 'BillBoxShell',
            activeTab: { '@path': '/activeTab' },
            theme: { '@path': '/theme' },
            inspectorOpen: { '@path': '/inspectorOpen' },
            bannerNotice: { '@path': '/bannerNotice' },
            transactions: { '@path': '/transactions' },
            receiptJobs: { '@path': '/receiptJobs' },
            attachments: { '@path': '/attachments' },
            health: { '@path': '/health' },
            wireLog: { '@path': '/wireLog' },
            overviewChild: 'overviewView',
            receiptsChild: 'receiptsView',
            ledgerChild: 'ledgerView',
            settingsChild: 'settingsView',
          },
          {
            id: 'overviewView',
            component: 'BillBoxOverview',
            transactions: { '@path': '/transactions' },
            categories: { '@path': '/categories' },
            receiptJobs: { '@path': '/receiptJobs' },
            attachments: { '@path': '/attachments' },
            cashflow6m: { '@path': '/cashflow6m' },
            health: { '@path': '/health' },
          },
          {
            id: 'receiptsView',
            component: 'BillBoxReceipts',
            receiptFilter: { '@path': '/receiptFilter' },
            selectedReceiptId: { '@path': '/selectedReceiptId' },
            transactions: { '@path': '/transactions' },
            receiptJobs: { '@path': '/receiptJobs' },
            attachments: { '@path': '/attachments' },
            categories: { '@path': '/categories' },
          },
          {
            id: 'ledgerView',
            component: 'BillBoxLedger',
            selectedTransactionId: { '@path': '/selectedTransactionId' },
            transactions: { '@path': '/transactions' },
            categories: { '@path': '/categories' },
            attachments: { '@path': '/attachments' },
          },
          {
            id: 'settingsView',
            component: 'BillBoxSettings',
            categories: { '@path': '/categories' },
            attachments: { '@path': '/attachments' },
            users: { '@path': '/users' },
            invites: { '@path': '/invites' },
            health: { '@path': '/health' },
          },
        ],
      },
    },
    {
      version: '1.0',
      updateDataModel: {
        surfaceId: BILLBOX_SURFACE_ID,
        path: '/',
        value: initialData,
      },
    },
  ];
}

const SAMPLE_UPLOAD_PRESETS = [
  {
    merchant: 'The Coffee House · Phan Kế Bính',
    amountVnd: 79000,
    categoryId: 'cat-food',
    bankOrVendor: 'Vietcombank · VietQR',
    refCode: 'VCB-55019283',
    lineSummary: 'Trà đào cam sả + Bánh croissant',
    location: 'Ba Đình, Hà Nội',
    note: 'Hóa đơn WebP nén 44 KB qua Share Target',
  },
  {
    merchant: 'Petrolimex Cửa hàng số 12',
    amountVnd: 120000,
    categoryId: 'cat-move',
    bankOrVendor: 'MB Bank · QR Pay',
    refCode: 'MB-77219044',
    lineSummary: 'Đổ xăng RON 95-V (đầy bình)',
    location: 'Láng Hạ, Đống Đa',
    note: 'Tự động nhận diện bảng LED trạm xăng',
  },
  {
    merchant: 'An Phước · Sơ mi công sở',
    amountVnd: 745000,
    categoryId: 'cat-shop',
    bankOrVendor: 'Techcombank · POS Visa',
    refCode: 'TCB-POS-31942',
    lineSummary: 'Áo sơ mi dài tay Slimfit',
    location: 'Tràng Tiền, Hoàn Kiếm',
    note: 'Biên lai giấy chụp camera',
  },
];

function nowTimeStr(): string {
  const d = new Date();
  return [d.getHours(), d.getMinutes(), d.getSeconds()]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
}

export interface BillBoxController {
  processor: MessageProcessor<ReactCatalogComponent>;
  dispose: () => void;
}

export function createBillBoxController(): BillBoxController {
  const catalog = createBillBoxCatalog();
  const initialData = createInitialBillBoxData();
  const hashTab = typeof location !== 'undefined' ? location.hash.replace('#', '').split('-')[0] : '';
  if (['overview', 'receipts', 'transactions', 'settings'].includes(hashTab)) {
    initialData.activeTab = hashTab as NavTab;
  }
  let uploadCounter = 0;
  const timers: Array<ReturnType<typeof setTimeout>> = [];

  const appendWireLog = (
    currentLog: A2uiWireLogEntry[],
    kind: A2uiWireLogEntry['kind'],
    summary: string,
    payload: unknown,
  ): A2uiWireLogEntry[] => {
    const next: A2uiWireLogEntry = {
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ts: nowTimeStr(),
      kind,
      summary,
      payload,
    };
    return [next, ...currentLog].slice(0, 12);
  };

  const pushPatch = (
    path: string,
    value: unknown,
    logKind: A2uiWireLogEntry['kind'] = 'updateDataModel',
    logSummary?: string,
  ) => {
    const msg: ProcessableMessage = {
      version: '1.0',
      updateDataModel: {
        surfaceId: BILLBOX_SURFACE_ID,
        path,
        value,
      },
    };
    processor.processMessages([msg]);

    if (logSummary) {
      const surface = processor.getSurface(BILLBOX_SURFACE_ID);
      if (surface) {
        const currentLog = (surface.dataModel.get<A2uiWireLogEntry[]>('/wireLog') ?? []);
        const nextLog = appendWireLog(currentLog, logKind, logSummary, msg);
        processor.processMessages([
          {
            version: '1.0',
            updateDataModel: {
              surfaceId: BILLBOX_SURFACE_ID,
              path: '/wireLog',
              value: nextLog,
            },
          },
        ]);
      }
    }
  };

  const handleAction = (action: ActionPayload) => {
    const surface = processor.getSurface(action.surfaceId);
    if (!surface) return;
    const data = surface.dataModel.get<BillBoxDataModel>('/');
    if (!data) return;

    const ctx = action.context ?? {};

    switch (action.name) {
      case 'switch_tab': {
        const tab = ctx.tab as NavTab;
        pushPatch('/activeTab', tab, 'updateDataModel', `Chuyển màn hình -> ${tab}`);
        return;
      }

      case 'toggle_theme': {
        const nextTheme = data.theme === 'dark' ? 'light' : 'dark';
        pushPatch('/theme', nextTheme, 'updateDataModel', `Đổi theme -> ${nextTheme}`);
        return;
      }

      case 'toggle_inspector': {
        pushPatch('/inspectorOpen', !data.inspectorOpen);
        return;
      }

      case 'dismiss_notice': {
        pushPatch('/bannerNotice', '');
        return;
      }

      case 'set_receipt_filter': {
        pushPatch('/receiptFilter', String(ctx.filter ?? 'all'));
        return;
      }

      case 'select_receipt': {
        pushPatch('/selectedReceiptId', String(ctx.id ?? ''));
        return;
      }

      case 'select_transaction': {
        pushPatch('/selectedTransactionId', String(ctx.id ?? ''));
        return;
      }

      case 'open_transaction_detail': {
        const id = String(ctx.id ?? '');
        pushPatch('/', {
          ...data,
          activeTab: 'transactions',
          selectedTransactionId: id,
          wireLog: appendWireLog(
            data.wireLog,
            'updateDataModel',
            `Mở chi tiết giao dịch ${id}`,
            { activeTab: 'transactions', selectedTransactionId: id },
          ),
        });
        return;
      }

      case 'confirm_draft': {
        const txId = String(ctx.transactionId ?? '');
        const jobId = String(ctx.jobId ?? '');
        const nextTxs: Transaction[] = data.transactions.map((t) =>
          t.id === txId
            ? {
                ...t,
                status: 'confirmed',
                type: (ctx.type as TransactionType) ?? t.type,
                amountVnd: Number(ctx.amountVnd ?? t.amountVnd),
                categoryId: (ctx.categoryId as string | null) ?? null,
                merchantOrCounterparty: String(
                  ctx.merchantOrCounterparty ?? t.merchantOrCounterparty,
                ),
                occurredAt: String(ctx.occurredAt ?? t.occurredAt),
                note: String(ctx.note ?? t.note),
              }
            : t,
        );

        const nextRemainingJob = data.receiptJobs.find((j) => {
          if (j.id === jobId) return false;
          const tx = nextTxs.find((t) => t.id === j.transactionId);
          return (j.status === 'succeeded' && tx?.status === 'draft_ai') || j.status === 'failed';
        });

        const confirmedTx = nextTxs.find((t) => t.id === txId);
        const notice = confirmedTx
          ? `Đã xác nhận "${confirmedTx.merchantOrCounterparty}" (${formatVnd(confirmedTx.amountVnd)}) vào sổ.`
          : 'Đã xác nhận giao dịch vào sổ.';

        pushPatch('/', {
          ...data,
          transactions: nextTxs,
          selectedReceiptId: nextRemainingJob?.id ?? '',
          bannerNotice: notice,
          wireLog: appendWireLog(data.wireLog, 'updateDataModel', `1-tap confirm ${txId}`, {
            transactionId: txId,
            status: 'confirmed',
            amountVnd: confirmedTx?.amountVnd,
          }),
        });
        return;
      }

      case 'discard_draft': {
        const txId = String(ctx.transactionId ?? '');
        const jobId = String(ctx.jobId ?? '');
        const nextTxs = data.transactions.filter((t) => t.id !== txId);
        const nextJobs = data.receiptJobs.filter((j) => j.id !== jobId);
        const nextJob = nextJobs.find((j) => {
          const tx = nextTxs.find((t) => t.id === j.transactionId);
          return (j.status === 'succeeded' && tx?.status === 'draft_ai') || j.status === 'failed';
        });

        pushPatch('/', {
          ...data,
          transactions: nextTxs,
          receiptJobs: nextJobs,
          selectedReceiptId: nextJob?.id ?? '',
          bannerNotice: 'Đã bỏ bản nháp AI.',
          wireLog: appendWireLog(data.wireLog, 'updateDataModel', `Bỏ nháp ${txId}`, {
            removedTransactionId: txId,
          }),
        });
        return;
      }

      case 'simulate_upload': {
        const preset = SAMPLE_UPLOAD_PRESETS[uploadCounter % SAMPLE_UPLOAD_PRESETS.length];
        uploadCounter += 1;
        const suffix = `${Date.now().toString(36)}-${uploadCounter}`;
        const attId = `att-sim-${suffix}`;
        const jobId = `rj-sim-${suffix}`;
        const txId = `tx-sim-${suffix}`;
        const nowIso = '2026-12-10T09:42:00+07:00';

        const newAtt: Attachment = {
          id: attId,
          storageState: 'hot_local',
          localRelPath: `2026/12/rcpt_scan_${uploadCounter}.webp`,
          driveFileId: '',
          mimeType: 'image/webp',
          byteSize: 45056,
          createdAt: nowIso,
        };

        const processingJob: ReceiptJob = {
          id: jobId,
          attachmentId: attId,
          transactionId: null,
          status: 'processing',
          errorMessage: '',
          attempts: 1,
          createdAt: nowIso,
          updatedAt: nowIso,
          previewTitle: preset.merchant,
          previewAmountVnd: preset.amountVnd,
          receiptMeta: {
            bankOrVendor: preset.bankOrVendor,
            refCode: preset.refCode,
            channel: 'Android Share -> WebP 44 KB',
            lineSummary: preset.lineSummary,
            location: preset.location,
          },
        };

        pushPatch('/', {
          ...data,
          activeTab: ctx.navigate === false ? data.activeTab : 'receipts',
          receiptFilter: 'all',
          selectedReceiptId: jobId,
          attachments: [newAtt, ...data.attachments],
          receiptJobs: [processingJob, ...data.receiptJobs],
          bannerNotice: `Đã tải ảnh WebP (${preset.merchant}) — 9router đang trích xuất JSON...`,
          wireLog: appendWireLog(data.wireLog, 'updateDataModel', `Upload WebP -> ${jobId} (processing)`, {
            attachmentId: attId,
            jobId,
            status: 'processing',
          }),
        });

        const timer = setTimeout(() => {
          const latestSurface = processor.getSurface(BILLBOX_SURFACE_ID);
          if (!latestSurface) return;
          const latest = latestSurface.dataModel.get<BillBoxDataModel>('/');
          if (!latest) return;

          const draftTx: Transaction = {
            id: txId,
            categoryId: preset.categoryId,
            type: 'expense',
            status: 'draft_ai',
            amountVnd: preset.amountVnd,
            merchantOrCounterparty: preset.merchant,
            note: preset.note,
            occurredAt: nowIso,
            attachmentId: attId,
            confidence: 0.95,
            receiptMeta: processingJob.receiptMeta,
          };

          const completedJobs: ReceiptJob[] = latest.receiptJobs.map((j) =>
            j.id === jobId
              ? {
                  ...j,
                  status: 'succeeded',
                  transactionId: txId,
                  confidence: 0.95,
                }
              : j,
          );

          pushPatch('/', {
            ...latest,
            transactions: [draftTx, ...latest.transactions],
            receiptJobs: completedJobs,
            bannerNotice: `9router đã trích xuất xong "${preset.merchant}" (${formatVnd(preset.amountVnd)}) -> draft_ai sẵn sàng duyệt.`,
            wireLog: appendWireLog(latest.wireLog, 'updateDataModel', `9router xong ${jobId} -> draft_ai`, {
              transactionId: txId,
              amount_vnd: preset.amountVnd,
              confidence: 0.95,
            }),
          });
        }, 850);

        timers.push(timer);
        return;
      }

      case 'retry_receipt_job':
      case 'convert_failed_to_manual': {
        const jobId = String(ctx.id ?? '');
        const failedJob = data.receiptJobs.find((j) => j.id === jobId);
        if (!failedJob) return;
        const txId = `tx-rec-${Date.now().toString(36)}`;
        const recoveredTx: Transaction = {
          id: txId,
          categoryId: 'cat-food',
          type: 'expense',
          status: 'draft_ai',
          amountVnd: 54000,
          merchantOrCounterparty: 'Circle K Xuân Thủy',
          note:
            action.name === 'retry_receipt_job'
              ? 'Trích xuất lại thành công lần 3 qua 9router'
              : 'Chuyển sang nhập tay từ ảnh hóa đơn mờ',
          occurredAt: failedJob.createdAt,
          attachmentId: failedJob.attachmentId,
          confidence: action.name === 'retry_receipt_job' ? 0.86 : 1.0,
          receiptMeta: {
            ...failedJob.receiptMeta,
            lineSummary: 'Nước khoáng + Cơm nắm cá hồi (54.000 ₫)',
          },
        };

        const nextJobs: ReceiptJob[] = data.receiptJobs.map((j) =>
          j.id === jobId
            ? {
                ...j,
                status: 'succeeded',
                transactionId: txId,
                errorMessage: '',
                attempts: j.attempts + 1,
                previewAmountVnd: 54000,
                confidence: recoveredTx.confidence,
                receiptMeta: recoveredTx.receiptMeta!,
              }
            : j,
        );

        pushPatch('/', {
          ...data,
          transactions: [recoveredTx, ...data.transactions],
          receiptJobs: nextJobs,
          bannerNotice: `Đã chuyển hóa đơn "${recoveredTx.merchantOrCounterparty}" sang draft_ai để bạn rà lại và xác nhận.`,
          wireLog: appendWireLog(data.wireLog, 'updateDataModel', `Khôi phục ${jobId} -> ${txId}`, {
            jobId,
            transactionId: txId,
          }),
        });
        return;
      }

      case 'add_transaction': {
        const txId = `tx-man-${Date.now().toString(36)}`;
        const newTx: Transaction = {
          id: txId,
          type: (ctx.type as TransactionType) || 'expense',
          status: 'confirmed',
          amountVnd: Number(ctx.amountVnd ?? 50000),
          categoryId: (ctx.categoryId as string | null) ?? null,
          merchantOrCounterparty: String(ctx.merchantOrCounterparty ?? 'Chi tiêu mới'),
          note: String(ctx.note ?? ''),
          occurredAt: '2026-12-10T09:50:00+07:00',
          attachmentId: null,
        };
        pushPatch('/', {
          ...data,
          transactions: [newTx, ...data.transactions],
          selectedTransactionId: txId,
          bannerNotice: `Đã ghi giao dịch "${newTx.merchantOrCounterparty}" (${formatVnd(newTx.amountVnd)}).`,
          wireLog: appendWireLog(data.wireLog, 'updateDataModel', `Thêm giao dịch ${txId}`, newTx),
        });
        return;
      }

      case 'update_transaction': {
        const txId = String(ctx.id ?? '');
        const nextTxs: Transaction[] = data.transactions.map((t) =>
          t.id === txId
            ? {
                ...t,
                status: 'confirmed',
                type: (ctx.type as TransactionType) ?? t.type,
                amountVnd: Number(ctx.amountVnd ?? t.amountVnd),
                categoryId: (ctx.categoryId as string | null) ?? null,
                merchantOrCounterparty: String(
                  ctx.merchantOrCounterparty ?? t.merchantOrCounterparty,
                ),
                note: String(ctx.note ?? t.note),
              }
            : t,
        );
        pushPatch('/', {
          ...data,
          transactions: nextTxs,
          bannerNotice: `Đã lưu thay đổi giao dịch ${txId}.`,
          wireLog: appendWireLog(data.wireLog, 'updateDataModel', `Cập nhật ${txId}`, ctx),
        });
        return;
      }

      case 'delete_transaction': {
        const txId = String(ctx.id ?? '');
        const nextTxs = data.transactions.filter((t) => t.id !== txId);
        pushPatch('/', {
          ...data,
          transactions: nextTxs,
          selectedTransactionId: '',
          bannerNotice: `Đã xóa giao dịch ${txId}.`,
          wireLog: appendWireLog(data.wireLog, 'updateDataModel', `Xóa ${txId}`, { id: txId }),
        });
        return;
      }

      case 'restore_cold_attachment': {
        const attId = String(ctx.attachmentId ?? '');
        const nextAtts: Attachment[] = data.attachments.map((a) =>
          a.id === attId
            ? {
                ...a,
                storageState: 'synced',
                localRelPath: '2026/09/rcpt_bachhoa_restored.webp',
              }
            : a,
        );
        pushPatch('/', {
          ...data,
          attachments: nextAtts,
          bannerNotice: 'Đã tải lại ảnh WebP từ Google Drive về NVMe hot cache (synced).',
          wireLog: appendWireLog(data.wireLog, 'updateDataModel', `Drive restore ${attId}`, {
            attachmentId: attId,
            storageState: 'synced',
          }),
        });
        return;
      }

      case 'add_category': {
        const name = String(ctx.name ?? '').trim();
        if (!name) return;
        const newCat: Category = {
          id: `cat-${Date.now().toString(36)}`,
          name,
          type: (ctx.type as TransactionType) || 'expense',
          color: String(ctx.color ?? '#0F766E'),
          isDefault: false,
        };
        pushPatch('/', {
          ...data,
          categories: [...data.categories, newCat],
          bannerNotice: `Đã thêm danh mục "${newCat.name}".`,
          wireLog: appendWireLog(data.wireLog, 'updateDataModel', `Thêm danh mục ${newCat.name}`, newCat),
        });
        return;
      }

      case 'delete_category': {
        const catId = String(ctx.id ?? '');
        const nextCats = data.categories.filter((c) => c.id !== catId);
        const nextTxs = data.transactions.map((t) =>
          t.categoryId === catId ? { ...t, categoryId: null } : t,
        );
        pushPatch('/', {
          ...data,
          categories: nextCats,
          transactions: nextTxs,
          bannerNotice: 'Đã xóa danh mục (các giao dịch liên quan giữ category_id = null).',
        });
        return;
      }

      case 'create_invite': {
        const email = String(ctx.email ?? '').trim();
        if (!email) return;
        const newInvite = {
          id: `inv-${Date.now().toString(36)}`,
          email,
          invitedBy: 'usr-ducanh',
          expiresAt: '2026-12-12T09:55:00+07:00',
          acceptedAt: null,
          createdAt: '2026-12-10T09:55:00+07:00',
        };
        pushPatch('/', {
          ...data,
          invites: [newInvite, ...data.invites],
          bannerNotice: `Đã gửi lời mời 48h tới ${email} (SHA-256 token hash).`,
          wireLog: appendWireLog(data.wireLog, 'updateDataModel', `Invite ${email}`, newInvite),
        });
        return;
      }

      case 'revoke_invite': {
        const invId = String(ctx.id ?? '');
        pushPatch('/', {
          ...data,
          invites: data.invites.filter((i) => i.id !== invId),
          bannerNotice: 'Đã thu hồi lời mời chưa kích hoạt.',
        });
        return;
      }

      case 'toggle_user_status': {
        const userId = String(ctx.id ?? '');
        const nextUsers = data.users.map((u) =>
          u.id === userId
            ? { ...u, status: (u.status === 'active' ? 'disabled' : 'active') as 'active' | 'disabled' }
            : u,
        );
        pushPatch('/', {
          ...data,
          users: nextUsers,
          bannerNotice: 'Đã cập nhật trạng thái tài khoản (Zero-Peek Admin).',
        });
        return;
      }
    }
  };

  const processor = new MessageProcessor<ReactCatalogComponent>([catalog], handleAction);
  const initMessages = buildInitialA2uiMessages(initialData);
  processor.processMessages(initMessages);

  const surface = processor.getSurface(BILLBOX_SURFACE_ID);
  if (surface) {
    const bootLog: A2uiWireLogEntry[] = [
      {
        id: 'boot-2',
        ts: nowTimeStr(),
        kind: 'updateComponents',
        summary: 'Khởi tạo cây 5 component A2UI v1.0 (Shell + 4 Workspace)',
        payload: initMessages[1],
      },
      {
        id: 'boot-1',
        ts: nowTimeStr(),
        kind: 'createSurface',
        summary: `Tạo surface "${BILLBOX_SURFACE_ID}" theo BillBox Catalog v1.0`,
        payload: initMessages[0],
      },
    ];
    processor.processMessages([
      {
        version: '1.0',
        updateDataModel: {
          surfaceId: BILLBOX_SURFACE_ID,
          path: '/wireLog',
          value: bootLog,
        },
      },
    ]);
  }

  return {
    processor,
    dispose: () => {
      for (const t of timers) clearTimeout(t);
      processor.dispose();
    },
  };
}
