import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DisposedLockerError } from "@locking/errors";
import { Collection } from "@collection";
import { Database } from "@engine/database";

// Database reads the directory synchronously. Restore it before yielding.
function openDatabase(root: string) {
  const previous = process.env.NEISANDB_DATA_DIR;
  try {
    process.env.NEISANDB_DATA_DIR = root;
    return new Database("app");
  } finally {
    if (previous === undefined) delete process.env.NEISANDB_DATA_DIR;
    else process.env.NEISANDB_DATA_DIR = previous;
  }
}

function check(
  name: string,
  run: (users: Collection, db: Database) => Promise<void>,
) {
  test(
    name,
    async () => {
      const root = await mkdtemp(join(tmpdir(), "neisandb-"));
      try {
        await using db = openDatabase(root);
        await run(db.collection("users"), db);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
    15_000,
  );
}

async function acquire(users: Collection, id: string) {
  const result = await users.acquire(id, 10_000);
  if (!result) throw new Error(`Expected to acquire ${id}`);
  return result;
}

describe("Collection concurrency", () => {
  check(
    "100 clients take turns in request order with distinct keys",
    async (users) => {
      const id = await users.insert({ count: 0 });
      const order: number[] = [];
      const keys = await Promise.all(
        Array.from({ length: 100 }, async (_, client) => {
          const { key } = await acquire(users, id);
          order.push(client);
          expect(users.release(id, key)).toBe(true);
          return key;
        }),
      );
      expect(order).toEqual(Array.from({ length: 100 }, (_, i) => i));
      expect(new Set(keys).size).toBe(100);
    },
  );

  check(
    "100 documents can be locked together and updated independently",
    async (users) => {
      const docs = Array.from({ length: 100 }, (_, i) => ({ index: i }));
      const { inserted, errors } = await users.insertMany(docs);
      expect(errors).toEqual([]);
      expect(inserted).toHaveLength(100);
      const locks = await Promise.all(inserted.map((id) => acquire(users, id)));
      await Promise.all(
        inserted.map(async (id, i) => {
          const lock = locks[i]!;
          expect(lock.document.index).toBe(i);
          const result = await users.update(id, lock.key, {
            $set: { owner: i },
          });
          expect(result?.owner).toBe(i);
        }),
      );
      const stored = await users.find({});
      expect(stored).toHaveLength(100);
      for (const doc of stored) expect(doc.owner).toBe(doc.index);
    },
  );

  check(
    "100 read-modify-write operations lose no increments",
    async (users) => {
      const id = await users.insert({ count: 0 });
      const counts = await Promise.all(
        Array.from({ length: 100 }, async () => {
          const { document, key } = await acquire(users, id);
          if (typeof document.count !== "number")
            throw new Error("Missing count");
          const result = await users.update(id, key, {
            $set: { count: document.count + 1 },
          });
          return result?.count;
        }),
      );
      expect(new Set(counts).size).toBe(100);
      expect((await users.findOne(id))?.count).toBe(100);
    },
  );

  check(
    "expiration hands ownership to queued clients in order",
    async (_, db) => {
      await using records = new Collection(db, "records", { duration: 500 });
      const id = await records.insert({ value: 1 });
      const owner = await acquire(records, id);
      const order: number[] = [];
      await Promise.all(
        [1, 2, 3].map(async (client) => {
          const { key } = await acquire(records, id);
          order.push(client);
          expect(records.release(id, owner.key)).toBe(false);
          expect(records.release(id, key)).toBe(true);
        }),
      );
      expect(order).toEqual([1, 2, 3]);
    },
  );

  check(
    "database shutdown rejects every queued acquisition",
    async (users, db) => {
      const id = await users.insert({ value: 1 });
      await acquire(users, id);
      const waiting = Promise.allSettled(
        Array.from({ length: 5 }, () => users.acquire(id)),
      );
      await db.close();
      for (const result of await waiting) {
        expect(result).toMatchObject({
          status: "rejected",
          reason: expect.any(DisposedLockerError),
        });
      }
    },
  );

  check(
    "a failed write hands the unchanged document to the next writer",
    async (users) => {
      const id = await users.insert({ name: "Ada", count: 0 });
      const owner = await acquire(users, id);
      const writer = acquire(users, id);
      const reader = acquire(users, id);
      await expect(
        users.update(id, owner.key, {
          $set: { count: 99, "name.first": "A" },
        }),
      ).rejects.toBeInstanceOf(TypeError);
      const next = await writer;
      expect(next.document).toEqual(owner.document);
      const updated = await users.update(id, next.key, { $set: { count: 1 } });
      expect(updated?.count).toBe(1);
      const last = await reader;
      expect(last.document.count).toBe(1);
      expect(users.release(id, last.key)).toBe(true);
    },
  );
});
