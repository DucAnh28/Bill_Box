import type {
  AdminInviteResponse,
  AdminInvitesResponse,
  AdminUserResponse,
  AdminUsersResponse,
  AuthResponse,
  CategoriesResponse,
  CategoryResponse,
  DashboardSummaryResponse,
  HealthResponse,
  MeResponse,
  Role,
  TransactionResponse,
  TransactionsResponse,
  TransactionStatus,
  TransactionType,
  UserStatus,
} from '../types/api';

const TOKEN_STORAGE_KEY = 'billbox_auth_token';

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
  try {
    const token = window.localStorage.getItem(TOKEN_STORAGE_KEY);
    return token && token.trim() ? token.trim() : null;
  } catch {
    return null;
  }
}

export function setStoredToken(token: string): void {
  try {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } catch {
    // Ignore storage quota / private-mode restrictions.
  }
}

export function clearStoredToken(): void {
  try {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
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
    case 'invalid_request':
      if (rawMessage && rawMessage.toLowerCase().includes('amountvnd')) {
        return 'Số tiền phải là số nguyên dương lớn hơn 0 VND.';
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

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, auth = true, signal } = options;
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (body !== undefined) {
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
    res = await fetch(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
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

  let parsedBody: unknown = null;
  const contentType = res.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    try {
      parsedBody = (await res.json()) as unknown;
    } catch {
      parsedBody = null;
    }
  }

  if (!res.ok) {
    const errObj = (parsedBody && typeof parsedBody === 'object' ? parsedBody : {}) as RawApiErrorBody;
    const code = typeof errObj.error === 'string' ? errObj.error : `http_${res.status}`;
    const friendly = mapFriendlyError(res.status, code, errObj.message);

    if (res.status === 401 && auth) {
      clearStoredToken();
      unauthorizedListener?.(friendly);
    }

    throw new ApiError(res.status, code, friendly);
  }

  return parsedBody as T;
}

/* ---------- Public & Auth APIs ---------- */

export function getHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return request<HealthResponse>('/api/v1/health', { auth: false, signal });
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

export interface CreateTransactionPayload {
  type: TransactionType;
  amountVnd: number;
  categoryId?: string | null;
  merchantOrCounterparty: string;
  note: string;
  occurredAt: string;
  status?: TransactionStatus;
}

export function createTransaction(payload: CreateTransactionPayload): Promise<TransactionResponse> {
  return request<TransactionResponse>('/api/v1/transactions', {
    method: 'POST',
    body: payload,
  });
}

export interface UpdateTransactionPayload {
  type?: TransactionType;
  amountVnd?: number;
  categoryId?: string | null;
  merchantOrCounterparty?: string;
  note?: string;
  occurredAt?: string;
  status?: TransactionStatus;
}

export function updateTransaction(
  id: string,
  payload: UpdateTransactionPayload,
): Promise<TransactionResponse> {
  return request<TransactionResponse>(`/api/v1/transactions/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: payload,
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
