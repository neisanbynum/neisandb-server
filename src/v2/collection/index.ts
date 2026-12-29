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

    if (!documents.length) return { inserted: [], errors: [] };

    const docs = DocumentArraySchema.parse(documents).map((doc) => ({
      _id: Bun.randomUUIDv7(),
      ...doc,
    }));

    const results = await this.pouch.bulkDocs(documents);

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
