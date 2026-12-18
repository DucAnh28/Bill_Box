export type Role = 'admin' | 'member';

export type UserStatus = 'active' | 'disabled';

export type TransactionType = 'income' | 'expense';

export type TransactionStatus = 'draft_ai' | 'confirmed';

export type SuggestionSource = '' | 'account_memory' | 'ai_hint';

export type ReceiptJobStatus = 'pending' | 'processing' | 'succeeded' | 'failed';

export type AttachmentStorageState = 'hot_local' | 'synced' | 'cold_drive_only';

export interface HealthResponse {
  status: 'ok';
  app: string;
  dbSchema: string;
  dbConnected: boolean;
}

export interface User {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  status: UserStatus;
  createdAt: string;
  updatedAt: string;
}

export interface UserInvite {
  id: string;
  email: string;
  invitedBy: string;
  expiresAt: string;
  acceptedAt?: string;
  createdAt: string;
}

export interface AuthResponse {
  token: string;
  user: User;
}

export interface BiometricEnrollResponse {
  sessionId: string;
  biometricToken: string;
  expiresAt: string;
}

export interface MeResponse {
  user: User;
}

export interface AdminInviteResponse {
  invite: UserInvite;
}

export interface AdminInvitesResponse {
  invites: UserInvite[];
}

export interface AdminUserResponse {
  user: User;
}

export interface AdminUsersResponse {
  users: User[];
}

export interface Category {
  id: string;
  userId: string;
  name: string;
  type: TransactionType;
  icon: string;
  color: string;
  isDefault: boolean;
  createdAt: string;
}

export interface Attachment {
  id: string;
  userId: string;
  storageState: AttachmentStorageState;
  driveFileId?: string;
  mimeType: string;
  byteSize: number;
  sha256?: string;
  createdAt: string;
  syncedAt?: string;
  purgedLocalAt?: string;
}

export interface Transaction {
  id: string;
  userId: string;
  categoryId?: string;
  type: TransactionType;
  status: TransactionStatus;
  /** Strictly positive integer Vietnamese Dong (VND). */
  amountVnd: number;
  merchantOrCounterparty: string;
  counterpartyBank?: string;
  counterpartyAccount?: string;
  suggestionSource?: SuggestionSource;
  note: string;
  occurredAt: string;
  attachmentId?: string;
  attachmentIds?: string[];
  splitCount?: number;
  receiptTotalVnd?: number;
  createdAt: string;
  updatedAt: string;
}

export interface TransactionSuggestion {
  type: TransactionType;
  merchantOrCounterparty: string;
  categoryId: string | null;
  amountVnd: number;
  pinned: boolean;
}

export interface CounterpartyRule {
  id: string;
  userId: string;
  type: TransactionType;
  counterpartyBank?: string;
  counterpartyAccount: string;
  categoryId?: string;
  preferredMerchant?: string;
  hitCount: number;
  lastUsedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface CounterpartyRuleLookupResponse {
  rule: CounterpartyRule | null;
}

export interface ReceiptJob {
  splitCount?: number;
  id: string;
  userId: string;
  attachmentId: string;
  transactionId?: string;
  status: ReceiptJobStatus;
  errorMessage?: string;
  attempts: number;
  createdAt: string;
  updatedAt: string;
}

export interface ReceiptExtractionResult {
  type: TransactionType;
  amount_vnd: number;
  category_hint: string;
  merchant_or_counterparty: string;
  counterparty_bank?: string;
  counterparty_account?: string;
  occurred_at: string;
  note: string;
  confidence: number;
}

export interface CategoriesResponse {
  categories: Category[];
}

export interface CategoryResponse {
  category: Category;
}

export interface TransactionsResponse {
  transactions: Transaction[];
  nextCursor?: string;
}

export interface TransactionResponse {
  transaction: Transaction;
}

export interface MonthlyCashflowPoint {
  month: string;
  incomeVnd: number;
  expenseVnd: number;
}

export interface CategorySpendSummary {
  categoryId?: string;
  categoryName: string;
  color: string;
  totalVnd: number;
}

export interface DashboardSummaryResponse {
  month: string;
  confirmedIncomeVnd: number;
  confirmedExpenseVnd: number;
  netCashflowVnd: number;
  draftCount: number;
  draftTotalVnd: number;
  cashflow6m: MonthlyCashflowPoint[];
  expenseByCategory: CategorySpendSummary[];
}

export interface UploadReceiptResponse {
  attachments?: Attachment[];
  attachment: Attachment;
  job: ReceiptJob;
}

export interface AIDestination {
  id: string;
  origin: string;
  model: string;
}

export interface ReceiptJobsResponse {
  aiDestination?: AIDestination;
  aiConfigured?: boolean;
  jobs: ReceiptJob[];
}

export interface ReceiptJobResponse {
  job: ReceiptJob;
}

export interface AppVersionResponse {
  platform: string;
  latestVersionCode: number;
  latestVersionName: string;
  downloadUrl: string;
  releaseNotes?: string;
  publishedAt?: string;
  source: 'env' | 'github_release' | 'none' | string;
}
