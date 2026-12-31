import type { Collection } from "@collection";
import * as schema from "@collection/types";
import { RecordLockKeySchema } from "@locking/types";
import * as z from "zod/v4";

const ownership = { id: schema.DocumentIDSchema, key: RecordLockKeySchema };
const options = schema.FindOptionsSchema.optional();

function operation<T>(
  input: z.ZodType<T>,
  run: (collection: Collection, body: T, signal: AbortSignal) => unknown,
) {
  return (resolve: () => Collection, body: unknown, signal: AbortSignal) => {
    // Validate before opening a database or creating a directory.
    const parsed = input.parse(body);
    return run(resolve(), parsed, signal);
  };
}

export const operations = {
  insert: operation(
    z.strictObject({ document: schema.InsertDataSchema }),
    (c, b) => c.insert(b.document),
  ),
  insertMany: operation(
    z.strictObject({ documents: schema.InsertManyDataSchema }),
    (c, b) => c.insertMany(b.documents),
  ),
  find: operation(
    z.strictObject({ search: schema.FindManySearchSchema, options }),
    (c, b) => c.find(b.search, b.options),
  ),
  findOne: operation(
    z.strictObject({ search: schema.FindOneSearchSchema, options }),
    (c, b) => c.findOne(b.search, b.options),
  ),
  count: operation(
    z.strictObject({ search: schema.FindManySearchSchema }),
    (c, b) => c.count(b.search),
  ),
  acquire: operation(
    z.strictObject({
      search: schema.FindOneSearchSchema,
      timeout: z.int().min(0).max(60_000).optional(),
    }),
    (c, b, signal) => c.acquire(b.search, b.timeout, signal),
  ),
  release: operation(z.strictObject(ownership), (c, b) =>
    c.release(b.id, b.key),
  ),
  replace: operation(
    z.strictObject({ ...ownership, document: schema.InsertDataSchema }),
    (c, b) => c.replace(b.id, b.key, b.document),
  ),
  update: operation(
    z.strictObject({ ...ownership, update: schema.UpdateDataSchema }),
    (c, b) => c.update(b.id, b.key, b.update),
  ),
  delete: operation(z.strictObject(ownership), (c, b) => c.delete(b.id, b.key)),
  createIndex: operation(
    z.strictObject({ index: schema.CreateIndexOptionSchema }),
    (c, b) => c.createIndex(b.index),
  ),
  getIndexes: operation(z.strictObject({}), (c) => c.getIndexes()),
  deleteIndex: operation(
    z.strictObject({ index: schema.DeleteIndexOptionSchema }),
    (c, b) => c.deleteIndex(b.index),
  ),
};
