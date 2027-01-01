import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Collection } from "@collection";
import { IndexNotFoundError } from "@collection/errors";
import { DatabaseManager } from "@engine";
import { startServer } from "@server";

const age = { name: "byAge", fields: ["age"], ddoc: "people" };
const byName = { name: "byName", fields: ["name"], ddoc: "people" };
const target = { name: age.name, ddoc: "_design/people" };

function check(
  title: string,
  run: (users: Collection, manager: DatabaseManager) => Promise<void>,
) {
  test(
    title,
    async () => {
      const root = await mkdtemp(join(tmpdir(), "neisandb-indexes-"));
      try {
        await using manager = new DatabaseManager();
        const previous = process.env.NEISANDB_DATA_DIR;
        let users: Collection;
        try {
          process.env.NEISANDB_DATA_DIR = root;
          users = manager.database("app").collection("users");
        } finally {
          if (previous === undefined) delete process.env.NEISANDB_DATA_DIR;
          else process.env.NEISANDB_DATA_DIR = previous;
        }
        await run(users, manager);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
    15000,
  );
}

async function names(users: Collection) {
  const { indexes } = await users.getIndexes();
  return indexes
    .filter((index) => index.ddoc === target.ddoc)
    .map((index) => index.name)
    .sort();
}

describe("Index concurrency", () => {
  check(
    "ten HTTP deletions return one success and nine INDEX_NOT_FOUND responses",
    async (users, manager) => {
      await users.createIndex(age);
      await using server = startServer({ port: 0 }, manager);
      const url = new URL("/v1/app/users/deleteIndex", server.url);
      const responses = await Promise.all(
        Array.from({ length: 10 }, async () => {
          const response = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ index: target }),
          });
          return { status: response.status, body: await response.json() };
        }),
      );
      expect(responses.filter((r) => r.status === 200)).toEqual([
        { status: 200, body: { data: { ok: true } } },
      ]);
      const missing = responses.filter((r) => r.status === 404);
      expect(missing).toHaveLength(9);
      for (const response of missing)
        expect(response.body).toEqual({ error: { code: "INDEX_NOT_FOUND" } });
      expect(await names(users)).toEqual([]);
    },
  );

  check("duplicate creates produce exactly one index", async (users) => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () => users.createIndex(age)),
    );
    expect(results.filter((r) => r.result === "created")).toHaveLength(1);
    expect(results.filter((r) => r.result === "exists")).toHaveLength(9);
    expect(await names(users)).toEqual([age.name]);
  });

  check(
    "competing deletes preserve sibling indexes and documents",
    async (users) => {
      const id = await users.insert({ age: 30, name: "Ada" });
      await Promise.all([users.createIndex(age), users.createIndex(byName)]);
      expect(await names(users)).toEqual([age.name, byName.name]);
      const results = await Promise.allSettled([
        users.deleteIndex(target),
        users.deleteIndex(target),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(results.find((r) => r.status === "rejected")).toMatchObject({
        reason: expect.any(IndexNotFoundError),
      });
      expect(await names(users)).toEqual([byName.name]);
      expect(await users.findOne(id)).toEqual({
        _id: id,
        age: 30,
        name: "Ada",
      });
    },
  );

  check(
    "a rejected mutation releases the mutex for queued operations",
    async (users) => {
      const results = await Promise.allSettled([
        users.deleteIndex(target),
        users.createIndex(age),
        users.deleteIndex(target),
      ]);
      expect(results[0]).toMatchObject({
        status: "rejected",
        reason: expect.any(IndexNotFoundError),
      });
      expect(results[1]).toMatchObject({
        status: "fulfilled",
        value: { result: "created" },
      });
      expect(results[2]).toMatchObject({
        status: "fulfilled",
        value: { ok: true },
      });
      expect(await names(users)).toEqual([]);
    },
  );

  check(
    "close drains queued mutations in order before reopening",
    async (users, manager) => {
      const [created, deleted, recreated] = await Promise.all([
        users.createIndex(age),
        users.deleteIndex(target),
        users.createIndex(age),
        users.close(),
      ]);
      expect(created.result).toBe("created");
      expect(deleted.ok).toBe(true);
      expect(recreated.result).toBe("created");
      expect(await names(manager.database("app").collection("users"))).toEqual([
        age.name,
      ]);
    },
  );
});
