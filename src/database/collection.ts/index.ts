import { decode, encode } from "@msgpack/msgpack";
import { RecordLocker, type RecordLockerOptions } from "../locking";
import type { StorageEngine } from "../storage-engine";
import type { AcquireReturn, Filter } from "./types";
export type * from "./types";
import * as z from "zod/v4";
import { CorruptedDataError, CorruptedRowError } from "./errors";

export const RowIDSchema = z
  .number()
  .nonnegative("Collection row _id cannot be negative");
export const Uint8ArrayBufferSchema = z.custom<Uint8Array<ArrayBuffer>>(
  (val) => val instanceof Uint8Array && val.buffer instanceof ArrayBuffer,
  { message: "Expected a Uint8Array backed by an ArrayBuffer" },
);

export const CollectionRowSchema = z.object({
  _id: RowIDSchema,
  _data: Uint8ArrayBufferSchema,
});

export const DecodedRowDataSchema = z.record(z.string(), z.unknown());

export class Collection {
  private readonly db: StorageEngine;
  private readonly locker: RecordLocker;

  constructor(
    db: StorageEngine,
    readonly name: string,
    options?: RecordLockerOptions,
  ) {
    this.db = db;
    this.locker = new RecordLocker(options);

    const statement = this.connection.query(`
        CREATE TABLE IF NOT EXISTS ${name} (
            _id INTEGER PRIMARY KEY AUTOINCREMENT,
            _version INTEGER NOT NULL DEFAULT 1,
            _data BLOB NOT NULL
        );
    `);
  }

  get connection() {
    return this.db.connection;
  }

  acquire(id: number): Promise<AcquireReturn | null>;
  acquire(filter: Filter): Promise<AcquireReturn | null>;
  async acquire(search: Filter | number): Promise<AcquireReturn | null> {
    if (typeof search === "number") {
      const lock = await this.locker.lock(search);

      try {
        const row = this.connection
          .query(`SELECT * FROM ${this.name} WHERE _id = ${search}`)
          .get();
        if (!row) {
          this.locker.unlock(search, lock);
          return null;
        }

        const parsedRow = await CollectionRowSchema.safeParseAsync(row);
        if (!parsedRow.success) {
          throw new CorruptedRowError(this.name, search);
        }

        const parsedData = await DecodedRowDataSchema.safeParseAsync(
          decode(parsedRow.data._data),
        );
        if (!parsedData.success) {
          throw new CorruptedDataError(this.name, search);
        }

        return { lock, data: parsedData.data };
      } catch (error: unknown) {
        console.log(error);
        throw error;
      }
    } else {
    }
  }

  async insert(record: Record<string, unknown>): Promise<number> {
    const parsedData = await DecodedRowDataSchema.safeParseAsync(record);
    if (!parsedData.success) {
      throw new CorruptedDataError(this.name);
    }

    const encoded = encode(parsedData.data);
    const _id = this.connection
      .query(
        `
        INSERT INTO ${this.name} (_data)
        VALUES (${encoded})
        RETURNING _id 
    `,
      )
      .run();

    const parsedID = await RowIDSchema.safeParseAsync(_id);
    if (!parsedID.success) {
      throw new CorruptedRowError(this.name);
    }

    return parsedID.data;
  }
}
