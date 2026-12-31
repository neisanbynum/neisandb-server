import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ZodError } from "zod/v4";
import type { Collection } from "@collection";
import { DocumentIDSchema } from "@collection/types";
import { Database } from "@engine/database";
import { LockError, LockTimeoutError } from "@locking/errors";
import { DisposedError } from "@utils/errors";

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
  test(name, async () => {
    const root = await mkdtemp(join(tmpdir(), "neisandb-"));
    try {
      await using db = openDatabase(root);
      await run(db.collection("users"), db);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
}

async function acquire(users: Collection, id: string) {
  const result = await users.acquire(id, 0);
  if (!result) throw new Error(`Expected to acquire ${id}`);
  return result;
}

const ageIndex = { name: "byAge", ddoc: "users", fields: ["age"] };

describe("Collection inserts and queries", () => {
  check(
    "insert generates a UUIDv7 and preserves nested data",
    async (users) => {
      const data = { name: "Ada", profile: { tags: ["admin"], active: true } };
      const id = await users.insert(data);
      expect(DocumentIDSchema.parse(id)).toBe(id);
      expect(await users.findOne(id)).toEqual({
        ...data,
        _id: id,
        _rev: expect.any(String),
      });
      expect(data).not.toHaveProperty("_id");
    },
  );

  check("rejects reserved insert fields before writing", async (users) => {
    for (const field of ["_id", "_rev"]) {
      await expect(users.insert({ [field]: "custom" })).rejects.toBeInstanceOf(
        ZodError,
      );
    }
    expect(await users.count({})).toBe(0);
  });

  check("insertMany returns unique IDs in input order", async (users) => {
    const docs = Array.from({ length: 32 }, (_, position) => ({ position }));
    const { inserted, errors } = await users.insertMany(docs);
    expect(errors).toEqual([]);
    expect(new Set(inserted).size).toBe(32);
    const results = await Promise.all(inserted.map((id) => users.findOne(id)));
    expect(results.map((doc) => doc?.position)).toEqual(
      docs.map((d) => d.position),
    );
    expect(await users.find({})).toHaveLength(32);
    expect(await users.count({ position: { $gte: 20 } })).toBe(12);
  });

  check("an empty batch writes nothing", async (users) => {
    expect(await users.insertMany([])).toEqual({ inserted: [], errors: [] });
    expect(await users.count({})).toBe(0);
  });

  check("missing records return empty results", async (users) => {
    const id = Bun.randomUUIDv7();
    expect(await users.findOne(id)).toBeNull();
    expect(await users.find({ active: true })).toEqual([]);
    expect(await users.acquire(id)).toBeNull();
    expect(await users.acquire(id, 0)).toBeNull();
  });

  check("findOne projects requested fields and identity", async (users) => {
    const id = await users.insert({ name: "Ada", age: 30 });
    expect(await users.findOne({ age: 30 }, { fields: ["name"] })).toEqual({
      name: "Ada",
      _id: id,
      _rev: expect.any(String),
    });
  });

  check("sorts before applying skip and limit", async (users) => {
    await users.insertMany([30, 10, 40, 20].map((age) => ({ age })));
    await users.createIndex(ageIndex);
    const page = await users.find(
      { age: { $gte: 10 } },
      { sort: [{ age: "desc" }], skip: 1, limit: 2 },
    );
    expect(page.map((doc) => doc.age)).toEqual([30, 20]);
  });

  check("rejects invalid pagination", async (users) => {
    await expect(users.find({}, { limit: 0 })).rejects.toBeInstanceOf(ZodError);
    await expect(users.find({}, { skip: -1 })).rejects.toBeInstanceOf(ZodError);
  });
});

describe("Collection locks and writes", () => {
  check(
    "acquire by filter hides the revision and release requires ownership",
    async (users) => {
      const id = await users.insert({ active: true });
      const lock = await users.acquire({ active: true });
      if (!lock) throw new Error("Expected a matching document");
      expect(lock.document).toEqual({ _id: id, active: true });
      expect(users.release(id, crypto.randomUUID())).toBe(false);
      await expect(users.acquire(id, 0)).rejects.toBeInstanceOf(LockError);
      expect(users.release(id, lock.key)).toBe(true);
      expect(users.release(id, lock.key)).toBe(false);
      expect((await acquire(users, id)).key).not.toBe(lock.key);
    },
  );

  check("a timeout leaves the owner in control", async (users) => {
    const id = await users.insert({ active: true });
    const { key } = await acquire(users, id);
    await expect(users.acquire(id, 25)).rejects.toBeInstanceOf(
      LockTimeoutError,
    );
    expect(users.release(id, key)).toBe(true);
  });

  check("aborting a waiter leaves the next waiter eligible", async (users) => {
    const id = await users.insert({ active: true });
    const { key } = await acquire(users, id);
    const controller = new AbortController();
    const waiting = users.acquire(id, 1000, controller.signal);
    controller.abort();
    await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
    const next = users.acquire(id, 1000);
    users.release(id, key);
    expect((await next)?.document._id).toBe(id);
  });

  check(
    "a queued reader receives the replacement without old fields",
    async (users) => {
      const id = await users.insert({ old: true });
      const { key } = await acquire(users, id);
      const next = users.acquire(id, 1000);
      expect(await users.replace(id, key, { name: "Ada" })).toBe(true);
      expect((await next)?.document).toEqual({ _id: id, name: "Ada" });
    },
  );

  check(
    "a filter cannot acquire a document that stopped matching",
    async (users) => {
      const id = await users.insert({ active: true });
      const { key } = await acquire(users, id);
      const next = users.acquire({ active: true }, 1000);
      await users.update(id, key, { $set: { active: false } });
      expect(await next).toBeNull();
      expect((await acquire(users, id)).document.active).toBe(false);
    },
  );

  check("an unrelated key cannot modify, replace or delete", async (users) => {
    const id = await users.insert({ age: 20 });
    const owner = await acquire(users, id);
    const key = crypto.randomUUID();
    expect(await users.update(id, key, { $set: { age: 21 } })).toBeNull();
    expect(await users.replace(id, key, { age: 22 })).toBe(false);
    expect(await users.delete(id, key)).toBe(false);
    expect((await users.findOne(id))?.age).toBe(20);
    expect(users.release(id, owner.key)).toBe(true);
  });

  check(
    "nested edits preserve siblings and persist after handoff",
    async (users) => {
      const id = await users.insert({
        profile: { age: 20, name: "Ada", old: true },
      });
      const { key } = await acquire(users, id);
      const updated = await users.update(id, key, {
        $set: { "profile.age": 21, "settings.color": null },
        $unset: ["profile.old", "missing.field"],
      });
      if (!updated) throw new Error("Expected an updated document");
      expect(updated).toEqual({
        _id: id,
        profile: { age: 21, name: "Ada" },
        settings: { color: null },
      });
      expect((await acquire(users, id)).document).toEqual(updated);
    },
  );

  check(
    "conflicting update paths fail before consuming the lock",
    async (users) => {
      const id = await users.insert({ profile: { age: 20 } });
      const { key } = await acquire(users, id);
      await expect(
        users.update(id, key, {
          $set: { profile: {}, "profile.age": 21 },
        }),
      ).rejects.toBeInstanceOf(ZodError);
      expect(users.release(id, key)).toBe(true);
    },
  );

  check(
    "failed traversal leaves no partial write and releases the lock",
    async (users) => {
      const id = await users.insert({ age: 20, name: "Ada" });
      const { key } = await acquire(users, id);
      await expect(
        users.update(id, key, {
          $set: { age: 21, "name.first": "A" },
        }),
      ).rejects.toBeInstanceOf(TypeError);
      expect((await acquire(users, id)).document).toEqual({
        _id: id,
        age: 20,
        name: "Ada",
      });
    },
  );

  check("deletion wakes a waiter with no document", async (users) => {
    const id = await users.insert({ age: 20 });
    const { key } = await acquire(users, id);
    const next = users.acquire(id, 1000);
    expect(await users.delete(id, key)).toBe(true);
    expect(await next).toBeNull();
    expect(await users.findOne(id)).toBeNull();
    expect(await users.delete(id, key)).toBe(false);
  });
});

describe("Collection indexes and lifecycle", () => {
  check(
    "duplicate index creation is idempotent across reopen",
    async (users, db) => {
      expect((await users.createIndex(ageIndex)).result).toBe("created");
      await users.close();
      const reopened = db.collection("users");
      expect((await reopened.createIndex(ageIndex)).result).toBe("exists");
      expect((await reopened.getIndexes()).indexes).toHaveLength(2);
    },
  );

  check(
    "deduplicates fields and preserves the partial selector",
    async (users) => {
      await users.createIndex({
        ...ageIndex,
        fields: ["age", "age"],
        partial_filter_selector: { active: true },
      });
      const { indexes } = await users.getIndexes();
      expect(
        indexes.find((index) => index.name === ageIndex.name)?.def,
      ).toMatchObject({
        fields: [{ age: "asc" }],
        partial_filter_selector: { active: { $eq: true } },
      });
    },
  );

  check(
    "deleting one index preserves its sibling and user data",
    async (users) => {
      const id = await users.insert({ age: 30, name: "Ada" });
      await users.createIndex(ageIndex);
      await users.createIndex({
        ...ageIndex,
        fields: ["name"],
        name: "byName",
      });
      expect(
        (
          await users.deleteIndex({
            ddoc: "_design/users",
            name: ageIndex.name,
          })
        ).ok,
      ).toBe(true);
      const { indexes } = await users.getIndexes();
      expect(indexes.map((index) => index.name).sort()).toEqual([
        "_all_docs",
        "byName",
      ]);
      expect((await users.findOne(id))?.name).toBe("Ada");
    },
  );

  check("rejects invalid index definitions", async (users) => {
    await expect(users.createIndex({ fields: [] })).rejects.toBeInstanceOf(
      ZodError,
    );
    await expect(
      users.deleteIndex({ name: "", ddoc: "users" }),
    ).rejects.toBeInstanceOf(ZodError);
  });

  check(
    "close waits for pending deletion and preserves documents",
    async (users, db) => {
      const id = await users.insert({ age: 30 });
      await users.createIndex(ageIndex);
      const deletion = users.deleteIndex({
        ddoc: "_design/users",
        name: ageIndex.name,
      });
      await Promise.all([deletion, users.close()]);
      const reopened = db.collection("users");
      expect((await reopened.getIndexes()).indexes).toHaveLength(1);
      expect((await reopened.findOne(id))?.age).toBe(30);
    },
  );

  check(
    "closed collections reject reads, writes and index operations",
    async (users) => {
      await users.close();
      await users.close();
      expect(users.disposed).toBe(true);
      await expect(users.find({})).rejects.toBeInstanceOf(DisposedError);
      await expect(users.insert({ age: 20 })).rejects.toBeInstanceOf(
        DisposedError,
      );
      await expect(users.createIndex(ageIndex)).rejects.toBeInstanceOf(
        DisposedError,
      );
      await expect(users.getIndexes()).rejects.toBeInstanceOf(DisposedError);
      await expect(users.deleteIndex(ageIndex)).rejects.toBeInstanceOf(
        DisposedError,
      );
    },
  );

  check("destroy clears only the selected collection", async (users, db) => {
    const teams = db.collection("teams");
    await users.insert({ name: "Ada" });
    await teams.insert({ name: "Blue" });
    await users.destroy();
    expect(await db.collection("users").count({})).toBe(0);
    expect(await teams.count({})).toBe(1);
  });
});
