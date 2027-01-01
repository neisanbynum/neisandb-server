export class IndexRequiredError extends Error {
  constructor() {
    super("The requested sort requires a suitable index");
    this.name = "IndexRequiredError";
  }
}

export class IndexNotFoundError extends Error {
  constructor(name: string, ddoc: string) {
    super(`Index "${name}" does not exist in "${ddoc}"`);
    this.name = "IndexNotFoundError";
  }
}
