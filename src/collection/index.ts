import type { Database } from "@engine/database";
import { RecordLocker } from "@locking";
import { LockTimeoutError } from "@locking/errors";
import { type RecordLockKey, RecordLockKeySchema } from "@locking/types";
import { DisposedError } from "@utils/errors";
import { Mutex } from "async-mutex";
import assert from "node:assert";
import * as path from "node:path";
import PouchDB from "pouchdb";
import PouchDBFind from "pouchdb-find";
import { IndexNotFoundError, IndexRequiredError } from "./errors";
import {
  type AcquireReturn,
  type CollectionOptions,
  type CreateIndexOptions,
  CreateIndexOptionSchema,
  type DeleteIndexOptions,
  DeleteIndexOptionSchema,
  type DocumentID,
  DocumentIDSchema,
  DocumentSchema,
  type FindManyResult,
  FindManyResultSchema,
  type FindManySearch,
  FindManySearchSchema,
  type FindOneSearch,
  FindOneSearchSchema,
  type FindOptions,
  FindOptionsSchema,
  type InsertData,
  InsertDataSchema,
  type InsertManyData,
  InsertManyDataSchema,
  type InsertManyResult,
  InsertManyResultSchema,
  type QueryReturn,
  QueryReturnSchema,
  type ReturnedDocument,
  ReturnedDocumentSchema,
  type UpdateData,
  UpdateDataSchema,
} from "./types";
import { applyUpdate } from "./utils";

PouchDB.plugin(PouchDBFind);

export class Collection {
  protected readonly pouch: PouchDB.Database<{}>;
  private readonly locker: RecordLocker;
  private readonly pending = new Set<Promise<unknown>>();
  private readonly indexMutex = new Mutex();
  private shutdown?: Promise<boolean>;

  private _disposed = false;

  constructor(
    private readonly database: Database,
    readonly name: string,
    options?: CollectionOptions,
  ) {
    this.pouch = new PouchDB(path.join(database.directory, name));
    this.locker = new RecordLocker({
      duration: options?.duration,
      timeout: options?.timeout,
      maxQueueSize: options?.maxQueueSize,
    });
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }

  get disposed(): boolean {
    return this._disposed;
  }

  async acquire(
    search: FindOneSearch,
    timeout?: number,
    signal?: AbortSignal,
  ): Promise<AcquireReturn | null> {
    this.ensureConnected();

    const selector = FindOneSearchSchema.parse(search);
    const deadline = performance.now() + (timeout ?? this.locker.timeout);

    while (true) {
      this.ensureConnected();
      signal?.throwIfAborted();

      const id =
        typeof selector === "string"
          ? selector
          : (await this.findOne(selector, { fields: ["_id"] }))?._id;

      if (!id) return null;

      this.ensureConnected();

      const remaining = Math.ceil(deadline - performance.now());

      if (remaining <= 0 && timeout !== 0) {
        throw new LockTimeoutError(id);
      }

      const key = await this.locker.lock(id, Math.max(0, remaining), signal);

      let acquired = false;

      try {
        signal?.throwIfAborted();

        const result = await this.execute(() =>
          this.query({
            selector:
              typeof selector === "string"
                ? { _id: id }
                : { ...selector, _id: id },
            limit: 1,
          }),
        );

        this.ensureConnected();
        signal?.throwIfAborted();

        if (timeout !== 0 && performance.now() >= deadline) {
          throw new LockTimeoutError(id);
        }

        if (result.length === 0) {
          if (typeof selector === "string") return null;
          if (timeout === 0) return null;

          continue;
        }

        const { _rev, ...document } = result.at(0)!;

        if (!this.locker.setRevision(id, key, _rev)) {
          throw new LockTimeoutError(id);
        }

        const returned = ReturnedDocumentSchema.parse(document);

        acquired = true;

        return { key, document: returned };
      } finally {
        if (!acquired) {
          this.locker.unlock(id, key);
        }
      }
    }
  }

  async close(): Promise<boolean> {
    return this.dispose(false);
  }

  async createIndex(
    index: CreateIndexOptions,
  ): Promise<PouchDB.Find.CreateIndexResponse<{}>> {
    return this.execute(() =>
      this.indexMutex.runExclusive(() =>
        this.pouch.createIndex({
          index: CreateIndexOptionSchema.parse(index),
        }),
      ),
    );
  }

  private ensureConnected(): void {
    if (this.disposed) {
      throw new DisposedError(`Collection "${this.name}" has been disposed`);
    }
  }

  async count(search: FindManySearch): Promise<number> {
    this.ensureConnected();

    const selector = FindManySearchSchema.parse(search);

    return this.execute(async () => {
      return (
        await this.pouch.find({
          selector,
          fields: ["_id"],
          limit: Number.MAX_SAFE_INTEGER,
        })
      ).docs.length;
    });
  }

  async delete(id: DocumentID, key: RecordLockKey): Promise<boolean> {
    const _id = DocumentIDSchema.parse(id);
    const lockKey = RecordLockKeySchema.parse(key);

    return this.execute(() =>
      this.locker.commit(_id, lockKey, (_rev) => this.pouch.remove(_id, _rev)),
    );
  }

  async deleteIndex(
    index: DeleteIndexOptions,
  ): Promise<PouchDB.Find.DeleteIndexResponse<{}>> {
    return this.execute(() =>
      this.indexMutex.runExclusive(async () => {
        const opts = DeleteIndexOptionSchema.parse(index);

        const { indexes } = await this.pouch.getIndexes();

        const exists = indexes.some(
          (index) =>
            index.name === opts.name &&
            index.ddoc === opts.ddoc &&
            index.type === opts.type,
        );

        if (!exists) {
          throw new IndexNotFoundError(opts.name, opts.ddoc);
        }

        return this.pouch.deleteIndex(opts);
      }),
    );
  }

  async destroy(): Promise<boolean> {
    return this.dispose(true);
  }

  private async dispose(destroy: boolean): Promise<boolean> {
    if (this.shutdown) {
      await this.shutdown;
      return false;
    }

    if (this.disposed) return false;

    this._disposed = true;

    this.shutdown = (async () => {
      try {
        await Promise.allSettled(this.pending);

        if (destroy) {
          await this.pouch.destroy();
        } else {
          await this.pouch.close();
        }
      } catch (error) {
        this._disposed = false;
        throw error;
      }

      this.locker.dispose();

      return this.database.closeCollection(this);
    })();

    try {
      return await this.shutdown;
    } finally {
      this.shutdown = undefined;
    }
  }

  async drop(): Promise<boolean> {
    return this.database.dropCollection(this);
  }

  private async execute<T>(operation: () => Promise<T>): Promise<T> {
    this.ensureConnected();

    const pending = operation();

    this.pending.add(pending);

    try {
      return await pending;
    } finally {
      this.pending.delete(pending);
    }
  }

  async find(
    search: FindManySearch,
    options?: FindOptions,
  ): Promise<FindManyResult> {
    this.ensureConnected();

    const opts = FindOptionsSchema.parse(options);

    return this.execute(async () => {
      const result = await this.query({
        selector: FindManySearchSchema.parse(search),
        ...opts,
      });

      return FindManyResultSchema.parse(result);
    });
  }

  async findOne(
    search: FindOneSearch,
    options?: FindOptions,
  ): Promise<ReturnedDocument | null> {
    this.ensureConnected();

    const selector = FindOneSearchSchema.parse(search);
    const opts = FindOptionsSchema.parse(options);

    return this.execute(async () => {
      const results = await this.query({
        selector: typeof selector === "string" ? { _id: selector } : selector,
        ...opts,
        limit: 1,
      });

      const doc = results.at(0);

      return !doc ? null : ReturnedDocumentSchema.parse(doc);
    });
  }

  async getIndexes(): Promise<PouchDB.Find.GetIndexesResponse<{}>> {
    return this.execute(() => this.pouch.getIndexes());
  }

  async insert(document: InsertData): Promise<string> {
    const data = InsertDataSchema.parse(document);

    const result = await this.execute(() =>
      this.pouch.put({
        _id: Bun.randomUUIDv7(),
        ...data,
      }),
    );

    return result.id;
  }

  async insertMany(documents: InsertManyData): Promise<InsertManyResult> {
    this.ensureConnected();

    const docs = InsertManyDataSchema.parse(documents).map((doc) => ({
      _id: Bun.randomUUIDv7(),
      ...doc,
    }));

    if (!docs.length) return { inserted: [], errors: [] };

    return this.execute(async () => {
      const results = await this.pouch.bulkDocs(docs);

      return InsertManyResultSchema.parse(
        results.reduce<InsertManyResult>(
          (accum, curr, index) => {
            if ("error" in curr) {
              accum.errors.push({
                index,
                message: curr.message ?? "Document rejected by database",
              });
            } else {
              assert(
                curr.id,
                `"insertMany" result "_id" returned as undefined`,
              );
              accum.inserted.push(curr.id);
            }
            return accum;
          },
          { inserted: [], errors: [] },
        ),
      );
    });
  }

  private async query(
    request: Parameters<typeof this.pouch.find>[0],
  ): Promise<QueryReturn> {
    try {
      return QueryReturnSchema.parse((await this.pouch.find(request)).docs);
    } catch (error: unknown) {
      if (
        error instanceof Error &&
        error.message.startsWith("Cannot sort on field(s)") &&
        error.message.endsWith("when using the default index")
      ) {
        throw new IndexRequiredError();
      }

      throw error;
    }
  }

  release(id: DocumentID, key: RecordLockKey): boolean {
    this.ensureConnected();

    return this.locker.unlock(
      DocumentIDSchema.parse(id),
      RecordLockKeySchema.parse(key),
    );
  }

  async replace(
    id: DocumentID,
    key: RecordLockKey,
    document: InsertData,
  ): Promise<boolean> {
    const _id = DocumentIDSchema.parse(id);
    const lockKey = RecordLockKeySchema.parse(key);
    const data = InsertDataSchema.parse(document);

    return this.execute(() =>
      this.locker.commit(_id, lockKey, (_rev) =>
        this.pouch.put({
          ...data,
          _id,
          _rev,
        }),
      ),
    );
  }

  async update(
    id: DocumentID,
    key: RecordLockKey,
    update: UpdateData,
  ): Promise<ReturnedDocument | null> {
    const _id = DocumentIDSchema.parse(id);
    const lockKey = RecordLockKeySchema.parse(key);
    const data = UpdateDataSchema.parse(update);

    return this.execute(async () => {
      let result: ReturnedDocument | null = null;

      const committed = await this.locker.commit(_id, lockKey, async (_rev) => {
        const current = await this.pouch.get(_id, {
          rev: _rev,
        });

        const document = ReturnedDocumentSchema.parse(
          applyUpdate(DocumentSchema.parse(current), data),
        );

        await this.pouch.put({
          ...document,
          _id,
          _rev,
        });

        result = document;
      });

      return committed ? result : null;
    });
  }
}
