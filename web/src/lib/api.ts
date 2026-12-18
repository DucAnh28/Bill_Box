import { Capacitor } from '@capacitor/core';
import type {
  AdminInviteResponse,
  AdminInvitesResponse,
  AdminUserResponse,
  AdminUsersResponse,
  AppVersionResponse,
  AuthResponse,
  BiometricEnrollResponse,
  CategoriesResponse,
  CategoryResponse,
  CounterpartyRuleLookupResponse,
  DashboardSummaryResponse,
  HealthResponse,
  MeResponse,
  ReceiptJobResponse,
  ReceiptJobsResponse,
  Role,
  TransactionResponse,
  TransactionsResponse,
  TransactionStatus,
  TransactionSuggestion,
  TransactionType,
  UploadReceiptResponse,
  UserStatus,
} from '../types/api';

import type { Decision, Deposit, DepositTerm } from './deposits';

const TOKEN_STORAGE_KEY = 'billbox_auth_token';
const API_BASE_URL_STORAGE_KEY = 'billbox_api_base_url';

let memoryAuthToken: string | null = null;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

type UnauthorizedListener = (message?: string) => void;

let unauthorizedListener: UnauthorizedListener | null = null;

export function setUnauthorizedHandler(listener: UnauthorizedListener | null): void {
  unauthorizedListener = listener;
}

export function getStoredToken(): string | null {
  if (memoryAuthToken && memoryAuthToken.trim()) {
    return memoryAuthToken.trim();
  }
  try {
    const token = window.localStorage.getItem(TOKEN_STORAGE_KEY);
    return token && token.trim() ? token.trim() : null;
  } catch {
    return null;
  }
}

export function setStoredToken(token: string, options?: { persist?: boolean }): void {
  const trimmed = token.trim();
  memoryAuthToken = trimmed || null;
  try {
    if (options?.persist === false || !trimmed) {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    } else {
      window.localStorage.setItem(TOKEN_STORAGE_KEY, trimmed);
    }
  } catch {
    // Ignore storage quota / private-mode restrictions.
  }
}

export function clearMemoryToken(): void {
  memoryAuthToken = null;
}

export function clearStoredToken(): void {
  memoryAuthToken = null;
  try {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export const DEFAULT_NATIVE_API_BASE_URL = 'https://billbox.ducanhdev2k.dpdns.org';
export const USB_DEBUG_API_BASE_URL = 'http://127.0.0.1:8095';

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export function canConfigureServer(): boolean {
  return isNativeAndroid() && Capacitor.DEBUG === true;
}

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export function getApiBaseUrl(): string {
  if (!isNativeAndroid()) return '';
  if (!canConfigureServer()) return DEFAULT_NATIVE_API_BASE_URL;
  try {
    const raw = window.localStorage.getItem(API_BASE_URL_STORAGE_KEY);
    return normalizeBaseUrl(raw ?? '') || DEFAULT_NATIVE_API_BASE_URL;
  } catch {
    return DEFAULT_NATIVE_API_BASE_URL;
  }
}

export function setApiBaseUrl(url: string): void {
  if (!canConfigureServer()) return;
  const normalized = normalizeBaseUrl(url);
  try {
    if (!normalized) {
      window.localStorage.removeItem(API_BASE_URL_STORAGE_KEY);
    } else {
      window.localStorage.setItem(API_BASE_URL_STORAGE_KEY, normalized);
    }
  } catch {
    // Ignore storage quota / private-mode restrictions.
  }
}

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  const base = getApiBaseUrl();
  if (!base) {
    return path;
  }
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

interface RawApiErrorBody {
  error?: string;
  message?: string;
}

function mapFriendlyError(status: number, code: string, rawMessage?: string): string {
  switch (code) {
    case 'invalid_credentials':
      return 'Email hoặc mật khẩu chưa đúng. Vui lòng kiểm tra lại.';
    case 'account_disabled':
      return 'Tài khoản này đang bị tạm khóa. Hãy liên hệ quản trị viên.';
    case 'unauthorized':
      return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
    case 'forbidden':
      return 'Bạn không có quyền thực hiện thao tác này.';
    case 'invalid_invite':
      return 'Mã lời mời không hợp lệ hoặc mật khẩu chưa đủ 8 ký tự.';
    case 'invite_expired':
      return 'Liên kết lời mời đã hết hạn 48 giờ. Hãy nhờ quản trị viên gửi lời mời mới.';
    case 'invite_already_accepted':
      return 'Lời mời này đã được kích hoạt trước đó.';
    case 'email_already_registered':
      return 'Email này đã có tài khoản trên BillBox.';
    case 'category_exists':
      return 'Bạn đã có danh mục cùng tên trong nhóm Thu/Chi này.';
    case 'category_not_found':
      return 'Không tìm thấy danh mục đã chọn.';
    case 'not_found':
      return 'Không tìm thấy dữ liệu yêu cầu hoặc bạn không có quyền truy cập.';
    case 'mail_delivery_failed':
      return 'Không thể gửi email lời mời lúc này. Vui lòng kiểm tra cấu hình gửi thư trên máy chủ.';
    case 'auth_unavailable':
      return 'Dịch vụ xác thực chưa được cấu hình trên máy chủ.';
    case 'ledger_unavailable':
      return 'Dịch vụ sổ giao dịch chưa sẵn sàng (kiểm tra kết nối cơ sở dữ liệu).';
    case 'payload_too_large':
      return 'Ảnh vượt quá dung lượng tối đa 10 MB.';
    case 'unsupported_media_type':
      return 'Chỉ hỗ trợ ảnh định dạng WebP, PNG hoặc JPEG.';
    case 'job_not_retryable':
      return 'Tác vụ AI này không ở trạng thái cho phép thử lại (hoặc đã đạt 3 lần thử).';
    case 'attachment_unavailable':
      return 'Tạm thời chưa tải được ảnh biên lai từ bộ nhớ lưu trữ.';
    case 'ai_unconfigured':
      return 'Quản trị viên cần thiết lập AI đọc hóa đơn trong Cài đặt.';
    case 'receipts_unavailable':
      return 'Dịch vụ đọc hóa đơn AI chưa được bật hoặc chưa sẵn sàng trên máy chủ.';
    case 'invalid_request':
      if (rawMessage && rawMessage.toLowerCase().includes('amountvnd')) {
        return 'Số tiền phải là số nguyên dương lớn hơn 0 VND.';
      }
      if (rawMessage && rawMessage.toLowerCase().includes('counterpartyaccount')) {
        return 'Số tài khoản nhận tối đa 40 ký tự.';
      }
      if (rawMessage && rawMessage.toLowerCase().includes('counterpartybank')) {
        return 'Tên ngân hàng nhận tối đa 32 ký tự.';
      }
      if (rawMessage && rawMessage.toLowerCase().includes('password')) {
        return 'Mật khẩu cần từ 8 đến 72 ký tự.';
      }
      if (rawMessage && rawMessage.toLowerCase().includes('own admin')) {
        return 'Bạn không thể tự khóa hoặc hạ quyền quản trị của chính mình.';
      }
      if (rawMessage && rawMessage.toLowerCase().includes('last active admin')) {
        return 'Không thể tắt tài khoản quản trị viên hoạt động cuối cùng.';
      }
      if (rawMessage && rawMessage.toLowerCase().includes('status')) {
        return 'Không thể chuyển giao dịch đã xác nhận quay lại trạng thái nháp AI.';
      }
      return rawMessage || 'Dữ liệu gửi lên chưa hợp lệ.';
    default:
      if (status === 401) {
        return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
      }
      if (status === 413) {
        return 'Ảnh vượt quá dung lượng tối đa 10 MB.';
      }
      if (status === 415) {
        return 'Chỉ hỗ trợ ảnh định dạng WebP, PNG hoặc JPEG.';
      }
      if (status >= 500) {
        return 'Máy chủ đang gặp sự cố tạm thời. Vui lòng thử lại sau.';
      }
      return rawMessage || `Yêu cầu thất bại (HTTP ${status}).`;
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  auth?: boolean;
  signal?: AbortSignal;
}

async function parseJsonSafe(res: Response): Promise<unknown> {
  const contentType = res.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    return null;
  }
  try {
    return (await res.json()) as unknown;
  } catch {
    return null;
  }
}

function buildHttpApiError(res: Response, parsedBody: unknown, auth: boolean): ApiError {
  const errObj = (parsedBody && typeof parsedBody === 'object' ? parsedBody : {}) as RawApiErrorBody;
  const code = typeof errObj.error === 'string' ? errObj.error : `http_${res.status}`;
  const friendly = mapFriendlyError(res.status, code, errObj.message);

  if (res.status === 401 && auth) {
    clearStoredToken();
    unauthorizedListener?.(friendly);
  }

  return new ApiError(res.status, code, friendly);
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, auth = true, signal } = options;
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (body !== undefined && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }

  if (auth) {
    const token = getStoredToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  let res: Response;
  try {
    res = await fetch(resolveApiUrl(path), {
      method,
      headers,
      body: body instanceof FormData ? body : JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new ApiError(
      0,
      'network_error',
      'Không kết nối được tới máy chủ BillBox. Hãy kiểm tra mạng hoặc backend.',
    );
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const parsedBody = await parseJsonSafe(res);

  if (!res.ok) {
    throw buildHttpApiError(res, parsedBody, auth);
  }

  return parsedBody as T;
}

export function listDeposits(signal?: AbortSignal) {
  return request<Deposit[]>('/api/v1/deposits', { signal });
}
export function createDeposit(body: DepositTerm) {
  return request<void>('/api/v1/deposits', { method: 'POST', body });
}
export function decideDeposit(id: string, body: { choice: Decision; actual: number; maturity?: string; rateBps?: number }) {
  return request<void>(`/api/v1/deposits/${id}/decision`, { method: 'POST', body });
}

/* ---------- Public & Auth APIs ---------- */

export function getHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return request<HealthResponse>('/api/v1/health', { auth: false, signal });
}

export function getAppVersion(signal?: AbortSignal): Promise<AppVersionResponse> {
  return request<AppVersionResponse>('/api/v1/app/version', { auth: false, signal });
}

export function login(email: string, password: string): Promise<AuthResponse> {
  return request<AuthResponse>('/api/v1/auth/login', {
    method: 'POST',
    auth: false,
    body: { email, password },
  });
}

export function acceptInvite(
  token: string,
  displayName: string,
  password: string,
): Promise<AuthResponse> {
  return request<AuthResponse>('/api/v1/auth/accept-invite', {
    method: 'POST',
    auth: false,
    body: { token, displayName, password },
  });
}

export function getMe(signal?: AbortSignal): Promise<MeResponse> {
  return request<MeResponse>('/api/v1/auth/me', { auth: true, signal });
}

export function enrollBiometricSession(deviceLabel = 'Android APK'): Promise<BiometricEnrollResponse> {
  return request<BiometricEnrollResponse>('/api/v1/auth/biometric/enroll', {
    method: 'POST',
    body: { deviceLabel },
  });
}

export function loginWithBiometric(biometricToken: string): Promise<AuthResponse> {
  return request<AuthResponse>('/api/v1/auth/biometric/login', {
    method: 'POST',
    auth: false,
    body: { biometricToken },
  });
}

export function revokeBiometricSession(sessionId: string): Promise<void> {
  return request<void>(`/api/v1/auth/biometric/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
  });
}

/* ---------- Categories APIs ---------- */

export function listCategories(type?: TransactionType, signal?: AbortSignal): Promise<CategoriesResponse> {
  const qs = type ? `?type=${encodeURIComponent(type)}` : '';
  return request<CategoriesResponse>(`/api/v1/categories${qs}`, { signal });
}

export interface CreateCategoryPayload {
  name: string;
  type: TransactionType;
  icon: string;
  color: string;
}

export function createCategory(payload: CreateCategoryPayload): Promise<CategoryResponse> {
  return request<CategoryResponse>('/api/v1/categories', {
    method: 'POST',
    body: payload,
  });
}

export interface UpdateCategoryPayload {
  name?: string;
  icon?: string;
  color?: string;
}

export function updateCategory(id: string, payload: UpdateCategoryPayload): Promise<CategoryResponse> {
  return request<CategoryResponse>(`/api/v1/categories/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: payload,
  });
}

export function deleteCategory(id: string): Promise<void> {
  return request<void>(`/api/v1/categories/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

/* ---------- Transactions & Dashboard APIs ---------- */

export interface ListTransactionsQuery {
  from?: string;
  to?: string;
  type?: TransactionType;
  status?: TransactionStatus;
  categoryId?: string;
  q?: string;
  limit?: number;
  cursor?: string;
}

export function listTransactions(
  query: ListTransactionsQuery = {},
  signal?: AbortSignal,
): Promise<TransactionsResponse> {
  const params = new URLSearchParams();
  if (query.from) params.set('from', query.from);
  if (query.to) params.set('to', query.to);
  if (query.type) params.set('type', query.type);
  if (query.status) params.set('status', query.status);
  if (query.categoryId) params.set('categoryId', query.categoryId);
  if (query.q && query.q.trim()) params.set('q', query.q.trim());
  if (query.limit) params.set('limit', String(query.limit));
  if (query.cursor) params.set('cursor', query.cursor);

  const qs = params.toString();
  return request<TransactionsResponse>(`/api/v1/transactions${qs ? `?${qs}` : ''}`, { signal });
}

export function listTransactionSuggestions(type: TransactionType, query: string, signal: AbortSignal) {
  const params = new URLSearchParams({ type });
  if (query) params.set('q', query);
  return request<{ suggestions: TransactionSuggestion[] }>(`/api/v1/transaction-suggestions?${params}`, { signal });
}

export function setTransactionPin({ type, merchantOrCounterparty, pinned }: TransactionSuggestion) {
  return request<void>('/api/v1/transaction-suggestions', {
    method: 'PATCH',
    body: { type, merchantOrCounterparty, pinned: !pinned },
  });
}

export interface CreateTransactionPayload {
  type: TransactionType;
  amountVnd: number;
  categoryId?: string | null;
  merchantOrCounterparty: string;
  counterpartyBank?: string;
  counterpartyAccount?: string;
  note: string;
  occurredAt: string;
  status?: TransactionStatus;
}

export function createTransaction(payload: CreateTransactionPayload, images?: ReceiptImage[]): Promise<TransactionResponse> {
  return request<TransactionResponse>('/api/v1/transactions', {
    method: 'POST',
    body: transactionBody(payload, images),
  });
}

export interface UpdateTransactionPayload {
  splitCount?: number;
  receiptTotalVnd?: number;
  type?: TransactionType;
  amountVnd?: number;
  categoryId?: string | null;
  merchantOrCounterparty?: string;
  counterpartyBank?: string;
  counterpartyAccount?: string;
  note?: string;
  occurredAt?: string;
  status?: TransactionStatus;
}

export function lookupCounterpartyRule(
  params: { type: TransactionType; bank?: string; account: string },
  signal?: AbortSignal,
): Promise<CounterpartyRuleLookupResponse> {
  const qs = new URLSearchParams();
  qs.set('type', params.type);
  if (params.bank && params.bank.trim()) qs.set('bank', params.bank.trim());
  qs.set('account', params.account.trim());
  return request<CounterpartyRuleLookupResponse>(`/api/v1/counterparty-rules/lookup?${qs.toString()}`, {
    signal,
  });
}

export function updateTransaction(
  id: string,
  payload: UpdateTransactionPayload,
  images?: ReceiptImage[],
): Promise<TransactionResponse> {
  return request<TransactionResponse>(`/api/v1/transactions/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: transactionBody(payload, images),
  });
}

export function deleteTransaction(id: string): Promise<void> {
  return request<void>(`/api/v1/transactions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function getDashboardSummary(
  month?: string,
  signal?: AbortSignal,
): Promise<DashboardSummaryResponse> {
  const qs = month ? `?month=${encodeURIComponent(month)}` : '';
  return request<DashboardSummaryResponse>(`/api/v1/dashboard/summary${qs}`, { signal });
}

/* ---------- Admin Zero-Peek APIs ---------- */

export function adminListInvites(signal?: AbortSignal): Promise<AdminInvitesResponse> {
  return request<AdminInvitesResponse>('/api/v1/admin/invites', { signal });
}

export function adminCreateInvite(email: string): Promise<AdminInviteResponse> {
  return request<AdminInviteResponse>('/api/v1/admin/invites', {
    method: 'POST',
    body: { email },
  });
}

export function adminRevokeInvite(id: string): Promise<void> {
  return request<void>(`/api/v1/admin/invites/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function adminListUsers(signal?: AbortSignal): Promise<AdminUsersResponse> {
  return request<AdminUsersResponse>('/api/v1/admin/users', { signal });
}

export interface AdminUpdateUserPayload {
  status?: UserStatus;
  role?: Role;
}

export function adminUpdateUser(
  id: string,
  payload: AdminUpdateUserPayload,
): Promise<AdminUserResponse> {
  return request<AdminUserResponse>(`/api/v1/admin/users/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: payload,
  });
}

/* ---------- Receipts AI & Attachments APIs (Phase 3) ---------- */

export interface AISettings {
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
}

export function getAISettings(signal?: AbortSignal) {
  return request<AISettings>('/api/v1/settings/ai', { signal });
}

export function saveAISettings(body: { baseUrl: string; model: string; apiKey?: string }) {
  return request<AISettings>('/api/v1/settings/ai', { method: 'PATCH', body });
}

type ReceiptImage = { blob: Blob; filename: string };

function receiptForm(images: ReceiptImage[]) {
  const form = new FormData();
  for (const image of images) form.append('file', image.blob, image.filename);
  return form;
}

function transactionBody(payload: UpdateTransactionPayload, images?: ReceiptImage[]) {
  if (!images?.length) return payload;
  const form = receiptForm(images);
  form.append('transaction', JSON.stringify(payload));
  return form;
}

export function uploadReceipt(images: ReceiptImage[], splitCount: number, destination?: string) {
  const body = receiptForm(images);
  if (destination) {
    body.append('aiDestination', destination);
    body.append('splitCount', String(splitCount));
  } else if (images.length > 1 || splitCount > 1) {
    throw new Error('Cần cập nhật máy chủ BillBox để quét nhiều ảnh hoặc chia đều.');
  }
  return request<UploadReceiptResponse>('/api/v1/receipts/upload', { method: 'POST', body });
}

export function listReceiptJobs(limit = 20, signal?: AbortSignal): Promise<ReceiptJobsResponse> {
  const qs = limit > 0 ? `?limit=${encodeURIComponent(String(limit))}` : '';
  return request<ReceiptJobsResponse>(`/api/v1/receipt-jobs${qs}`, { signal });
}

export function getReceiptJob(id: string, signal?: AbortSignal): Promise<ReceiptJobResponse> {
  return request<ReceiptJobResponse>(`/api/v1/receipt-jobs/${encodeURIComponent(id)}`, { signal });
}

export function clearFailedJobs() {
  return request<{ deleted: number }>('/api/v1/receipt-jobs/failed', { method: 'DELETE' });
}

export function retryReceiptJob(id: string, destination?: string): Promise<ReceiptJobResponse> {
  return request<ReceiptJobResponse>(`/api/v1/receipt-jobs/${encodeURIComponent(id)}/retry`, {
    method: 'POST', body: destination ? { aiDestination: destination } : undefined,
  });
}

export async function fetchAttachmentBlob(
  attachmentId: string,
  signal?: AbortSignal,
): Promise<Blob> {
  const headers: Record<string, string> = {};
  const token = getStoredToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let res: Response;
  try {
    res = await fetch(resolveApiUrl(`/api/v1/attachments/${encodeURIComponent(attachmentId)}/file`), {
      method: 'GET',
      headers,
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new ApiError(
      0,
      'network_error',
      'Không kết nối được tới máy chủ để tải ảnh biên lai.',
    );
  }

  if (!res.ok) {
    const parsedBody = await parseJsonSafe(res);
    throw buildHttpApiError(res, parsedBody, true);
  }

  return res.blob();
}
