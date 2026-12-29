import { Database } from "bun:sqlite";
import * as z from "zod/v4";
import { EnhancedMap } from "../../utils/enhanced-map.ts";
import { Collection } from "../collection.ts";
import { type RecordLockerOptions } from "../locking";

export const CollectionNameSchema = z
  .string()
  .regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/);

export class StorageEngine {
  private readonly db: Database;
  private readonly collections = new EnhancedMap<string, Collection>();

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
    const normalized = CollectionNameSchema.parse(name).toLowerCase();

    return this.collections.getOrInsertComputed(
      normalized,
      () => new Collection(this, normalized, options),
    );
  }

  close() {
    for (const collection of this.collections.values()) {
      collection[Symbol.dispose]();
    }

    this.collections.clear();
    this.db.close();
  }

  closeCollection(collection: Collection): boolean {
    if (!this.collections.has(collection.name)) return false;
    if (this.collections.get(collection.name) !== collection) return false;

    return this.collections.delete(collection.name);
  }

  dropCollection(collection: Collection): boolean {
    if (
      !this.collections.has(collection.name) ||
      this.collections.get(collection.name) !== collection
    ) {
      return false;
    }

    this.connection.run(`DROP TABLE IF EXISTS "${collection.name}"`);

    collection[Symbol.dispose]();
    this.collections.delete(collection.name);

    return true;
  }
}
