-- =============================================================================
-- CULTURE CAFE — DIGITAL LOYALTY STAMP CARD (MySQL 8.0+ SCHEMA)
-- Timezone: Asia/Kolkata (IST) for all date and expiry calculations
-- =============================================================================

CREATE DATABASE IF NOT EXISTS culture_cafe
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE culture_cafe;

-- 1. SETTINGS TABLE
CREATE TABLE IF NOT EXISTS settings (
  id          VARCHAR(64) PRIMARY KEY DEFAULT (UUID()),
  cafe_id     VARCHAR(64) NOT NULL UNIQUE DEFAULT 'culture-cafe',
  stamps_needed     INT NOT NULL DEFAULT 5 CHECK (stamps_needed BETWEEN 1 AND 20),
  minimum_spend     DECIMAL(10, 2) NOT NULL DEFAULT 100.00 CHECK (minimum_spend >= 0),
  stamp_validity_days  INT NOT NULL DEFAULT 15 CHECK (stamp_validity_days BETWEEN 1 AND 365),
  reward_validity_days INT NOT NULL DEFAULT 15 CHECK (reward_validity_days BETWEEN 1 AND 365),
  owner_uid   VARCHAR(128) NOT NULL DEFAULT 'culture-cafe-owner',
  updated_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- 2. STAFF TABLE
CREATE TABLE IF NOT EXISTS staff (
  id              VARCHAR(64) PRIMARY KEY,
  cafe_id         VARCHAR(64) NOT NULL DEFAULT 'culture-cafe',
  name            VARCHAR(80) NOT NULL,
  email           VARCHAR(255) NOT NULL UNIQUE,
  role            ENUM('cashier', 'owner') NOT NULL,
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  password_hash   VARCHAR(512) NOT NULL,
  google_sub      VARCHAR(255) DEFAULT NULL,
  failed_attempts INT NOT NULL DEFAULT 0,
  locked_until    VARCHAR(64) NOT NULL DEFAULT '',
  env_managed     BOOLEAN DEFAULT FALSE,
  created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  owner_uid       VARCHAR(128) NOT NULL DEFAULT 'culture-cafe-owner',
  INDEX idx_staff_email (email),
  INDEX idx_staff_cafe_role (cafe_id, role)
) ENGINE=InnoDB;

-- 3. CUSTOMERS TABLE
CREATE TABLE IF NOT EXISTS customers (
  id              VARCHAR(64) PRIMARY KEY,
  cafe_id         VARCHAR(64) NOT NULL DEFAULT 'culture-cafe',
  name            VARCHAR(80) NOT NULL,
  phone           VARCHAR(10) DEFAULT NULL,
  email           VARCHAR(255) DEFAULT NULL,
  google_sub      VARCHAR(255) DEFAULT NULL,
  pin_hash        VARCHAR(512) NOT NULL DEFAULT '',
  failed_attempts INT NOT NULL DEFAULT 0,
  locked_until    VARCHAR(64) NOT NULL DEFAULT '',
  created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  owner_uid       VARCHAR(128) NOT NULL DEFAULT 'culture-cafe-owner',
  UNIQUE KEY uq_cafe_phone (cafe_id, phone),
  UNIQUE KEY uq_cafe_customer_email (cafe_id, email),
  UNIQUE KEY uq_cafe_customer_google (cafe_id, google_sub),
  INDEX idx_customers_phone (phone)
) ENGINE=InnoDB;

-- 4. REWARD POOL TABLE
CREATE TABLE IF NOT EXISTS reward_pool (
  id          VARCHAR(64) PRIMARY KEY,
  cafe_id     VARCHAR(64) NOT NULL DEFAULT 'culture-cafe',
  name        VARCHAR(100) NOT NULL,
  description TEXT DEFAULT NULL,
  weight      INT NOT NULL DEFAULT 1 CHECK (weight BETWEEN 1 AND 100),
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  owner_uid   VARCHAR(128) NOT NULL DEFAULT 'culture-cafe-owner',
  INDEX idx_reward_pool_cafe (cafe_id, is_active)
) ENGINE=InnoDB;

-- 5. CUSTOMER REWARDS TABLE
CREATE TABLE IF NOT EXISTS customer_rewards (
  id               VARCHAR(64) PRIMARY KEY,
  cafe_id          VARCHAR(64) NOT NULL DEFAULT 'culture-cafe',
  customer_id      VARCHAR(64) NOT NULL,
  reward_pool_id   VARCHAR(64) NOT NULL,
  reward_name      VARCHAR(100) NOT NULL,
  status           ENUM('unlocked', 'redeemed', 'expired', 'cancelled') NOT NULL,
  unlocked_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at       DATETIME NOT NULL,
  redeemed_at      VARCHAR(64) NOT NULL DEFAULT '',
  owner_uid        VARCHAR(128) NOT NULL DEFAULT 'culture-cafe-owner',
  FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE,
  FOREIGN KEY (reward_pool_id) REFERENCES reward_pool(id),
  INDEX idx_cr_customer_status (customer_id, status, expires_at)
) ENGINE=InnoDB;

-- 6. STAMPS TABLE
CREATE TABLE IF NOT EXISTS stamps (
  id           VARCHAR(64) PRIMARY KEY,
  cafe_id      VARCHAR(64) NOT NULL DEFAULT 'culture-cafe',
  customer_id  VARCHAR(64) NOT NULL,
  staff_id     VARCHAR(64) NOT NULL DEFAULT 'system-welcome',
  staff_name   VARCHAR(80) NOT NULL DEFAULT '',
  bill_amount  DECIMAL(10, 2) NOT NULL DEFAULT 0,
  is_welcome   BOOLEAN NOT NULL DEFAULT FALSE,
  earned_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at   DATETIME NOT NULL,
  status       ENUM('active', 'used', 'voided') NOT NULL DEFAULT 'active',
  reward_id    VARCHAR(64) NOT NULL DEFAULT '',
  used_at      VARCHAR(64) DEFAULT NULL,
  used_by      VARCHAR(80) DEFAULT NULL,
  used_reason  VARCHAR(255) DEFAULT NULL,
  owner_uid    VARCHAR(128) NOT NULL DEFAULT 'culture-cafe-owner',
  FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE,
  INDEX idx_stamps_customer_status (customer_id, status, expires_at)
) ENGINE=InnoDB;

-- 7. OFFERS TABLE
CREATE TABLE IF NOT EXISTS offers (
  id          VARCHAR(64) PRIMARY KEY,
  cafe_id     VARCHAR(64) NOT NULL DEFAULT 'culture-cafe',
  title       VARCHAR(100) NOT NULL,
  description VARCHAR(300) NOT NULL,
  start_date  VARCHAR(32) NOT NULL,
  end_date    VARCHAR(32) NOT NULL,
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  owner_uid   VARCHAR(128) NOT NULL DEFAULT 'culture-cafe-owner',
  INDEX idx_offers_cafe (cafe_id, is_active)
) ENGINE=InnoDB;

-- 8. AUDIT LOG TABLE (Append-only, no updates or deletes)
CREATE TABLE IF NOT EXISTS audit_log (
  id          VARCHAR(64) PRIMARY KEY,
  cafe_id     VARCHAR(64) NOT NULL DEFAULT 'culture-cafe',
  actor_id    VARCHAR(64) NOT NULL,
  actor_role  VARCHAR(32) NOT NULL,
  action      VARCHAR(100) NOT NULL,
  target_id   VARCHAR(64) DEFAULT NULL,
  details     TEXT DEFAULT NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  owner_uid   VARCHAR(128) NOT NULL DEFAULT 'culture-cafe-owner',
  INDEX idx_audit_cafe (cafe_id, created_at DESC)
) ENGINE=InnoDB;

-- =============================================================================
-- INSERT DEFAULT SETTINGS (IF EMPTY)
-- =============================================================================
INSERT IGNORE INTO settings (id, cafe_id, stamps_needed, minimum_spend, stamp_validity_days, reward_validity_days, owner_uid)
VALUES ('default-settings', 'culture-cafe', 5, 100.00, 15, 15, 'culture-cafe-owner');
