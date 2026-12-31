import type { DocumentID } from "@collection/types";
import { EnhancedMap } from "@utils/enhanced-map";
import {
  DisposedLockerError,
  LockError,
  LockQueueFullError,
  LockTimeoutError,
} from "./errors";
import {
  RecordLockerOptionSchema,
  type QueuedLock,
  type RecordLock,
  type RecordLockerOptions,
} from "./types";

export type * from "./types";

export class RecordLocker {
  private readonly locks = new EnhancedMap<DocumentID, RecordLock>();

  private readonly queues = new EnhancedMap<DocumentID, Set<QueuedLock>>();

  private readonly duration: number;
  readonly timeout: number;
  private readonly maxQueueSize: number;

  private _disposed = false;

  constructor(options?: RecordLockerOptions) {
    const opts = RecordLockerOptionSchema.parse(options);

    this.duration = opts.duration;
    this.timeout = opts.timeout;
    this.maxQueueSize = opts.maxQueueSize;
  }

  [Symbol.dispose]() {
    this.dispose();
  }

  get disposed(): boolean {
    return this._disposed;
  }

  private get expiration(): number {
    return performance.now() + this.duration;
  }

  private advance(id: DocumentID): void {
    if (this.locks.has(id)) {
      clearTimeout(this.locks.get(id).timer);
      this.locks.delete(id);
    }

    if (!this.queues.has(id)) return;

    const queue = this.queues.get(id);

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

  authorize(id: DocumentID, key: string): boolean {
    if (!this.locks.has(id)) return false;

    const lock = this.locks.get(id);

    if (lock.writing) return false;

    if (performance.now() >= lock.expires) {
      this.advance(id);
      return false;
    }

    if (lock.key !== key) return false;

    lock.expires = this.expiration;

    return true;
  }

  async commit(
    id: DocumentID,
    key: string,
    write: (rev: string) => Promise<unknown>,
  ): Promise<boolean> {
    const rev = this.revision(id, key);

    if (rev === null) return false;

    const lock = this.locks.get(id);

    lock.writing = true;
    clearTimeout(lock.timer);

    try {
      await write(rev);

      return true;
    } finally {
      if (!this.disposed) {
        this.advance(id);
      }
    }
  }

  dispose(): void {
    if (this.disposed) return;

    this._disposed = true;

    for (const lock of this.locks.values()) {
      clearTimeout(lock.timer);
    }

    for (const queue of this.queues.values()) {
      for (const queued of queue) {
        queued.dispose();
        queued.reject(new DisposedLockerError());
      }
    }

    this.queues.clear();
    this.locks.clear();
  }

  private grant(id: DocumentID): string {
    const key = crypto.randomUUID();

    this.locks.set(id, {
      key,
      _rev: null,
      expires: this.expiration,
      timer: this.scheduleExpiration(id, key, this.duration),
    });

    return key;
  }

  async lock(
    id: DocumentID,
    timeout = this.timeout,
    signal?: AbortSignal,
  ): Promise<string> {
    if (this.disposed) {
      throw new DisposedLockerError();
    }

    if (!Number.isSafeInteger(timeout) || timeout < 0 || timeout > 60_000) {
      throw new RangeError("Invalid lock timeout");
    }

    signal?.throwIfAborted();

    if (
      this.locks.has(id) &&
      !this.locks.get(id).writing &&
      performance.now() >= this.locks.get(id).expires
    ) {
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

    return new Promise<string>((resolve, reject) => {
      const cancel = (error: Error) => {
        if (!queue.delete(queued)) return;

        queued.dispose();

        if (
          !queue.size &&
          this.queues.has(id) &&
          this.queues.get(id) === queue
        ) {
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

      signal?.addEventListener("abort", abort, {
        once: true,
      });
    });
  }

  renew(id: DocumentID, key: string): boolean {
    return this.authorize(id, key);
  }

  revision(id: DocumentID, key: string): string | null {
    if (!this.authorize(id, key)) return null;

    return this.locks.get(id)._rev;
  }

  private scheduleExpiration(
    id: DocumentID,
    key: string,
    delay: number,
  ): ReturnType<typeof setTimeout> {
    return setTimeout(() => {
      if (this.disposed || !this.locks.has(id)) return;

      const lock = this.locks.get(id);

      if (lock.writing || lock.key !== key) return;

      const remaining = lock.expires - performance.now();

      if (remaining > 0) {
        lock.timer = this.scheduleExpiration(id, key, remaining);
        return;
      }

      this.advance(id);
    }, Math.ceil(delay));
  }

  setRevision(id: DocumentID, key: string, _rev: string): boolean {
    if (!this.authorize(id, key)) return false;

    const lock = this.locks.get(id);

    if (lock._rev !== null) return false;

    lock._rev = _rev;

    return true;
  }

  unlock(id: DocumentID, key: string): boolean {
    if (!this.authorize(id, key)) return false;

    this.advance(id);

    return true;
  }
}
