import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createApp } from '../../server.ts';
import { CafeServerStore } from './store.ts';
import { signServerQrToken } from './authCrypto.ts';

interface JsonRes<T = Record<string, unknown>> {
  status: number;
  body: {
    ok: boolean;
    error?: string;
    data?: T;
  };
}

async function reqJson<T = Record<string, unknown>>(
  baseUrl: string,
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {}
): Promise<JsonRes<T>> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.token) headers.Authorization = `Bearer ${options.token}`;

  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const body = (await res.json()) as { ok: boolean; error?: string; data?: T };
  return { status: res.status, body };
}

test('Culture Cafe full-stack auth, 2-owner setup, single-login enforcement, QR scan & stamp pipeline', async (t) => {
  const store = new CafeServerStore(null);
  const app = createApp(store);
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  t.after(() => {
    server.close();
  });

  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  // 1. Health & initial auth status
  const health = await reqJson(baseUrl, '/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.ok, true);

  const initStatus = await reqJson<{ ownerBootstrapRequired: boolean }>(
    baseUrl,
    '/api/auth/status'
  );
  assert.equal(initStatus.status, 200);
  assert.equal(initStatus.body.data?.ownerBootstrapRequired, true);

  // 2. First-run bootstrap creates 2 Owners atomically (Primary + Co-Owner)
  const boot = await reqJson<{
    session: { token: string; role: string; name: string };
    owners: Array<{ id: string; email: string; role: string }>;
  }>(baseUrl, '/api/auth/owner/bootstrap', {
    method: 'POST',
    body: {
      owner1Name: 'Aarav Owner',
      owner1Email: 'owner1@culturecafe.in',
      owner1Password: 'ownerPass1!',
      owner2Name: 'Meera Co-Owner',
      owner2Email: 'owner2@culturecafe.in',
      owner2Password: 'ownerPass2!',
    },
  });
  assert.equal(boot.status, 201);
  assert.equal(boot.body.ok, true);
  assert.equal(boot.body.data?.owners.length, 2);
  const owner1Token = boot.body.data!.session.token;

  // Bootstrap endpoint must reject subsequent attempts
  const secondBoot = await reqJson(baseUrl, '/api/auth/owner/bootstrap', {
    method: 'POST',
    body: {
      owner1Name: 'Rogue',
      owner1Email: 'rogue@culturecafe.in',
      owner1Password: 'password123',
    },
  });
  assert.equal(secondBoot.status, 403);

  // 3. Enforce strictly ONE login at a time (Owner 1 active -> Customer/Cashier login blocked with 409)
  const conflictCustomer = await reqJson(baseUrl, '/api/auth/customer/signup', {
    method: 'POST',
    token: owner1Token,
    body: { name: 'Kabir', phone: '9876500001', pin: '4321' },
  });
  assert.equal(conflictCustomer.status, 409);

  const conflictCashier = await reqJson(baseUrl, '/api/auth/cashier/login', {
    method: 'POST',
    token: owner1Token,
    body: { email: 'cashier1@culturecafe.in', password: 'cashierPass1!' },
  });
  assert.equal(conflictCashier.status, 409);

  // 4. Owner 1 cannot create a 3rd owner (max 2 enforced), can create up to 3 cashiers
  const thirdOwner = await reqJson(baseUrl, '/api/owner/staff', {
    method: 'POST',
    token: owner1Token,
    body: {
      name: 'Third Owner',
      email: 'owner3@culturecafe.in',
      password: 'ownerPass3!',
      role: 'owner',
    },
  });
  assert.equal(thirdOwner.status, 400);

  const cashier1 = await reqJson<{ id: string }>(baseUrl, '/api/owner/staff', {
    method: 'POST',
    token: owner1Token,
    body: {
      name: 'Riya Counter',
      email: 'riya@culturecafe.in',
      password: 'cashierPass1!',
      role: 'cashier',
    },
  });
  assert.equal(cashier1.status, 201);
  const cashier1Id = cashier1.body.data!.id;

  // Owner 1 signs out -> Owner 2 signs in with their own credentials
  const owner1Logout = await reqJson(baseUrl, '/api/auth/logout', {
    method: 'POST',
    token: owner1Token,
  });
  assert.equal(owner1Logout.status, 200);

  const owner2Login = await reqJson<{ session: { token: string; name: string } }>(
    baseUrl,
    '/api/auth/owner/login',
    {
      method: 'POST',
      body: { email: 'owner2@culturecafe.in', password: 'ownerPass2!' },
    }
  );
  assert.equal(owner2Login.status, 200);
  const owner2Token = owner2Login.body.data!.session.token;

  // Owner 2 can access dashboard and reset Cashier 1's password
  const owner2Dash = await reqJson<{ staff: Array<{ email: string }> }>(
    baseUrl,
    '/api/owner/dashboard',
    { token: owner2Token }
  );
  assert.equal(owner2Dash.status, 200);
  assert.equal(owner2Dash.body.data!.staff.length, 3); // 2 owners + 1 cashier

  const passReset = await reqJson(baseUrl, `/api/owner/staff/${cashier1Id}`, {
    method: 'PATCH',
    token: owner2Token,
    body: { newPassword: 'newCashierPass9!' },
  });
  assert.equal(passReset.status, 200);

  await reqJson(baseUrl, '/api/auth/logout', { method: 'POST', token: owner2Token });

  // 5. Customer signs up -> gets 1 welcome stamp & mints 60s server-signed QR token
  const custSignup = await reqJson<{
    session: { token: string; userId: string };
    customer: { id: string; phone: string };
  }>(baseUrl, '/api/auth/customer/signup', {
    method: 'POST',
    body: { name: 'Kabir Mehta', phone: '9876500001', pin: '4321' },
  });
  assert.equal(custSignup.status, 201);
  const custToken = custSignup.body.data!.session.token;
  const custId = custSignup.body.data!.customer.id;

  // Role isolation: Customer cannot access Owner or Cashier endpoints
  const forbiddenOwner = await reqJson(baseUrl, '/api/owner/dashboard', { token: custToken });
  assert.equal(forbiddenOwner.status, 403);

  const forbiddenCashier = await reqJson(baseUrl, '/api/cashier/context', { token: custToken });
  assert.equal(forbiddenCashier.status, 403);

  const custDash = await reqJson<{ stamps: Array<{ isWelcome: boolean }> }>(
    baseUrl,
    '/api/customer/me',
    { token: custToken }
  );
  assert.equal(custDash.status, 200);
  assert.equal(custDash.body.data!.stamps.length, 1);
  assert.equal(custDash.body.data!.stamps[0].isWelcome, true);

  const qrRes = await reqJson<{ token: string; ttlSeconds: number }>(baseUrl, '/api/customer/qr', {
    method: 'POST',
    token: custToken,
  });
  assert.equal(qrRes.status, 200);
  const liveQrToken = qrRes.body.data!.token;

  await reqJson(baseUrl, '/api/auth/logout', { method: 'POST', token: custToken });

  // 6. Cashier logs in with reset password (and cannot access Owner dashboard)
  const cashierLogin = await reqJson<{ session: { token: string } }>(
    baseUrl,
    '/api/auth/cashier/login',
    {
      method: 'POST',
      body: { email: 'riya@culturecafe.in', password: 'newCashierPass9!' },
    }
  );
  assert.equal(cashierLogin.status, 200);
  const cashierToken = cashierLogin.body.data!.session.token;

  const cashierForbiddenOwner = await reqJson(baseUrl, '/api/owner/dashboard', {
    token: cashierToken,
  });
  assert.equal(cashierForbiddenOwner.status, 403);

  // Cashier scans customer's live QR token
  const scanRes = await reqJson<{
    customer: { id: string; name: string };
    activeStamps: unknown[];
  }>(baseUrl, '/api/cashier/scan', {
    method: 'POST',
    token: cashierToken,
    body: { qrToken: liveQrToken },
  });
  assert.equal(scanRes.status, 200);
  assert.equal(scanRes.body.data!.customer.id, custId);
  assert.equal(scanRes.body.data!.activeStamps.length, 1);

  // Expired (>60s) QR token is rejected
  const expiredQr = signServerQrToken(custId, Date.now() - 120_000, 60).token;
  const expiredScan = await reqJson(baseUrl, '/api/cashier/scan', {
    method: 'POST',
    token: cashierToken,
    body: { qrToken: expiredQr },
  });
  assert.equal(expiredScan.status, 400);

  // Bill under ₹100 rejected
  const lowBill = await reqJson(baseUrl, '/api/cashier/stamp', {
    method: 'POST',
    token: cashierToken,
    body: { customerId: custId, billAmount: 80 },
  });
  assert.equal(lowBill.status, 400);

  // Valid ₹250 bill adds 1 stamp on signup day (welcome stamp does not block day-1 stamp)
  const addStamp1 = await reqJson<{
    activeStamps: Array<{ id: string; status: string }>;
    usedStamps: Array<{ id: string; status: string }>;
  }>(baseUrl, '/api/cashier/stamp', {
    method: 'POST',
    token: cashierToken,
    body: { customerId: custId, billAmount: 250 },
  });
  assert.equal(addStamp1.status, 200);
  assert.equal(addStamp1.body.data!.activeStamps.length, 2);

  // Second regular stamp on same IST day rejected
  const addStamp2 = await reqJson(baseUrl, '/api/cashier/stamp', {
    method: 'POST',
    token: cashierToken,
    body: { customerId: custId, billAmount: 300 },
  });
  assert.equal(addStamp2.status, 400);

  // 6B. Use & remove a stamp -> active stamps drop from 2 to 1; reusing same stamp is blocked (409)
  const stampToUseId = addStamp1.body.data!.activeStamps[0].id;
  const useOnce = await reqJson<{
    usedStamp: { id: string; status: string; usedAt?: string };
    activeStamps: Array<{ id: string }>;
    usedStamps: Array<{ id: string }>;
  }>(baseUrl, `/api/cashier/stamps/${stampToUseId}/use`, {
    method: 'POST',
    token: cashierToken,
    body: { reason: 'Used at counter' },
  });
  assert.equal(useOnce.status, 200);
  assert.equal(useOnce.body.data!.usedStamp.status, 'used');
  assert.ok(useOnce.body.data!.usedStamp.usedAt);
  assert.equal(useOnce.body.data!.activeStamps.length, 1);
  assert.equal(useOnce.body.data!.activeStamps.some((s) => s.id === stampToUseId), false);
  assert.equal(useOnce.body.data!.usedStamps.some((s) => s.id === stampToUseId), true);

  // Attempting to use the exact same stamp a second time MUST fail with 409 Conflict
  const useTwice = await reqJson(baseUrl, `/api/cashier/stamps/${stampToUseId}/use`, {
    method: 'POST',
    token: cashierToken,
    body: { reason: 'Duplicate reuse attempt' },
  });
  assert.equal(useTwice.status, 409);

  await reqJson(baseUrl, '/api/auth/logout', { method: 'POST', token: cashierToken });

  // 6C. Owner cannot void an already-used stamp, and lowering stampsNeeded consumes full sets
  const ownerReLogin = await reqJson<{ session: { token: string } }>(
    baseUrl,
    '/api/auth/owner/login',
    {
      method: 'POST',
      body: { email: 'owner1@culturecafe.in', password: 'ownerPass1!' },
    }
  );
  assert.equal(ownerReLogin.status, 200);
  const ownerAgainToken = ownerReLogin.body.data!.session.token;

  const voidUsedAttempt = await reqJson(baseUrl, `/api/owner/stamps/${stampToUseId}/void`, {
    method: 'POST',
    token: ownerAgainToken,
    body: { reason: 'Try voiding used stamp' },
  });
  assert.equal(voidUsedAttempt.status, 400);

  // Lowering stampsNeeded to 2 immediately consumes Ananya's 4 active stamps -> 0 active remaining
  const lowerSetting = await reqJson(baseUrl, '/api/owner/settings', {
    method: 'PATCH',
    token: ownerAgainToken,
    body: { stampsNeeded: 2 },
  });
  assert.equal(lowerSetting.status, 200);

  const afterLowerDash = await reqJson<{
    stamps: Array<{ customerId: string; status: string }>;
  }>(baseUrl, '/api/owner/dashboard', { token: ownerAgainToken });
  const ananyaActiveAfter = afterLowerDash.body.data!.stamps.filter(
    (s) => s.customerId === 'cust-ananya' && s.status === 'active'
  );
  assert.equal(ananyaActiveAfter.length, 0);

  await reqJson(baseUrl, '/api/auth/logout', { method: 'POST', token: ownerAgainToken });

  // 7. Customer 5-wrong-PIN lockout test
  for (let i = 1; i <= 4; i++) {
    const fail = await reqJson(baseUrl, '/api/auth/customer/login', {
      method: 'POST',
      body: { phone: '9876500001', pin: '0000' },
    });
    assert.equal(fail.status, 401);
  }
  const locked = await reqJson(baseUrl, '/api/auth/customer/login', {
    method: 'POST',
    body: { phone: '9876500001', pin: '0000' },
  });
  assert.equal(locked.status, 429);
});

test('Google Sign-In enforces role access across Customer, Cashier, and Owner portals', async (t) => {
  const store = new CafeServerStore(null);
  const tokenMap: Record<string, { sub: string; email: string; name: string }> = {
    'valid-google-owner-token-12345': {
      sub: 'g-sub-owner-1',
      email: 'owner.google@culturecafe.in',
      name: 'Aarav Google Owner',
    },
    'valid-google-coowner-token-12345': {
      sub: 'g-sub-owner-2',
      email: 'coowner.google@gmail.com',
      name: 'Meera Co-Owner',
    },
    'valid-google-cashier-token-12345': {
      sub: 'g-sub-cashier-1',
      email: 'cashier.google@culturecafe.in',
      name: 'Riya Google Cashier',
    },
    'valid-google-customer-token-12345': {
      sub: 'g-sub-cust-1',
      email: 'customer.google@gmail.com',
      name: 'Ananya Google',
    },
    'valid-google-intruder-token-12345': {
      sub: 'g-sub-intruder-1',
      email: 'stranger@gmail.com',
      name: 'Random Stranger',
    },
  };

  const app = createApp(store, {
    googleClientId: 'test-google-client-id.apps.googleusercontent.com',
    verifyGoogleToken: async (idToken) => {
      const user = tokenMap[idToken];
      if (!user) throw new Error('Invalid Google ID token.');
      return user;
    },
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  t.after(() => {
    server.close();
  });

  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  // 1. auth/status exposes configured googleClientId
  const statusRes = await reqJson<{ googleClientId: string | null }>(baseUrl, '/api/auth/status');
  assert.equal(statusRes.status, 200);
  assert.equal(statusRes.body.data?.googleClientId, 'test-google-client-id.apps.googleusercontent.com');

  // 2. Owner bootstrap with Google claims Primary Owner cleanly
  const ownerBoot = await reqJson<{
    session: { token: string; role: string };
    staff: { email: string; role: string };
  }>(baseUrl, '/api/auth/google', {
    method: 'POST',
    body: {
      idToken: 'valid-google-owner-token-12345',
      role: 'owner',
      mode: 'bootstrap',
    },
  });
  assert.equal(ownerBoot.status, 201);
  assert.equal(ownerBoot.body.data?.staff.email, 'owner.google@culturecafe.in');
  const ownerTok = ownerBoot.body.data!.session.token;

  // Owner adds authorized Co-Owner Gmail (no password needed!) and Cashier Gmail
  const addCoOwner = await reqJson(baseUrl, '/api/owner/staff', {
    method: 'POST',
    token: ownerTok,
    body: {
      name: 'Meera Co-Owner',
      email: 'coowner.google@gmail.com',
      role: 'owner',
    },
  });
  assert.equal(addCoOwner.status, 201);

  const addCashier = await reqJson(baseUrl, '/api/owner/staff', {
    method: 'POST',
    token: ownerTok,
    body: {
      name: 'Riya Google Cashier',
      email: 'cashier.google@culturecafe.in',
      password: 'tempPass123!',
      role: 'cashier',
    },
  });
  assert.equal(addCashier.status, 201);
  await reqJson(baseUrl, '/api/auth/logout', { method: 'POST', token: ownerTok });

  // 3. Random stranger CANNOT sign in as Owner or Cashier via Google (must fail 403)
  const strangerOwner = await reqJson(baseUrl, '/api/auth/google', {
    method: 'POST',
    body: {
      idToken: 'valid-google-intruder-token-12345',
      role: 'owner',
      mode: 'login',
    },
  });
  assert.equal(strangerOwner.status, 403);

  const strangerBootstrap = await reqJson(baseUrl, '/api/auth/google', {
    method: 'POST',
    body: {
      idToken: 'valid-google-intruder-token-12345',
      role: 'owner',
      mode: 'bootstrap',
    },
  });
  assert.equal(strangerBootstrap.status, 403);

  const strangerCashier = await reqJson(baseUrl, '/api/auth/google', {
    method: 'POST',
    body: {
      idToken: 'valid-google-intruder-token-12345',
      role: 'cashier',
      mode: 'login',
    },
  });
  assert.equal(strangerCashier.status, 403);

  // 4. Invalid token rejected with 401
  const badToken = await reqJson(baseUrl, '/api/auth/google', {
    method: 'POST',
    body: {
      idToken: 'forged-google-token-abcdefg12345',
      role: 'customer',
      mode: 'login',
    },
  });
  assert.equal(badToken.status, 401);

  // 5. Authorized Owner and Cashier can log in with Google
  const ownerReLogin = await reqJson<{ session: { token: string; role: string } }>(
    baseUrl,
    '/api/auth/google',
    {
      method: 'POST',
      body: { idToken: 'valid-google-owner-token-12345', role: 'owner', mode: 'login' },
    }
  );
  assert.equal(ownerReLogin.status, 200);
  assert.equal(ownerReLogin.body.data?.session.role, 'owner');
  await reqJson(baseUrl, '/api/auth/logout', {
    method: 'POST',
    token: ownerReLogin.body.data!.session.token,
  });

  // Co-Owner added via Gmail-only can immediately log in with Google
  const coOwnerLogin = await reqJson<{ session: { token: string; role: string } }>(
    baseUrl,
    '/api/auth/google',
    {
      method: 'POST',
      body: { idToken: 'valid-google-coowner-token-12345', role: 'owner', mode: 'login' },
    }
  );
  assert.equal(coOwnerLogin.status, 200);
  assert.equal(coOwnerLogin.body.data?.session.role, 'owner');
  await reqJson(baseUrl, '/api/auth/logout', {
    method: 'POST',
    token: coOwnerLogin.body.data!.session.token,
  });

  const cashierLogin = await reqJson<{ session: { token: string; role: string } }>(
    baseUrl,
    '/api/auth/google',
    {
      method: 'POST',
      body: { idToken: 'valid-google-cashier-token-12345', role: 'cashier', mode: 'login' },
    }
  );
  assert.equal(cashierLogin.status, 200);
  assert.equal(cashierLogin.body.data?.session.role, 'cashier');
  await reqJson(baseUrl, '/api/auth/logout', {
    method: 'POST',
    token: cashierLogin.body.data!.session.token,
  });

  // 6. Customer signs up via Google -> gets 1 Welcome Stamp, and repeat Google login reuses account
  const custSignup = await reqJson<{
    session: { token: string; userId: string };
    customer: { id: string; email: string };
  }>(baseUrl, '/api/auth/google', {
    method: 'POST',
    body: { idToken: 'valid-google-customer-token-12345', role: 'customer', mode: 'signup' },
  });
  assert.equal(custSignup.status, 201);
  assert.equal(custSignup.body.data?.customer.email, 'customer.google@gmail.com');
  const gCustToken = custSignup.body.data!.session.token;
  const gCustId = custSignup.body.data!.customer.id;

  const custDash = await reqJson<{ stamps: Array<{ isWelcome: boolean }> }>(
    baseUrl,
    '/api/customer/me',
    { token: gCustToken }
  );
  assert.equal(custDash.status, 200);
  assert.equal(custDash.body.data?.stamps.length, 1);
  assert.equal(custDash.body.data?.stamps[0].isWelcome, true);
  await reqJson(baseUrl, '/api/auth/logout', { method: 'POST', token: gCustToken });

  const custRelogin = await reqJson<{ customer: { id: string } }>(baseUrl, '/api/auth/google', {
    method: 'POST',
    body: { idToken: 'valid-google-customer-token-12345', role: 'customer', mode: 'login' },
  });
  assert.equal(custRelogin.status, 200);
  assert.equal(custRelogin.body.data?.customer.id, gCustId);
});

