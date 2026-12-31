import type { DocumentID } from "../collection/types";

export class LockError extends Error {
  constructor(id: DocumentID) {
    super(`Lock exists for document id: ${id}`);
    this.name = "LockError";
  }
}

export class LockTimeoutError extends Error {
  constructor(id: DocumentID) {
    super(`Timed out acquiring lock for document id: ${id}`);
    this.name = "LockTimeoutError";
  }
}

export class LockQueueFullError extends Error {
  constructor(id: DocumentID) {
    super(`Lock queue is full for document id: ${id}`);
    this.name = "LockQueueFullError";
  }
}

export class DisposedLockerError extends Error {
  constructor() {
    super("RecordLocker has been disposed");
    this.name = "DisposedLockerError";
  }
}
