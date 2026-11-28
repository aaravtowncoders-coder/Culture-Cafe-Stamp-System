/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import {
  cafeApi,
  setAuthToken,
  type ActiveSession,
  type AuthStatusPayload,
  type CashierContextPayload,
  type CustomerDashboardPayload,
  type OwnerDashboardPayload,
  type SessionRole,
} from './lib/api';
import { Header } from './components/Header';
import { AuthPortal } from './components/AuthPortal';
import { CustomerView } from './components/CustomerView';
import { CashierView } from './components/CashierView';
import { OwnerDashboardView } from './components/OwnerDashboardView';
import { OfflineIndicator } from './components/PWAInstallPrompt';
import { CULTURE_CAFE_THEME } from './theme';

function getInitialLoginRoleFromUrl(): SessionRole {
  if (typeof window === 'undefined') return 'customer';
  const hint = `${window.location.pathname} ${window.location.hash}`.toLowerCase();
  if (hint.includes('owner')) return 'owner';
  if (hint.includes('cashier') || hint.includes('staff')) return 'cashier';
  return 'customer';
}

const DEFAULT_AUTH_STATUS: AuthStatusPayload = {
  ownerBootstrapRequired: false,
  ownerCount: 0,
  maxOwners: 2,
  cashierCount: 0,
  maxCashiers: CULTURE_CAFE_THEME.defaults.maxStaffAccounts,
  cafeName: CULTURE_CAFE_THEME.brand.name,
  googleClientId: null,
};

export default function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatusPayload>(DEFAULT_AUTH_STATUS);
  const [isInitializing, setIsInitializing] = useState(true);
  const [session, setSession] = useState<ActiveSession | null>(null);
  const [lastPreferredRole, setLastPreferredRole] = useState<SessionRole>(() =>
    getInitialLoginRoleFromUrl()
  );

  const [customerData, setCustomerData] = useState<CustomerDashboardPayload | null>(null);
  const [cashierData, setCashierData] = useState<CashierContextPayload | null>(null);
  const [ownerData, setOwnerData] = useState<OwnerDashboardPayload | null>(null);

  const refreshAuthStatus = useCallback(async () => {
    const res = await cafeApi.getAuthStatus();
    if (res.ok && res.data) {
      setAuthStatus(res.data);
    }
  }, []);

  const loadRoleDashboard = useCallback(async (activeSession: ActiveSession) => {
    if (activeSession.role === 'customer') {
      const res = await cafeApi.getCustomerDashboard();
      if (res.ok && res.data) setCustomerData(res.data);
    } else if (activeSession.role === 'cashier') {
      const res = await cafeApi.getCashierContext();
      if (res.ok && res.data) setCashierData(res.data);
    } else if (activeSession.role === 'owner') {
      const res = await cafeApi.getOwnerDashboard();
      if (res.ok && res.data) setOwnerData(res.data);
    }
  }, []);

  useEffect(() => {
    void refreshAuthStatus().finally(() => setIsInitializing(false));
  }, [refreshAuthStatus]);

  const establishSingleSession = useCallback(
    async (newSession: ActiveSession) => {
      // Strictly one active login at a time — clear any prior role view state
      setCustomerData(null);
      setCashierData(null);
      setOwnerData(null);
      setAuthToken(newSession.token);
      setSession(newSession);
      setLastPreferredRole(newSession.role);
      await Promise.all([loadRoleDashboard(newSession), refreshAuthStatus()]);
    },
    [loadRoleDashboard, refreshAuthStatus]
  );

  const handleLogout = useCallback(async () => {
    await cafeApi.logout();
    setAuthToken(null);
    setSession(null);
    setCustomerData(null);
    setCashierData(null);
    setOwnerData(null);
    await refreshAuthStatus();
  }, [refreshAuthStatus]);

  // ==========================================================================
  // AUTH HANDLERS (SERVER ENFORCES ONE LOGIN AT A TIME)
  // ==========================================================================
  const handleCustomerLogin = async (phone: string, pin: string) => {
    const res = await cafeApi.loginCustomer(phone, pin);
    if (!res.ok || !res.data) return { ok: false, error: res.error };
    await establishSingleSession(res.data.session);
    return { ok: true };
  };

  const handleCustomerSignup = async (name: string, phone: string, pin: string) => {
    const res = await cafeApi.signupCustomer(name, phone, pin);
    if (!res.ok || !res.data) return { ok: false, error: res.error };
    await establishSingleSession(res.data.session);
    return { ok: true };
  };

  const handleCashierLogin = async (email: string, password: string) => {
    const res = await cafeApi.loginCashier(email, password);
    if (!res.ok || !res.data) return { ok: false, error: res.error };
    await establishSingleSession(res.data.session);
    return { ok: true };
  };

  const handleOwnerLogin = async (email: string, password: string) => {
    const res = await cafeApi.loginOwner(email, password);
    if (!res.ok || !res.data) return { ok: false, error: res.error };
    await establishSingleSession(res.data.session);
    return { ok: true };
  };

  const handleBootstrapOwners = async (payload: {
    owner1Name: string;
    owner1Email: string;
    owner1Password: string;
    owner2Name?: string;
    owner2Email?: string;
    owner2Password?: string;
  }) => {
    const res = await cafeApi.bootstrapOwners(payload);
    if (!res.ok || !res.data) return { ok: false, error: res.error };
    await establishSingleSession(res.data.session);
    return { ok: true };
  };

  const handleGoogleAuth = async (
    idToken: string,
    role: SessionRole,
    mode: 'login' | 'signup' | 'bootstrap'
  ) => {
    const res = await cafeApi.loginWithGoogle(idToken, role, mode);
    if (!res.ok || !res.data) return { ok: false, error: res.error };
    await establishSingleSession(res.data.session);
    return { ok: true };
  };

  // ==========================================================================
  // SHARED COUNTER HANDLERS (FOR CASHIER AND OWNER COUNTER TAB)
  // ==========================================================================
  const handleCounterAddStamp = async (customerId: string, billAmount: number) => {
    const res = await cafeApi.addStampAtCounter(customerId, billAmount);
    if (res.ok && res.data) {
      if (session?.role === 'cashier') {
        setCashierData((prev) =>
          prev ? { ...prev, recentAuditLog: res.data!.recentAuditLog } : prev
        );
      } else if (session?.role === 'owner') {
        await loadRoleDashboard(session);
      }
    }
    return res;
  };

  const handleCounterRedeemReward = async (rewardId: string) => {
    const res = await cafeApi.redeemRewardAtCounter(rewardId);
    if (res.ok && res.data) {
      if (session?.role === 'cashier') {
        setCashierData((prev) =>
          prev ? { ...prev, recentAuditLog: res.data!.recentAuditLog } : prev
        );
      } else if (session?.role === 'owner') {
        await loadRoleDashboard(session);
      }
    }
    return res;
  };

  const handleCounterUseStamp = async (stampId: string, reason?: string) => {
    const res =
      session?.role === 'owner'
        ? await cafeApi.useStampByOwner(stampId, reason)
        : await cafeApi.useStampAtCounter(stampId, reason);
    if (res.ok && res.data) {
      if (session?.role === 'cashier') {
        setCashierData((prev) =>
          prev ? { ...prev, recentAuditLog: res.data!.recentAuditLog } : prev
        );
      } else if (session?.role === 'owner') {
        await loadRoleDashboard(session);
      }
    }
    return res;
  };

  const handleCounterClaimRewardFromStamps = async (customerId: string) => {
    const res = await cafeApi.claimRewardFromStamps(customerId);
    if (res.ok && res.data) {
      if (session?.role === 'cashier') {
        setCashierData((prev) =>
          prev ? { ...prev, recentAuditLog: res.data!.recentAuditLog } : prev
        );
      } else if (session?.role === 'owner') {
        await loadRoleDashboard(session);
      }
    }
    return res;
  };

  const refreshOwner = async () => {
    if (session?.role === 'owner') {
      await Promise.all([loadRoleDashboard(session), refreshAuthStatus()]);
    }
  };

  const pageTitle = !session
    ? 'Culture Cafe'
    : session.role === 'customer'
    ? 'Culture Cafe'
    : session.role === 'cashier'
    ? 'Culture Cafe · Counter Scanner'
    : 'Culture Cafe · Owner Dashboard';

  return (
    <div className="min-h-screen bg-[#FBF3E6] text-[#3A1F10] flex flex-col">
      <OfflineIndicator />

      <Header session={session} pageTitle={pageTitle} onLogout={() => void handleLogout()} />

      <main className="flex-1">
        {isInitializing ? (
          <div className="min-h-[60vh] flex flex-col items-center justify-center gap-3 text-[#7B3519]">
            <RefreshCw className="w-6 h-6 animate-spin text-[#B5532A]" />
            <p className="text-sm font-medium">Loading Culture Cafe...</p>
          </div>
        ) : !session ? (
          <AuthPortal
            authStatus={authStatus}
            initialRole={lastPreferredRole}
            onCustomerLogin={handleCustomerLogin}
            onCustomerSignup={handleCustomerSignup}
            onCashierLogin={handleCashierLogin}
            onOwnerLogin={handleOwnerLogin}
            onBootstrapOwners={handleBootstrapOwners}
            onGoogleAuth={handleGoogleAuth}
          />
        ) : session.role === 'customer' && customerData ? (
          <CustomerView
            customer={customerData.customer}
            stamps={customerData.stamps}
            customerRewards={customerData.rewards}
            offers={customerData.offers}
            settings={customerData.settings}
            onRefresh={() => loadRoleDashboard(session)}
            onRequestQrToken={() => cafeApi.mintCustomerQr()}
          />
        ) : session.role === 'cashier' && cashierData ? (
          <CashierView
            staff={cashierData.staff}
            settings={cashierData.settings}
            recentAuditLog={cashierData.recentAuditLog}
            onScanQrToken={(token) => cafeApi.scanCustomerQr(token)}
            onAddStamp={handleCounterAddStamp}
            onUseStamp={handleCounterUseStamp}
            onClaimRewardFromStamps={handleCounterClaimRewardFromStamps}
            onRedeemReward={handleCounterRedeemReward}
          />
        ) : session.role === 'owner' && ownerData ? (
          <OwnerDashboardView
            currentOwnerId={session.userId}
            customers={ownerData.customers}
            staffList={ownerData.staff}
            stamps={ownerData.stamps}
            rewardPool={ownerData.rewardPool}
            customerRewards={ownerData.customerRewards}
            offers={ownerData.offers}
            auditLog={ownerData.auditLog}
            settings={ownerData.settings}
            onScanQrToken={(token) => cafeApi.scanCustomerQr(token)}
            onAddStamp={handleCounterAddStamp}
            onUseStamp={handleCounterUseStamp}
            onClaimRewardFromStamps={handleCounterClaimRewardFromStamps}
            onRedeemReward={handleCounterRedeemReward}
            onAddRewardPoolItem={async (name, description, weight) => {
              const res = await cafeApi.addRewardPoolItem(name, description, weight);
              if (res.ok) await refreshOwner();
              return res;
            }}
            onToggleRewardPoolItem={async (id, nextActive) => {
              const res = await cafeApi.updateRewardPoolItem(id, { isActive: nextActive });
              if (res.ok) await refreshOwner();
              return res;
            }}
            onUpdateRewardWeight={async (id, weight) => {
              const res = await cafeApi.updateRewardPoolItem(id, { weight });
              if (res.ok) await refreshOwner();
              return res;
            }}
            onAddOffer={async (title, description, startDate, endDate) => {
              const res = await cafeApi.addOffer({ title, description, startDate, endDate });
              if (res.ok) await refreshOwner();
              return res;
            }}
            onToggleOffer={async (id, nextActive) => {
              const res = await cafeApi.updateOffer(id, { isActive: nextActive });
              if (res.ok) await refreshOwner();
              return res;
            }}
            onDeleteOffer={async (id) => {
              const res = await cafeApi.deleteOffer(id);
              if (res.ok) await refreshOwner();
              return res;
            }}
            onCreateStaffOrOwner={async (payload) => {
              const res = await cafeApi.createStaffOrOwner(payload);
              if (res.ok) await refreshOwner();
              return res;
            }}
            onToggleStaff={async (id, nextActive) => {
              const res = await cafeApi.updateStaffMember(id, { isActive: nextActive });
              if (res.ok) await refreshOwner();
              return res;
            }}
            onResetStaffPassword={async (id, newPassword) => {
              const res = await cafeApi.updateStaffMember(id, { newPassword });
              if (res.ok) await refreshOwner();
              return res;
            }}
            onVoidStamp={async (stampId, reason) => {
              const res = await cafeApi.voidStamp(stampId, reason);
              if (res.ok) await refreshOwner();
              return res;
            }}
            onCancelReward={async (rewardId, reason) => {
              const res = await cafeApi.cancelReward(rewardId, reason);
              if (res.ok) await refreshOwner();
              return res;
            }}
            onUpdateSettings={async (next) => {
              const res = await cafeApi.updateSettings(next);
              if (res.ok) await refreshOwner();
              return res;
            }}
            onClearSampleData={async () => {
              const res = await cafeApi.resetSampleData();
              if (res.ok) await refreshOwner();
              return res;
            }}
          />
        ) : (
          <div className="min-h-[60vh] flex flex-col items-center justify-center gap-3 text-[#7B3519]">
            <RefreshCw className="w-6 h-6 animate-spin text-[#B5532A]" />
            <p className="text-sm font-medium">Loading your dashboard...</p>
          </div>
        )}
      </main>
    </div>
  );
}
