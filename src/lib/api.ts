import type {
  AuditLog,
  CafeSettings,
  CustomerReward,
  Offer,
  RewardPoolItem,
  StaffRole,
  Stamp,
} from '../utils/loyaltyRules';
import type {
  ActiveSession,
  PublicCustomer,
  PublicStaffMember,
  SessionRole,
} from '../server/store';

export type { ActiveSession, PublicCustomer, PublicStaffMember, SessionRole };

export interface AuthStatusPayload {
  ownerBootstrapRequired: boolean;
  ownerCount: number;
  maxOwners: number;
  cashierCount: number;
  maxCashiers: number;
  cafeName: string;
  googleClientId: string | null;
}

export interface CustomerDashboardPayload {
  customer: PublicCustomer;
  stamps: Stamp[];
  rewards: CustomerReward[];
  offers: Offer[];
  settings: CafeSettings;
}

export interface CustomerQrPayload {
  token: string;
  expiresAtMs: number;
  ttlSeconds: number;
}

export interface CashierContextPayload {
  staff: PublicStaffMember;
  settings: CafeSettings;
  recentAuditLog: AuditLog[];
}

export interface CashierScanPayload {
  customer: PublicCustomer;
  activeStamps: Stamp[];
  usedStamps: Stamp[];
  unlockedRewards: CustomerReward[];
}

export interface CashierAddStampPayload {
  customer: PublicCustomer;
  activeStamps: Stamp[];
  usedStamps: Stamp[];
  unlockedRewards: CustomerReward[];
  newlyUnlockedReward?: CustomerReward;
  recentAuditLog: AuditLog[];
}

export interface CashierUseStampPayload {
  usedStamp: Stamp;
  customer: PublicCustomer;
  activeStamps: Stamp[];
  usedStamps: Stamp[];
  unlockedRewards: CustomerReward[];
  recentAuditLog: AuditLog[];
}

export interface CashierClaimRewardPayload {
  customer: PublicCustomer;
  activeStamps: Stamp[];
  usedStamps: Stamp[];
  unlockedRewards: CustomerReward[];
  newlyUnlockedReward: CustomerReward;
  recentAuditLog: AuditLog[];
}

export interface CashierRedeemPayload {
  reward: CustomerReward;
  unlockedRewards: CustomerReward[];
  recentAuditLog: AuditLog[];
}

export interface OwnerDashboardPayload {
  settings: CafeSettings;
  customers: PublicCustomer[];
  staff: PublicStaffMember[];
  stamps: Stamp[];
  rewardPool: RewardPoolItem[];
  customerRewards: CustomerReward[];
  offers: Offer[];
  auditLog: AuditLog[];
}

export interface ApiResponse<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
}

/**
 * Auth token is held strictly in JS memory — never persisted to localStorage or sessionStorage.
 * Enforces single active login at a time in the browser session.
 */
let activeBearerToken: string | null = null;

export function setAuthToken(token: string | null): void {
  activeBearerToken = token;
}

export function getAuthToken(): string | null {
  return activeBearerToken;
}

async function apiRequest<T>(
  url: string,
  options: { method?: string; body?: unknown } = {}
): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (activeBearerToken) {
    headers.Authorization = `Bearer ${activeBearerToken}`;
  }

  try {
    const res = await fetch(url, {
      method: options.method ?? 'GET',
      cache: 'no-store',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const json = (await res.json().catch(() => null)) as
      | { ok?: boolean; data?: T; error?: string }
      | null;

    if (!res.ok || !json?.ok) {
      return {
        ok: false,
        status: res.status,
        error: json?.error ?? `Request failed (${res.status}).`,
      };
    }

    return {
      ok: true,
      status: res.status,
      data: json.data,
    };
  } catch {
    return {
      ok: false,
      status: 0,
      error: 'Unable to reach Culture Cafe server. Please check your connection.',
    };
  }
}

export const cafeApi = {
  // Auth
  getAuthStatus: () => apiRequest<AuthStatusPayload>('/api/auth/status'),
  getMe: () => apiRequest<{ session: ActiveSession }>('/api/auth/me'),
  logout: () => apiRequest<{ loggedOut: boolean }>('/api/auth/logout', { method: 'POST' }),

  bootstrapOwners: (payload: {
    owner1Name: string;
    owner1Email: string;
    owner1Password: string;
    owner2Name?: string;
    owner2Email?: string;
    owner2Password?: string;
  }) =>
    apiRequest<{ session: ActiveSession; owners: PublicStaffMember[] }>(
      '/api/auth/owner/bootstrap',
      { method: 'POST', body: payload }
    ),

  loginOwner: (email: string, password: string) =>
    apiRequest<{ session: ActiveSession; staff: PublicStaffMember }>('/api/auth/owner/login', {
      method: 'POST',
      body: { email, password },
    }),

  loginCashier: (email: string, password: string) =>
    apiRequest<{ session: ActiveSession; staff: PublicStaffMember }>('/api/auth/cashier/login', {
      method: 'POST',
      body: { email, password },
    }),

  signupCustomer: (name: string, phone: string, pin: string) =>
    apiRequest<{ session: ActiveSession; customer: PublicCustomer }>(
      '/api/auth/customer/signup',
      { method: 'POST', body: { name, phone, pin } }
    ),

  loginCustomer: (phone: string, pin: string) =>
    apiRequest<{ session: ActiveSession; customer: PublicCustomer }>(
      '/api/auth/customer/login',
      { method: 'POST', body: { phone, pin } }
    ),

  loginWithGoogle: (
    idToken: string,
    role: SessionRole,
    mode: 'login' | 'signup' | 'bootstrap' = 'login'
  ) =>
    apiRequest<{
      session: ActiveSession;
      customer?: PublicCustomer;
      staff?: PublicStaffMember;
    }>('/api/auth/google', {
      method: 'POST',
      body: { idToken, role, mode },
    }),

  // Customer
  getCustomerDashboard: () => apiRequest<CustomerDashboardPayload>('/api/customer/me'),
  mintCustomerQr: () => apiRequest<CustomerQrPayload>('/api/customer/qr', { method: 'POST' }),

  // Cashier & Owner Counter
  getCashierContext: () => apiRequest<CashierContextPayload>('/api/cashier/context'),
  scanCustomerQr: (qrToken: string) =>
    apiRequest<CashierScanPayload>('/api/cashier/scan', {
      method: 'POST',
      body: { qrToken },
    }),
  addStampAtCounter: (customerId: string, billAmount: number) =>
    apiRequest<CashierAddStampPayload>('/api/cashier/stamp', {
      method: 'POST',
      body: { customerId, billAmount },
    }),
  redeemRewardAtCounter: (rewardId: string) =>
    apiRequest<CashierRedeemPayload>('/api/cashier/redeem', {
      method: 'POST',
      body: { rewardId },
    }),
  useStampAtCounter: (stampId: string, reason = '') =>
    apiRequest<CashierUseStampPayload>(`/api/cashier/stamps/${encodeURIComponent(stampId)}/use`, {
      method: 'POST',
      body: { reason },
    }),
  claimRewardFromStamps: (customerId: string) =>
    apiRequest<CashierClaimRewardPayload>(
      `/api/cashier/customers/${encodeURIComponent(customerId)}/claim-reward`,
      { method: 'POST' }
    ),

  // Owner Dashboard
  getOwnerDashboard: () => apiRequest<OwnerDashboardPayload>('/api/owner/dashboard'),
  addRewardPoolItem: (name: string, description: string, weight: number) =>
    apiRequest<RewardPoolItem>('/api/owner/rewards', {
      method: 'POST',
      body: { name, description, weight },
    }),
  updateRewardPoolItem: (
    id: string,
    patch: { isActive?: boolean; weight?: number; name?: string; description?: string }
  ) =>
    apiRequest<RewardPoolItem>(`/api/owner/rewards/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: patch,
    }),
  addOffer: (payload: {
    title: string;
    description: string;
    startDate: string;
    endDate: string;
  }) =>
    apiRequest<Offer>('/api/owner/offers', {
      method: 'POST',
      body: payload,
    }),
  updateOffer: (
    id: string,
    patch: {
      isActive?: boolean;
      title?: string;
      description?: string;
      startDate?: string;
      endDate?: string;
    }
  ) =>
    apiRequest<Offer>(`/api/owner/offers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: patch,
    }),
  deleteOffer: (id: string) =>
    apiRequest<{ deleted: boolean }>(`/api/owner/offers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  createStaffOrOwner: (payload: {
    name: string;
    email: string;
    password?: string;
    role: StaffRole;
  }) =>
    apiRequest<PublicStaffMember>('/api/owner/staff', {
      method: 'POST',
      body: payload,
    }),
  updateStaffMember: (id: string, patch: { isActive?: boolean; newPassword?: string }) =>
    apiRequest<PublicStaffMember>(`/api/owner/staff/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: patch,
    }),
  useStampByOwner: (stampId: string, reason = '') =>
    apiRequest<CashierUseStampPayload>(`/api/owner/stamps/${encodeURIComponent(stampId)}/use`, {
      method: 'POST',
      body: { reason },
    }),
  voidStamp: (stampId: string, reason: string) =>
    apiRequest<Stamp>(`/api/owner/stamps/${encodeURIComponent(stampId)}/void`, {
      method: 'POST',
      body: { reason },
    }),
  cancelReward: (rewardId: string, reason: string) =>
    apiRequest<CustomerReward>(`/api/owner/rewards/${encodeURIComponent(rewardId)}/cancel`, {
      method: 'POST',
      body: { reason },
    }),
  updateSettings: (
    patch: Partial<
      Pick<CafeSettings, 'stampsNeeded' | 'minimumSpend' | 'stampValidityDays' | 'rewardValidityDays'>
    >
  ) =>
    apiRequest<CafeSettings>('/api/owner/settings', {
      method: 'PATCH',
      body: patch,
    }),
  resetSampleData: () =>
    apiRequest<{ cleared: boolean }>('/api/owner/reset-sample-data', { method: 'POST' }),
};
