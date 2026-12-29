import type { Database } from "@engine";
import { DisposedError } from "@utils/errors";
import * as path from "node:path";
import PouchDB from "pouchdb";
import PouchDBFind from "pouchdb-find";
import { DocumentSchema } from "./types";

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

  async insert(data: Document): Promise<string> {
    if (this.disposed) {
      throw new DisposedError(`Collection "${this.name}" has been disposed`);
    }

    const result = await this.pouch.put({
      _id: Bun.randomUUIDv7(),
      ...DocumentSchema.parse(data),
    });

    return result.id;
  }
}
