declare module '@paystack/inline-js' {
  export interface PaystackTransactionResult {
    id?: number | string;
    reference: string;
    message?: string;
    status?: string;
    trans?: string;
  }

  export interface PaystackLoadResult {
    id?: number | string;
    accessCode?: string;
    customer?: Record<string, unknown>;
  }

  export interface PaystackErrorResult {
    message?: string;
  }

  export interface PaystackCallbacks {
    onSuccess?: (transaction: PaystackTransactionResult) => void;
    onCancel?: () => void;
    onLoad?: (data: PaystackLoadResult) => void;
    onError?: (error: PaystackErrorResult) => void;
  }

  export interface PaystackNewTransactionOptions extends PaystackCallbacks {
    key: string;
    email: string;
    amount: number;
    currency?: string;
    reference?: string;
    firstName?: string;
    lastName?: string;
    phone?: string;
    metadata?: Record<string, unknown>;
  }

  export default class PaystackPop {
    static isLoaded?(): boolean;
    resumeTransaction(accessCode: string, callbacks?: PaystackCallbacks): unknown;
    newTransaction(options: PaystackNewTransactionOptions): unknown;
    cancelTransaction(idOrTransaction: unknown): void;
  }
}
