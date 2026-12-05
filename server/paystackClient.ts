import crypto from 'crypto';

/**
 * Paystack Payment Gateway Client (Server-Side Only)
 *
 * Uses PAYSTACK_PUBLIC_KEY and PAYSTACK_SECRET_KEY strictly from process.env.
 * Automatically detects Test vs Live mode from key prefixes (pk_test_/sk_test_ vs pk_live_/sk_live_)
 * and enforces Nigerian Naira (NGN) for all Test Mode transactions.
 */

export type PaystackMode = 'test' | 'live' | 'unconfigured' | 'mismatch';

export interface PaystackInitializeParams {
  email: string;
  amountKobo: number;
  currency: string;
  reference: string;
  callbackUrl?: string;
  metadata?: Record<string, unknown>;
}

export interface PaystackInitializeResponse {
  status: boolean;
  message: string;
  data?: {
    authorization_url: string;
    access_code: string;
    reference: string;
  };
}

export interface PaystackVerifyData {
  id: number;
  domain: string;
  status: 'success' | 'failed' | 'abandoned' | 'reversed' | 'ongoing' | 'pending' | string;
  reference: string;
  amount: number;
  currency: string;
  gateway_response?: string;
  channel?: string;
  paid_at?: string | null;
  created_at?: string;
  metadata?: Record<string, unknown> | null;
  customer?: {
    email?: string;
  };
}

export interface PaystackVerifyResponse {
  status: boolean;
  message: string;
  data?: PaystackVerifyData;
}

const EPHEMERAL_META_SECRET = crypto.randomBytes(32).toString('hex');

function getCleanEnv(name: string): string {
  return (process.env[name] || '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/[\r\n]+/g, '')
    .trim();
}

function getMetadataSigningSecret(): string {
  return (
    getCleanEnv('SESSION_SECRET') ||
    getCleanEnv('PAYSTACK_SECRET_KEY') ||
    EPHEMERAL_META_SECRET
  );
}

class PaystackClient {
  public getPublicKey(): string {
    return getCleanEnv('PAYSTACK_PUBLIC_KEY');
  }

  private getSecretKey(): string {
    return getCleanEnv('PAYSTACK_SECRET_KEY');
  }

  public getMode(): PaystackMode {
    const pub = this.getPublicKey();
    const sec = this.getSecretKey();
    if (!pub || !sec) return 'unconfigured';

    const pubLive = pub.startsWith('pk_live_');
    const secLive = sec.startsWith('sk_live_');
    const pubTest = pub.startsWith('pk_test_');
    const secTest = sec.startsWith('sk_test_');

    if ((pubLive && secTest) || (pubTest && secLive)) {
      return 'mismatch';
    }

    const envMode = getCleanEnv('PAYSTACK_MODE').toLowerCase();
    if (envMode === 'test') {
      if (pubLive || secLive) return 'mismatch';
      return pubTest && secTest ? 'test' : 'unconfigured';
    }
    if (envMode === 'live') {
      if (pubTest || secTest) return 'mismatch';
      return pubLive && secLive ? 'live' : 'unconfigured';
    }

    if (secLive && pubLive) return 'live';
    if (secTest && pubTest) return 'test';
    return 'unconfigured';
  }

  public isConfigured(): boolean {
    const mode = this.getMode();
    return mode === 'test' || mode === 'live';
  }

  public getActiveTransactionCurrency(): string {
    const mode = this.getMode();
    // Strictly enforce NGN for all Test Mode transactions
    if (mode !== 'live') {
      return 'NGN';
    }
    const configured = getCleanEnv('PAYSTACK_LIVE_CURRENCY').toUpperCase();
    return configured || 'NGN';
  }

  public getPublicConfig() {
    const mode = this.getMode();
    return {
      configured: this.isConfigured(),
      mode,
      publicKey: this.isConfigured() ? this.getPublicKey() : '',
      currency: this.getActiveTransactionCurrency(),
      testMode: mode !== 'live',
    };
  }

  public signMetadataSnapshot(payload: {
    reference: string;
    amountKobo: number;
    currency: string;
    idempotencyKey: string;
    orderRefCandidate: string;
    snapshot: Record<string, unknown>;
  }): string {
    const canonical = JSON.stringify(payload);
    return crypto
      .createHmac('sha256', getMetadataSigningSecret())
      .update(canonical)
      .digest('hex');
  }

  public verifyMetadataSnapshot(
    payload: {
      reference: string;
      amountKobo: number;
      currency: string;
      idempotencyKey: string;
      orderRefCandidate: string;
      snapshot: Record<string, unknown>;
    },
    signature: string
  ): boolean {
    if (!signature || typeof signature !== 'string') return false;
    const expected = this.signMetadataSnapshot(payload);
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(signature.trim(), 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  public verifyWebhookSignature(rawBody: Buffer, signatureHeader?: string): boolean {
    const secret = this.getSecretKey();
    if (!secret || !signatureHeader || !rawBody || rawBody.length === 0) return false;
    const expected = crypto.createHmac('sha512', secret).update(rawBody).digest('hex');
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(signatureHeader.trim().toLowerCase(), 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  public async initializeTransaction(
    params: PaystackInitializeParams
  ): Promise<PaystackInitializeResponse> {
    const secret = this.getSecretKey();
    const mode = this.getMode();
    if (!secret || mode === 'unconfigured') {
      throw new Error('Paystack credentials are not configured on the server.');
    }
    if (mode === 'mismatch') {
      throw new Error('Paystack public and secret keys do not belong to the same mode (test vs live).');
    }

    let res: globalThis.Response;
    try {
      res = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: params.email,
          amount: Math.round(params.amountKobo),
          currency: params.currency,
          reference: params.reference,
          callback_url: params.callbackUrl,
          metadata: params.metadata || {},
        }),
        signal: AbortSignal.timeout(12000),
      });
    } catch (err: any) {
      if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
        throw new Error('Paystack payment initialization timed out. Please try again.');
      }
      throw err;
    }

    const rawText = await res.text().catch(() => '');
    let json: PaystackInitializeResponse | null = null;
    try {
      json = rawText ? (JSON.parse(rawText) as PaystackInitializeResponse) : null;
    } catch {
      json = null;
    }

    if (!res.ok || !json?.status || !json?.data?.access_code) {
      const rawMsg = json?.message || `Paystack initialization failed (HTTP ${res.status}).`;
      if (res.status === 401 || /invalid key/i.test(rawMsg)) {
        const modeLabel = mode === 'live' ? 'Live Mode' : 'Test Mode';
        throw new Error(
          `Paystack rejected the server PAYSTACK_SECRET_KEY. Verify PAYSTACK_PUBLIC_KEY, PAYSTACK_SECRET_KEY, and PAYSTACK_MODE belong to the same Paystack ${modeLabel} account.`
        );
      }
      throw new Error(rawMsg);
    }

    return json;
  }

  public async verifyTransaction(reference: string): Promise<PaystackVerifyResponse> {
    const secret = this.getSecretKey();
    const mode = this.getMode();
    if (!secret) {
      throw new Error('Paystack secret key is not configured on the server.');
    }
    const cleanRef = reference.trim();
    if (!cleanRef || !/^[A-Za-z0-9._-]{4,120}$/.test(cleanRef)) {
      throw new Error('Invalid payment reference format.');
    }

    let res: globalThis.Response;
    try {
      res = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(cleanRef)}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${secret}`,
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(12000),
        }
      );
    } catch (err: any) {
      if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
        throw new Error('Paystack verification timed out. Click Retry Verification to check again.');
      }
      throw err;
    }

    const rawText = await res.text().catch(() => '');
    let json: PaystackVerifyResponse | null = null;
    try {
      json = rawText ? (JSON.parse(rawText) as PaystackVerifyResponse) : null;
    } catch {
      json = null;
    }

    if (!res.ok && !json?.data) {
      const rawMsg = json?.message || `Unable to verify transaction (HTTP ${res.status}).`;
      if (res.status === 401 || /invalid key/i.test(rawMsg)) {
        const modeLabel = mode === 'live' ? 'Live Mode' : 'Test Mode';
        throw new Error(
          `Paystack rejected the server PAYSTACK_SECRET_KEY during verification. Verify PAYSTACK_PUBLIC_KEY and PAYSTACK_SECRET_KEY belong to the same Paystack ${modeLabel} account.`
        );
      }
      throw new Error(rawMsg);
    }
    if (!json) {
      throw new Error(`Invalid response received from Paystack verification (HTTP ${res.status}).`);
    }
    return json;
  }
}

export const paystackClient = new PaystackClient();
