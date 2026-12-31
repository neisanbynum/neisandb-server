import { Database } from "./database";
import { EnhancedMap } from "@utils/enhanced-map";
import { DisposedError } from "@utils/errors";
import { NormalizedNameSchema } from "@utils/naming";

export class DatabaseManager {
  private readonly databases = new EnhancedMap<string, Database>();

  private shutdown?: Promise<void>;
  private _disposed = false;

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }

  get disposed(): boolean {
    return this._disposed;
  }

  database(name: string): Database {
    if (this.disposed) {
      throw new DisposedError("Database manager has been disposed");
    }

    const normalized = NormalizedNameSchema.parse(name);

    const cached = this.databases.getOrInsertComputed(
      normalized,
      () => new Database(normalized),
    );

    if (cached.disposed) {
      throw new DisposedError(`Database "${name}" has been disposed`);
    }

    return cached;
  }

  async close(): Promise<void> {
    if (this.shutdown) return this.shutdown;
    if (this.disposed) return;

    this._disposed = true;

    this.shutdown = (async () => {
      const databases = Array.from(this.databases.values());

      const results = await Promise.allSettled(
        databases.map((database) => database.close()),
      );

      const errors = results
        .filter((result) => result.status === "rejected")
        .map((result) => result.reason);

      if (errors.length) {
        this._disposed = false;
        throw new AggregateError(errors, "Failed to close databases");
      }

      this.databases.clear();
    })();

    try {
      await this.shutdown;
    } finally {
      this.shutdown = undefined;
    }
  }
}
