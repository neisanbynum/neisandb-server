import type { Database } from "@engine";
import { DisposedError } from "@utils/errors";
import assert from "node:assert";
import * as path from "node:path";
import PouchDB from "pouchdb";
import PouchDBFind from "pouchdb-find";
import {
  type Document,
  type DocumentArray,
  DocumentArraySchema,
  DocumentSchema,
  type FindManySearch,
  FindManySearchSchema,
  type FindOneSearch,
  FindOneSearchSchema,
  type InsertManyResult,
  InsertManyResultSchema,
} from "./types";

PouchDB.plugin(PouchDBFind);

export class Collection {
  private readonly pouch: PouchDB.Database;

  private _disposed = false;

  constructor(
    private readonly database: Database,
    readonly name: string,
  ) {
    this.pouch = new PouchDB(path.join(database.directory, name));
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }

  get disposed(): boolean {
    return this._disposed;
  }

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

  async find(search: FindManySearch): Promise<DocumentArray> {
    const selector = FindManySearchSchema.parse(search);

    const indexes = Object.keys(selector);
    await this.pouch.createIndex({
      index: {
        fields: indexes,
      },
    });

    const result = await this.pouch.find({ selector });

    return DocumentArraySchema.parse(result.docs);
  }

  async findOne(search: FindOneSearch) {
    const selector = FindOneSearchSchema.parse(search);

    if (typeof selector !== "string") {
      const indexes = Object.keys(selector);
      await this.pouch.createIndex({
        index: {
          fields: indexes,
        },
      });
    }

    const results = await this.pouch.find({
      selector: typeof selector === "string" ? { _id: selector } : selector,
    });

    return DocumentSchema.parse(results.docs.at(0));
  }

  async insert(document: Document): Promise<string> {
    if (this.disposed) {
      throw new DisposedError(`Collection "${this.name}" has been disposed`);
    }

    const result = await this.pouch.put({
      _id: Bun.randomUUIDv7(),
      ...DocumentSchema.parse(document),
    });

    return result.id;
  }

  async insertMany(documents: DocumentArray): Promise<InsertManyResult> {
    this.ensureConnected();

    const docs = DocumentArraySchema.parse(documents).map((doc) => ({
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
