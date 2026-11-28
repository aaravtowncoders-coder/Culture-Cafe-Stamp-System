import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { CafeServerStore, type ActiveSession, type SessionRole } from './src/server/store.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface AuthedRequest extends Request {
  session?: ActiveSession;
  bearerToken?: string;
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  return token.length > 0 ? token : null;
}

export function createApp(store: CafeServerStore) {
  const app = express();
  app.use(express.json({ limit: '100kb' }));
  app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Attach parsed bearer token if present
  app.use((req: AuthedRequest, _res: Response, next: NextFunction) => {
    const tok = extractBearerToken(req);
    if (tok) {
      req.bearerToken = tok;
      const sess = store.getSession(tok);
      if (sess) req.session = sess;
    }
    next();
  });

  function requireRoles(...roles: SessionRole[]) {
    return (req: AuthedRequest, res: Response, next: NextFunction) => {
      if (!req.session) {
        res.status(401).json({ ok: false, error: 'Authentication required. Please sign in.' });
        return;
      }
      if (!roles.includes(req.session.role)) {
        res.status(403).json({
          ok: false,
          error: `Access denied for role "${req.session.role}". Sign out and sign in with an authorized account.`,
        });
        return;
      }
      next();
    };
  }

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'culture-cafe-loyalty', timezone: 'Asia/Kolkata' });
  });

  // ============================================================================
  // AUTH ROUTES (ENFORCES ONE ACTIVE LOGIN AT A TIME)
  // ============================================================================
  app.get('/api/auth/status', (_req, res) => {
    res.json({ ok: true, data: store.getAuthStatus() });
  });

  app.get('/api/auth/me', (req: AuthedRequest, res) => {
    if (!req.session) {
      res.status(401).json({ ok: false, error: 'Not authenticated.' });
      return;
    }
    res.json({ ok: true, data: { session: req.session } });
  });

  app.post('/api/auth/logout', (req: AuthedRequest, res) => {
    const result = store.logout(req.bearerToken);
    res.status(result.status).json(result);
  });

  app.post('/api/auth/owner/bootstrap', (req: AuthedRequest, res) => {
    const {
      owner1Name,
      owner1Email,
      owner1Password,
      owner2Name,
      owner2Email,
      owner2Password,
    } = req.body ?? {};
    const result = store.bootstrapOwners({
      existingToken: req.bearerToken,
      owner1Name: String(owner1Name ?? ''),
      owner1Email: String(owner1Email ?? ''),
      owner1Password: String(owner1Password ?? ''),
      owner2Name: owner2Name ? String(owner2Name) : undefined,
      owner2Email: owner2Email ? String(owner2Email) : undefined,
      owner2Password: owner2Password ? String(owner2Password) : undefined,
    });
    res.status(result.status).json(result);
  });

  app.post('/api/auth/owner/login', (req: AuthedRequest, res) => {
    const { email, password } = req.body ?? {};
    const result = store.loginStaffOrOwner({
      existingToken: req.bearerToken,
      expectedRole: 'owner',
      email: String(email ?? ''),
      password: String(password ?? ''),
    });
    res.status(result.status).json(result);
  });

  app.post('/api/auth/cashier/login', (req: AuthedRequest, res) => {
    const { email, password } = req.body ?? {};
    const result = store.loginStaffOrOwner({
      existingToken: req.bearerToken,
      expectedRole: 'cashier',
      email: String(email ?? ''),
      password: String(password ?? ''),
    });
    res.status(result.status).json(result);
  });

  app.post('/api/auth/customer/signup', (req: AuthedRequest, res) => {
    const { name, phone, pin } = req.body ?? {};
    const result = store.signupCustomer({
      existingToken: req.bearerToken,
      name: String(name ?? ''),
      phone: String(phone ?? ''),
      pin: String(pin ?? ''),
    });
    res.status(result.status).json(result);
  });

  app.post('/api/auth/customer/login', (req: AuthedRequest, res) => {
    const { phone, pin } = req.body ?? {};
    const result = store.loginCustomer({
      existingToken: req.bearerToken,
      phone: String(phone ?? ''),
      pin: String(pin ?? ''),
    });
    res.status(result.status).json(result);
  });

  // ============================================================================
  // CUSTOMER ROUTES (CUSTOMER ROLE ONLY)
  // ============================================================================
  app.get('/api/customer/me', requireRoles('customer'), (req: AuthedRequest, res) => {
    const result = store.getCustomerDashboard(req.session!);
    res.status(result.status).json(result);
  });

  app.post('/api/customer/qr', requireRoles('customer'), (req: AuthedRequest, res) => {
    const result = store.mintCustomerQr(req.session!);
    res.status(result.status).json(result);
  });

  // ============================================================================
  // CASHIER & OWNER COUNTER ROUTES
  // ============================================================================
  app.get('/api/cashier/context', requireRoles('cashier', 'owner'), (req: AuthedRequest, res) => {
    const result = store.getCashierContext(req.session!);
    res.status(result.status).json(result);
  });

  app.post('/api/cashier/scan', requireRoles('cashier', 'owner'), (req: AuthedRequest, res) => {
    const { qrToken } = req.body ?? {};
    const result = store.scanCustomerQr(req.session!, String(qrToken ?? ''));
    res.status(result.status).json(result);
  });

  app.post('/api/cashier/stamp', requireRoles('cashier', 'owner'), (req: AuthedRequest, res) => {
    const { customerId, billAmount } = req.body ?? {};
    const result = store.addStampAtCounter(req.session!, String(customerId ?? ''), Number(billAmount));
    res.status(result.status).json(result);
  });

  app.post('/api/cashier/redeem', requireRoles('cashier', 'owner'), (req: AuthedRequest, res) => {
    const { rewardId } = req.body ?? {};
    const result = store.redeemRewardAtCounter(req.session!, String(rewardId ?? ''));
    res.status(result.status).json(result);
  });

  app.post(
    '/api/cashier/stamps/:id/use',
    requireRoles('cashier', 'owner'),
    (req: AuthedRequest, res) => {
      const { reason } = req.body ?? {};
      const result = store.useStampAtCounter(
        req.session!,
        req.params.id,
        typeof reason === 'string' ? reason : ''
      );
      res.status(result.status).json(result);
    }
  );

  app.post(
    '/api/cashier/customers/:id/claim-reward',
    requireRoles('cashier', 'owner'),
    (req: AuthedRequest, res) => {
      const result = store.claimRewardFromStampsAtCounter(req.session!, req.params.id);
      res.status(result.status).json(result);
    }
  );

  // ============================================================================
  // OWNER DASHBOARD ROUTES (OWNER ROLE ONLY)
  // ============================================================================
  app.get('/api/owner/dashboard', requireRoles('owner'), (req: AuthedRequest, res) => {
    const result = store.getOwnerDashboard(req.session!);
    res.status(result.status).json(result);
  });

  app.post('/api/owner/rewards', requireRoles('owner'), (req: AuthedRequest, res) => {
    const { name, description, weight } = req.body ?? {};
    const result = store.addRewardPoolItem(
      req.session!,
      String(name ?? ''),
      String(description ?? ''),
      Number(weight)
    );
    res.status(result.status).json(result);
  });

  app.patch('/api/owner/rewards/:id', requireRoles('owner'), (req: AuthedRequest, res) => {
    const result = store.updateRewardPoolItem(req.session!, req.params.id, req.body ?? {});
    res.status(result.status).json(result);
  });

  app.post('/api/owner/offers', requireRoles('owner'), (req: AuthedRequest, res) => {
    const { title, description, startDate, endDate } = req.body ?? {};
    const result = store.addOffer(req.session!, {
      title: String(title ?? ''),
      description: String(description ?? ''),
      startDate: String(startDate ?? ''),
      endDate: String(endDate ?? ''),
    });
    res.status(result.status).json(result);
  });

  app.patch('/api/owner/offers/:id', requireRoles('owner'), (req: AuthedRequest, res) => {
    const result = store.updateOffer(req.session!, req.params.id, req.body ?? {});
    res.status(result.status).json(result);
  });

  app.delete('/api/owner/offers/:id', requireRoles('owner'), (req: AuthedRequest, res) => {
    const result = store.deleteOffer(req.session!, req.params.id);
    res.status(result.status).json(result);
  });

  app.post('/api/owner/staff', requireRoles('owner'), (req: AuthedRequest, res) => {
    const { name, email, password, role } = req.body ?? {};
    const result = store.createStaffOrOwner(req.session!, {
      name: String(name ?? ''),
      email: String(email ?? ''),
      password: String(password ?? ''),
      role: role === 'owner' ? 'owner' : 'cashier',
    });
    res.status(result.status).json(result);
  });

  app.patch('/api/owner/staff/:id', requireRoles('owner'), (req: AuthedRequest, res) => {
    const result = store.updateStaffMember(req.session!, req.params.id, req.body ?? {});
    res.status(result.status).json(result);
  });

  app.post('/api/owner/stamps/:id/use', requireRoles('owner'), (req: AuthedRequest, res) => {
    const { reason } = req.body ?? {};
    const result = store.useStampAtCounter(
      req.session!,
      req.params.id,
      typeof reason === 'string' ? reason : 'Used & removed by owner'
    );
    res.status(result.status).json(result);
  });

  app.post('/api/owner/stamps/:id/void', requireRoles('owner'), (req: AuthedRequest, res) => {
    const { reason } = req.body ?? {};
    const result = store.voidStampByOwner(req.session!, req.params.id, String(reason ?? ''));
    res.status(result.status).json(result);
  });

  app.post('/api/owner/rewards/:id/cancel', requireRoles('owner'), (req: AuthedRequest, res) => {
    const { reason } = req.body ?? {};
    const result = store.cancelRewardByOwner(req.session!, req.params.id, String(reason ?? ''));
    res.status(result.status).json(result);
  });

  app.patch('/api/owner/settings', requireRoles('owner'), (req: AuthedRequest, res) => {
    const result = store.updateSettings(req.session!, req.body ?? {});
    res.status(result.status).json(result);
  });

  app.post('/api/owner/reset-sample-data', requireRoles('owner'), (req: AuthedRequest, res) => {
    const result = store.clearSampleDataForLiveCafe(req.session!);
    res.status(result.status).json(result);
  });

  return app;
}

async function startServer() {
  const PORT = Number(process.env.PORT || 3000);
  const storePath = path.resolve(__dirname, 'data', 'cafe-store.json');
  const store = new CafeServerStore(storePath);
  const app = createApp(store);

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build artifacts not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Culture Cafe server running on http://0.0.0.0:${PORT}`);
  });
}

// Only start listening when executed directly (not imported in unit tests)
const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isDirectRun) {
  void startServer();
}
