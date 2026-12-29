import type { Database } from "@engine";
import * as path from "node:path";
import PouchDB from "pouchdb";
import PouchDBFind from "pouchdb-find";

PouchDB.plugin(PouchDBFind);

export class Collection {
  private readonly pouch: PouchDB.Database;

  private disposed = false;

  constructor(
    private readonly database: Database,
    readonly name: string,
  ) {
    this.pouch = new PouchDB(path.join(database.directory, name));
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }

  async close(): Promise<boolean> {
    return this.database.closeCollection(this);
  }

  async destroy(): Promise<void> {
    return this.pouch.destroy();
  }

  async drop(): Promise<boolean> {
    return this.database.dropCollection(this);
  }
}
