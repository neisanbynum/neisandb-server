import { randomUUIDv7 } from "bun";
import { EnhancedMap } from "../utils/enhanced-map";

export interface RecordLock {
  key: string;
  expires: number;
}

export class LockError extends Error {
  constructor(id: number) {
    super(`Lock exists for document id: ${id}`);
  }
}

export class RecordLocker {
  private locks = new EnhancedMap<number, RecordLock>();
  private cleaner: NodeJS.Timeout;

  constructor() {
    this.cleaner = setInterval(() => {
      this.cleanup();
    }, 1000 * 5);
  }

  private get expiration(): number {
    return performance.now() + 10_000;
  }

  cleanup() {
    const now = performance.now();

    for (const [id, lock] of this.locks) {
      if (now >= lock.expires) {
        this.locks.delete(id);
      }
    }
  }

  dispose() {
    clearInterval(this.cleaner);
  }

  lock(id: number): string {
    if (this.locks.has(id) && this.locks.get(id).expires > performance.now()) {
      throw new LockError(id);
    }

    const key = randomUUIDv7("base64");
    this.locks.set(id, { key, expires: this.expiration });
    return key;
  }

  authorize(id: number, key: string): boolean {
    if (!this.locks.has(id)) return false;

    const lock = this.locks.get(id);
    if (performance.now() >= lock.expires) return false;

    if (key === lock.key) {
      lock.expires = this.expiration;
      return true;
    }

    return false;
  }

  unlock(id: number, key: string): boolean {
    if (!this.locks.has(id)) return true;

    if (key === this.locks.get(id).key) {
      this.locks.delete(id);
      return true;
    }

    return false;
  }
}
