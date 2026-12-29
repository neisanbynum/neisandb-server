export class CorruptedRowError extends Error {
  constructor(collection: string, id?: number) {
    super(
      `Corrupted row in collection "${collection}"${id ? ` at id: ${id}` : ""}`,
    );
    this.name = "CorruptedRowError";
  }
}

export class CorruptedDataError extends Error {
  constructor(collection: string, id?: number) {
    super(
      `Corrupted row data in collection "${collection}"${id ? ` at id: ${id}` : ""}`,
    );
    this.name = "CorruptedDataError";
  }
}
