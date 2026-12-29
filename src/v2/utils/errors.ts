export class DisposedError extends Error {
  constructor(message?: string) {
    super(message);
    this.name = "DisposedError";
  }
}
