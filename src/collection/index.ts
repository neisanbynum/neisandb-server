import type { Database } from "@engine";
import { RecordLocker } from "@locking";
import { DisposedError } from "@utils/errors";
import assert from "node:assert";
import * as path from "node:path";
import PouchDB from "pouchdb";
import PouchDBFind from "pouchdb-find";
import {
  type AcquireReturn,
  type CollectionOptions,
  type FindManyResult,
  FindManyResultSchema,
  type FindManySearch,
  FindManySearchSchema,
  type FindOneResult,
  FindOneResultSchema,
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
} from "./types";

PouchDB.plugin(PouchDBFind);

export class Collection {
  private readonly pouch: PouchDB.Database;
  private readonly locker: RecordLocker;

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

  async acquire(): Promise<AcquireReturn> {}

  async close(): Promise<boolean> {
    if (this.disposed) return false;
    this._disposed = true;

    try {
      await this.pouch.close();
    } catch (error) {
      this._disposed = false;
      throw error;
    }

    return this.database.closeCollection(this);
  }

  private ensureConnected(): void {
    if (this.disposed) {
      throw new DisposedError(`Collection "${this.name}" has been disposed`);
    }
  }

  async count(search: FindManySearch): Promise<number> {
    this.ensureConnected();

    const selector = FindManySearchSchema.parse(search);

    return (
      await this.pouch.find({
        selector,
        fields: ["_id"],
        limit: Number.MAX_SAFE_INTEGER,
      })
    ).docs.length;
  }

  async destroy(): Promise<boolean> {
    if (this.disposed) return false;
    this._disposed = true;

    try {
      await this.pouch.destroy();
    } catch (error) {
      this._disposed = false;
      throw error;
    }

    return this.database.closeCollection(this);
  }

  async drop(): Promise<boolean> {
    return this.database.dropCollection(this);
  }

  async find(
    search: FindManySearch,
    options?: FindOptions,
  ): Promise<FindManyResult> {
    this.ensureConnected();

    const opts = FindOptionsSchema.parse(options);

    const result = await this.pouch.find({
      selector: FindManySearchSchema.parse(search),
      ...opts,
    });

    return FindManyResultSchema.parse(result.docs);
  }

  async findOne(
    search: FindOneSearch,
    options?: FindOptions,
  ): Promise<FindOneResult | null> {
    this.ensureConnected();

    const opts = FindOptionsSchema.parse(options);

    const selector = FindOneSearchSchema.parse(search);

    const results = await this.pouch.find({
      selector: typeof selector === "string" ? { _id: selector } : selector,
      ...opts,
      limit: 1,
    });

    const doc = results.docs.at(0);

    return !doc ? null : FindOneResultSchema.parse(doc);
  }

  async insert(document: InsertData): Promise<string> {
    this.ensureConnected();

    const result = await this.pouch.put({
      _id: Bun.randomUUIDv7(),
      ...InsertDataSchema.parse(document),
    });

    return result.id;
  }

  async insertMany(documents: InsertManyData): Promise<InsertManyResult> {
    this.ensureConnected();

    const docs = InsertManyDataSchema.parse(documents).map((doc) => ({
      _id: Bun.randomUUIDv7(),
      ...doc,
    }));

    if (!docs.length) return { inserted: [], errors: [] };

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
            assert(curr.id, `"insertMany" result "_id" returned as undefined`);
            accum.inserted.push(curr.id);
          }
          return accum;
        },
        { inserted: [], errors: [] },
      ),
    );
  }
}
