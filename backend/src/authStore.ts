import type { TelegramClient } from 'telegram';

export interface AuthTxRecord {
  authTxId: string;
  phoneNumber: string;
  phoneCodeHash: string;
  client: TelegramClient;
  stage: 'code' | 'password';
  expiresAt: number;
  /** Wrong code / wrong password attempts made against this transaction. */
  failedAttempts: number;
}

const TX_TTL_MS = 10 * 60 * 1000;
export const MAX_ACTIVE_TRANSACTIONS = 200;
export const MAX_FAILED_ATTEMPTS = 5;

export class AuthTransactionStore {
  private readonly records = new Map<string, AuthTxRecord>();

  get size(): number {
    return this.records.size;
  }

  isFull(): boolean {
    return this.records.size >= MAX_ACTIVE_TRANSACTIONS;
  }

  set(record: Omit<AuthTxRecord, 'expiresAt' | 'failedAttempts'>): AuthTxRecord {
    const full: AuthTxRecord = { ...record, failedAttempts: 0, expiresAt: Date.now() + TX_TTL_MS };
    this.records.set(full.authTxId, full);
    return full;
  }

  get(authTxId: string): AuthTxRecord | null {
    const entry = this.records.get(authTxId);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      void this.deleteAndDestroy(authTxId);
      return null;
    }
    return entry;
  }

  touchForTwoFactor(authTxId: string): void {
    const entry = this.records.get(authTxId);
    if (!entry) return;
    entry.stage = 'password';
    entry.failedAttempts = 0;
    entry.expiresAt = Date.now() + TX_TTL_MS;
  }

  /** Records a failed attempt; returns true once the transaction must be discarded. */
  registerFailedAttempt(authTxId: string): boolean {
    const entry = this.records.get(authTxId);
    if (!entry) return true;
    entry.failedAttempts += 1;
    return entry.failedAttempts >= MAX_FAILED_ATTEMPTS;
  }

  /** Drops any open transaction for the same phone so abandoned logins never pile up connections. */
  async deleteByPhone(phoneNumber: string): Promise<void> {
    const ids: string[] = [];
    for (const [id, entry] of this.records.entries()) {
      if (entry.phoneNumber === phoneNumber) ids.push(id);
    }
    for (const id of ids) await this.deleteAndDestroy(id);
  }

  async deleteAndDestroy(authTxId: string): Promise<void> {
    const entry = this.records.get(authTxId);
    this.records.delete(authTxId);
    if (entry?.client) {
      try {
        await entry.client.destroy();
      } catch {
        // Ignore teardown errors
      }
    }
  }

  async destroyAll(): Promise<void> {
    await Promise.allSettled([...this.records.keys()].map((id) => this.deleteAndDestroy(id)));
  }

  async sweepExpired(): Promise<number> {
    const now = Date.now();
    const expiredIds: string[] = [];
    for (const [id, entry] of this.records.entries()) {
      if (now > entry.expiresAt) expiredIds.push(id);
    }
    for (const id of expiredIds) await this.deleteAndDestroy(id);
    return expiredIds.length;
  }
}
