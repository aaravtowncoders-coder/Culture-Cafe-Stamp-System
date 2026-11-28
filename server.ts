import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import {
  getGoogleClientId,
  verifyGoogleIdToken,
  type GoogleTokenVerifier,
} from './src/server/googleAuth.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ============================================================================
// Store Selection: Use MySQL if MYSQL_HOST is set, otherwise fall back to JSON
// ============================================================================
type StoreType = import('./src/server/store.ts').CafeServerStore | import('./src/server/mysqlStore.ts').MysqlCafeServerStore;

async function createStore(): Promise<StoreType> {
  if (
    process.env.MYSQL_HOST ||
    process.env.MYSQLHOST ||
    process.env.MYSQL_URL ||
    process.env.DATABASE_URL ||
    process.env.USE_MYSQL === 'true'
  ) {
    const { MysqlCafeServerStore } = await import('./src/server/mysqlStore.ts');
    const store = new MysqlCafeServerStore();
    await store.waitReady();
    console.log('✅ Connected to MySQL database');
    return store;
  } else {
    const { CafeServerStore } = await import('./src/server/store.ts');
    const storePath = path.resolve(__dirname, 'data', 'cafe-store.json');
    console.log('📁 Using JSON file store at', storePath);
    return new CafeServerStore(storePath);
  }
}

// ============================================================================
// Types
// ============================================================================
interface ActiveSession {
  token: string;
  role: string;
  userId: string;
  name: string;
  identifier: string;
  createdAt: string;
}

interface AuthedRequest extends Request {
  session?: ActiveSession;
  bearerToken?: string;
}

type SessionRole = 'customer' | 'cashier' | 'owner';

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  return token.length > 0 ? token : null;
}

export interface CreateAppOptions {
  verifyGoogleToken?: GoogleTokenVerifier;
  googleClientId?: string | null;
}

export function createApp(store: StoreType, options?: CreateAppOptions) {
  const app = express();
  // Trust first reverse proxy (Railway, Render, Nginx, Cloudflare) for accurate rate limiting
  app.set('trust proxy', 1);

  // ========================================================================
  // SECURITY MIDDLEWARE
  // ========================================================================

  // 1. Helmet — sets secure HTTP headers (X-Content-Type-Options, X-Frame-Options, etc.)
  // crossOriginOpenerPolicy uses 'same-origin-allow-popups' so Google Sign-In popups work cleanly.
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'", "https://accounts.google.com"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", "https://accounts.google.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
        frameSrc: ["'self'", "https://accounts.google.com"],
        imgSrc: ["'self'", "data:", "blob:", "https://lh3.googleusercontent.com"],
        connectSrc: ["'self'", "ws:", "wss:", "https://accounts.google.com", "https://oauth2.googleapis.com"],
      },
    },
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  }));

  // 2. Rate limiter — prevents brute-force on login/signup endpoints
  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,  // 15-minute window
    max: 20,                    // Max 20 auth attempts per IP per window
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, error: 'Too many login attempts. Please wait 15 minutes.' },
  });

  // General API rate limiter (100 requests per minute per IP)
  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 100,
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, error: 'Too many requests. Please slow down.' },
  });

  // 3. Body size limit (prevents payload DoS)
  app.use(express.json({ limit: '50kb' }));

  // 4. Disable X-Powered-By header (already done by helmet, but explicit)
  app.disable('x-powered-by');

  // 5. Apply general rate limiter to all API routes
  app.use('/api', apiLimiter);

  // 6. No-cache for API responses
  app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  // 7. Apply strict rate limiter to auth endpoints
  app.use('/api/auth', authLimiter);

  // Attach parsed bearer token if present
  app.use((req: AuthedRequest, _res: Response, next: NextFunction) => {
    const tok = extractBearerToken(req);
    if (tok) {
      // Validate token format (must be 64 hex chars from crypto.randomBytes(32))
      if (!/^[a-f0-9]{64}$/.test(tok)) {
        next();
        return;
      }
      req.bearerToken = tok;
      const sess = store.getSession(tok);
      if (sess) req.session = sess as AuthedRequest['session'];
    }
    next();
  });

  function requireRoles(...roles: SessionRole[]) {
    return (req: AuthedRequest, res: Response, next: NextFunction) => {
      if (!req.session) {
        res.status(401).json({ ok: false, error: 'Authentication required. Please sign in.' });
        return;
      }
      if (!roles.includes(req.session.role as SessionRole)) {
        res.status(403).json({
          ok: false,
          error: `Access denied for role "${req.session.role}". Sign out and sign in with an authorized account.`,
        });
        return;
      }
      next();
    };
  }

  // ========================================================================
  // INPUT VALIDATION MIDDLEWARE
  // ========================================================================

  /** Sanitize string inputs — strip control chars, limit length */
  function sanitizeInput(val: unknown, maxLen = 255): string {
    if (typeof val !== 'string') return '';
    // Remove control characters except basic whitespace
    return val.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim().slice(0, maxLen);
  }

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'culture-cafe-loyalty', timezone: 'Asia/Kolkata' });
  });

  // ============================================================================
  // AUTH ROUTES (ENFORCES ONE ACTIVE LOGIN AT A TIME)
  // ============================================================================
  app.get('/api/auth/status', (_req, res) => {
    const status = store.getAuthStatus();
    if (options && 'googleClientId' in options) {
      res.json({ ok: true, data: { ...status, googleClientId: options.googleClientId ?? null } });
      return;
    }
    res.json({ ok: true, data: status });
  });

  app.post('/api/auth/google', async (req: AuthedRequest, res) => {
    try {
      const { idToken, role, mode } = req.body ?? {};
      const validRole: SessionRole | null =
        role === 'customer' || role === 'cashier' || role === 'owner' ? role : null;
      if (!validRole) {
        res.status(400).json({ ok: false, error: 'Invalid portal role for Google Sign-In.' });
        return;
      }

      const validMode: 'login' | 'signup' | 'bootstrap' =
        mode === 'signup' || mode === 'bootstrap' ? mode : 'login';

      const clientId =
        options && 'googleClientId' in options
          ? options.googleClientId ?? null
          : getGoogleClientId();
      if (!clientId) {
        res.status(503).json({
          ok: false,
          error: 'Google Sign-In is not configured yet. Set GOOGLE_CLIENT_ID in server environment variables.',
        });
        return;
      }

      if (typeof idToken !== 'string' || idToken.trim().length < 20 || idToken.length > 4096) {
        res.status(400).json({ ok: false, error: 'Missing or invalid Google ID token.' });
        return;
      }

      const verifier = options?.verifyGoogleToken ?? verifyGoogleIdToken;
      let googleUser;
      try {
        googleUser = await verifier(idToken.trim(), clientId);
      } catch (err: any) {
        res.status(401).json({ ok: false, error: err?.message || 'Google token verification failed.' });
        return;
      }

      const result = store.loginWithGoogle({
        existingToken: req.bearerToken,
        role: validRole,
        mode: validMode,
        googleUser,
      });
      res.status(result.status).json(result);
    } catch (err: any) {
      console.error('Google auth error:', err?.message ?? err);
      res.status(500).json({ ok: false, error: 'Unable to complete Google sign-in right now.' });
    }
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
      owner1Name, owner1Email, owner1Password,
      owner2Name, owner2Email, owner2Password,
    } = req.body ?? {};
    const result = store.bootstrapOwners({
      existingToken: req.bearerToken,
      owner1Name: sanitizeInput(owner1Name, 80),
      owner1Email: sanitizeInput(owner1Email, 255),
      owner1Password: String(owner1Password ?? ''),
      owner2Name: owner2Name ? sanitizeInput(owner2Name, 80) : undefined,
      owner2Email: owner2Email ? sanitizeInput(owner2Email, 255) : undefined,
      owner2Password: owner2Password ? String(owner2Password) : undefined,
    });
    res.status(result.status).json(result);
  });

  app.post('/api/auth/owner/login', (req: AuthedRequest, res) => {
    const { email, password } = req.body ?? {};
    const result = store.loginStaffOrOwner({
      existingToken: req.bearerToken,
      expectedRole: 'owner',
      email: sanitizeInput(email, 255),
      password: String(password ?? ''),
    });
    res.status(result.status).json(result);
  });

  app.post('/api/auth/cashier/login', (req: AuthedRequest, res) => {
    const { email, password } = req.body ?? {};
    const result = store.loginStaffOrOwner({
      existingToken: req.bearerToken,
      expectedRole: 'cashier',
      email: sanitizeInput(email, 255),
      password: String(password ?? ''),
    });
    res.status(result.status).json(result);
  });

  app.post('/api/auth/customer/signup', (req: AuthedRequest, res) => {
    const { name, phone, pin } = req.body ?? {};
    const result = store.signupCustomer({
      existingToken: req.bearerToken,
      name: sanitizeInput(name, 80),
      phone: sanitizeInput(phone, 10),
      pin: sanitizeInput(pin, 4),
    });
    res.status(result.status).json(result);
  });

  app.post('/api/auth/customer/login', (req: AuthedRequest, res) => {
    const { phone, pin } = req.body ?? {};
    const result = store.loginCustomer({
      existingToken: req.bearerToken,
      phone: sanitizeInput(phone, 10),
      pin: sanitizeInput(pin, 4),
    });
    res.status(result.status).json(result);
  });

  // ============================================================================
  // CUSTOMER ROUTES (CUSTOMER ROLE ONLY)
  // ============================================================================
  app.get('/api/customer/me', requireRoles('customer'), (req: AuthedRequest, res) => {
    const result = store.getCustomerDashboard(req.session! as any);
    res.status(result.status).json(result);
  });

  app.post('/api/customer/qr', requireRoles('customer'), (req: AuthedRequest, res) => {
    const result = store.mintCustomerQr(req.session! as any);
    res.status(result.status).json(result);
  });

  // ============================================================================
  // CASHIER & OWNER COUNTER ROUTES
  // ============================================================================
  app.get('/api/cashier/context', requireRoles('cashier', 'owner'), (req: AuthedRequest, res) => {
    const result = store.getCashierContext(req.session! as any);
    res.status(result.status).json(result);
  });

  app.post('/api/cashier/scan', requireRoles('cashier', 'owner'), (req: AuthedRequest, res) => {
    const { qrToken } = req.body ?? {};
    const result = store.scanCustomerQr(req.session! as any, sanitizeInput(qrToken, 500));
    res.status(result.status).json(result);
  });

  app.post('/api/cashier/stamp', requireRoles('cashier', 'owner'), (req: AuthedRequest, res) => {
    const { customerId, billAmount } = req.body ?? {};
    // Validate billAmount is a finite positive number
    const amount = Number(billAmount);
    if (!Number.isFinite(amount) || amount < 0 || amount > 1000000) {
      res.status(400).json({ ok: false, error: 'Invalid bill amount.' });
      return;
    }
    const result = store.addStampAtCounter(req.session! as any, sanitizeInput(customerId, 64), amount);
    res.status(result.status).json(result);
  });

  app.post('/api/cashier/redeem', requireRoles('cashier', 'owner'), (req: AuthedRequest, res) => {
    const { rewardId } = req.body ?? {};
    const result = store.redeemRewardAtCounter(req.session! as any, sanitizeInput(rewardId, 64));
    res.status(result.status).json(result);
  });

  app.post(
    '/api/cashier/stamps/:id/use',
    requireRoles('cashier', 'owner'),
    (req: AuthedRequest, res) => {
      const { reason } = req.body ?? {};
      const result = store.useStampAtCounter(
        req.session! as any,
        sanitizeInput(req.params.id, 64),
        typeof reason === 'string' ? sanitizeInput(reason, 255) : ''
      );
      res.status(result.status).json(result);
    }
  );

  app.post(
    '/api/cashier/customers/:id/claim-reward',
    requireRoles('cashier', 'owner'),
    (req: AuthedRequest, res) => {
      const result = store.claimRewardFromStampsAtCounter(req.session! as any, sanitizeInput(req.params.id, 64));
      res.status(result.status).json(result);
    }
  );

  // ============================================================================
  // OWNER DASHBOARD ROUTES (OWNER ROLE ONLY)
  // ============================================================================
  app.get('/api/owner/dashboard', requireRoles('owner'), (req: AuthedRequest, res) => {
    const result = store.getOwnerDashboard(req.session! as any);
    res.status(result.status).json(result);
  });

  app.post('/api/owner/rewards', requireRoles('owner'), (req: AuthedRequest, res) => {
    const { name, description, weight } = req.body ?? {};
    const result = store.addRewardPoolItem(
      req.session! as any,
      sanitizeInput(name, 100),
      sanitizeInput(description, 240),
      Number(weight)
    );
    res.status(result.status).json(result);
  });

  app.patch('/api/owner/rewards/:id', requireRoles('owner'), (req: AuthedRequest, res) => {
    const result = store.updateRewardPoolItem(req.session! as any, sanitizeInput(req.params.id, 64), req.body ?? {});
    res.status(result.status).json(result);
  });

  app.post('/api/owner/offers', requireRoles('owner'), (req: AuthedRequest, res) => {
    const { title, description, startDate, endDate } = req.body ?? {};
    const result = store.addOffer(req.session! as any, {
      title: sanitizeInput(title, 100),
      description: sanitizeInput(description, 300),
      startDate: sanitizeInput(startDate, 32),
      endDate: sanitizeInput(endDate, 32),
    });
    res.status(result.status).json(result);
  });

  app.patch('/api/owner/offers/:id', requireRoles('owner'), (req: AuthedRequest, res) => {
    const result = store.updateOffer(req.session! as any, sanitizeInput(req.params.id, 64), req.body ?? {});
    res.status(result.status).json(result);
  });

  app.delete('/api/owner/offers/:id', requireRoles('owner'), (req: AuthedRequest, res) => {
    const result = store.deleteOffer(req.session! as any, sanitizeInput(req.params.id, 64));
    res.status(result.status).json(result);
  });

  app.post('/api/owner/staff', requireRoles('owner'), (req: AuthedRequest, res) => {
    const { name, email, password, role } = req.body ?? {};
    const result = store.createStaffOrOwner(req.session! as any, {
      name: sanitizeInput(name, 80),
      email: sanitizeInput(email, 255),
      password: String(password ?? ''),
      role: role === 'owner' ? 'owner' : 'cashier',
    });
    res.status(result.status).json(result);
  });

  app.patch('/api/owner/staff/:id', requireRoles('owner'), (req: AuthedRequest, res) => {
    const result = store.updateStaffMember(req.session! as any, sanitizeInput(req.params.id, 64), req.body ?? {});
    res.status(result.status).json(result);
  });

  app.post('/api/owner/stamps/:id/use', requireRoles('owner'), (req: AuthedRequest, res) => {
    const { reason } = req.body ?? {};
    const result = store.useStampAtCounter(
      req.session! as any,
      sanitizeInput(req.params.id, 64),
      typeof reason === 'string' ? sanitizeInput(reason, 255) : 'Used & removed by owner'
    );
    res.status(result.status).json(result);
  });

  app.post('/api/owner/stamps/:id/void', requireRoles('owner'), (req: AuthedRequest, res) => {
    const { reason } = req.body ?? {};
    const result = store.voidStampByOwner(req.session! as any, sanitizeInput(req.params.id, 64), sanitizeInput(reason, 255));
    res.status(result.status).json(result);
  });

  app.post('/api/owner/rewards/:id/cancel', requireRoles('owner'), (req: AuthedRequest, res) => {
    const { reason } = req.body ?? {};
    const result = store.cancelRewardByOwner(req.session! as any, sanitizeInput(req.params.id, 64), sanitizeInput(reason, 255));
    res.status(result.status).json(result);
  });

  app.patch('/api/owner/settings', requireRoles('owner'), (req: AuthedRequest, res) => {
    const result = store.updateSettings(req.session! as any, req.body ?? {});
    res.status(result.status).json(result);
  });

  app.post('/api/owner/reset-sample-data', requireRoles('owner'), (req: AuthedRequest, res) => {
    const result = store.clearSampleDataForLiveCafe(req.session! as any);
    res.status(result.status).json(result);
  });

  // ========================================================================
  // GLOBAL ERROR HANDLER (never leak stack traces)
  // ========================================================================
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Unhandled error:', err.message);
    res.status(500).json({ ok: false, error: 'An internal server error occurred.' });
  });

  return app;
}

async function startServer() {
  const PORT = Number(process.env.PORT || 3000);
  const store = await createStore();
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
    // Serve static files with security headers and caching
    app.use(express.static(distDir, {
      maxAge: '1d',
      setHeaders: (res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
      },
    }));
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
