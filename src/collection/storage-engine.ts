import { Database } from "bun:sqlite";
import { RecordLocker } from "./locking";

export type AcquireReturn = {
  lock: string;
  data: Record<string, unknown>;
};
export type Filter = Record<string, unknown>;

export class StorageEngine {
  private readonly db: Database;
  private readonly locker = new RecordLocker();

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
    this.locker.dispose();
  }

  get connection() {
    return this.db;
  }

  acquire(id: number): AcquireReturn;
  acquire(filter: Filter): AcquireReturn;
  acquire(search: Filter | number): AcquireReturn {}

  close() {
    this.db.close();
  }
}
