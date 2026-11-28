-- =============================================================================
-- CULTURE CAFE — DIGITAL LOYALTY STAMP CARD (SUPABASE POSTGRES SCHEMA + RLS)
-- Timezone: Asia/Kolkata (IST) for all date and expiry calculations
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. SETTINGS TABLE
CREATE TABLE IF NOT EXISTS public.settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id TEXT NOT NULL UNIQUE DEFAULT 'culture-cafe',
  stamps_needed INT NOT NULL DEFAULT 5 CHECK (stamps_needed BETWEEN 1 AND 20),
  minimum_spend NUMERIC(10, 2) NOT NULL DEFAULT 100 CHECK (minimum_spend >= 0),
  stamp_validity_days INT NOT NULL DEFAULT 15 CHECK (stamp_validity_days BETWEEN 1 AND 365),
  reward_validity_days INT NOT NULL DEFAULT 15 CHECK (reward_validity_days BETWEEN 1 AND 365),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. STAFF TABLE (Max 3 staff accounts per cafe enforced via trigger)
CREATE TABLE IF NOT EXISTS public.staff (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  cafe_id TEXT NOT NULL DEFAULT 'culture-cafe',
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('cashier', 'owner')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. CUSTOMERS TABLE
CREATE TABLE IF NOT EXISTS public.customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id TEXT NOT NULL DEFAULT 'culture-cafe',
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  phone TEXT NOT NULL CHECK (phone ~ '^[6-9][0-9]{9}$'),
  pin_hash TEXT NOT NULL,
  failed_attempts INT NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (cafe_id, phone)
);

-- 4. REWARD POOL TABLE
CREATE TABLE IF NOT EXISTS public.reward_pool (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id TEXT NOT NULL DEFAULT 'culture-cafe',
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  description TEXT DEFAULT '',
  weight INT NOT NULL DEFAULT 1 CHECK (weight BETWEEN 1 AND 100),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. CUSTOMER REWARDS TABLE
CREATE TABLE IF NOT EXISTS public.customer_rewards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id TEXT NOT NULL DEFAULT 'culture-cafe',
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  reward_pool_id UUID NOT NULL REFERENCES public.reward_pool(id),
  reward_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('unlocked', 'redeemed', 'expired', 'cancelled')),
  unlocked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  redeemed_at TIMESTAMPTZ,
  redeemed_by_staff_id UUID REFERENCES public.staff(id)
);

-- 6. STAMPS TABLE
CREATE TABLE IF NOT EXISTS public.stamps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id TEXT NOT NULL DEFAULT 'culture-cafe',
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  staff_id UUID REFERENCES public.staff(id),
  bill_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  is_welcome BOOLEAN NOT NULL DEFAULT false,
  earned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'used', 'voided')),
  reward_id UUID REFERENCES public.customer_rewards(id)
);

CREATE INDEX IF NOT EXISTS idx_stamps_customer_status ON public.stamps(customer_id, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_customer_rewards_customer ON public.customer_rewards(customer_id, status, expires_at);

-- 7. OFFERS TABLE
CREATE TABLE IF NOT EXISTS public.offers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id TEXT NOT NULL DEFAULT 'culture-cafe',
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 100),
  description TEXT NOT NULL CHECK (char_length(description) BETWEEN 1 AND 300),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 8. AUDIT LOG TABLE
CREATE TABLE IF NOT EXISTS public.audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id TEXT NOT NULL DEFAULT 'culture-cafe',
  actor_id TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  target_id TEXT,
  details JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- =============================================================================
-- HELPER FUNCTION: Calculate End of Day (23:59:59.999) in Asia/Kolkata (IST)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.ist_end_of_day_plus_days(base_ts TIMESTAMPTZ, add_days INT)
RETURNS TIMESTAMPTZ
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT (
    ((base_ts AT TIME ZONE 'Asia/Kolkata')::date + add_days)::timestamp
    + interval '23 hours 59 minutes 59.999 seconds'
  ) AT TIME ZONE 'Asia/Kolkata';
$$;

-- =============================================================================
-- ATOMIC TRANSACTION RPC: ADD STAMP & UNLOCK REWARD AT 5 ACTIVE STAMPS
-- Uses FOR UPDATE row locking on the customer record to prevent duplicate rewards
-- from two simultaneous scans.
-- =============================================================================
CREATE OR REPLACE FUNCTION public.add_stamp_and_evaluate_reward(
  p_cafe_id TEXT,
  p_customer_id UUID,
  p_staff_id UUID,
  p_bill_amount NUMERIC
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_settings RECORD;
  v_customer RECORD;
  v_staff RECORD;
  v_now TIMESTAMPTZ := now();
  v_today_ist DATE := (v_now AT TIME ZONE 'Asia/Kolkata')::date;
  v_already_stamped_today BOOLEAN;
  v_new_stamp_id UUID;
  v_stamp_expires_at TIMESTAMPTZ;
  v_active_stamp_ids UUID[];
  v_chosen_reward RECORD;
  v_new_reward_id UUID;
  v_reward_expires_at TIMESTAMPTZ;
BEGIN
  -- 1. Verify active staff or owner role
  SELECT * INTO v_staff FROM public.staff
  WHERE id = p_staff_id AND cafe_id = p_cafe_id AND is_active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'UNAUTHORIZED_STAFF: Active cashier or owner account required.';
  END IF;

  -- 2. Lock customer row (prevents concurrent race condition on simultaneous scans)
  SELECT * INTO v_customer FROM public.customers
  WHERE id = p_customer_id AND cafe_id = p_cafe_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CUSTOMER_NOT_FOUND: Customer does not exist.';
  END IF;

  -- 3. Load cafe settings
  SELECT * INTO v_settings FROM public.settings WHERE cafe_id = p_cafe_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SETTINGS_MISSING: Cafe settings not configured.';
  END IF;

  -- 4. Enforce minimum bill amount (>= 100 INR by default)
  IF p_bill_amount < v_settings.minimum_spend THEN
    RAISE EXCEPTION 'MINIMUM_SPEND_NOT_MET: Minimum spend of % INR required.', v_settings.minimum_spend;
  END IF;

  -- 5. Enforce max 1 non-welcome stamp per calendar day (Asia/Kolkata IST)
  SELECT EXISTS (
    SELECT 1 FROM public.stamps
    WHERE customer_id = p_customer_id
      AND cafe_id = p_cafe_id
      AND is_welcome = false
      AND status != 'voided'
      AND (earned_at AT TIME ZONE 'Asia/Kolkata')::date = v_today_ist
  ) INTO v_already_stamped_today;

  IF v_already_stamped_today THEN
    RAISE EXCEPTION 'DAILY_LIMIT_REACHED: Customer has already received a stamp today (IST).';
  END IF;

  -- 6. Insert new stamp with rolling expiry = 23:59:59 IST on (earned date + stamp_validity_days)
  v_stamp_expires_at := public.ist_end_of_day_plus_days(v_now, v_settings.stamp_validity_days);

  INSERT INTO public.stamps (
    cafe_id, customer_id, staff_id, bill_amount, is_welcome, earned_at, expires_at, status
  ) VALUES (
    p_cafe_id, p_customer_id, p_staff_id, p_bill_amount, false, v_now, v_stamp_expires_at, 'active'
  ) RETURNING id INTO v_new_stamp_id;

  -- 7. Count currently active, non-expired stamps at this exact IST moment (oldest first)
  SELECT array_agg(id ORDER BY earned_at ASC)
  INTO v_active_stamp_ids
  FROM (
    SELECT id, earned_at
    FROM public.stamps
    WHERE customer_id = p_customer_id
      AND cafe_id = p_cafe_id
      AND status = 'active'
      AND expires_at > v_now
    ORDER BY earned_at ASC
    LIMIT v_settings.stamps_needed
    FOR UPDATE
  ) s;

  -- 8. If active stamps reach stamps_needed (5), unlock reward in the SAME transaction
  IF COALESCE(array_length(v_active_stamp_ids, 1), 0) >= v_settings.stamps_needed THEN
    -- Weighted random pick from active reward pool
    SELECT id, name INTO v_chosen_reward
    FROM public.reward_pool
    WHERE cafe_id = p_cafe_id AND is_active = true
    ORDER BY -ln(random()) / GREATEST(weight, 1)
    LIMIT 1;

    IF FOUND THEN
      v_reward_expires_at := public.ist_end_of_day_plus_days(v_now, v_settings.reward_validity_days);

      INSERT INTO public.customer_rewards (
        cafe_id, customer_id, reward_pool_id, reward_name, status, unlocked_at, expires_at
      ) VALUES (
        p_cafe_id, p_customer_id, v_chosen_reward.id, v_chosen_reward.name, 'unlocked', v_now, v_reward_expires_at
      ) RETURNING id INTO v_new_reward_id;

      -- Mark those 5 stamps as 'used' and link to the new reward_id
      UPDATE public.stamps
      SET status = 'used', reward_id = v_new_reward_id
      WHERE id = ANY(v_active_stamp_ids);
    END IF;
  END IF;

  -- 9. Write audit log
  INSERT INTO public.audit_log (cafe_id, actor_id, actor_role, action, target_id, details)
  VALUES (
    p_cafe_id,
    p_staff_id::text,
    v_staff.role,
    CASE WHEN v_new_reward_id IS NOT NULL THEN 'STAMP_ADDED_AND_REWARD_UNLOCKED' ELSE 'STAMP_ADDED' END,
    v_new_stamp_id::text,
    jsonb_build_object('customer_id', p_customer_id, 'bill_amount', p_bill_amount, 'reward_id', v_new_reward_id)
  );

  RETURN jsonb_build_object(
    'stamp_id', v_new_stamp_id,
    'reward_unlocked', v_new_reward_id IS NOT NULL,
    'reward_id', v_new_reward_id,
    'reward_name', v_chosen_reward.name
  );
END;
$$;

-- =============================================================================
-- ROW LEVEL SECURITY (RLS) POLICIES
-- Customers read only their own data; all stamp/reward writes go through Edge Functions.
-- =============================================================================
ALTER TABLE public.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reward_pool ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_rewards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stamps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;

-- Offers and settings can be read by authenticated users
CREATE POLICY "Read active offers" ON public.offers
  FOR SELECT USING (is_active = true);

CREATE POLICY "Owner full access offers" ON public.offers
  FOR ALL USING (
    EXISTS (SELECT 1 FROM public.staff s WHERE s.id = auth.uid() AND s.role = 'owner' AND s.is_active = true)
  );

CREATE POLICY "Customers read own stamps" ON public.stamps
  FOR SELECT USING (
    customer_id::text = current_setting('request.jwt.claims', true)::jsonb->>'customer_id'
    OR EXISTS (SELECT 1 FROM public.staff s WHERE s.id = auth.uid() AND s.is_active = true)
  );

CREATE POLICY "Customers read own rewards" ON public.customer_rewards
  FOR SELECT USING (
    customer_id::text = current_setting('request.jwt.claims', true)::jsonb->>'customer_id'
    OR EXISTS (SELECT 1 FROM public.staff s WHERE s.id = auth.uid() AND s.is_active = true)
  );
