/**
 * MySQL-backed CafeServerStore — drop-in replacement for the JSON file store.
 *
 * Uses mysql2/promise connection pool. All data is persisted to MySQL instead
 * of a local JSON file. The in-memory session map is kept for fast lookups
 * (sessions are ephemeral and don't need DB persistence for a single-server setup).
 */
import mysql, { type Pool, type PoolOptions, type RowDataPacket } from 'mysql2/promise';
import {
  type AuditLog,
  type CafeSettings,
  type Customer,
  type CustomerReward,
  type LoyaltyState,
  type Offer,
  type RewardPoolItem,
  type StaffMember,
  type StaffRole,
  type Stamp,
  calculateIstEndOfDayExpiry,
  cancelUnredeemedReward,
  consumeStampsForReward,
  getActiveCustomerStamps,
  getEffectiveRewardStatus,
  isValidIndianPhone,
  isValidPin,
  processCashierAddStamp,
  redeemCustomerReward,
  useActiveStamp,
  voidActiveStamp,
} from '../utils/loyaltyRules.ts';
import { createInitialSeedState } from '../utils/seedData.ts';
import { CULTURE_CAFE_THEME } from '../theme.ts';
import {
  generateSessionToken,
  hashSecret,
  signServerQrToken,
  verifySecret,
  verifyServerQrToken,
} from './authCrypto.ts';
import {
  authenticateGoogleUser,
  getGoogleClientId,
  type VerifiedGoogleUser,
} from './googleAuth.ts';
import type { ActiveSession, PublicCustomer, PublicStaffMember, ServerStaffRecord, SessionRole, StoreResult } from './store.ts';

// Re-export types used by server.ts
export type { ActiveSession, PublicCustomer, PublicStaffMember, SessionRole, StoreResult };

const MAX_OWNERS = 2;
const MAX_CASHIERS = CULTURE_CAFE_THEME.defaults.maxStaffAccounts;
const MAX_AUTH_FAILURES = CULTURE_CAFE_THEME.defaults.maxPinAttempts;
const LOCKOUT_MINUTES = CULTURE_CAFE_THEME.defaults.pinLockoutMinutes;

function toMysqlDate(iso?: string | Date | null): Date {
  if (iso instanceof Date) return Number.isNaN(iso.getTime()) ? new Date() : iso;
  if (typeof iso === 'string' && iso.trim()) {
    const parsed = new Date(iso);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

function isValidPassword(password: string): boolean {
  return typeof password === 'string' && password.length >= 6 && password.length <= 128;
}

function sanitizeStaff(s: ServerStaffRecord): PublicStaffMember {
  return {
    id: s.id,
    cafeId: s.cafeId,
    name: s.name,
    email: s.email,
    role: s.role,
    isActive: s.isActive,
    createdAt: s.createdAt,
    envManaged: s.envManaged,
  };
}

function sanitizeCustomer(c: Customer): PublicCustomer {
  return {
    id: c.id,
    cafeId: c.cafeId,
    name: c.name,
    phone: c.phone,
    email: c.email,
    createdAt: c.createdAt,
  };
}

/**
 * MySQL-backed store. Loads all data into memory on init (like the JSON store),
 * but writes every mutation to MySQL as the source of truth.
 *
 * This keeps the existing business logic 100% unchanged while giving you a real
 * database backend. For higher-scale production, individual queries can replace
 * the full-load pattern.
 */
export class MysqlCafeServerStore {
  private pool: Pool;
  private state!: {
    settings: CafeSettings;
    customers: Customer[];
    staff: ServerStaffRecord[];
    stamps: Stamp[];
    rewardPool: RewardPoolItem[];
    customerRewards: CustomerReward[];
    offers: Offer[];
    auditLog: AuditLog[];
    bootstrapClaimed: boolean;
  };
  private sessions = new Map<string, ActiveSession>();
  private ready: Promise<void>;

  private dbConfig?: PoolOptions;

  constructor(poolOpts?: PoolOptions) {
    const rawUrl = (process.env.MYSQL_URL || process.env.DATABASE_URL || '').trim();
    let host = process.env.MYSQL_HOST || process.env.MYSQLHOST || 'localhost';
    let port = Number(process.env.MYSQL_PORT || process.env.MYSQLPORT) || 3306;
    let user = process.env.MYSQL_USER || process.env.MYSQLUSER || 'root';
    let password = process.env.MYSQL_PASSWORD ?? process.env.MYSQLPASSWORD ?? '';
    let database = process.env.MYSQL_DATABASE || process.env.MYSQLDATABASE || 'culture_cafe';
    let urlSslParam = '';

    if (rawUrl.startsWith('mysql://') || rawUrl.startsWith('mysql2://')) {
      const parsed = new URL(rawUrl);
      if (parsed.hostname) host = parsed.hostname;
      if (parsed.port) port = Number(parsed.port) || 3306;
      if (parsed.username) user = decodeURIComponent(parsed.username);
      if (parsed.password) password = decodeURIComponent(parsed.password);
      const pathDb = parsed.pathname.replace(/^\//, '');
      if (pathDb) database = decodeURIComponent(pathDb);
      urlSslParam = (parsed.searchParams.get('ssl-mode') || parsed.searchParams.get('ssl') || '').toLowerCase();
    }

    const sslEnv = (process.env.MYSQL_SSL || '').trim().toLowerCase();
    const ssl =
      sslEnv === 'no-verify' || sslEnv === 'skip-verify'
        ? { minVersion: 'TLSv1.2', rejectUnauthorized: false }
        : sslEnv === 'true' || sslEnv === 'required' || ['required', 'true', 'verify_ca', 'verify_identity'].includes(urlSslParam)
          ? { minVersion: 'TLSv1.2', rejectUnauthorized: true }
          : undefined;

    this.dbConfig = poolOpts ?? {
      host,
      port,
      user,
      password,
      database,
      ssl,
      waitForConnections: true,
      connectionLimit: 10,
      charset: 'utf8mb4',
    };
    this.pool = mysql.createPool(this.dbConfig);
    this.ready = this.initialize();
  }

  /** Wait for the store to finish loading from MySQL */
  public async waitReady(): Promise<void> {
    await this.ready;
  }

  private async ensureSchema(): Promise<void> {
    const dbName = (this.dbConfig?.database || 'culture_cafe').replace(/[^a-zA-Z0-9_]/g, '');
    try {
      await this.pool.query('SELECT 1');
    } catch (err: any) {
      if (err?.code === 'ER_BAD_DB_ERROR' && this.dbConfig && dbName) {
        const { database: _db, ...serverOpts } = this.dbConfig;
        const bootstrapConn = await mysql.createConnection(serverOpts);
        try {
          await bootstrapConn.query(
            `CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
          );
        } finally {
          await bootstrapConn.end();
        }
      } else {
        throw err;
      }
    }

    const ddlStatements = [
      `CREATE TABLE IF NOT EXISTS settings (
        id VARCHAR(64) PRIMARY KEY,
        cafe_id VARCHAR(64) NOT NULL UNIQUE DEFAULT 'culture-cafe',
        stamps_needed INT NOT NULL DEFAULT 5,
        minimum_spend DECIMAL(10, 2) NOT NULL DEFAULT 100.00,
        stamp_validity_days INT NOT NULL DEFAULT 15,
        reward_validity_days INT NOT NULL DEFAULT 15,
        owner_uid VARCHAR(128) NOT NULL DEFAULT 'culture-cafe-owner',
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB`,
      `CREATE TABLE IF NOT EXISTS staff (
        id VARCHAR(64) PRIMARY KEY,
        cafe_id VARCHAR(64) NOT NULL DEFAULT 'culture-cafe',
        name VARCHAR(80) NOT NULL,
        email VARCHAR(255) NOT NULL UNIQUE,
        role ENUM('cashier', 'owner') NOT NULL,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        password_hash VARCHAR(512) NOT NULL,
        google_sub VARCHAR(255) DEFAULT NULL,
        failed_attempts INT NOT NULL DEFAULT 0,
        locked_until VARCHAR(64) NOT NULL DEFAULT '',
        env_managed BOOLEAN DEFAULT FALSE,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        owner_uid VARCHAR(128) NOT NULL DEFAULT 'culture-cafe-owner',
        INDEX idx_staff_email (email),
        INDEX idx_staff_cafe_role (cafe_id, role)
      ) ENGINE=InnoDB`,
      `CREATE TABLE IF NOT EXISTS customers (
        id VARCHAR(64) PRIMARY KEY,
        cafe_id VARCHAR(64) NOT NULL DEFAULT 'culture-cafe',
        name VARCHAR(80) NOT NULL,
        phone VARCHAR(10) DEFAULT NULL,
        email VARCHAR(255) DEFAULT NULL,
        google_sub VARCHAR(255) DEFAULT NULL,
        pin_hash VARCHAR(512) NOT NULL DEFAULT '',
        failed_attempts INT NOT NULL DEFAULT 0,
        locked_until VARCHAR(64) NOT NULL DEFAULT '',
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        owner_uid VARCHAR(128) NOT NULL DEFAULT 'culture-cafe-owner',
        UNIQUE KEY uq_cafe_phone (cafe_id, phone),
        UNIQUE KEY uq_cafe_customer_email (cafe_id, email),
        UNIQUE KEY uq_cafe_customer_google (cafe_id, google_sub),
        INDEX idx_customers_phone (phone)
      ) ENGINE=InnoDB`,
      `CREATE TABLE IF NOT EXISTS reward_pool (
        id VARCHAR(64) PRIMARY KEY,
        cafe_id VARCHAR(64) NOT NULL DEFAULT 'culture-cafe',
        name VARCHAR(100) NOT NULL,
        description TEXT DEFAULT NULL,
        weight INT NOT NULL DEFAULT 1,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        owner_uid VARCHAR(128) NOT NULL DEFAULT 'culture-cafe-owner',
        INDEX idx_reward_pool_cafe (cafe_id, is_active)
      ) ENGINE=InnoDB`,
      `CREATE TABLE IF NOT EXISTS customer_rewards (
        id VARCHAR(64) PRIMARY KEY,
        cafe_id VARCHAR(64) NOT NULL DEFAULT 'culture-cafe',
        customer_id VARCHAR(64) NOT NULL,
        reward_pool_id VARCHAR(64) NOT NULL,
        reward_name VARCHAR(100) NOT NULL,
        status ENUM('unlocked', 'redeemed', 'expired', 'cancelled') NOT NULL,
        unlocked_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        expires_at DATETIME NOT NULL,
        redeemed_at VARCHAR(64) NOT NULL DEFAULT '',
        owner_uid VARCHAR(128) NOT NULL DEFAULT 'culture-cafe-owner',
        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE,
        FOREIGN KEY (reward_pool_id) REFERENCES reward_pool(id),
        INDEX idx_cr_customer_status (customer_id, status, expires_at)
      ) ENGINE=InnoDB`,
      `CREATE TABLE IF NOT EXISTS stamps (
        id VARCHAR(64) PRIMARY KEY,
        cafe_id VARCHAR(64) NOT NULL DEFAULT 'culture-cafe',
        customer_id VARCHAR(64) NOT NULL,
        staff_id VARCHAR(64) NOT NULL DEFAULT 'system-welcome',
        staff_name VARCHAR(80) NOT NULL DEFAULT '',
        bill_amount DECIMAL(10, 2) NOT NULL DEFAULT 0,
        is_welcome BOOLEAN NOT NULL DEFAULT FALSE,
        earned_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        expires_at DATETIME NOT NULL,
        status ENUM('active', 'used', 'voided') NOT NULL DEFAULT 'active',
        reward_id VARCHAR(64) NOT NULL DEFAULT '',
        used_at VARCHAR(64) DEFAULT NULL,
        used_by VARCHAR(80) DEFAULT NULL,
        used_reason VARCHAR(255) DEFAULT NULL,
        owner_uid VARCHAR(128) NOT NULL DEFAULT 'culture-cafe-owner',
        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE,
        INDEX idx_stamps_customer_status (customer_id, status, expires_at)
      ) ENGINE=InnoDB`,
      `CREATE TABLE IF NOT EXISTS offers (
        id VARCHAR(64) PRIMARY KEY,
        cafe_id VARCHAR(64) NOT NULL DEFAULT 'culture-cafe',
        title VARCHAR(100) NOT NULL,
        description VARCHAR(300) NOT NULL,
        start_date VARCHAR(32) NOT NULL,
        end_date VARCHAR(32) NOT NULL,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        owner_uid VARCHAR(128) NOT NULL DEFAULT 'culture-cafe-owner',
        INDEX idx_offers_cafe (cafe_id, is_active)
      ) ENGINE=InnoDB`,
      `CREATE TABLE IF NOT EXISTS audit_log (
        id VARCHAR(64) PRIMARY KEY,
        cafe_id VARCHAR(64) NOT NULL DEFAULT 'culture-cafe',
        actor_id VARCHAR(64) NOT NULL,
        actor_role VARCHAR(32) NOT NULL,
        action VARCHAR(100) NOT NULL,
        target_id VARCHAR(64) DEFAULT NULL,
        details TEXT DEFAULT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        owner_uid VARCHAR(128) NOT NULL DEFAULT 'culture-cafe-owner',
        INDEX idx_audit_cafe (cafe_id, created_at DESC)
      ) ENGINE=InnoDB`,
    ];

    for (const sql of ddlStatements) {
      await this.pool.query(sql);
    }

    // Safe idempotent migrations for pre-existing tables created before Google Sign-In columns
    await this.ensureColumn('staff', 'google_sub', 'VARCHAR(255) DEFAULT NULL');
    await this.ensureColumn('customers', 'email', 'VARCHAR(255) DEFAULT NULL');
    await this.ensureColumn('customers', 'google_sub', 'VARCHAR(255) DEFAULT NULL');
    await this.pool.query('ALTER TABLE customers MODIFY COLUMN phone VARCHAR(10) DEFAULT NULL');
    await this.ensureIndex('customers', 'uq_cafe_customer_email', 'UNIQUE KEY uq_cafe_customer_email (cafe_id, email)');
    await this.ensureIndex('customers', 'uq_cafe_customer_google', 'UNIQUE KEY uq_cafe_customer_google (cafe_id, google_sub)');
  }

  private async ensureColumn(table: string, column: string, definition: string): Promise<void> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
      [table, column]
    );
    if (Number(rows[0]?.cnt ?? 0) === 0) {
      await this.pool.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
    }
  }

  private async ensureIndex(table: string, indexName: string, indexSql: string): Promise<void> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.STATISTICS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?`,
      [table, indexName]
    );
    if (Number(rows[0]?.cnt ?? 0) === 0) {
      await this.pool.query(`ALTER TABLE \`${table}\` ADD ${indexSql}`);
    }
  }

  private async initialize(): Promise<void> {
    await this.ensureSchema();
    // Load all tables into memory
    const [settingsRows] = await this.pool.query<RowDataPacket[]>('SELECT * FROM settings LIMIT 1');
    const [staffRows] = await this.pool.query<RowDataPacket[]>('SELECT * FROM staff');
    const [customerRows] = await this.pool.query<RowDataPacket[]>('SELECT * FROM customers');
    const [stampRows] = await this.pool.query<RowDataPacket[]>('SELECT * FROM stamps ORDER BY earned_at DESC');
    const [rewardPoolRows] = await this.pool.query<RowDataPacket[]>('SELECT * FROM reward_pool');
    const [customerRewardRows] = await this.pool.query<RowDataPacket[]>('SELECT * FROM customer_rewards');
    const [offerRows] = await this.pool.query<RowDataPacket[]>('SELECT * FROM offers');
    const [auditRows] = await this.pool.query<RowDataPacket[]>('SELECT * FROM audit_log ORDER BY created_at DESC LIMIT 500');

    const hasData = settingsRows.length > 0;

    if (hasData) {
      const s = settingsRows[0];
      this.state = {
        settings: {
          cafeId: s.cafe_id,
          stampsNeeded: s.stamps_needed,
          minimumSpend: Number(s.minimum_spend),
          stampValidityDays: s.stamp_validity_days,
          rewardValidityDays: s.reward_validity_days,
          ownerUid: s.owner_uid,
          updatedAt: new Date(s.updated_at).toISOString(),
        },
        staff: staffRows.map(this.mapStaffRow),
        customers: customerRows.map(this.mapCustomerRow),
        stamps: stampRows.map(this.mapStampRow),
        rewardPool: rewardPoolRows.map(this.mapRewardPoolRow),
        customerRewards: customerRewardRows.map(this.mapCustomerRewardRow),
        offers: offerRows.map(this.mapOfferRow),
        auditLog: auditRows.map(this.mapAuditRow),
        bootstrapClaimed: staffRows.some((r: RowDataPacket) => r.role === 'owner'),
      };
    } else {
      // Seed with default data
      const seed: LoyaltyState = createInitialSeedState();
      this.state = {
        settings: seed.settings,
        customers: seed.customers,
        staff: [],
        stamps: seed.stamps,
        rewardPool: seed.rewardPool,
        customerRewards: seed.customerRewards,
        offers: seed.offers,
        auditLog: seed.auditLog,
        bootstrapClaimed: false,
      };
      await this.seedDatabase(seed);
    }

    this.syncEnvOwners();
  }

  // ── Row Mappers ──────────────────────────────────────────────────────────
  private mapStaffRow(r: RowDataPacket): ServerStaffRecord {
    return {
      id: r.id,
      cafeId: r.cafe_id,
      name: r.name,
      email: r.email,
      role: r.role as StaffRole,
      isActive: Boolean(r.is_active),
      passwordHash: r.password_hash,
      googleSub: r.google_sub || undefined,
      failedAttempts: r.failed_attempts,
      lockedUntil: r.locked_until || '',
      envManaged: Boolean(r.env_managed),
      createdAt: new Date(r.created_at).toISOString(),
      ownerUid: r.owner_uid,
    };
  }

  private mapCustomerRow(r: RowDataPacket): Customer {
    return {
      id: r.id,
      cafeId: r.cafe_id,
      name: r.name,
      phone: r.phone || '',
      email: r.email || undefined,
      googleSub: r.google_sub || undefined,
      pinHash: r.pin_hash || '',
      failedAttempts: r.failed_attempts,
      lockedUntil: r.locked_until || '',
      createdAt: new Date(r.created_at).toISOString(),
      ownerUid: r.owner_uid,
    };
  }

  private mapStampRow(r: RowDataPacket): Stamp {
    return {
      id: r.id,
      cafeId: r.cafe_id,
      customerId: r.customer_id,
      staffId: r.staff_id,
      staffName: r.staff_name || '',
      billAmount: Number(r.bill_amount),
      isWelcome: Boolean(r.is_welcome),
      earnedAt: new Date(r.earned_at).toISOString(),
      expiresAt: new Date(r.expires_at).toISOString(),
      status: r.status as Stamp['status'],
      rewardId: r.reward_id || '',
      usedAt: r.used_at || undefined,
      usedBy: r.used_by || undefined,
      usedReason: r.used_reason || undefined,
      ownerUid: r.owner_uid,
    };
  }

  private mapRewardPoolRow(r: RowDataPacket): RewardPoolItem {
    return {
      id: r.id,
      cafeId: r.cafe_id,
      name: r.name,
      description: r.description || '',
      weight: r.weight,
      isActive: Boolean(r.is_active),
      createdAt: new Date(r.created_at).toISOString(),
      ownerUid: r.owner_uid,
    };
  }

  private mapCustomerRewardRow(r: RowDataPacket): CustomerReward {
    return {
      id: r.id,
      cafeId: r.cafe_id,
      customerId: r.customer_id,
      rewardPoolId: r.reward_pool_id,
      rewardName: r.reward_name,
      status: r.status as CustomerReward['status'],
      unlockedAt: new Date(r.unlocked_at).toISOString(),
      expiresAt: new Date(r.expires_at).toISOString(),
      redeemedAt: r.redeemed_at || '',
      ownerUid: r.owner_uid,
    };
  }

  private mapOfferRow(r: RowDataPacket): Offer {
    return {
      id: r.id,
      cafeId: r.cafe_id,
      title: r.title,
      description: r.description,
      startDate: r.start_date,
      endDate: r.end_date,
      isActive: Boolean(r.is_active),
      createdAt: new Date(r.created_at).toISOString(),
      ownerUid: r.owner_uid,
    };
  }

  private mapAuditRow(r: RowDataPacket): AuditLog {
    return {
      id: r.id,
      cafeId: r.cafe_id,
      actorId: r.actor_id,
      actorRole: r.actor_role,
      action: r.action,
      targetId: r.target_id || '',
      details: r.details || '',
      createdAt: new Date(r.created_at).toISOString(),
      ownerUid: r.owner_uid,
    };
  }

  // ── Seed default data into MySQL ─────────────────────────────────────────
  private async seedDatabase(seed: LoyaltyState): Promise<void> {
    const s = seed.settings;
    await this.pool.execute(
      `INSERT INTO settings (id, cafe_id, stamps_needed, minimum_spend, stamp_validity_days, reward_validity_days, owner_uid)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE cafe_id=cafe_id`,
      ['default-settings', s.cafeId, s.stampsNeeded, s.minimumSpend, s.stampValidityDays, s.rewardValidityDays, s.ownerUid]
    );

    for (const c of seed.customers) {
      await this.pool.execute(
        `INSERT IGNORE INTO customers (id, cafe_id, name, phone, email, google_sub, pin_hash, failed_attempts, locked_until, created_at, owner_uid)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [c.id, c.cafeId, c.name, c.phone?.trim() || null, c.email || null, c.googleSub || null, c.pinHash || '', c.failedAttempts, c.lockedUntil || '', toMysqlDate(c.createdAt), c.ownerUid]
      );
    }

    for (const r of seed.rewardPool) {
      await this.pool.execute(
        `INSERT IGNORE INTO reward_pool (id, cafe_id, name, description, weight, is_active, created_at, owner_uid)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [r.id, r.cafeId, r.name, r.description, r.weight, r.isActive, toMysqlDate(r.createdAt), r.ownerUid]
      );
    }

    for (const o of seed.offers) {
      await this.pool.execute(
        `INSERT IGNORE INTO offers (id, cafe_id, title, description, start_date, end_date, is_active, created_at, owner_uid)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [o.id, o.cafeId, o.title, o.description, o.startDate, o.endDate, o.isActive, toMysqlDate(o.createdAt), o.ownerUid]
      );
    }

    for (const st of seed.stamps) {
      await this.pool.execute(
        `INSERT IGNORE INTO stamps (id, cafe_id, customer_id, staff_id, staff_name, bill_amount, is_welcome, earned_at, expires_at, status, reward_id, owner_uid)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [st.id, st.cafeId, st.customerId, st.staffId, st.staffName, st.billAmount, st.isWelcome, toMysqlDate(st.earnedAt), toMysqlDate(st.expiresAt), st.status, st.rewardId, st.ownerUid]
      );
    }

    for (const cr of seed.customerRewards) {
      await this.pool.execute(
        `INSERT IGNORE INTO customer_rewards (id, cafe_id, customer_id, reward_pool_id, reward_name, status, unlocked_at, expires_at, redeemed_at, owner_uid)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [cr.id, cr.cafeId, cr.customerId, cr.rewardPoolId, cr.rewardName, cr.status, toMysqlDate(cr.unlockedAt), toMysqlDate(cr.expiresAt), cr.redeemedAt, cr.ownerUid]
      );
    }

    for (const a of seed.auditLog) {
      await this.pool.execute(
        `INSERT IGNORE INTO audit_log (id, cafe_id, actor_id, actor_role, action, target_id, details, created_at, owner_uid)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [a.id, a.cafeId, a.actorId, a.actorRole, a.action, a.targetId || '', typeof a.details === 'string' ? a.details : JSON.stringify(a.details), toMysqlDate(a.createdAt), a.ownerUid]
      );
    }
  }

  // ── Persist helpers (write individual changes to MySQL) ──────────────────
  private async persistStaff(s: ServerStaffRecord): Promise<void> {
    await this.pool.execute(
      `INSERT INTO staff (id, cafe_id, name, email, role, is_active, password_hash, google_sub, failed_attempts, locked_until, env_managed, created_at, owner_uid)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE name=VALUES(name), email=VALUES(email), role=VALUES(role), is_active=VALUES(is_active),
       password_hash=VALUES(password_hash), google_sub=VALUES(google_sub), failed_attempts=VALUES(failed_attempts), locked_until=VALUES(locked_until), env_managed=VALUES(env_managed)`,
      [s.id, s.cafeId, s.name, s.email, s.role, s.isActive, s.passwordHash, s.googleSub || null, s.failedAttempts, s.lockedUntil || '', s.envManaged || false, toMysqlDate(s.createdAt), s.ownerUid]
    );
  }

  private async persistCustomer(c: Customer): Promise<void> {
    await this.pool.execute(
      `INSERT INTO customers (id, cafe_id, name, phone, email, google_sub, pin_hash, failed_attempts, locked_until, created_at, owner_uid)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE name=VALUES(name), phone=VALUES(phone), email=VALUES(email), google_sub=VALUES(google_sub), pin_hash=VALUES(pin_hash), failed_attempts=VALUES(failed_attempts), locked_until=VALUES(locked_until)`,
      [c.id, c.cafeId, c.name, c.phone?.trim() || null, c.email || null, c.googleSub || null, c.pinHash || '', c.failedAttempts, c.lockedUntil || '', toMysqlDate(c.createdAt), c.ownerUid]
    );
  }

  private async persistStamp(st: Stamp): Promise<void> {
    await this.pool.execute(
      `INSERT INTO stamps (id, cafe_id, customer_id, staff_id, staff_name, bill_amount, is_welcome, earned_at, expires_at, status, reward_id, used_at, used_by, used_reason, owner_uid)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE status=VALUES(status), reward_id=VALUES(reward_id), used_at=VALUES(used_at), used_by=VALUES(used_by), used_reason=VALUES(used_reason)`,
      [st.id, st.cafeId, st.customerId, st.staffId, st.staffName, st.billAmount, st.isWelcome, toMysqlDate(st.earnedAt), toMysqlDate(st.expiresAt), st.status, st.rewardId || '', st.usedAt || null, st.usedBy || null, st.usedReason || null, st.ownerUid]
    );
  }

  private async persistCustomerReward(cr: CustomerReward): Promise<void> {
    await this.pool.execute(
      `INSERT INTO customer_rewards (id, cafe_id, customer_id, reward_pool_id, reward_name, status, unlocked_at, expires_at, redeemed_at, owner_uid)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE status=VALUES(status), redeemed_at=VALUES(redeemed_at)`,
      [cr.id, cr.cafeId, cr.customerId, cr.rewardPoolId, cr.rewardName, cr.status, toMysqlDate(cr.unlockedAt), toMysqlDate(cr.expiresAt), cr.redeemedAt || '', cr.ownerUid]
    );
  }

  private async persistOffer(o: Offer): Promise<void> {
    await this.pool.execute(
      `INSERT INTO offers (id, cafe_id, title, description, start_date, end_date, is_active, created_at, owner_uid)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE title=VALUES(title), description=VALUES(description), start_date=VALUES(start_date), end_date=VALUES(end_date), is_active=VALUES(is_active)`,
      [o.id, o.cafeId, o.title, o.description, o.startDate, o.endDate, o.isActive, toMysqlDate(o.createdAt), o.ownerUid]
    );
  }

  private async persistAudit(a: AuditLog): Promise<void> {
    await this.pool.execute(
      `INSERT IGNORE INTO audit_log (id, cafe_id, actor_id, actor_role, action, target_id, details, created_at, owner_uid)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [a.id, a.cafeId, a.actorId, a.actorRole, a.action, a.targetId || '', typeof a.details === 'string' ? a.details : JSON.stringify(a.details), toMysqlDate(a.createdAt), a.ownerUid]
    );
  }

  private async persistSettings(s: CafeSettings): Promise<void> {
    await this.pool.execute(
      `UPDATE settings SET stamps_needed=?, minimum_spend=?, stamp_validity_days=?, reward_validity_days=?, updated_at=NOW()
       WHERE cafe_id=?`,
      [s.stampsNeeded, s.minimumSpend, s.stampValidityDays, s.rewardValidityDays, s.cafeId]
    );
  }

  private async deleteOfferFromDb(id: string): Promise<void> {
    await this.pool.execute('DELETE FROM offers WHERE id=?', [id]);
  }

  private async deleteCustomersFromDb(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const placeholders = ids.map(() => '?').join(',');
    await this.pool.execute(`DELETE FROM stamps WHERE customer_id IN (${placeholders})`, ids);
    await this.pool.execute(`DELETE FROM customer_rewards WHERE customer_id IN (${placeholders})`, ids);
    await this.pool.execute(`DELETE FROM customers WHERE id IN (${placeholders})`, ids);
  }

  // ── Env-based owner sync ─────────────────────────────────────────────────
  public syncEnvOwners(): void {
    const envPairs = [
      { slot: 1, email: process.env.OWNER_1_EMAIL?.trim().toLowerCase(), password: process.env.OWNER_1_PASSWORD, defaultName: 'Primary Owner' },
      { slot: 2, email: process.env.OWNER_2_EMAIL?.trim().toLowerCase(), password: process.env.OWNER_2_PASSWORD, defaultName: 'Co-Owner' },
    ];

    for (const entry of envPairs) {
      if (!entry.email || !entry.password) continue;
      const existing = this.state.staff.find(
        (s) => s.email.toLowerCase() === entry.email || s.id === `env-owner-${entry.slot}`
      );
      const hashed = hashSecret(entry.password);
      if (existing) {
        existing.email = entry.email!;
        existing.role = 'owner';
        existing.isActive = true;
        existing.passwordHash = hashed;
        existing.envManaged = true;
        void this.persistStaff(existing);
      } else {
        const newOwner: ServerStaffRecord = {
          id: `env-owner-${entry.slot}`,
          cafeId: this.state.settings.cafeId,
          name: entry.defaultName,
          email: entry.email!,
          role: 'owner',
          isActive: true,
          passwordHash: hashed,
          failedAttempts: 0,
          lockedUntil: '',
          createdAt: new Date().toISOString(),
          ownerUid: this.state.settings.ownerUid,
          envManaged: true,
        };
        this.state.staff.push(newOwner);
        void this.persistStaff(newOwner);
      }
      this.state.bootstrapClaimed = true;
    }
  }

  // ════════════════════════════════════════════════════════════════════════════
  // ALL PUBLIC METHODS BELOW ARE IDENTICAL TO CafeServerStore (store.ts)
  // but call MySQL persist helpers instead of JSON file persist.
  // ════════════════════════════════════════════════════════════════════════════

  public isOwnerBootstrapRequired(): boolean {
    return !this.state.staff.some((s) => s.role === 'owner' && s.isActive) && !this.state.bootstrapClaimed;
  }

  public getAuthStatus() {
    return {
      ownerBootstrapRequired: this.isOwnerBootstrapRequired(),
      ownerCount: this.state.staff.filter((s) => s.role === 'owner').length,
      maxOwners: MAX_OWNERS,
      cashierCount: this.state.staff.filter((s) => s.role === 'cashier').length,
      maxCashiers: MAX_CASHIERS,
      cafeName: CULTURE_CAFE_THEME.brand.name,
      googleClientId: getGoogleClientId(),
    };
  }

  public getSession(token?: string | null): ActiveSession | null {
    if (!token) return null;
    return this.sessions.get(token) ?? null;
  }

  private assertNoActiveSession(existingToken?: string | null): StoreResult | null {
    const active = this.getSession(existingToken);
    if (active) {
      return {
        ok: false,
        status: 409,
        error: `Only one login is allowed at a time. You are currently signed in as ${active.role} (${active.name}). Please sign out first.`,
      };
    }
    return null;
  }

  private createSession(role: SessionRole, userId: string, name: string, identifier: string): ActiveSession {
    for (const [tok, sess] of this.sessions.entries()) {
      if (sess.userId === userId && sess.role === role) this.sessions.delete(tok);
    }
    const token = generateSessionToken();
    const session: ActiveSession = { token, role, userId, name, identifier, createdAt: new Date().toISOString() };
    this.sessions.set(token, session);
    return session;
  }

  public logout(token?: string | null): StoreResult<{ loggedOut: boolean }> {
    if (token) this.sessions.delete(token);
    return { ok: true, status: 200, data: { loggedOut: true } };
  }

  public loginWithGoogle(params: {
    existingToken?: string | null;
    role: SessionRole;
    mode?: 'login' | 'signup' | 'bootstrap';
    googleUser: VerifiedGoogleUser;
  }): StoreResult<Record<string, unknown>> {
    return authenticateGoogleUser({
      state: this.state,
      isOwnerBootstrapRequired: () => this.isOwnerBootstrapRequired(),
      existingToken: params.existingToken,
      checkNoActiveSession: (tok) => this.assertNoActiveSession(tok) as { ok: false; status: number; error: string } | null,
      role: params.role,
      mode: params.mode,
      googleUser: params.googleUser,
      createSession: (r, id, name, ident) => this.createSession(r, id, name, ident),
      onPersistCustomer: (c) => { void this.persistCustomer(c); },
      onPersistStaff: (s) => { void this.persistStaff(s); },
      onPersistStamp: (st) => { void this.persistStamp(st); },
      onPersistAudit: (a) => { void this.persistAudit(a); },
    });
  }

  public bootstrapOwners(params: {
    existingToken?: string | null;
    owner1Name: string; owner1Email: string; owner1Password: string;
    owner2Name?: string; owner2Email?: string; owner2Password?: string;
  }): StoreResult<{ session: ActiveSession; owners: PublicStaffMember[] }> {
    const conflict = this.assertNoActiveSession(params.existingToken);
    if (conflict) return conflict as StoreResult<{ session: ActiveSession; owners: PublicStaffMember[] }>;
    if (!this.isOwnerBootstrapRequired()) {
      return { ok: false, status: 403, error: 'Owner setup is already complete. Please sign in with your Owner email and password.' };
    }

    const name1 = params.owner1Name?.trim() ?? '';
    const email1 = params.owner1Email?.trim().toLowerCase() ?? '';
    const pass1 = params.owner1Password ?? '';
    if (!name1 || name1.length > 80) return { ok: false, status: 400, error: 'Please enter Primary Owner name (1-80 characters).' };
    if (!isValidEmail(email1)) return { ok: false, status: 400, error: 'Please enter a valid Primary Owner email address.' };
    if (!isValidPassword(pass1)) return { ok: false, status: 400, error: 'Primary Owner password must be at least 6 characters.' };

    const hasOwner2Input = Boolean(params.owner2Email?.trim() || params.owner2Name?.trim() || params.owner2Password);
    let owner2Record: ServerStaffRecord | null = null;
    const nowIso = new Date().toISOString();

    if (hasOwner2Input) {
      const name2 = params.owner2Name?.trim() ?? '';
      const email2 = params.owner2Email?.trim().toLowerCase() ?? '';
      const pass2 = params.owner2Password ?? '';
      if (!name2 || name2.length > 80) return { ok: false, status: 400, error: 'Please enter Second Owner name (1-80 characters).' };
      if (!isValidEmail(email2)) return { ok: false, status: 400, error: 'Please enter a valid Second Owner email address.' };
      if (email2 === email1) return { ok: false, status: 400, error: 'Owner 1 and Owner 2 must use different email addresses.' };
      if (!isValidPassword(pass2)) return { ok: false, status: 400, error: 'Second Owner password must be at least 6 characters.' };
      owner2Record = {
        id: `owner_${Date.now()}_2`, cafeId: this.state.settings.cafeId, name: name2, email: email2,
        role: 'owner', isActive: true, passwordHash: hashSecret(pass2), failedAttempts: 0, lockedUntil: '',
        createdAt: nowIso, ownerUid: this.state.settings.ownerUid,
      };
    }

    const owner1Record: ServerStaffRecord = {
      id: `owner_${Date.now()}_1`, cafeId: this.state.settings.cafeId, name: name1, email: email1,
      role: 'owner', isActive: true, passwordHash: hashSecret(pass1), failedAttempts: 0, lockedUntil: '',
      createdAt: nowIso, ownerUid: this.state.settings.ownerUid,
    };

    this.state.staff.push(owner1Record);
    if (owner2Record) this.state.staff.push(owner2Record);
    this.state.bootstrapClaimed = true;

    const auditEntry: AuditLog = {
      id: `log_${Date.now()}`, cafeId: this.state.settings.cafeId, actorId: owner1Record.id, actorRole: 'owner',
      action: 'OWNER_ACCOUNTS_INITIALIZED', targetId: owner1Record.id,
      details: owner2Record ? `Initialized 2 Owner accounts: ${owner1Record.name} & ${owner2Record.name}.` : `Initialized Primary Owner account: ${owner1Record.name}.`,
      createdAt: nowIso, ownerUid: this.state.settings.ownerUid,
    };
    this.state.auditLog.unshift(auditEntry);

    // Persist to MySQL
    void this.persistStaff(owner1Record);
    if (owner2Record) void this.persistStaff(owner2Record);
    void this.persistAudit(auditEntry);

    const session = this.createSession('owner', owner1Record.id, owner1Record.name, owner1Record.email);
    const createdOwners = [sanitizeStaff(owner1Record)];
    if (owner2Record) createdOwners.push(sanitizeStaff(owner2Record));
    return { ok: true, status: 201, data: { session, owners: createdOwners } };
  }

  public loginStaffOrOwner(params: {
    existingToken?: string | null; expectedRole: 'owner' | 'cashier';
    email: string; password: string; nowIso?: string;
  }): StoreResult<{ session: ActiveSession; staff: PublicStaffMember }> {
    const conflict = this.assertNoActiveSession(params.existingToken);
    if (conflict) return conflict as StoreResult<{ session: ActiveSession; staff: PublicStaffMember }>;
    const email = params.email?.trim().toLowerCase() ?? '';
    const password = params.password ?? '';
    const nowIso = params.nowIso ?? new Date().toISOString();
    const nowMs = new Date(nowIso).getTime();
    if (!isValidEmail(email) || !password) return { ok: false, status: 400, error: 'Please enter both email address and password.' };
    const member = this.state.staff.find((s) => s.email.toLowerCase() === email);
    if (!member) return { ok: false, status: 401, error: 'Invalid email or password.' };
    if (member.role !== params.expectedRole) {
      return { ok: false, status: 403, error: params.expectedRole === 'owner' ? 'This email belongs to a Cashier account. Please use the Cashier Login screen.' : 'This email belongs to an Owner account. Please use the Owner Login screen.' };
    }
    if (!member.isActive) return { ok: false, status: 403, error: 'This account has been disabled. Please contact a cafe owner.' };
    if (member.lockedUntil) {
      const lockMs = new Date(member.lockedUntil).getTime();
      if (lockMs > nowMs) {
        const minsLeft = Math.max(1, Math.ceil((lockMs - nowMs) / 60000));
        return { ok: false, status: 429, error: `Account locked due to ${MAX_AUTH_FAILURES} failed login attempts. Try again in ${minsLeft} minute${minsLeft === 1 ? '' : 's'}.` };
      }
      member.failedAttempts = 0;
      member.lockedUntil = '';
    }
    if (!verifySecret(password, member.passwordHash)) {
      member.failedAttempts += 1;
      if (member.failedAttempts >= MAX_AUTH_FAILURES) {
        member.lockedUntil = new Date(nowMs + LOCKOUT_MINUTES * 60 * 1000).toISOString();
        void this.persistStaff(member);
        return { ok: false, status: 429, error: `Incorrect password (${MAX_AUTH_FAILURES} of ${MAX_AUTH_FAILURES} attempts). Account locked for ${LOCKOUT_MINUTES} minutes.` };
      }
      void this.persistStaff(member);
      const left = MAX_AUTH_FAILURES - member.failedAttempts;
      return { ok: false, status: 401, error: `Invalid email or password. ${left} attempt${left === 1 ? '' : 's'} remaining before lockout.` };
    }
    member.failedAttempts = 0;
    member.lockedUntil = '';
    void this.persistStaff(member);
    const session = this.createSession(member.role, member.id, member.name, member.email);
    return { ok: true, status: 200, data: { session, staff: sanitizeStaff(member) } };
  }

  public signupCustomer(params: {
    existingToken?: string | null; name: string; phone: string; pin: string; nowIso?: string;
  }): StoreResult<{ session: ActiveSession; customer: PublicCustomer }> {
    const conflict = this.assertNoActiveSession(params.existingToken);
    if (conflict) return conflict as StoreResult<{ session: ActiveSession; customer: PublicCustomer }>;
    const cleanName = params.name?.trim() ?? '';
    const cleanPhone = params.phone?.trim() ?? '';
    const cleanPin = params.pin?.trim() ?? '';
    const nowIso = params.nowIso ?? new Date().toISOString();
    if (!cleanName || cleanName.length > 80) return { ok: false, status: 400, error: 'Please enter your full name (1 to 80 characters).' };
    if (!isValidIndianPhone(cleanPhone)) return { ok: false, status: 400, error: 'Please enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.' };
    if (!isValidPin(cleanPin)) return { ok: false, status: 400, error: 'Please choose a 4-digit numeric PIN.' };
    if (this.state.customers.some((c) => c.phone === cleanPhone)) return { ok: false, status: 409, error: 'An account with this mobile number already exists. Please use Customer Login.' };

    const customerId = `cust_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const customer: Customer = {
      id: customerId, cafeId: this.state.settings.cafeId, name: cleanName, phone: cleanPhone,
      pinHash: hashSecret(cleanPin), failedAttempts: 0, lockedUntil: '', createdAt: nowIso, ownerUid: this.state.settings.ownerUid,
    };
    const welcomeStamp: Stamp = {
      id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      cafeId: this.state.settings.cafeId, customerId, staffId: 'system-welcome', staffName: 'Welcome Bonus',
      billAmount: 0, isWelcome: true, earnedAt: nowIso,
      expiresAt: calculateIstEndOfDayExpiry(nowIso, this.state.settings.stampValidityDays),
      status: 'active', rewardId: '', ownerUid: this.state.settings.ownerUid,
    };
    const auditEntry: AuditLog = {
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      cafeId: this.state.settings.cafeId, actorId: customerId, actorRole: 'customer',
      action: 'CUSTOMER_SIGNUP_WELCOME_STAMP', targetId: welcomeStamp.id,
      details: `New customer ${cleanName} (${cleanPhone}) signed up and received 1 welcome stamp.`,
      createdAt: nowIso, ownerUid: this.state.settings.ownerUid,
    };

    this.state.customers.unshift(customer);
    this.state.stamps.unshift(welcomeStamp);
    this.state.auditLog.unshift(auditEntry);
    void this.persistCustomer(customer);
    void this.persistStamp(welcomeStamp);
    void this.persistAudit(auditEntry);

    const session = this.createSession('customer', customer.id, customer.name, customer.phone);
    return { ok: true, status: 201, data: { session, customer: sanitizeCustomer(customer) } };
  }

  public loginCustomer(params: {
    existingToken?: string | null; phone: string; pin: string; nowIso?: string;
  }): StoreResult<{ session: ActiveSession; customer: PublicCustomer }> {
    const conflict = this.assertNoActiveSession(params.existingToken);
    if (conflict) return conflict as StoreResult<{ session: ActiveSession; customer: PublicCustomer }>;
    const cleanPhone = params.phone?.trim() ?? '';
    const cleanPin = params.pin?.trim() ?? '';
    const nowIso = params.nowIso ?? new Date().toISOString();
    const nowMs = new Date(nowIso).getTime();
    if (!isValidIndianPhone(cleanPhone) || !isValidPin(cleanPin)) return { ok: false, status: 400, error: 'Enter a valid 10-digit Indian mobile number and 4-digit PIN.' };
    const customer = this.state.customers.find((c) => c.phone === cleanPhone);
    if (!customer || !customer.pinHash) return { ok: false, status: 401, error: 'No registered customer account found with that mobile number. Please sign up first.' };
    if (customer.lockedUntil) {
      const lockMs = new Date(customer.lockedUntil).getTime();
      if (lockMs > nowMs) {
        const minsLeft = Math.max(1, Math.ceil((lockMs - nowMs) / 60000));
        return { ok: false, status: 429, error: `Account locked due to ${MAX_AUTH_FAILURES} failed PIN attempts. Try again in ${minsLeft} minute${minsLeft === 1 ? '' : 's'}.` };
      }
      customer.failedAttempts = 0;
      customer.lockedUntil = '';
    }
    if (!verifySecret(cleanPin, customer.pinHash)) {
      customer.failedAttempts += 1;
      if (customer.failedAttempts >= MAX_AUTH_FAILURES) {
        customer.lockedUntil = new Date(nowMs + LOCKOUT_MINUTES * 60 * 1000).toISOString();
        void this.persistCustomer(customer);
        return { ok: false, status: 429, error: `Wrong PIN (${MAX_AUTH_FAILURES} of ${MAX_AUTH_FAILURES} attempts). Account locked for ${LOCKOUT_MINUTES} minutes.` };
      }
      void this.persistCustomer(customer);
      const remaining = MAX_AUTH_FAILURES - customer.failedAttempts;
      return { ok: false, status: 401, error: `Incorrect PIN. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining before 15-minute lockout.` };
    }
    customer.failedAttempts = 0;
    customer.lockedUntil = '';
    void this.persistCustomer(customer);
    const session = this.createSession('customer', customer.id, customer.name, customer.phone);
    return { ok: true, status: 200, data: { session, customer: sanitizeCustomer(customer) } };
  }

  // ── Dashboard / QR / Counter methods (delegate to pure loyaltyRules) ─────
  public getCustomerDashboard(session: ActiveSession): StoreResult<any> {
    if (session.role !== 'customer') return { ok: false, status: 403, error: 'Customer session required.' };
    const customer = this.state.customers.find((c) => c.id === session.userId);
    if (!customer) return { ok: false, status: 404, error: 'Customer account not found.' };
    const customerStamps = this.state.stamps.filter((s) => s.customerId === customer.id).sort((a, b) => new Date(b.earnedAt).getTime() - new Date(a.earnedAt).getTime());
    return {
      ok: true, status: 200, data: {
        customer: sanitizeCustomer(customer), stamps: customerStamps,
        rewards: this.state.customerRewards.filter((r) => r.customerId === customer.id),
        offers: this.state.offers.filter((o) => o.isActive), settings: this.state.settings,
      },
    };
  }

  public mintCustomerQr(session: ActiveSession, nowMs = Date.now()) {
    if (session.role !== 'customer') return { ok: false, status: 403, error: 'Customer session required.' };
    const ttlSeconds = CULTURE_CAFE_THEME.defaults.qrRotationSeconds;
    const signed = signServerQrToken(session.userId, nowMs, ttlSeconds);
    return { ok: true, status: 200, data: { token: signed.token, expiresAtMs: signed.expiresAtMs, ttlSeconds } };
  }

  public getCashierContext(session: ActiveSession) {
    if (session.role !== 'cashier' && session.role !== 'owner') return { ok: false, status: 403, error: 'Cashier or Owner session required.' };
    const member = this.state.staff.find((s) => s.id === session.userId && s.isActive);
    if (!member) return { ok: false, status: 403, error: 'Staff account is inactive.' };
    return { ok: true, status: 200, data: { staff: sanitizeStaff(member), settings: this.state.settings, recentAuditLog: this.state.auditLog.slice(0, 10) } };
  }

  private getUsedCustomerStamps(customerId: string): Stamp[] {
    return this.state.stamps.filter((s) => s.customerId === customerId && s.status === 'used').sort((a, b) => new Date(b.usedAt ?? b.earnedAt).getTime() - new Date(a.usedAt ?? a.earnedAt).getTime());
  }

  public scanCustomerQr(session: ActiveSession, qrToken: string, nowMs = Date.now()) {
    if (session.role !== 'cashier' && session.role !== 'owner') return { ok: false, status: 403, error: 'Cashier or Owner session required.' };
    const member = this.state.staff.find((s) => s.id === session.userId && s.isActive);
    if (!member) return { ok: false, status: 403, error: 'Active staff account required.' };
    const verified = verifyServerQrToken(qrToken, nowMs);
    if (!verified.valid || !verified.customerId) return { ok: false, status: 400, error: verified.error ?? 'Invalid QR code.' };
    const customer = this.state.customers.find((c) => c.id === verified.customerId);
    if (!customer) return { ok: false, status: 404, error: 'Customer not found for this QR code.' };
    const nowIso = new Date(nowMs).toISOString();
    const activeStamps = getActiveCustomerStamps(this.state.stamps, customer.id, nowIso);
    const usedStamps = this.getUsedCustomerStamps(customer.id).slice(0, 10);
    const unlockedRewards = this.state.customerRewards.filter((r) => r.customerId === customer.id && getEffectiveRewardStatus(r, nowIso) === 'unlocked');
    return { ok: true, status: 200, data: { customer: sanitizeCustomer(customer), activeStamps, usedStamps, unlockedRewards } };
  }

  public addStampAtCounter(session: ActiveSession, customerId: string, billAmount: number, nowIso = new Date().toISOString()) {
    if (session.role !== 'cashier' && session.role !== 'owner') return { ok: false, status: 403, error: 'Cashier or Owner session required.' };
    const staff = this.state.staff.find((s) => s.id === session.userId && s.isActive);
    if (!staff) return { ok: false, status: 403, error: 'Active staff account required.' };
    const customer = this.state.customers.find((c) => c.id === customerId);
    if (!customer) return { ok: false, status: 404, error: 'Customer not found.' };
    const res = processCashierAddStamp({ customer, staff, billAmount: Number(billAmount), existingStamps: this.state.stamps, rewardPool: this.state.rewardPool, settings: this.state.settings, nowIso, ownerUid: this.state.settings.ownerUid });
    if (!res.ok) return { ok: false, status: 400, error: res.error };
    this.state.stamps = res.updatedStamps;
    // Persist changed stamps
    for (const st of res.updatedStamps) void this.persistStamp(st);
    if (res.unlockedReward) { this.state.customerRewards.unshift(res.unlockedReward); void this.persistCustomerReward(res.unlockedReward); }
    if (res.auditEntry) { this.state.auditLog.unshift(res.auditEntry); void this.persistAudit(res.auditEntry); }
    const activeStamps = getActiveCustomerStamps(this.state.stamps, customer.id, nowIso);
    const usedStamps = this.getUsedCustomerStamps(customer.id).slice(0, 10);
    const unlockedRewards = this.state.customerRewards.filter((r) => r.customerId === customer.id && getEffectiveRewardStatus(r, nowIso) === 'unlocked');
    return { ok: true, status: 200, data: { customer: sanitizeCustomer(customer), activeStamps, usedStamps, unlockedRewards, newlyUnlockedReward: res.unlockedReward, recentAuditLog: this.state.auditLog.slice(0, 10) } };
  }

  public useStampAtCounter(session: ActiveSession, stampId: string, reason = '', nowIso = new Date().toISOString()) {
    if (session.role !== 'cashier' && session.role !== 'owner') return { ok: false, status: 403, error: 'Cashier or Owner session required.' };
    const staff = this.state.staff.find((s) => s.id === session.userId && s.isActive);
    if (!staff) return { ok: false, status: 403, error: 'Active staff account required.' };
    const stamp = this.state.stamps.find((s) => s.id === stampId);
    if (!stamp) return { ok: false, status: 404, error: 'Stamp not found.' };
    const customer = this.state.customers.find((c) => c.id === stamp.customerId);
    if (!customer) return { ok: false, status: 404, error: 'Customer not found for this stamp.' };
    const res = useActiveStamp({ stamp, customer, staff, reason, nowIso, ownerUid: this.state.settings.ownerUid });
    if (!res.ok || !res.updatedStamp) return { ok: false, status: res.statusCode ?? 400, error: res.error };
    this.state.stamps = this.state.stamps.map((s) => s.id === stampId ? res.updatedStamp! : s);
    void this.persistStamp(res.updatedStamp);
    if (res.auditEntry) { this.state.auditLog.unshift(res.auditEntry); void this.persistAudit(res.auditEntry); }
    const activeStamps = getActiveCustomerStamps(this.state.stamps, customer.id, nowIso);
    const usedStamps = this.getUsedCustomerStamps(customer.id).slice(0, 10);
    const unlockedRewards = this.state.customerRewards.filter((r) => r.customerId === customer.id && getEffectiveRewardStatus(r, nowIso) === 'unlocked');
    return { ok: true, status: 200, data: { usedStamp: res.updatedStamp, customer: sanitizeCustomer(customer), activeStamps, usedStamps, unlockedRewards, recentAuditLog: this.state.auditLog.slice(0, 10) } };
  }

  public claimRewardFromStampsAtCounter(session: ActiveSession, customerId: string, nowIso = new Date().toISOString()) {
    if (session.role !== 'cashier' && session.role !== 'owner') return { ok: false, status: 403, error: 'Cashier or Owner session required.' };
    const staff = this.state.staff.find((s) => s.id === session.userId && s.isActive);
    if (!staff) return { ok: false, status: 403, error: 'Active staff account required.' };
    const customer = this.state.customers.find((c) => c.id === customerId);
    if (!customer) return { ok: false, status: 404, error: 'Customer not found.' };
    const res = consumeStampsForReward({ customer, staff, existingStamps: this.state.stamps, rewardPool: this.state.rewardPool, settings: this.state.settings, nowIso, ownerUid: this.state.settings.ownerUid });
    if (!res.ok || !res.unlockedReward) return { ok: false, status: 400, error: res.error };
    this.state.stamps = res.updatedStamps;
    for (const st of res.updatedStamps) void this.persistStamp(st);
    this.state.customerRewards.unshift(res.unlockedReward);
    void this.persistCustomerReward(res.unlockedReward);
    if (res.auditEntry) { this.state.auditLog.unshift(res.auditEntry); void this.persistAudit(res.auditEntry); }
    const activeStamps = getActiveCustomerStamps(this.state.stamps, customer.id, nowIso);
    const usedStamps = this.getUsedCustomerStamps(customer.id).slice(0, 10);
    const unlockedRewards = this.state.customerRewards.filter((r) => r.customerId === customer.id && getEffectiveRewardStatus(r, nowIso) === 'unlocked');
    return { ok: true, status: 200, data: { customer: sanitizeCustomer(customer), activeStamps, usedStamps, unlockedRewards, newlyUnlockedReward: res.unlockedReward, recentAuditLog: this.state.auditLog.slice(0, 10) } };
  }

  public redeemRewardAtCounter(session: ActiveSession, rewardId: string, nowIso = new Date().toISOString()) {
    if (session.role !== 'cashier' && session.role !== 'owner') return { ok: false, status: 403, error: 'Cashier or Owner session required.' };
    const staff = this.state.staff.find((s) => s.id === session.userId && s.isActive);
    if (!staff) return { ok: false, status: 403, error: 'Active staff account required.' };
    const reward = this.state.customerRewards.find((r) => r.id === rewardId);
    if (!reward) return { ok: false, status: 404, error: 'Reward not found.' };
    const customer = this.state.customers.find((c) => c.id === reward.customerId);
    if (!customer) return { ok: false, status: 404, error: 'Customer not found.' };
    const res = redeemCustomerReward({ reward, customer, staff, nowIso, ownerUid: this.state.settings.ownerUid });
    if (!res.ok || !res.updatedReward) return { ok: false, status: 400, error: res.error };
    this.state.customerRewards = this.state.customerRewards.map((r) => r.id === rewardId ? res.updatedReward! : r);
    void this.persistCustomerReward(res.updatedReward);
    if (res.auditEntry) { this.state.auditLog.unshift(res.auditEntry); void this.persistAudit(res.auditEntry); }
    const unlockedRewards = this.state.customerRewards.filter((r) => r.customerId === customer.id && getEffectiveRewardStatus(r, nowIso) === 'unlocked');
    return { ok: true, status: 200, data: { reward: res.updatedReward, unlockedRewards, recentAuditLog: this.state.auditLog.slice(0, 10) } };
  }

  public getOwnerDashboard(session: ActiveSession) {
    if (session.role !== 'owner') return { ok: false, status: 403, error: 'Owner session required.' };
    const sortedStamps = [...this.state.stamps].sort((a, b) => new Date(b.earnedAt).getTime() - new Date(a.earnedAt).getTime());
    return { ok: true, status: 200, data: { settings: this.state.settings, customers: this.state.customers.map(sanitizeCustomer), staff: this.state.staff.map(sanitizeStaff), stamps: sortedStamps, rewardPool: this.state.rewardPool, customerRewards: this.state.customerRewards, offers: this.state.offers, auditLog: this.state.auditLog } };
  }

  public addRewardPoolItem(session: ActiveSession, name: string, description: string, weight: number): StoreResult<RewardPoolItem> {
    if (session.role !== 'owner') return { ok: false, status: 403, error: 'Owner session required.' };
    const cleanName = name?.trim() ?? '';
    if (!cleanName || cleanName.length > 100) return { ok: false, status: 400, error: 'Reward name must be 1 to 100 characters.' };
    const item: RewardPoolItem = { id: `pool_${Date.now()}`, cafeId: this.state.settings.cafeId, name: cleanName, description: (description ?? '').trim().slice(0, 240), weight: Math.min(20, Math.max(1, Number(weight) || 1)), isActive: true, createdAt: new Date().toISOString(), ownerUid: this.state.settings.ownerUid };
    this.state.rewardPool.unshift(item);
    void this.pool.execute(`INSERT INTO reward_pool (id, cafe_id, name, description, weight, is_active, created_at, owner_uid) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [item.id, item.cafeId, item.name, item.description, item.weight, item.isActive, toMysqlDate(item.createdAt), item.ownerUid]);
    return { ok: true, status: 201, data: item };
  }

  public updateRewardPoolItem(session: ActiveSession, id: string, patch: { isActive?: boolean; weight?: number; name?: string; description?: string }): StoreResult<RewardPoolItem> {
    if (session.role !== 'owner') return { ok: false, status: 403, error: 'Owner session required.' };
    const item = this.state.rewardPool.find((r) => r.id === id);
    if (!item) return { ok: false, status: 404, error: 'Reward item not found.' };
    if (typeof patch.isActive === 'boolean') item.isActive = patch.isActive;
    if (typeof patch.weight === 'number' && Number.isFinite(patch.weight)) item.weight = Math.min(20, Math.max(1, Math.round(patch.weight)));
    if (typeof patch.name === 'string' && patch.name.trim()) item.name = patch.name.trim().slice(0, 100);
    if (typeof patch.description === 'string') item.description = patch.description.trim().slice(0, 240);
    void this.pool.execute(`UPDATE reward_pool SET name=?, description=?, weight=?, is_active=? WHERE id=?`, [item.name, item.description, item.weight, item.isActive, item.id]);
    return { ok: true, status: 200, data: item };
  }

  public addOffer(session: ActiveSession, params: { title: string; description: string; startDate: string; endDate: string }): StoreResult<Offer> {
    if (session.role !== 'owner') return { ok: false, status: 403, error: 'Owner session required.' };
    const title = params.title?.trim() ?? '';
    const description = params.description?.trim() ?? '';
    if (!title || title.length > 100 || !description || description.length > 300) return { ok: false, status: 400, error: 'Provide a valid offer title (max 100) and description (max 300).' };
    const offer: Offer = { id: `offer_${Date.now()}`, cafeId: this.state.settings.cafeId, title, description, startDate: params.startDate || '2026-10-25', endDate: params.endDate || '2026-12-31', isActive: true, createdAt: new Date().toISOString(), ownerUid: this.state.settings.ownerUid };
    this.state.offers.unshift(offer);
    void this.persistOffer(offer);
    return { ok: true, status: 201, data: offer };
  }

  public updateOffer(session: ActiveSession, id: string, patch: { isActive?: boolean; title?: string; description?: string; startDate?: string; endDate?: string }): StoreResult<Offer> {
    if (session.role !== 'owner') return { ok: false, status: 403, error: 'Owner session required.' };
    const offer = this.state.offers.find((o) => o.id === id);
    if (!offer) return { ok: false, status: 404, error: 'Offer not found.' };
    if (typeof patch.isActive === 'boolean') offer.isActive = patch.isActive;
    if (typeof patch.title === 'string' && patch.title.trim()) offer.title = patch.title.trim().slice(0, 100);
    if (typeof patch.description === 'string' && patch.description.trim()) offer.description = patch.description.trim().slice(0, 300);
    if (typeof patch.startDate === 'string') offer.startDate = patch.startDate.slice(0, 32);
    if (typeof patch.endDate === 'string') offer.endDate = patch.endDate.slice(0, 32);
    void this.persistOffer(offer);
    return { ok: true, status: 200, data: offer };
  }

  public deleteOffer(session: ActiveSession, id: string): StoreResult<{ deleted: boolean }> {
    if (session.role !== 'owner') return { ok: false, status: 403, error: 'Owner session required.' };
    const before = this.state.offers.length;
    this.state.offers = this.state.offers.filter((o) => o.id !== id);
    if (this.state.offers.length === before) return { ok: false, status: 404, error: 'Offer not found.' };
    void this.deleteOfferFromDb(id);
    return { ok: true, status: 200, data: { deleted: true } };
  }

  public createStaffOrOwner(session: ActiveSession, params: { name: string; email: string; password?: string; role: StaffRole }): StoreResult<PublicStaffMember> {
    if (session.role !== 'owner') return { ok: false, status: 403, error: 'Owner session required.' };
    const name = params.name?.trim() ?? '';
    const email = params.email?.trim().toLowerCase() ?? '';
    const rawPassword = typeof params.password === 'string' ? params.password : '';
    const role: StaffRole = params.role === 'owner' ? 'owner' : 'cashier';
    if (!name || name.length > 80) return { ok: false, status: 400, error: 'Name must be between 1 and 80 characters.' };
    if (!isValidEmail(email)) return { ok: false, status: 400, error: 'Please enter a valid email address.' };
    if ((role === 'cashier' || rawPassword.length > 0) && !isValidPassword(rawPassword)) return { ok: false, status: 400, error: 'Password must be at least 6 characters.' };
    const effectiveSecret = rawPassword.length > 0 ? rawPassword : generateSessionToken();
    if (this.state.staff.some((s) => s.email.toLowerCase() === email)) return { ok: false, status: 409, error: 'An account with this email already exists.' };
    if (role === 'owner' && this.state.staff.filter((s) => s.role === 'owner').length >= MAX_OWNERS) return { ok: false, status: 400, error: `Maximum of ${MAX_OWNERS} Owner accounts allowed.` };
    if (role === 'cashier' && this.state.staff.filter((s) => s.role === 'cashier').length >= MAX_CASHIERS) return { ok: false, status: 400, error: `Maximum of ${MAX_CASHIERS} Cashier staff accounts allowed.` };
    const nowIso = new Date().toISOString();
    const record: ServerStaffRecord = { id: `${role}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, cafeId: this.state.settings.cafeId, name, email, role, isActive: true, passwordHash: hashSecret(effectiveSecret), failedAttempts: 0, lockedUntil: '', createdAt: nowIso, ownerUid: this.state.settings.ownerUid };
    this.state.staff.push(record);
    const auditEntry: AuditLog = { id: `log_${Date.now()}`, cafeId: this.state.settings.cafeId, actorId: session.userId, actorRole: 'owner', action: role === 'owner' ? 'CO_OWNER_CREATED' : 'STAFF_CREATED', targetId: record.id, details: `Owner ${session.name} created ${role} account for ${name} (${email}).`, createdAt: nowIso, ownerUid: this.state.settings.ownerUid };
    this.state.auditLog.unshift(auditEntry);
    void this.persistStaff(record);
    void this.persistAudit(auditEntry);
    return { ok: true, status: 201, data: sanitizeStaff(record) };
  }

  public updateStaffMember(session: ActiveSession, id: string, patch: { isActive?: boolean; newPassword?: string }): StoreResult<PublicStaffMember> {
    if (session.role !== 'owner') return { ok: false, status: 403, error: 'Owner session required.' };
    const target = this.state.staff.find((s) => s.id === id);
    if (!target) return { ok: false, status: 404, error: 'Staff account not found.' };
    const nowIso = new Date().toISOString();
    if (typeof patch.isActive === 'boolean') {
      if (target.id === session.userId && !patch.isActive) return { ok: false, status: 400, error: 'You cannot disable your own active owner account.' };
      target.isActive = patch.isActive;
      if (!patch.isActive) { for (const [tok, sess] of this.sessions.entries()) { if (sess.userId === target.id) this.sessions.delete(tok); } }
      this.state.auditLog.unshift({ id: `log_${Date.now()}_a`, cafeId: this.state.settings.cafeId, actorId: session.userId, actorRole: 'owner', action: patch.isActive ? 'STAFF_ENABLED' : 'STAFF_DISABLED', targetId: target.id, details: `Owner ${session.name} ${patch.isActive ? 'enabled' : 'disabled'} ${target.name} (${target.email}).`, createdAt: nowIso, ownerUid: this.state.settings.ownerUid });
    }
    if (typeof patch.newPassword === 'string' && patch.newPassword.length > 0) {
      if (!isValidPassword(patch.newPassword)) return { ok: false, status: 400, error: 'New password must be at least 6 characters.' };
      target.passwordHash = hashSecret(patch.newPassword);
      target.failedAttempts = 0;
      target.lockedUntil = '';
      this.state.auditLog.unshift({ id: `log_${Date.now()}_p`, cafeId: this.state.settings.cafeId, actorId: session.userId, actorRole: 'owner', action: 'STAFF_PASSWORD_RESET', targetId: target.id, details: `Owner ${session.name} updated password for ${target.name} (${target.email}).`, createdAt: nowIso, ownerUid: this.state.settings.ownerUid });
    }
    void this.persistStaff(target);
    return { ok: true, status: 200, data: sanitizeStaff(target) };
  }

  public voidStampByOwner(session: ActiveSession, stampId: string, reason: string): StoreResult<Stamp> {
    if (session.role !== 'owner') return { ok: false, status: 403, error: 'Owner session required.' };
    const owner = this.state.staff.find((s) => s.id === session.userId && s.role === 'owner');
    const stamp = this.state.stamps.find((s) => s.id === stampId);
    if (!owner || !stamp) return { ok: false, status: 404, error: 'Stamp or owner record not found.' };
    const res = voidActiveStamp({ stamp, owner, reason, ownerUid: this.state.settings.ownerUid });
    if (!res.ok || !res.updatedStamp) return { ok: false, status: 400, error: res.error };
    this.state.stamps = this.state.stamps.map((s) => s.id === stampId ? res.updatedStamp! : s);
    void this.persistStamp(res.updatedStamp);
    if (res.auditEntry) { this.state.auditLog.unshift(res.auditEntry); void this.persistAudit(res.auditEntry); }
    return { ok: true, status: 200, data: res.updatedStamp };
  }

  public cancelRewardByOwner(session: ActiveSession, rewardId: string, reason: string): StoreResult<CustomerReward> {
    if (session.role !== 'owner') return { ok: false, status: 403, error: 'Owner session required.' };
    const owner = this.state.staff.find((s) => s.id === session.userId && s.role === 'owner');
    const reward = this.state.customerRewards.find((r) => r.id === rewardId);
    if (!owner || !reward) return { ok: false, status: 404, error: 'Reward or owner record not found.' };
    const res = cancelUnredeemedReward({ reward, owner, reason, ownerUid: this.state.settings.ownerUid });
    if (!res.ok || !res.updatedReward) return { ok: false, status: 400, error: res.error };
    this.state.customerRewards = this.state.customerRewards.map((r) => r.id === rewardId ? res.updatedReward! : r);
    void this.persistCustomerReward(res.updatedReward);
    if (res.auditEntry) { this.state.auditLog.unshift(res.auditEntry); void this.persistAudit(res.auditEntry); }
    return { ok: true, status: 200, data: res.updatedReward };
  }

  public updateSettings(session: ActiveSession, patch: Partial<Pick<CafeSettings, 'stampsNeeded' | 'minimumSpend' | 'stampValidityDays' | 'rewardValidityDays'>>): StoreResult<CafeSettings> {
    if (session.role !== 'owner') return { ok: false, status: 403, error: 'Owner session required.' };
    const next: CafeSettings = {
      ...this.state.settings,
      stampsNeeded: patch.stampsNeeded !== undefined ? Math.min(20, Math.max(1, Math.round(Number(patch.stampsNeeded)))) : this.state.settings.stampsNeeded,
      minimumSpend: patch.minimumSpend !== undefined ? Math.min(100000, Math.max(0, Number(patch.minimumSpend))) : this.state.settings.minimumSpend,
      stampValidityDays: patch.stampValidityDays !== undefined ? Math.min(365, Math.max(1, Math.round(Number(patch.stampValidityDays)))) : this.state.settings.stampValidityDays,
      rewardValidityDays: patch.rewardValidityDays !== undefined ? Math.min(365, Math.max(1, Math.round(Number(patch.rewardValidityDays)))) : this.state.settings.rewardValidityDays,
      updatedAt: new Date().toISOString(),
    };
    this.state.settings = next;
    const owner = this.state.staff.find((s) => s.id === session.userId && s.role === 'owner');
    if (owner) {
      const nowIso = new Date().toISOString();
      let safety = 0;
      for (const customer of this.state.customers) {
        while (safety < 10 && getActiveCustomerStamps(this.state.stamps, customer.id, nowIso).length >= next.stampsNeeded) {
          const consumed = consumeStampsForReward({ customer, staff: owner, existingStamps: this.state.stamps, rewardPool: this.state.rewardPool, settings: next, nowIso, ownerUid: next.ownerUid });
          if (!consumed.ok || !consumed.unlockedReward) break;
          this.state.stamps = consumed.updatedStamps;
          this.state.customerRewards.unshift(consumed.unlockedReward);
          if (consumed.auditEntry) this.state.auditLog.unshift(consumed.auditEntry);
          safety += 1;
        }
      }
    }
    void this.persistSettings(next);
    return { ok: true, status: 200, data: next };
  }

  public clearSampleDataForLiveCafe(session: ActiveSession): StoreResult<{ cleared: boolean }> {
    if (session.role !== 'owner') return { ok: false, status: 403, error: 'Owner session required.' };
    const sampleIds = new Set(['cust-ananya', 'cust-rohan', 'cust-meera', 'cust-vikram', 'cust-priya']);
    const removedIds = this.state.customers.filter((c) => sampleIds.has(c.id)).map((c) => c.id);
    this.state.customers = this.state.customers.filter((c) => !sampleIds.has(c.id));
    this.state.stamps = this.state.stamps.filter((s) => !sampleIds.has(s.customerId));
    this.state.customerRewards = this.state.customerRewards.filter((r) => !sampleIds.has(r.customerId));
    const auditEntry: AuditLog = { id: `log_${Date.now()}`, cafeId: this.state.settings.cafeId, actorId: session.userId, actorRole: 'owner', action: 'SAMPLE_DATA_CLEARED_FOR_LIVE_LAUNCH', targetId: this.state.settings.cafeId, details: `Owner ${session.name} cleared sample analytics records for live cafe operations.`, createdAt: new Date().toISOString(), ownerUid: this.state.settings.ownerUid };
    this.state.auditLog.unshift(auditEntry);
    void this.deleteCustomersFromDb(removedIds);
    void this.persistAudit(auditEntry);
    return { ok: true, status: 200, data: { cleared: true } };
  }
}
