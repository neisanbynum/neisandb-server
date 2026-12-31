import { randomUUIDv7 } from "bun";
import { EnhancedMap } from "../../utils/enhanced-map";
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
  private readonly locks = new EnhancedMap<number, RecordLock>();
  private readonly queues = new EnhancedMap<number, Set<QueuedLock>>();

  private cleaner: ReturnType<typeof setInterval>;

  private readonly duration: number;
  private readonly timeout: number;
  private readonly maxQueueSize: number;

  private _disposed = false;

  constructor(options?: RecordLockerOptions) {
    const opts = RecordLockerOptionSchema.parse(options);

    this.duration = opts.duration;
    this.timeout = opts.timeout;
    this.maxQueueSize = opts.maxQueueSize;

    this.cleaner = setInterval(() => this.cleanup(), 1_000);
  }

  [Symbol.dispose]() {
    this.dispose();
  }

  private get expiration(): number {
    return performance.now() + this.duration;
  }
}
