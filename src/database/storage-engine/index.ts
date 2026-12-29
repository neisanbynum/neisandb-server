import { Database } from "bun:sqlite";
import { type RecordLockerOptions } from "../locking";
import { Collection } from "../collection.ts";

export class StorageEngine {
  private readonly db: Database;

  constructor(path: string) {
    this.db = new Database(path, {
      create: true,
      strict: true,
    });

    this.db.run(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
    `);
  }

  [Symbol.dispose]() {
    this.close();
  }

  get connection() {
    return this.db;
  }

  collection(name: string, options?: RecordLockerOptions) {
    return new Collection(this, name, options);
  }

  close() {
    this.db.close();
  }
}
