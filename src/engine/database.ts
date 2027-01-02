import { Collection } from "@collection";
import { EnhancedMap } from "@utils/enhanced-map";
import { DisposedError } from "@utils/errors";
import { NormalizedNameSchema } from "@utils/naming";
import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseAuth } from "../auth";

export class Database {
  readonly name: string;
  readonly directory: string;
  private shutdown?: Promise<void>;

  private readonly collections = new EnhancedMap<string, Collection>();
  private readonly auth: DatabaseAuth;

  private _disposed = false;

  constructor(name: string) {
    this.name = NormalizedNameSchema.parse(name);

    this.directory = path.resolve(
      process.env.NEISANDB_DATA_DIR ?? "./data",
      this.name,
    );
    fs.mkdirSync(this.directory, { recursive: true });

    this.auth = new DatabaseAuth(this);
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }

  get disposed(): boolean {
    return this._disposed;
  }

  async close(): Promise<void> {
    if (this.shutdown) return this.shutdown;
    if (this.disposed) return;

    this._disposed = true;

    this.shutdown = (async () => {
      const collections = Array.from(this.collections.values());

      const results = await Promise.allSettled([
        ...collections.map((collection) => collection.close()),
        this.auth.close(),
      ]);

      const errors = results
        .filter((result) => result.status === "rejected")
        .map((result) => result.reason);

      if (errors.length) {
        this._disposed = false;

        throw new AggregateError(
          errors,
          `Failed to close database "${this.name}"`,
        );
      }
    })();

    try {
      await this.shutdown;
    } finally {
      this.shutdown = undefined;
    }
  }

  closeCollection(collection: Collection): boolean {
    if (!this.collections.has(collection.name)) return false;
    if (this.collections.get(collection.name) !== collection) return false;

    return this.collections.delete(collection.name);
  }

  collection(name: string): Collection {
    if (this.disposed) {
      throw new DisposedError(`Database "${this.name}" has been disposed`);
    }

    const normalized = NormalizedNameSchema.parse(name);

    const cached = this.collections.getOrInsertComputed(
      normalized,
      () => new Collection(this, normalized),
    );
    if (cached.disposed) {
      throw new DisposedError(`Collection "${name}" has been disposed`);
    }

    return cached;
  }

  async dropCollection(collection: Collection): Promise<boolean> {
    if (!this.collections.has(collection.name)) return false;

    const coll = this.collections.get(collection.name);
    if (coll !== collection) return false;

    return coll.destroy();
  }
}
