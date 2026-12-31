import { RecordLocker } from "@locking";
import {
  DisposedLockerError,
  LockError,
  LockQueueFullError,
  LockTimeoutError,
} from "@locking/errors";
import { RecordLockKeySchema } from "@locking/types";
import { describe, expect, mock, test } from "bun:test";

describe("RecordLocker", () => {
  const id = Bun.randomUUIDv7();

  test("keys belong to one document and one acquisition", async () => {
    using locker = new RecordLocker();
    const other = Bun.randomUUIDv7();
    const key = await locker.lock(id);
    const otherKey = await locker.lock(other, 0);

    expect(RecordLockKeySchema.safeParse(key).success).toBe(true);
    expect(locker.authorize(other, key)).toBe(false);
    expect(locker.unlock(id, otherKey)).toBe(false);
    await expect(locker.lock(id, 0)).rejects.toBeInstanceOf(LockError);
    expect(locker.unlock(id, key)).toBe(true);

    const next = await locker.lock(id, 0);
    expect(next).not.toBe(key);
    expect(locker.renew(id, key)).toBe(false);
    expect(locker.authorize(id, next)).toBe(true);
  });

  test("rejects invalid timeouts before granting a lock", async () => {
    using locker = new RecordLocker();
    for (const timeout of [-1, 0.5, NaN, 60_001]) {
      await expect(locker.lock(id, timeout)).rejects.toBeInstanceOf(RangeError);
    }
  });

  test("hands ownership to one waiter at a time in FIFO order", async () => {
    using locker = new RecordLocker();
    const first = await locker.lock(id);
    const second = locker.lock(id);
    const third = locker.lock(id);

    expect(locker.unlock(id, first)).toBe(true);
    const key = await second;
    await expect(locker.lock(id, 0)).rejects.toBeInstanceOf(LockError);
    expect(locker.unlock(id, key)).toBe(true);
    expect(locker.authorize(id, await third)).toBe(true);
  });

  test("limits queue size and frees cancelled slots", async () => {
    using locker = new RecordLocker({ maxQueueSize: 10 });
    const key = await locker.lock(id);
    const controller = new AbortController();
    const cancelled = locker.lock(id, locker.timeout, controller.signal);
    const queue = Array.from({ length: 9 }, () => locker.lock(id));

    await expect(locker.lock(id)).rejects.toBeInstanceOf(LockQueueFullError);
    controller.abort();
    await expect(cancelled).rejects.toMatchObject({ name: "AbortError" });
    queue.push(locker.lock(id));
    expect(locker.unlock(id, key)).toBe(true);
    for (const pending of queue) {
      expect(locker.unlock(id, await pending)).toBe(true);
    }
  });

  test("an already aborted request cannot claim a free document", async () => {
    using locker = new RecordLocker();
    const pending = locker.lock(id, 0, AbortSignal.abort());
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    const key = await locker.lock(id, 0);
    expect(locker.unlock(id, key)).toBe(true);
  });

  test("a timed out waiter does not block the next request", async () => {
    using locker = new RecordLocker();
    const key = await locker.lock(id);
    const pending = locker.lock(id, 20);
    const next = locker.lock(id);
    await expect(pending).rejects.toBeInstanceOf(LockTimeoutError);
    expect(locker.unlock(id, key)).toBe(true);
    expect(locker.authorize(id, await next)).toBe(true);
  });

  test("expiration wakes a waiter without another locker call", async () => {
    using locker = new RecordLocker({ duration: 500 });
    const key = await locker.lock(id);
    const next = await locker.lock(id, 2_000);
    expect(locker.unlock(id, key)).toBe(false);
    expect(locker.authorize(id, next)).toBe(true);
  });

  test("renewal extends ownership beyond the original deadline", async () => {
    using locker = new RecordLocker({ duration: 500 });
    const key = await locker.lock(id);
    await Bun.sleep(300);
    expect(locker.renew(id, key)).toBe(true);
    await Bun.sleep(300);
    expect(locker.unlock(id, key)).toBe(true);
  });

  test("only the owner can bind a revision, once per lock", async () => {
    using locker = new RecordLocker();
    const key = await locker.lock(id);
    expect(locker.setRevision(id, "wrong", "1-a")).toBe(false);
    expect(locker.setRevision(id, key, "1-a")).toBe(true);
    expect(locker.setRevision(id, key, "2-b")).toBe(false);
    expect(locker.revision(id, "wrong")).toBeNull();
    expect(locker.revision(id, key)).toBe("1-a");
    locker.unlock(id, key);
    expect(locker.revision(id, await locker.lock(id))).toBeNull();
  });

  test("commit requires both ownership and a revision", async () => {
    using locker = new RecordLocker();
    const key = await locker.lock(id);
    const write = mock(async () => {});
    expect(await locker.commit(id, key, write)).toBe(false);
    locker.setRevision(id, key, "1-a");
    expect(await locker.commit(id, "wrong", write)).toBe(false);
    expect(write).not.toHaveBeenCalled();
  });

  test("a slow commit retains exclusive access past expiration", async () => {
    using locker = new RecordLocker({ duration: 500 });
    const key = await locker.lock(id);
    locker.setRevision(id, key, "1-a");
    const next = locker.lock(id);
    const granted = mock(() => {});
    void next.then(granted, () => {});
    const committed = await locker.commit(id, key, async (rev) => {
      expect(rev).toBe("1-a");
      await Bun.sleep(600);
      expect(granted).not.toHaveBeenCalled();
      expect(locker.unlock(id, key)).toBe(false);
      expect(await locker.commit(id, key, async () => {})).toBe(false);
      await expect(locker.lock(id, 0)).rejects.toBeInstanceOf(LockError);
    });
    expect(committed).toBe(true);
    expect(locker.authorize(id, await next)).toBe(true);
  });

  test("a failed write propagates its error and releases the lock", async () => {
    using locker = new RecordLocker();
    const key = await locker.lock(id);
    locker.setRevision(id, key, "1-a");
    const next = locker.lock(id);
    const error = new Error("write failed");
    const result = locker.commit(id, key, async () => {
      throw error;
    });
    await expect(result).rejects.toBe(error);
    expect(locker.authorize(id, await next)).toBe(true);
  });

  test("disposal invalidates owners and rejects queued and future requests", async () => {
    using locker = new RecordLocker();
    const key = await locker.lock(id);
    const queued = Promise.allSettled([locker.lock(id), locker.lock(id)]);

    locker.dispose();

    expect(locker.disposed).toBe(true);
    expect(locker.authorize(id, key)).toBe(false);

    for (const result of await queued) {
      expect(result).toMatchObject({
        status: "rejected",
        reason: expect.any(DisposedLockerError),
      });
    }

    await expect(locker.lock(id)).rejects.toBeInstanceOf(DisposedLockerError);
  });
});
