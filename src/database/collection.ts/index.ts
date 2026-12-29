import { decode, encode } from "@msgpack/msgpack";
import * as z from "zod/v4";
import { RecordLocker, type RecordLockerOptions } from "../locking";
import type { StorageEngine } from "../storage-engine";
import { CorruptedDataError, CorruptedRowError } from "./errors";
import type { AcquireReturn, Filter } from "./types";
export type * from "./types";

export const RowIDSchema = z
  .number()
  .positive("Collection row _id must be positive");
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

    const statement = this.connection.run(`
        CREATE TABLE IF NOT EXISTS ${name} (
            _id INTEGER PRIMARY KEY AUTOINCREMENT,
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
          .query(
            `
            SELECT _id, _data
            FROM "${this.name}"
            WHERE _id = ?
            `,
          )
          .get(search);
        if (!row) {
          this.locker.unlock(search, lock);
          return null;
        }

        const parsedRow = CollectionRowSchema.safeParse(row);
        if (!parsedRow.success) {
          throw new CorruptedRowError(this.name, search);
        }

        const parsedData = DecodedRowDataSchema.safeParse(
          decode(parsedRow.data._data),
        );
        if (!parsedData.success) {
          throw new CorruptedDataError(this.name, search);
        }

        return { lock, data: parsedData.data };
      } catch (error: unknown) {
        console.log(error);
        throw error;
      } finally {
        this.locker.unlock(search, lock);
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
    const row = this.connection
      .query(
        `
            INSERT INTO ${this.name} (_data)
            VALUES (?)
            RETURNING _id 
        `,
      )
      .get(encoded);

    const parsedID = RowIDSchema.safeParse((row as any)._id);
    if (!parsedID.success) {
      throw new CorruptedRowError(this.name);
    }

    return parsedID.data;
  }
}
