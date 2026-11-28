# Culture Cafe — Non-Developer Setup & Free-Tier Guide (0 INR Running Cost)

Welcome! This step-by-step guide walks you through running the **Culture Cafe Digital Loyalty Stamp-Card PWA** with **₹0 / month** ongoing cost using free tiers only.

---

## Step 1: Create Your Free Database Project (Supabase Free Tier)
1. Go to [https://supabase.com](https://supabase.com) and click **Start your project** (sign up with your cafe email).
2. Click **New Project**, name it `Culture Cafe Loyalty`, choose a strong database password, and select **South Asia (Mumbai - ap-south-1)** so it is fast across India.
3. Select the **Free Plan ($0/month)** and wait ~2 minutes for the database to start.
4. In the left sidebar, click **SQL Editor** -> **New Query**.
5. Open the file `/supabase/schema.sql` from this project, copy the entire text, paste it into the SQL Editor, and click **Run**. This creates all 8 tables (`customers`, `staff`, `stamps`, `reward_pool`, `customer_rewards`, `offers`, `audit_log`, `settings`), Row Level Security (RLS), and the atomic 5-stamp reward transaction function.

## Step 2: Deploy the Edge Function
1. In the Supabase dashboard, go to **Edge Functions** -> **Deploy a new function via Editor**.
2. Name the function `stamp-reward` and paste the contents of `/supabase/functions/stamp-reward/index.ts`.
3. Under **Project Settings -> Edge Functions -> Secrets**, add `QR_TOKEN_SECRET` with any random secret phrase (for example, `culture-cafe-koramangala-2026-secret`).

## Step 3: Create the Owner Account & Up to 3 Cashier Staff Accounts
1. In Supabase, go to **Authentication** -> **Users** -> **Add User** -> **Create New User**.
2. Enter your Owner email and password, check **Auto Confirm User**, and click **Create User**.
3. Copy the newly created User UID and insert a row in the `staff` table with `role = 'owner'`.
4. Once logged into the **Culture Cafe Owner Dashboard** inside the app, open the **Staff Manager** tab to add, disable, or reset passwords for up to **3 Cashier Staff accounts**.

## Step 4: Deploy Frontend to Cloudflare Pages (Free Tier, Unlimited Bandwidth)
1. Create a free account at [https://dash.cloudflare.com](https://dash.cloudflare.com).
2. In the left menu, click **Workers & Pages** -> **Create** -> **Pages** -> **Connect to Git** (or upload the `dist` folder created by `npm run build`).
3. Set Build command to `npm run build` and Build output directory to `dist`.
4. Click **Save and Deploy**. Cloudflare automatically provides **HTTPS** (required so the cashier's phone browser can open the camera to scan QR codes).

---

## Staying Within 0 INR Free-Tier Limits (Important Notes)

1. **Supabase Pause-After-Inactivity Rule (7 Days)**:
   - On the Supabase Free Tier, a project is automatically paused if it receives **zero database traffic for 7 consecutive days**.
   - **How to prevent pausing**: As long as at least 1 customer or staff member opens the app once a week, the database stays awake automatically. If your cafe closes for a long holiday (>7 days) and the project pauses, simply log into your Supabase Dashboard and click **Restore Project** (takes ~1 minute, no data is lost).
2. **No Paid Cron Jobs Needed**:
   - All 15-day rolling stamp expiries and 15-day reward expiries are computed **at read time** in `Asia/Kolkata (IST)` by comparing `expires_at` against the current IST clock. You never need a paid background scheduler.
3. **No SMS / WhatsApp OTP Costs**:
   - Customers sign up and log in using their **10-digit Indian mobile number + 4-digit hashed PIN**, protected by a **5-failure 15-minute lockout**.
4. **Cloudflare Pages Free Limits**:
   - Cloudflare Pages Free Tier includes **unlimited static bandwidth** and free automatic SSL certificates, so even thousands of scans per month cost **0 INR**.
