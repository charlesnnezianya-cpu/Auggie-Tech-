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

function getMetadataSigningSecret(activeSecretKey?: string): string {
  return (
    getCleanEnv('SESSION_SECRET') ||
    activeSecretKey ||
    getCleanEnv('PAYSTACK_LIVE_SECRET_KEY') ||
    getCleanEnv('PAYSTACK_SECRET_KEY') ||
    getCleanEnv('PAYSTACK_TEST_SECRET_KEY') ||
    EPHEMERAL_META_SECRET
  );
}

export interface PaystackKeyDiagnostics {
  hasPublicKey: boolean;
  hasSecretKey: boolean;
  publicKeyMode: 'test' | 'live' | 'invalid' | 'missing';
  secretKeyMode: 'test' | 'live' | 'invalid' | 'missing';
  envMode: string;
}

class PaystackClient {
  private classifyKey(key: string, expectedPrefix: 'pk' | 'sk'): 'test' | 'live' | 'invalid' | 'missing' {
    if (!key) return 'missing';
    if (key.startsWith(`${expectedPrefix}_test_`)) return 'test';
    if (key.startsWith(`${expectedPrefix}_live_`)) return 'live';
    return 'invalid';
  }

  private getActiveKeyPair(): { publicKey: string; secretKey: string; envMode: string } {
    const envMode = getCleanEnv('PAYSTACK_MODE').toLowerCase();
    const basePub = getCleanEnv('PAYSTACK_PUBLIC_KEY');
    const baseSec = getCleanEnv('PAYSTACK_SECRET_KEY');
    const testPub = getCleanEnv('PAYSTACK_TEST_PUBLIC_KEY');
    const testSec = getCleanEnv('PAYSTACK_TEST_SECRET_KEY');
    const livePub = getCleanEnv('PAYSTACK_LIVE_PUBLIC_KEY');
    const liveSec = getCleanEnv('PAYSTACK_LIVE_SECRET_KEY');

    if (envMode === 'test') {
      return {
        publicKey: testPub || basePub,
        secretKey: testSec || baseSec,
        envMode,
      };
    }

    if (envMode === 'live') {
      return {
        publicKey: livePub || basePub,
        secretKey: liveSec || baseSec,
        envMode,
      };
    }

    // Default to LIVE mode when live keys are supplied and PAYSTACK_MODE is not explicitly set to "test"
    if (livePub || liveSec) {
      return {
        publicKey: livePub,
        secretKey: liveSec,
        envMode: 'live',
      };
    }

    return {
      publicKey: basePub,
      secretKey: baseSec,
      envMode,
    };
  }

  public getPublicKey(): string {
    return this.getActiveKeyPair().publicKey;
  }

  private getSecretKey(): string {
    return this.getActiveKeyPair().secretKey;
  }

  public getDiagnostics(): PaystackKeyDiagnostics {
    const { publicKey, secretKey, envMode } = this.getActiveKeyPair();
    return {
      hasPublicKey: Boolean(publicKey),
      hasSecretKey: Boolean(secretKey),
      publicKeyMode: this.classifyKey(publicKey, 'pk'),
      secretKeyMode: this.classifyKey(secretKey, 'sk'),
      envMode: envMode || 'auto',
    };
  }

  public getMode(): PaystackMode {
    const { publicKey, secretKey, envMode } = this.getActiveKeyPair();
    if (!publicKey || !secretKey) return 'unconfigured';

    const pubKind = this.classifyKey(publicKey, 'pk');
    const secKind = this.classifyKey(secretKey, 'sk');

    if (pubKind === 'invalid' || secKind === 'invalid') {
      return 'mismatch';
    }

    if (pubKind !== secKind) {
      return 'mismatch';
    }

    if (envMode === 'test') {
      return pubKind === 'test' ? 'test' : 'mismatch';
    }
    if (envMode === 'live') {
      return pubKind === 'live' ? 'live' : 'mismatch';
    }

    if (pubKind === 'live' && secKind === 'live') return 'live';
    if (pubKind === 'test' && secKind === 'test') return 'test';
    return 'unconfigured';
  }

  public getConfigError(): string | null {
    const mode = this.getMode();
    if (mode === 'test' || mode === 'live') return null;

    const diag = this.getDiagnostics();
    if (mode === 'unconfigured') {
      if (!diag.hasPublicKey && !diag.hasSecretKey) {
        return 'Paystack payment credentials are not configured on the server. Set matching PAYSTACK_PUBLIC_KEY and PAYSTACK_SECRET_KEY (pk_test_/sk_test_ for Test Mode or pk_live_/sk_live_ for Live Mode).';
      }
      if (!diag.hasPublicKey) {
        return 'PAYSTACK_PUBLIC_KEY is missing on the server. Add the matching public key for your configured Paystack mode.';
      }
      return 'PAYSTACK_SECRET_KEY is missing on the server. Add the matching secret key for your configured Paystack mode.';
    }

    if (diag.publicKeyMode === 'invalid' || diag.secretKeyMode === 'invalid') {
      return 'Paystack key format is invalid. Public keys must start with pk_test_ or pk_live_, and secret keys must start with sk_test_ or sk_live_.';
    }
    if (diag.publicKeyMode !== diag.secretKeyMode) {
      return `Paystack key mismatch detected: public key is ${diag.publicKeyMode} mode while secret key is ${diag.secretKeyMode} mode. Both keys must belong to the same mode.`;
    }
    if (diag.envMode === 'test' && diag.publicKeyMode === 'live') {
      return 'Paystack mode conflict: PAYSTACK_MODE is set to "test", but live keys are configured. Provide matching pk_test_/sk_test_ keys or set PAYSTACK_MODE="live".';
    }
    if (diag.envMode === 'live' && diag.publicKeyMode === 'test') {
      return 'Paystack mode conflict: PAYSTACK_MODE is set to "live", but test keys are configured. Provide matching pk_live_/sk_live_ keys or set PAYSTACK_MODE="test".';
    }
    return 'Payment configuration mismatch between Paystack keys and PAYSTACK_MODE.';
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
    const configured = this.isConfigured();
    return {
      configured,
      mode,
      publicKey: configured ? this.getPublicKey() : '',
      currency: this.getActiveTransactionCurrency(),
      testMode: mode !== 'live',
      configError: this.getConfigError(),
      diagnostics: this.getDiagnostics(),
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
      .createHmac('sha256', getMetadataSigningSecret(this.getSecretKey()))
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
