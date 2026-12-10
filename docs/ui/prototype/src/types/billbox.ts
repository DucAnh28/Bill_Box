export type NavTab = 'overview' | 'receipts' | 'transactions' | 'settings';
export type ThemeMode = 'light' | 'dark';

export type TransactionType = 'income' | 'expense';
export type TransactionStatus = 'draft_ai' | 'confirmed';
export type ReceiptJobStatus = 'pending' | 'processing' | 'succeeded' | 'failed';
export type AttachmentStorageState = 'hot_local' | 'synced' | 'cold_drive_only';
export type UserRole = 'admin' | 'member';
export type UserStatus = 'active' | 'disabled';

export interface Category {
  id: string;
  name: string;
  type: TransactionType;
  color: string;
  isDefault: boolean;
}

export interface Attachment {
  id: string;
  storageState: AttachmentStorageState;
  localRelPath: string;
  driveFileId: string;
  mimeType: string;
  byteSize: number;
  createdAt: string;
  syncedAt?: string;
  purgedLocalAt?: string;
}

export interface ReceiptVisualMeta {
  bankOrVendor: string;
  refCode: string;
  channel: string;
  lineSummary: string;
  location: string;
}

export interface Transaction {
  id: string;
  categoryId: string | null;
  type: TransactionType;
  status: TransactionStatus;
  amountVnd: number;
  merchantOrCounterparty: string;
  note: string;
  occurredAt: string;
  attachmentId: string | null;
  confidence?: number;
  receiptMeta?: ReceiptVisualMeta;
}

export interface ReceiptJob {
  id: string;
  attachmentId: string;
  transactionId: string | null;
  status: ReceiptJobStatus;
  errorMessage: string;
  attempts: number;
  createdAt: string;
  updatedAt: string;
  previewTitle: string;
  previewAmountVnd?: number;
  confidence?: number;
  receiptMeta: ReceiptVisualMeta;
}

export interface CashflowMonth {
  monthKey: string;
  label: string;
  incomeVnd: number;
  expenseVnd: number;
}

export interface BillBoxUser {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  status: UserStatus;
  createdAt: string;
}

export interface UserInvite {
  id: string;
  email: string;
  invitedBy: string;
  expiresAt: string;
  acceptedAt: string | null;
  createdAt: string;
}

export interface HealthResponse {
  status: string;
  app: string;
  dbSchema: string;
  dbConnected: boolean;
}

export interface A2uiWireLogEntry {
  id: string;
  ts: string;
  kind: 'createSurface' | 'updateComponents' | 'updateDataModel' | 'action';
  summary: string;
  payload: unknown;
}

export interface BillBoxDataModel {
  activeTab: NavTab;
  theme: ThemeMode;
  inspectorOpen: boolean;
  receiptFilter: 'all' | 'draft_ai' | 'processing' | 'failed';
  selectedReceiptId: string;
  selectedTransactionId: string;
  bannerNotice: string;
  categories: Category[];
  attachments: Attachment[];
  transactions: Transaction[];
  receiptJobs: ReceiptJob[];
  cashflow6m: CashflowMonth[];
  users: BillBoxUser[];
  invites: UserInvite[];
  health: HealthResponse;
  wireLog: A2uiWireLogEntry[];
}
