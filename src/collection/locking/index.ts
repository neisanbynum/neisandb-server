import { randomUUIDv7 } from "bun";
import { EnhancedMap } from "../../utils/enhanced-map";
import {
  DisposedLockerError,
  LockError,
  LockQueueFullError,
  LockTimeoutError,
} from "./errors";
import type { QueuedLock, RecordLock, RecordLockerOptions } from "./types";

export class RecordLocker {
  private readonly locks = new EnhancedMap<number, RecordLock>();
  private readonly queues = new EnhancedMap<number, Set<QueuedLock>>();

  private cleaner: ReturnType<typeof setInterval>;

  private readonly duration: number;
  private readonly timeout: number;
  private readonly maxQueueSize: number;

  private disposed = false;

  constructor(options: RecordLockerOptions = {}) {
    this.duration = options.duration ?? 10_000;
    this.timeout = options.timeout ?? 30_000;
    this.maxQueueSize = options.maxQueueSize ?? 100;

    if (!Number.isFinite(this.duration) || this.duration <= 0) {
      throw new RangeError("Invalid lock duration");
    }

    if (!Number.isFinite(this.timeout) || this.timeout < 0) {
      throw new RangeError("Invalid lock timeout");
    }

    if (!Number.isSafeInteger(this.maxQueueSize) || this.maxQueueSize < 0) {
      throw new RangeError("Invalid lock queue size");
    }

    this.cleaner = setInterval(() => this.cleanup(), 1_000);
  }

  [Symbol.dispose]() {
    clearInterval(this.cleaner);
  }

  private get expiration(): number {
    return performance.now() + this.duration;
  }

  private advance(id: number): void {
    this.locks.delete(id);

    const queue = this.queues.getOrInsertComputed(
      id,
      () => new Set<QueuedLock>(),
    );

    for (const queued of queue) {
      queue.delete(queued);
      queued.dispose();

      if (performance.now() >= queued.deadline) {
        queued.reject(new LockTimeoutError(id));
        continue;
      }

      const key = this.grant(id);

      if (!queue.size) {
        this.queues.delete(id);
      }

      queued.resolve(key);
      return;
    }

    this.queues.delete(id);
  }

  authorize(id: number, key: string): boolean {
    if (!this.locks.has(id)) return false;

    const lock = this.locks.get(id);
    if (performance.now() >= lock.expires) return false;

    if (key !== lock.key) return false;

    lock.expires = this.expiration;

    return true;
  }

  cleanup() {
    const now = performance.now();

    for (const [id, lock] of this.locks) {
      if (now >= lock.expires) {
        this.advance(id);
      }
    }
  }

  dispose() {
    if (this.disposed) return;

    this.disposed = true;

    clearInterval(this.cleaner);

    for (const queue of this.queues.values()) {
      for (const queued of queue) {
        queued.dispose();
        queued.reject(new DisposedLockerError());
      }
    }

    this.queues.clear();
    this.locks.clear();
  }

  private grant(id: number): string {
    const key = randomUUIDv7("base64");

    this.locks.set(id, {
      key,
      expires: this.expiration,
    });

    return key;
  }

  async lock(
    id: number,
    timeout = this.timeout,
    signal?: AbortSignal,
  ): Promise<string> {
    if (this.disposed) {
      throw new DisposedLockerError();
    }

    if (!Number.isFinite(timeout) || timeout < 0 || timeout > 2_147_483_647) {
      throw new RangeError("Invalid lock timeout");
    }

    signal?.throwIfAborted();

    const existing = this.locks.get(id);

    if (existing && performance.now() >= existing.expires) {
      this.advance(id);
    }

    if (!this.locks.has(id)) {
      return this.grant(id);
    }

    if (timeout === 0) {
      throw new LockError(id);
    }

    const queue = this.queues.getOrInsertComputed(
      id,
      () => new Set<QueuedLock>(),
    );

    if (queue.size >= this.maxQueueSize) {
      throw new LockQueueFullError(id);
    }

    this.queues.set(id, queue);

    return new Promise<string>((resolve, reject) => {
      const cancel = (error: Error) => {
        if (!queue.delete(queued)) return;

        queued.dispose();

        if (!queue.size && this.queues.get(id) === queue) {
          this.queues.delete(id);
        }

        reject(error);
      };

      const abort = () => {
        cancel(new DOMException("Lock acquisition aborted", "AbortError"));
      };

      const timer = setTimeout(() => {
        cancel(new LockTimeoutError(id));
      }, timeout);

      const queued: QueuedLock = {
        resolve,
        reject,
        deadline: performance.now() + timeout,

        dispose() {
          clearTimeout(timer);
          signal?.removeEventListener("abort", abort);
        },
      };

      queue.add(queued);

      signal?.addEventListener("abort", abort, { once: true });
    });
  }

  unlock(id: number, key: string): boolean {
    if (!this.locks.has(id)) return true;

    if (key !== this.locks.get(id).key) return false;

    this.advance(id);

    return true;
  }
}
