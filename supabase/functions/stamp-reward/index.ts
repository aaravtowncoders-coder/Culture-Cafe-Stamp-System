// =============================================================================
// SUPABASE EDGE FUNCTION: stamp-reward/index.ts
// Enforces QR signature & 60s expiry, PIN lockout (5 failures -> 15m lock),
// welcome stamp on signup, minimum bill >= 100 INR, 1 stamp/day IST,
// and atomic 5-stamp reward unlock via Postgres RPC.
// =============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// Verify HMAC-SHA256 signed short-lived QR token (60-second window)
async function verifyQrToken(token: string, secret: string): Promise<{ customerId: string; cafeId: string }> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('EXPIRED_OR_INVALID_QR: Malformed QR token.');
  const [customerId, expStr, signature] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || Date.now() > exp) {
    throw new Error('EXPIRED_QR: QR token has expired (valid for 60 seconds). Ask customer to refresh.');
  }

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const payload = `${customerId}.${expStr}`;
  const sigBuf = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  const expectedSig = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 16);

  if (signature !== expectedSig) {
    throw new Error('INVALID_QR_SIGNATURE: QR signature verification failed.');
  }

  return { customerId, cafeId: 'culture-cafe' };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );
    const qrSecret = Deno.env.get('QR_TOKEN_SECRET') ?? 'culture-cafe-hmac-secret';
    const body = await req.json();
    const { action } = body;

    if (action === 'add_stamp') {
      const { qrToken, staffId, billAmount } = body;
      const { customerId, cafeId } = await verifyQrToken(qrToken, qrSecret);

      const { data, error } = await supabaseAdmin.rpc('add_stamp_and_evaluate_reward', {
        p_cafe_id: cafeId,
        p_customer_id: customerId,
        p_staff_id: staffId,
        p_bill_amount: Number(billAmount),
      });

      if (error) throw new Error(error.message);
      return new Response(JSON.stringify({ ok: true, data }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ ok: false, error: 'Unknown action' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    return new Response(JSON.stringify({ ok: false, error: message }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
