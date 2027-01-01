import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ZodError } from "zod/v4";
import { Database } from "@engine/database";
import { DisposedError } from "@utils/errors";

// Database reads the directory synchronously. Restore it before yielding.
function openDatabase(root: string, name = "app") {
  const previous = process.env.NEISANDB_DATA_DIR;
  try {
    process.env.NEISANDB_DATA_DIR = root;
    return new Database(name);
  } finally {
    if (previous === undefined) delete process.env.NEISANDB_DATA_DIR;
    else process.env.NEISANDB_DATA_DIR = previous;
  }
}

function check(
  name: string,
  run: (db: Database, root: string) => Promise<void>,
) {
  test(name, async () => {
    const root = await mkdtemp(join(tmpdir(), "neisandb-engine-"));
    try {
      await using db = openDatabase(root, "App");
      await run(db, root);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
}

describe("Database", () => {
  check(
    "creates the normalized directory under the configured root",
    async (db, root) => {
      expect(db.name).toBe("app");
      expect(db.directory).toBe(join(root, "app"));
      expect((await stat(db.directory)).isDirectory()).toBe(true);
    },
  );

  check(
    "normalizes collection names and shares the cached instance",
    async (db) => {
      const users = db.collection("Users_1");
      expect(users.name).toBe("users_1");
      expect(db.collection("USERS_1")).toBe(users);
    },
  );

  check(
    "rejects invalid names and traversal in both namespaces",
    async (db, root) => {
      for (const name of [
        "",
        ".",
        "..",
        "../app",
        "a/b",
        "a\\b",
        "1app",
        "a b",
      ]) {
        expect(() => openDatabase(root, name)).toThrow(ZodError);
        expect(() => db.collection(name)).toThrow(ZodError);
      }
    },
  );

  check("isolates collections in one database", async (db) => {
    const id = await db.collection("users").insert({ value: 1 });
    expect(await db.collection("teams").findOne(id)).toBeNull();
  });

  check(
    "isolates identically named collections across databases",
    async (db, root) => {
      await using other = openDatabase(root, "other");
      const id = await db.collection("users").insert({ value: 1 });
      expect(await other.collection("users").findOne(id)).toBeNull();
      expect(await other.dropCollection(db.collection("users"))).toBe(false);
      expect(await db.collection("users").count({})).toBe(1);
    },
  );

  check("reopening the database preserves documents", async (db, root) => {
    const id = await db.collection("users").insert({ value: 42 });
    await db.close();
    await using reopened = openDatabase(root);
    expect((await reopened.collection("users").findOne(id))?.value).toBe(42);
  });

  check(
    "a stale handle cannot evict or destroy a reopened collection",
    async (db) => {
      const old = db.collection("users");
      await old.close();
      const current = db.collection("users");
      expect(current).not.toBe(old);
      expect(db.closeCollection(old)).toBe(false);
      expect(await db.dropCollection(old)).toBe(false);
      expect(db.collection("users")).toBe(current);
    },
  );

  check("dropping the current collection removes its data", async (db) => {
    const users = db.collection("users");
    await users.insert({ value: 1 });
    expect(await db.dropCollection(users)).toBe(true);
    expect(await db.dropCollection(users)).toBe(false);
    expect(await db.collection("users").count({})).toBe(0);
  });

  check("close disposes all cached collections", async (db) => {
    const collections = [db.collection("users"), db.collection("teams")];
    await db.close();
    for (const collection of collections)
      expect(collection.disposed).toBe(true);
  });

  check(
    "repeated close is safe and leaves the database disposed",
    async (db) => {
      await db.close();
      await db.close();
      expect(db.disposed).toBe(true);
      expect(() => db.collection("users")).toThrow(DisposedError);
    },
  );

  check(
    "concurrent close calls all wait for collection shutdown",
    async (db) => {
      const users = db.collection("users");
      const close = users.close.bind(users);
      const gate = Promise.withResolvers<void>();
      let calls = 0;
      users.close = async () => {
        calls++;
        await gate.promise;
        return close();
      };
      const closing = Promise.all(
        Array.from({ length: 5 }, async () => {
          await db.close();
          return users.disposed;
        }),
      );
      await Promise.resolve();
      gate.resolve();
      expect(await closing).toEqual([true, true, true, true, true]);
      expect(calls).toBe(1);
    },
  );

  check("shutdown drains pending writes before reopening", async (db, root) => {
    const users = db.collection("users");
    const docs = Array.from({ length: 32 }, (_, i) => ({ i }));
    const [batch] = await Promise.all([users.insertMany(docs), db.close()]);
    expect(batch.errors).toEqual([]);
    await using reopened = openDatabase(root);
    expect(await reopened.collection("users").count({})).toBe(docs.length);
  });
});
