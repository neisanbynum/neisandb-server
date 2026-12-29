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

export class DisposedCollectionError extends Error {
  constructor(collection: string) {
    super(`Collection "${collection}" has been disposed`);
    this.name = "DisposedCollectionError";
  }
}
