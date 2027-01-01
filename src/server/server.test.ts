import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer } from "@server";

function check(
  name: string,
  run: (
    post: (op: string, body?: unknown, status?: number) => Promise<any>,
    url: URL,
  ) => Promise<void>,
) {
  test(name, async () => {
    const root = await mkdtemp(join(tmpdir(), "neisandb-http-"));
    const previous = process.env.NEISANDB_DATA_DIR;
    process.env.NEISANDB_DATA_DIR = root;
    try {
      await using server = startServer({ port: 0 });
      await run(async (op, body = {}, status = 200) => {
        const res = await fetch(new URL("/v1/app/users/" + op, server.url), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const result = (await res.json()) as {
          data: unknown;
          error?: { code: string };
        };
        expect(res.status).toBe(status);
        return status === 200 ? result.data : result.error?.code;
      }, server.url);
    } finally {
      if (previous === undefined) delete process.env.NEISANDB_DATA_DIR;
      else process.env.NEISANDB_DATA_DIR = previous;
      await rm(root, { recursive: true, force: true });
    }
  });
}

check("HTTP routing and validation", async (post, url) => {
  expect((await fetch(new URL("/health", url))).status).toBe(200);
  expect(await post("constructor", {}, 404)).toBe("NOT_FOUND");
  expect(await post("insert", { document: { _rev: "bad" } }, 400)).toBe(
    "INVALID_REQUEST",
  );
  expect(await post("acquire", { search: {}, timeout: -1 }, 400)).toBe(
    "INVALID_REQUEST",
  );
  const path = new URL("/v1/app/users/find", url);
  expect((await fetch(path)).status).toBe(405);
  expect((await fetch(path, { method: "POST", body: "{}" })).status).toBe(415);
  expect(
    (
      await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{",
      })
    ).status,
  ).toBe(400);
});

check("HTTP lock handoff, stale keys and deletion", async (post) => {
  const id = await post("insert", { document: { count: 0 } });
  const { key } = await post("acquire", { search: { count: 0 } });
  expect(await post("acquire", { search: id, timeout: 0 }, 409)).toBe("LOCKED");
  expect(await post("acquire", { search: id, timeout: 25 }, 409)).toBe(
    "LOCK_TIMEOUT",
  );
  const waiting = post("acquire", { search: id, timeout: 2000 });
  await post("update", { id, key, update: { $set: { count: 1 } } });
  const next = await waiting;
  expect(next.document).toEqual({ _id: id, count: 1 });
  expect(await post("delete", { id, key }, 409)).toBe("INVALID_LOCK");
  expect(
    await post("replace", { id, key: next.key, document: { name: "Ada" } }),
  ).toBe(true);
  const owner = await post("acquire", { search: id });
  expect(owner.document).toEqual({ _id: id, name: "Ada" });
  expect(await post("release", { id, key: owner.key })).toBe(true);
  const last = await post("acquire", { search: id, timeout: 0 });
  expect(await post("delete", { id, key: last.key })).toBe(true);
  expect(await post("findOne", { search: id })).toBeNull();
});

check("HTTP batch writes, queries and index lifecycle", async (post) => {
  const batch = await post("insertMany", {
    documents: [{ age: 30 }, { age: 20 }],
  });
  expect(batch.inserted).toHaveLength(2);
  expect(await post("count", { search: {} })).toBe(2);
  const index = await post("createIndex", {
    index: { name: "byAge", fields: ["age"] },
  });
  expect((await post("getIndexes")).indexes).toHaveLength(2);
  const docs = await post("find", {
    search: { age: { $gte: 20 } },
    options: { sort: ["age"], limit: 1 },
  });
  expect(docs[0].age).toBe(20);
  await post("deleteIndex", { index: { ddoc: index.id, name: index.name } });
  expect((await post("getIndexes")).indexes).toHaveLength(1);
});

check("sorting without an index returns INDEX_REQUIRED", async (post) => {
  await post("insert", {
    document: { age: 25 },
  });

  const error = await post(
    "find",
    {
      search: { age: { $gte: 18 } },
      options: { sort: ["age"] },
    },
    400,
  );

  expect(error).toBe("INDEX_REQUIRED");
});

check("deleting a nonexistent index returns INDEX_NOT_FOUND", async (post) => {
  const error = await post(
    "deleteIndex",
    {
      index: {
        name: "missing",
        ddoc: "_design/missing",
      },
    },
    404,
  );

  expect(error).toBe("INDEX_NOT_FOUND");
});

check("incorrect index name preserves existing indexes", async (post) => {
  const index = await post("createIndex", {
    index: {
      name: "byAge",
      fields: ["age"],
    },
  });

  const error = await post(
    "deleteIndex",
    {
      index: {
        name: "incorrect",
        ddoc: index.id,
      },
    },
    404,
  );

  expect(error).toBe("INDEX_NOT_FOUND");

  const { indexes } = await post("getIndexes");

  expect(indexes).toHaveLength(2);
});
